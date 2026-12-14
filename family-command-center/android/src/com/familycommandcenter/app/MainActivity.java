package com.familycommandcenter.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.http.SslError;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;
import android.util.Log;
import android.view.View;
import android.view.Window;
import android.webkit.ConsoleMessage;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.SslErrorHandler;
import android.widget.Toast;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/**
 * A thin, dependency-free shell around the household web app.
 *
 * The app itself is the same build the browser and the TV load; this wrapper only
 * supplies a launcher icon, a place to type the server address once, and WebView
 * behaviour the mobile browser would otherwise add (file uploads for the logo,
 * back-button history). Nothing about the household lives here — the server
 * remains the only source of truth, and the cleartext permission exists because
 * the server is plain HTTP on the home network.
 */
public class MainActivity extends Activity {
    private static final String PREFS = "fcc";
    private static final String SERVER = "server";
    // The address the app tried last, kept so a moved server can be corrected
    // on the setup screen instead of typed again from memory.
    private static final String LAST_SERVER = "last_server";
    private static final int FILE_CHOOSER = 42;
    private static final int QR_SCANNER = 43;
    private static final int NOTIFY_PERMISSION = 44;
    private static final String CHANNEL = "household";
    private static final String NOTIFY_ASKED = "notifications_requested";
    private boolean notificationPromptOpen;

