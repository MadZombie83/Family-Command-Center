package com.familycommandcenter.app;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.view.KeyEvent;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.SslErrorHandler;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.TextView;
import java.net.HttpURLConnection;
import java.net.URL;
import org.json.JSONObject;

/** Dedicated TV application ID/cookie store; never inherits a phone's parent session. */
public final class GoogleTvActivity extends Activity {
    private static final String SETUP = "file:///android_asset/tv-setup.html";
    private WebView web;
    private SharedPreferences prefs;
    private LanServerDiscovery discovery;
    private String server = "";
    private String problem = "";
    private volatile int attempt;
    private boolean setup = true;

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN, WindowManager.LayoutParams.FLAG_FULLSCREEN);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        prefs = getSharedPreferences("fcc-google-tv", Context.MODE_PRIVATE);
        try { web = new WebView(this); }
        catch (RuntimeException unavailable) {
            TextView notice = new TextView(this);
            notice.setText("FCC for TV requires a working Android System WebView. Update or enable the TV’s WebView provider, then reopen FCC. Press Back to exit.");
            notice.setTextSize(26); notice.setTextColor(Color.WHITE); notice.setPadding(60,60,60,60);
            setContentView(notice); return;
        }
        web.setBackgroundColor(Color.rgb(19,32,44)); setContentView(web);
        web.getSettings().setJavaScriptEnabled(true);
        web.getSettings().setDomStorageEnabled(true);
        web.getSettings().setAllowContentAccess(false);
        web.getSettings().setAllowFileAccess(false);
        web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        web.getSettings().setAllowFileAccessFromFileURLs(false);
        web.getSettings().setAllowUniversalAccessFromFileURLs(false);
        web.getSettings().setUserAgentString(web.getSettings().getUserAgentString() + " FCCGoogleTV/1");
        web.addJavascriptInterface(new TvBridge(), "FCCGoogleTV");
        // WebResourceError is API 23. Keep that override in a separate class so
        // the Fire OS 5 (API 22) verifier never loads a missing type.
        web.setWebViewClient(Build.VERSION.SDK_INT >= 23 ? new ModernTvClient() : new TvClient());
        String saved = ServerAddress.normalize(prefs.getString("server", ""));
        server = saved == null ? "" : saved;
        showSetup("");
        if (!server.isEmpty()) connect(server);
    }

    private boolean trusted(String url) {
        if (setup && SETUP.equals(url)) return true;
        return ServerAddress.isSameOrigin(url, server);
    }

    /** Callbacks available on every supported Fire OS version. */
    private class TvClient extends WebViewClient {
        @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            return !trusted(request.getUrl().toString());
        }
        // Fire OS 5 (API 22) calls this older callback instead of the
        // WebResourceRequest overload. Keep the same origin check there.
        @SuppressWarnings("deprecation")
        @Override public boolean shouldOverrideUrlLoading(WebView view, String url) {
            return !trusted(url);
        }
        @Override public void onPageFinished(WebView view, String url) {
            if (SETUP.equals(url)) {
                web.evaluateJavascript("window.fccTvSetup && window.fccTvSetup(" + JSONObject.quote(server) + "," + JSONObject.quote(problem) + ")", null);
            } else stopDiscovery();
        }
        // Fire OS 5 (API 22) has no WebResourceRequest error callback. A failed
        // top-level load must return to setup, not a dead-end error page.
        @SuppressWarnings("deprecation")
        @Override public void onReceivedError(WebView view, int errorCode, String description, String failingUrl) {
            if (!setup && failingUrl != null && failingUrl.equals(view.getUrl())) {
                showSetup("Server connection interrupted. Retry, search again or change the address.");
            }
        }
        @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
            handler.cancel(); showSetup("The HTTPS certificate could not be verified. Check the server address and TV date/time.");
        }
    }

    /** API 23+ error details; never loaded on Fire OS 5. */
    private final class ModernTvClient extends TvClient {
        @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame() && !setup) showSetup("Server connection interrupted. Retry, search again or change the address.");
        }
    }

    private void showSetup(String message) {
        attempt++; setup = true; problem = message; stopDiscovery(); web.loadUrl(SETUP);
    }

    private void connect(String raw) {
        final String target = ServerAddress.normalize(raw);
        if (target == null) { showSetup("Use a complete HTTP or HTTPS server address."); return; }
        final int current = ++attempt;
        new Thread(() -> {
            boolean reachable = false; HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(target + "/api/health").openConnection();
                connection.setConnectTimeout(4000); connection.setReadTimeout(4000); connection.setInstanceFollowRedirects(false);
                if (connection.getResponseCode() == 200) {
                    byte[] bytes = new byte[4097]; int used = 0, n;
                    try (java.io.InputStream input = connection.getInputStream()) {
                        long deadline = System.nanoTime() + 8000000000L;
                        while (used < bytes.length && current == attempt && System.nanoTime() < deadline && (n = input.read(bytes,used,bytes.length-used)) > 0) used += n;
                    }
                    reachable = used < bytes.length && new JSONObject(new String(bytes,0,used,"UTF-8")).optBoolean("ok",false);
                }
            } catch (Exception unavailable) { /* show the setup fallback */ }
            finally { if (connection != null) connection.disconnect(); }
            final boolean ok = reachable;
            runOnUiThread(() -> {
                if (current != attempt || isFinishing()) return;
                if (!ok) { showSetup("Cannot reach FCC. Check the address, home network and server. Search or retry below."); return; }
                if (!prefs.edit().putString("server", target).commit()) { showSetup("The address could not be saved. Check TV storage."); return; }
                boolean changed = !server.equals(target); server = target; stopDiscovery();
                Runnable open = () -> { setup = false; web.loadUrl(server + "/tv-connect?tv=1&shell=google-tv"); };
                if (changed) CookieManager.getInstance().removeAllCookies(ignored -> open.run()); else open.run();
            });
        }, "fcc-google-tv-connect").start();
    }

    public final class TvBridge {
        @JavascriptInterface public void connect(String origin) {
            runOnUiThread(() -> { if (SETUP.equals(web.getUrl())) GoogleTvActivity.this.connect(origin); });
        }
        @JavascriptInterface public void findServers() {
            runOnUiThread(() -> {
                if (!SETUP.equals(web.getUrl())) return;
                stopDiscovery();
                discovery = new LanServerDiscovery(GoogleTvActivity.this, new LanServerDiscovery.Listener() {
                    public void found(String name,String origin) { update("{\"name\":"+JSONObject.quote(name)+",\"origin\":"+JSONObject.quote(origin)+"}"); }
                    public void finished(String message) { update("{\"done\":true,\"message\":"+JSONObject.quote(message)+"}"); }
                });
                discovery.start();
            });
        }
        @JavascriptInterface public void exitApp() {
            runOnUiThread(() -> { if (trusted(web.getUrl())) finish(); });
        }
        @JavascriptInterface public void connectionSettings() {
            runOnUiThread(() -> { if (trusted(web.getUrl())) showSetup(""); });
        }
    }
    private void update(String json) {
        if (web != null && SETUP.equals(web.getUrl())) web.evaluateJavascript("window.fccTvDiscovery && window.fccTvDiscovery("+json+")",null);
    }
    private void stopDiscovery() { if (discovery != null) { discovery.stop(""); discovery = null; } }

    @Override public boolean onKeyDown(int code, KeyEvent event) {
        if (code == KeyEvent.KEYCODE_MENU) {
            new AlertDialog.Builder(this).setTitle("Family Command Center").setItems(new String[]{"Switch profile","Change server","Exit app"},(dialog,which)->{
                if (which == 0 && !setup) web.evaluateJavascript("window.dispatchEvent(new Event('fcc:tv-profiles'))",null);
                if (which == 1) showSetup("");
                if (which == 2) finish();
            }).show(); return true;
        }
        return super.onKeyDown(code,event);
    }
    @Override public void onBackPressed() {
        if (setup) { new AlertDialog.Builder(this).setMessage("Exit Family Command Center?").setPositiveButton("Exit",(d,w)->finish()).setNegativeButton("Stay",null).show(); }
        else if (web.getUrl() != null && "/tv-connect".equals(Uri.parse(web.getUrl()).getPath())) {
            new AlertDialog.Builder(this).setTitle("Connect this TV").setItems(new String[]{"Change server", "Exit app", "Stay"},(d,w)->{if(w==0)showSetup("");if(w==1)finish();}).show();
        } else web.evaluateJavascript("!!document.querySelector('[data-tv-screen=\"profiles\"]') && !document.querySelector('.modal-backdrop')", value -> {
            if ("true".equals(value)) new AlertDialog.Builder(this).setMessage("Exit Family Command Center?").setPositiveButton("Exit",(d,w)->finish()).setNegativeButton("Stay",null).show();
            else web.evaluateJavascript("(document.activeElement || document.body).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true}))",null);
        });
    }
    @Override public void onResume() { super.onResume(); if(web!=null){web.onResume(); if(!setup)web.evaluateJavascript("window.dispatchEvent(new Event('fcc:tv-profiles'))",null);} }
    @Override public void onStop() { attempt++; stopDiscovery(); if(web!=null){web.onPause();CookieManager.getInstance().flush();} super.onStop(); }
    @Override public void onDestroy() { stopDiscovery(); if(web!=null){web.removeJavascriptInterface("FCCGoogleTV");web.destroy();web=null;} super.onDestroy(); }
}
