package com.familycommandcenter.app;

import java.net.URI;
import java.util.Locale;

/** A server origin, without credentials, invitation secrets or page paths. */
public final class ServerAddress {
    private ServerAddress() {}

    /** Match a document URL to a configured server, including its scheme and port. */
    public static boolean isSameOrigin(String document, String server) {
        String expected = normalize(server);
        if (expected == null || document == null) return false;
        try {
            URI uri = new URI(document);
            if (uri.getRawUserInfo() != null) return false;
            return expected.equals(normalize(uri.getScheme() + "://" + uri.getRawAuthority()));
        } catch (Exception invalid) { return false; }
    }

    public static String normalize(String raw) {
        if (raw == null || raw.length() > 2048) return null;
        try {
            URI uri = new URI(raw.trim());
            String scheme = uri.getScheme();
            if (scheme == null || !(scheme.equalsIgnoreCase("http") || scheme.equalsIgnoreCase("https"))) return null;
            String host = uri.getHost();
            int port = uri.getPort();
            if (host == null || host.isEmpty() || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null ||
                !(uri.getRawPath() == null || uri.getRawPath().isEmpty() || uri.getRawPath().equals("/")) || port == 0 || port > 65535 || port < -1) return null;
            if (scheme.equalsIgnoreCase("https") && port == 443 || scheme.equalsIgnoreCase("http") && port == 80) port = -1;
            return new URI(scheme.toLowerCase(Locale.ROOT), null, host.toLowerCase(Locale.ROOT), port, null, null, null).toASCIIString();
        } catch (Exception invalid) {
            return null;
        }
    }
}