    private WebView web;
    private SharedPreferences prefs;
    private ValueCallback<Uri[]> uploads;
    private volatile boolean setupMode = true;
    private String connectionError;
    private LanServerDiscovery discovery;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, Context.MODE_PRIVATE);
        ensureChannel();

        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            window.setStatusBarColor(Color.parseColor("#202832"));
            window.setNavigationBarColor(Color.parseColor("#202832"));
        }

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#202832"));
        setContentView(web);

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        settings.setDatabaseEnabled(true);
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setSupportZoom(false);
        settings.setBuiltInZoomControls(false);
        // The setup screen is a bundled asset; remote pages cannot read local files.
        settings.setAllowFileAccess(true);
        settings.setAllowContentAccess(false);
        settings.setAllowFileAccessFromFileURLs(false);
        settings.setAllowUniversalAccessFromFileURLs(false);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.LOLLIPOP) {
            settings.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);
        }

        web.addJavascriptInterface(new Bridge(), "FCCAndroid");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (trustedPage(url)) return false;
                // The native bridge belongs only to the bundled setup and this
                // household. Open deliberate external links in a browser instead.
                String scheme = request.getUrl().getScheme();
                if (request.isForMainFrame() && request.hasGesture()
                        && ("https".equals(scheme) || "http".equals(scheme))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl())); }
                    catch (ActivityNotFoundException missing) {
                        Toast.makeText(MainActivity.this, "No browser is available", Toast.LENGTH_SHORT).show();
                    }
                }
                return true;
            }

            @Override
            public void onPageFinished(WebView view, String url) {
                if (!"file:///android_asset/setup.html".equals(url)) stopDiscovery();
                Log.i("FCC", "Loaded " + safeLogUrl(url));
                if ("file:///android_asset/setup.html".equals(url) && connectionError != null) {
                    view.evaluateJavascript("window.fccConnectionError && window.fccConnectionError(" + JSONObject.quote(connectionError) + ")", null);
                    connectionError = null;
                }
            }

            @Override
            public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                Log.e("FCC", "Failed to load " + safeLogUrl(request.getUrl().toString()) + ": " + error.getDescription());
                if (request.isForMainFrame() && !setupMode) {
                    connectionError = "Cannot open the household server. Check its address and connection, then try again.";
                    showSetup();
                }
            }

            @Override
            public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse response) {
                // The server answers a wrong address with a small JSON error; show the
                // setup screen instead of letting the phone render that page.
                if (!request.isForMainFrame() || setupMode) return;
                int code = response == null ? 0 : response.getStatusCode();
                Log.e("FCC", "Server answered " + code + " for " + safeLogUrl(request.getUrl().toString()));
                connectionError = code == 421
                    ? "This address is unavailable. Use the full server address including its port, such as http://192.168.1.20:8123."
                    : "The household server answered with an error (" + code + "). Check the server address and try again.";
                showSetup();
            }

            @Override
            public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();
                if (!setupMode) {
                    connectionError = "The server certificate could not be verified. Check the HTTPS address, server certificate and this device's date and time.";
                    showSetup();
                }
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage message) {
                Log.w("FCC", "Console: " + message.message() + " (" + message.sourceId() + ":" + message.lineNumber() + ")");
                return true;
            }

            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (uploads != null) uploads.onReceiveValue(null);
                uploads = callback;
                try {
                    startActivityForResult(params.createIntent(), FILE_CHOOSER);
                    return true;
                } catch (ActivityNotFoundException missing) {
                    uploads = null;
                    Toast.makeText(MainActivity.this, "No file picker is available", Toast.LENGTH_SHORT).show();
                    return false;
                }
            }
        });

        if (openIncomingLink(getIntent())) return;
        String saved = ServerAddress.normalize(prefs.getString(SERVER, ""));
        if (saved == null || saved.isEmpty()) showSetup();
        else openServerWhenReachable(saved);
    }

    private void showSetup() {
        setupMode = true;
        web.loadUrl("file:///android_asset/setup.html");
    }

    private boolean trustedPage(String url) {
        return setupMode && "file:///android_asset/setup.html".equals(url)
                || ServerAddress.isSameOrigin(url, prefs.getString(SERVER, ""));
    }

    private String safeLogUrl(String url) {
        try { return Uri.parse(url).buildUpon().clearQuery().fragment(null).build().toString(); }
        catch (Exception invalid) { return "[invalid address]"; }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        openIncomingLink(intent);
    }

    private boolean openIncomingLink(Intent intent) {
        Uri uri = intent == null ? null : intent.getData();
        if (uri == null) return false;
        ConnectionLink link = ConnectionLink.parse(uri.toString());
        if (link == null) return false;
        intent.setData(null);
        return handleConnection(link);
    }

    private boolean handleConnection(ConnectionLink link) {
        String saved = ServerAddress.normalize(prefs.getString(SERVER, ""));
        if (link.kind.equals("approve-device")) {
            String approval = link.approvalUrlFor(saved);
            if (approval == null) {
                Toast.makeText(this, "Sign in to this household in FCC first, then scan the TV QR again.", Toast.LENGTH_LONG).show();
                return false;
            }
            // The configured server must recognize the QR proof. Never send
            // the phone's cookies to a different address selected by the QR.
            setupMode = false; web.loadUrl(approval); return true;
        }
        if (link.server.equals(saved)) activate(link);
        else new AlertDialog.Builder(this).setTitle("Connect to this server?")
            .setMessage(link.server).setPositiveButton("Connect", (dialog, which) -> activate(link))
            .setNegativeButton("Cancel", (dialog, which) -> showSetup()).setOnCancelListener(dialog -> showSetup()).show();
        return true;
    }

    private void activate(ConnectionLink link) {
        if (!link.kind.equals("approve-device") && !prefs.edit().putString(SERVER, link.server).putString(LAST_SERVER, link.server).commit()) {
            connectionError = "The server address could not be stored. Check available storage and try again.";
            showSetup(); return;
        }
        stopDiscovery();
        setupMode = false;
        web.loadUrl(link.startUrl());
    }

    private void openServer(String server) {
        stopDiscovery();
        setupMode = false;
        web.loadUrl(server + "/?source=android");
    }

    /**
     * Confirm a stored address really serves FCC before giving it the whole
     * screen. A restored or stale address would otherwise leave the phone on the
     * server's error page with no way back to the setup screen.
     */
    private void openServerWhenReachable(final String server) {
        new Thread(() -> {
            final String problem = probe(server);
            runOnUiThread(() -> {
                if (problem == null) {
                    openServer(server);
                    return;
                }
                // Drop the unusable address so the next launch opens setup instead
                // of retrying a server this phone cannot use. Keep it as the last
                // address so the setup screen shows what was tried, and the search
                // that starts on its own can replace it.
                prefs.edit().remove(SERVER).putString(LAST_SERVER, server).apply();
                connectionError = problem;
                showSetup();
            });
        }, "fcc-server-check").start();
    }

    private String probe(String server) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(server + "/api/health").openConnection();
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(6000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestProperty("Accept", "application/json");
            int code = connection.getResponseCode();
            if (code >= 200 && code < 300) return null;
            if (code == 421) {
                return "This address is unavailable. Enter the full server address including its port, such as http://192.168.1.20:8123.";
            }
            return "The household server answered with an error (" + code + "). Check the server address and try again.";
        } catch (Exception unreachable) {
            return "Cannot reach the household server. Check that this phone is on the same Wi-Fi as the server and that the address is right.";
        } finally {
            if (connection != null) connection.disconnect();
        }
    }

    /** Only the bundled setup page may change where the app points. */
    public class Bridge {
        @JavascriptInterface
        public void findServers() {
            runOnUiThread(MainActivity.this::startDiscovery);
        }

        @JavascriptInterface
        public String lastServer() {
            return prefs.getString(LAST_SERVER, "");
        }

        @JavascriptInterface
        public void scanQr() {
            runOnUiThread(() -> {
                String current = web.getUrl();
                boolean setup = "file:///android_asset/setup.html".equals(current);
                String origin = null;
                try {
                    Uri page = Uri.parse(current);
                    origin = ServerAddress.normalize(page.getScheme() + "://" + page.getEncodedAuthority());
                } catch (Exception invalid) { /* not a configured server page */ }
                String saved = ServerAddress.normalize(prefs.getString(SERVER, ""));
                if (setup || origin != null && origin.equals(saved)) startActivityForResult(new Intent(MainActivity.this, QrScannerActivity.class), QR_SCANNER);
            });
        }

        @JavascriptInterface
        public String savedServer() {
            return prefs.getString(SERVER, "");
        }

        @JavascriptInterface
        public boolean saveServer(String raw) {
            final ConnectionLink link = ConnectionLink.parse(raw);
            if (link == null || link.kind.equals("approve-device")) return false;
            // JavaScript bridge calls run on WebView's background thread. Check
            // the actual top-level document on the UI thread before mutating
            // preferences. A stale setupMode flag must not reject the setup page.
            runOnUiThread(() -> {
                if (!"file:///android_asset/setup.html".equals(web.getUrl())) return;
                activate(link);
            });
            return true;
        }

        @JavascriptInterface
        public String notificationPermission() {
            return notificationState();
        }

        @JavascriptInterface
        public void requestNotifyPermission() {
            runOnUiThread(MainActivity.this::askNotificationPermission);
        }

        @JavascriptInterface
        public boolean showNotification(String title, String body) {
            return postNotification(title, body);
        }

        @JavascriptInterface
        public void openNotificationSettings() {
            runOnUiThread(MainActivity.this::openNotificationSettings);
        }

        @JavascriptInterface
        public void changeServer() {
            // Keep the saved address so the setup screen can prefill it; saving
            // replaces it, and backing out leaves the current household intact.
            runOnUiThread(MainActivity.this::showSetup);
        }
    }

    /**
     * Browse for household servers. Only the bundled setup page may start it, so
     * a remote page or frame cannot make this phone scan its network.
     */
    private void startDiscovery() {
        if (web == null || !"file:///android_asset/setup.html".equals(web.getUrl())) return;
        stopDiscovery();
        sendDiscovery("{\"searching\":true}");
        discovery = new LanServerDiscovery(MainActivity.this, new LanServerDiscovery.Listener() {
            public void found(String name, String origin) {
                sendDiscovery("{\"name\":" + JSONObject.quote(name) + ",\"origin\":" + JSONObject.quote(origin) + "}");
            }
            public void finished(String message) {
                sendDiscovery("{\"searching\":false,\"message\":" + JSONObject.quote(message) + "}");
            }
        });
        discovery.start();
    }

    private void sendDiscovery(String json) {
        if (web != null && "file:///android_asset/setup.html".equals(web.getUrl())) {
            web.evaluateJavascript("window.fccDiscoveryUpdate && window.fccDiscoveryUpdate(" + json + ")", null);
        }
    }

    private void stopDiscovery() {
        if (discovery != null) {
            discovery.stop("");
            discovery = null;
        }
    }

    /**
     * Android WebView has no working Web Notifications API, so the household app
     * asks this shell instead. One channel, a runtime permission on Android 13+,
     * and a delivered state callback keep browser and app behaviour identical.
     */
    private void ensureChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null || manager.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel channel = new NotificationChannel(CHANNEL, "Household updates", NotificationManager.IMPORTANCE_DEFAULT);
        channel.setDescription("Reminders, messages and household announcements from Family Command Center");
        channel.enableVibration(true);
        manager.createNotificationChannel(channel);
    }

    private String notificationState() {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return "unsupported";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return prefs.getBoolean(NOTIFY_ASKED, false) ? "denied" : "default";
        }
        if (!manager.areNotificationsEnabled()) return "denied";
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = manager.getNotificationChannel(CHANNEL);
            if (channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE) return "denied";
        }
        return "granted";
    }

    private void askNotificationPermission() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            if (notificationPromptOpen) return;
            if (prefs.getBoolean(NOTIFY_ASKED, false)
                    && !shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS)) {
                openNotificationSettings();
                deliverNotificationState(notificationState());
                return;
            }
            notificationPromptOpen = true;
            try {
                requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, NOTIFY_PERMISSION);
            } catch (RuntimeException unavailable) {
                notificationPromptOpen = false;
                Log.w("FCC", "Android could not open the notification permission prompt", unavailable);
                deliverNotificationState("unsupported");
            }
            return;
        }
        String state = notificationState();
        if (!"granted".equals(state)) {
            openNotificationSettings();
        }
        deliverNotificationState(state);
    }

    private void openNotificationSettings() {
        Intent settings;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && manager != null
                ? manager.getNotificationChannel(CHANNEL) : null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            settings = new Intent(manager != null && manager.areNotificationsEnabled() && channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE
                    ? Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS : Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            settings.putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
            if (channel != null) settings.putExtra(Settings.EXTRA_CHANNEL_ID, CHANNEL);
        } else {
            settings = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + getPackageName()));
        }
        try { startActivity(settings); }
        catch (ActivityNotFoundException missing) {
            Toast.makeText(this, "Open Android Settings, Apps, Family Command Center, Notifications", Toast.LENGTH_LONG).show();
        }
    }

    private void deliverNotificationState(String state) {
        String current = web == null ? null : web.getUrl();
        String saved = ServerAddress.normalize(prefs.getString(SERVER, ""));
        String currentOrigin = null;
        try {
            Uri uri = Uri.parse(current == null ? "" : current);
            currentOrigin = ServerAddress.normalize(uri.getScheme() + "://" + uri.getAuthority());
        } catch (RuntimeException invalid) { /* Not a household document. */ }
        boolean householdPage = saved != null && saved.equals(currentOrigin);
        boolean setupPage = "file:///android_asset/setup.html".equals(current);
        if (web == null || !(householdPage || setupPage)) return;
        web.evaluateJavascript(
                "window.fccNotifyPermission&&window.fccNotifyPermission(" + JSONObject.quote(state) + ");"
                + "window.dispatchEvent(new Event('fcc:notification-permission'))", null);
    }

    private boolean postNotification(String title, String body) {
        if (!"granted".equals(notificationState())) return false;
        try {
        ensureChannel();
        Intent open = new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
        PendingIntent pending = PendingIntent.getActivity(this, 0, open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
        String text = body == null ? "" : body;
        builder.setSmallIcon(getApplicationInfo().icon)
                .setContentTitle(title == null || title.isEmpty() ? "Family Command Center" : title)
                .setContentText(text)
                .setStyle(new Notification.BigTextStyle().bigText(text))
                .setAutoCancel(true)
                .setContentIntent(pending);
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (manager == null) return false;
        manager.notify((int) (System.currentTimeMillis() & 0x7fffffff), builder.build());
        return true;
        } catch (RuntimeException denied) {
            Log.w("FCC", "Android did not accept the notification", denied);
            return false;
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        if (requestCode == NOTIFY_PERMISSION) {
            notificationPromptOpen = false;
            if (results.length > 0) prefs.edit().putBoolean(NOTIFY_ASKED, true).apply();
            deliverNotificationState(notificationState());
            return;
        }
        super.onRequestPermissionsResult(requestCode, permissions, results);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (web != null && prefs != null && !notificationPromptOpen) deliverNotificationState(notificationState());
        // Leaving the app stops the search. Coming back to the setup screen
        // searches again instead of showing a stale list until the user retaps.
        if (web != null && "file:///android_asset/setup.html".equals(web.getUrl()) && discovery == null) startDiscovery();
    }

    @Override
    protected void onStop() {
        stopDiscovery();
        super.onStop();
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == QR_SCANNER) {
            if (resultCode == RESULT_OK && data != null) {
                ConnectionLink link = ConnectionLink.parse(data.getStringExtra(QrScannerActivity.RESULT_LINK));
                if (link != null) handleConnection(link);
                else Toast.makeText(this, "That QR is not a supported FCC link.", Toast.LENGTH_LONG).show();
            }
            return;
        }
        if (requestCode != FILE_CHOOSER) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        if (uploads == null) return;
        Uri[] result = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                int count = data.getClipData().getItemCount();
                result = new Uri[count];
                for (int index = 0; index < count; index += 1) {
                    result[index] = data.getClipData().getItemAt(index).getUri();
                }
            } else if (data.getData() != null) {
                result = new Uri[] { data.getData() };
            }
        }
        uploads.onReceiveValue(result);
        uploads = null;
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) {
            web.goBack();
            return;
        }
        if (setupMode) {
            super.onBackPressed();
            return;
        }
        moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        stopDiscovery();
        if (web != null) {
            web.removeJavascriptInterface("FCCAndroid");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
