package com.familycommandcenter.app;

import java.net.URI;
import java.net.URLDecoder;

/** Parses only FCC connection, invitation and approval links. Never persists secrets. */
public final class ConnectionLink {
    public final String server;
    public final String kind;
    public final String token;
    private ConnectionLink(String server, String kind, String token) { this.server = server; this.kind = kind; this.token = token; }

    public String startUrl() {
        if ("invite".equals(kind)) return server + "/household-invite#" + token;
        if ("approve-device".equals(kind)) return server + "/device-approve#" + token;
        return server + "/?source=android";
    }

    /** Approval stays on the phone's trusted origin, even if the TV uses another address. */
    public String approvalUrlFor(String savedServer) {
        String origin = ServerAddress.normalize(savedServer);
        return kind.equals("approve-device") && origin != null ? origin + "/device-approve#" + token : null;
    }

    public static ConnectionLink parse(String raw) {
        if (raw == null || raw.length() > 4096) return null;
        try {
            URI uri = new URI(raw.trim());
            String kind, server;
            if ("fcc".equalsIgnoreCase(uri.getScheme())) {
                kind = uri.getHost();
                if (!"connect".equals(kind) && !"invite".equals(kind) && !"approve-device".equals(kind)) return null;
                if (uri.getRawUserInfo() != null || uri.getPort() != -1 || !(uri.getRawPath() == null || uri.getRawPath().isEmpty())) return null;
                String query = uri.getRawQuery();
                if (query == null || !query.startsWith("server=") || query.contains("&")) return null;
                server = ServerAddress.normalize(URLDecoder.decode(query.substring(7), "UTF-8"));
            } else {
                if (uri.getRawAuthority() == null || uri.getRawQuery() != null) return null;
                server = ServerAddress.normalize(uri.getScheme() + "://" + uri.getRawAuthority());
                String path = uri.getRawPath();
                if (path == null || path.isEmpty() || path.equals("/") || path.equals("/connect")) kind = "connect";
                else if (path.equals("/household-invite")) kind = "invite";
                else if (path.equals("/device-approve")) kind = "approve-device";
                else return null;
            }
            if (server == null) return null;
            String token = uri.getRawFragment();
            if (kind.equals("connect")) { if (token != null) return null; }
            else if (token == null || !token.matches("^[A-Za-z0-9_-]{43}$")) return null;
            return new ConnectionLink(server, kind, token);
        } catch (Exception invalid) { return null; }
    }
}
