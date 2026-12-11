package com.familycommandcenter.app;

import android.content.Context;
import android.net.nsd.NsdManager;
import android.net.nsd.NsdServiceInfo;
import android.net.wifi.WifiManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.URL;
import java.util.ArrayDeque;
import java.util.HashSet;
import java.util.List;
import java.util.Collections;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Bounded, foreground-only DNS-SD browse. Finding a server never signs in or pairs it. */
final class LanServerDiscovery {
    interface Listener {
        void found(String name, String origin);
        void finished(String message);
    }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final NsdManager nsd;
    private final WifiManager wifi;
    private final Listener listener;
    private final ArrayDeque<NsdServiceInfo> pending = new ArrayDeque<>();
    private final HashSet<String> services = new HashSet<>();
    private final HashSet<String> candidates = new HashSet<>();
    private final HashSet<String> results = new HashSet<>();
    private final ExecutorService checks = Executors.newFixedThreadPool(2);
    private WifiManager.MulticastLock multicast;
    private volatile boolean stopped;
    private boolean browsing;
    private boolean resolving;
    private final Runnable deadline = () -> stop("");

    LanServerDiscovery(Context context, Listener listener) {
        nsd = (NsdManager) context.getSystemService(Context.NSD_SERVICE);
        wifi = (WifiManager) context.getApplicationContext().getSystemService(Context.WIFI_SERVICE);
        this.listener = listener;
    }

    void start() {
        if (stopped) return;
        if (nsd == null) { stop("Local search is unavailable. Scan a QR code or paste the server address."); return; }
        try {
            if (wifi != null) {
                multicast = wifi.createMulticastLock("fcc-server-discovery");
                multicast.setReferenceCounted(false);
                multicast.acquire();
            }
            nsd.discoverServices("_fcc._tcp.", NsdManager.PROTOCOL_DNS_SD, browse);
            browsing = true;
            main.postDelayed(deadline, 12000);
        } catch (RuntimeException unavailable) {
            stop("Local search could not start. Check Wi-Fi, or scan a QR code.");
        }
    }

    private final NsdManager.DiscoveryListener browse = new NsdManager.DiscoveryListener() {
        public void onDiscoveryStarted(String type) {}
        public void onDiscoveryStopped(String type) {}
        public void onStartDiscoveryFailed(String type, int code) {
            main.post(() -> stop("Local search is unavailable. Check Wi-Fi, or scan a QR code."));
        }
        public void onStopDiscoveryFailed(String type, int code) {}
        public void onServiceLost(NsdServiceInfo service) {}
        public void onServiceFound(NsdServiceInfo service) {
            main.post(() -> {
                if (stopped || services.size() >= 32 || !"_fcc._tcp".equals(service.getServiceType().replaceAll("\\.$", ""))) return;
                if (services.add(service.getServiceName())) { pending.add(service); resolveNext(); }
            });
        }
    };

    // Older Android versions permit only one active resolveService operation.
    private void resolveNext() {
        if (stopped || resolving || pending.isEmpty()) return;
        resolving = true;
        NsdServiceInfo service = pending.remove();
        try {
            nsd.resolveService(service, new NsdManager.ResolveListener() {
                public void onResolveFailed(NsdServiceInfo ignored, int code) {
                    main.post(() -> { resolving = false; resolveNext(); });
                }
                public void onServiceResolved(NsdServiceInfo resolved) {
                    main.post(() -> {
                        resolving = false;
                        if (stopped) return;
                        List<InetAddress> addresses = Build.VERSION.SDK_INT >= 34
                            ? resolved.getHostAddresses() : Collections.singletonList(resolved.getHost());
                        for (InetAddress address : addresses) {
                            String origin = localOrigin(address, resolved.getPort());
                            if (origin != null && candidates.size() < 64 && candidates.add(origin)) {
                                checks.execute(() -> {
                                    if (!stopped && isFcc(origin)) main.post(() -> {
                                        if (!stopped && results.add(origin)) listener.found(resolved.getServiceName(), origin);
                                    });
                                });
                            }
                        }
                        resolveNext();
                    });
                }
            });
        } catch (RuntimeException unavailable) {
            resolving = false;
            resolveNext();
        }
    }

    static String localOrigin(InetAddress address, int port) {
        if (address == null || address.isLoopbackAddress() || address.isAnyLocalAddress() || address.isMulticastAddress()
                || port < 1 || port > 65535) return null;
        byte[] bytes = address.getAddress();
        boolean ula = bytes.length == 16 && (bytes[0] & 0xfe) == 0xfc;
        // Link-local IPv6 needs an interface scope which URL/Android support varies on.
        if (!(address.isSiteLocalAddress() || ula || bytes.length == 4 && address.isLinkLocalAddress())) return null;
        String host = address.getHostAddress();
        return "http://" + (bytes.length == 16 ? "[" + host + "]" : host) + ":" + port;
    }

    private boolean isFcc(String origin) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(origin + "/api/health").openConnection();
            connection.setConnectTimeout(1800);
            connection.setReadTimeout(1800);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            if (connection.getResponseCode() != 200) return false;
            try (InputStream stream = connection.getInputStream(); ByteArrayOutputStream body = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[512]; int count;
                while ((count = stream.read(buffer)) != -1) {
                    body.write(buffer, 0, count);
                    if (body.size() > 4096 || stopped) return false;
                }
                JSONObject health = new JSONObject(body.toString("UTF-8"));
                return health.optBoolean("ok", false) && !health.optString("version", "").isEmpty();
            }
        } catch (Exception unavailable) { return false; }
        finally { if (connection != null) connection.disconnect(); }
    }

    void stop(String message) {
        if (stopped) return;
        stopped = true;
        main.removeCallbacks(deadline);
        if (browsing) {
            try { nsd.stopServiceDiscovery(browse); } catch (RuntimeException ignored) {}
            browsing = false;
        }
        if (multicast != null && multicast.isHeld()) multicast.release();
        checks.shutdownNow();
        pending.clear();
        listener.finished(message);
    }
}
