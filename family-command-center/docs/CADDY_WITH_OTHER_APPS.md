# Running Family Command Center with another Caddy app

This guide is for a household that already runs another web app behind Caddy
and wants Family Command Center (FCC) on the same server.

## Shared HTTPS setup on Windows

Open **Settings → Server setup → Shared HTTPS** on the computer running both apps. Give each app its own public hostname. Point both names at the same public IP and keep the current HTTPS host’s router forwarding.

### Family Command Center already serves HTTPS

1. In the FCC Shared HTTPS page, select **Host another app**. Enter its name, hostname and local web port, confirm public access, and choose **Add app**.
2. For Carribrary, select **Carribrary** as the app type and click **Open Carribrary setup**. In Carribrary choose **Join an existing HTTPS host**, save its address, and restart the Carribrary service from Windows Services.
3. Back in FCC, click **Find Carribrary** (default public web port 4174). Confirm and choose **Add app**, then **Restart FCC to apply**.
4. Test both public addresses from cellular data.

### Another app already serves HTTPS

1. In FCC choose **Join an existing HTTPS host**. Save its public hostname and restart FCC. The local web port is 8123.
2. Add the FCC address and port in your HTTPS host. For Carribrary, choose **Continue in Carribrary** and use the detected address.
3. Test both sites from cellular data. Carribrary can reuse its DuckDNS token for FCC when the names are in the same account.

Existing shared settings carry forward with an update. Disconnect a public route from the HTTPS host before leaving shared mode on the attached app. Follow the manual steps below for an independently managed Caddy instance.

## Public household invitations

On the server computer, use `http://localhost:8123` and open
**Settings → Server setup → Household invitations**. Create a one-use private
link, test it in a fresh browser, and sign in with a household password.
The link expires after 15 minutes and browser approval lasts 30 days.
Upgraded households offer transition sign-in at `/sign-in` until the
administrator selects **Require invitations**. Existing sessions continue
through their normal expiry.

Both HTTPS hosting directions use this flow. New televisions pair on the home
network. Review [the public access audit](PUBLIC_ACCESS_AUDIT.md) before rollout.

### One OS appliance with both apps

A single FCC OS image that starts Carribrary and FCC together, with one public
HTTPS entry and two DuckDNS names, is a design under review, not a shipped
image. It uses a Caddy owned by the OS instead of either app's Caddy, because
Carribrary's Shared HTTPS host/join screen is Windows only. See
[the combined appliance plan](../platform/fcc-os/docs/COMBINED_APPLIANCE_PLAN.md)
for the proposed Caddyfile, ports, persistence paths and test plan.

## Other existing Caddy deployments

The goal is one public Caddy process serving both apps. Do not run FCC's
included Caddy at the same time as the Caddy that already serves the other app.

## The important distinction

FCC has two different Caddy-related ideas:

- **Use the included Caddy** starts a Caddy process owned by FCC.
- **Use an existing Caddy installation** tells FCC which `caddy` executable to
  launch. FCC still writes and runs its own Caddyfile.

Neither option adds FCC to a Caddy service that is already running for another
app. For a shared server, the other Caddy must be the only public Caddy, and FCC
must be configured as one of its reverse proxies.

## Recommended layout

Use one hostname per app when possible:

| Public address | Proxied to |
| --- | --- |
| `https://home.example.com` | the other app on its local port |
| `https://family.example.com` | FCC on `127.0.0.1:8123` |

This gives each app its own origin for cookies, OAuth callbacks and browser
storage. FCC expects to be served from the root of its origin; do not put it
under a path such as `/family` unless the app is changed to support a base path.

If a separate hostname is not available, see the same-hostname port example
below.

## Step 1: Stop FCC from starting its own Caddy

In FCC:

1. Open **Settings → Server setup**.
2. Turn **Use public HTTPS** off.
3. Save and restart FCC.
4. Confirm that only the existing Caddy is listening on the public ports.

On Windows, check which process owns the ports:

```powershell
Get-NetTCPConnection -LocalPort 80,443 -State Listen |
  Select-Object LocalAddress,LocalPort,OwningProcess
```

On Linux:

```bash
ss -ltnp '( sport = :80 or sport = :443 )'
```

Only one process should own each public port. Do not expose FCC's internal port
`8123` directly to the internet.

## Step 2: Keep FCC reachable by Caddy

If Caddy and FCC are on the same computer, Caddy can proxy to:

```text
127.0.0.1:8123
```

FCC's default port is `8123`. The data folder is:

- Windows: `%LOCALAPPDATA%\Family Command Center\data`
- Debian/AppImage: `~/.local/share/family-command-center`
- Linux server/source checkout: the configured `data/` folder

The public access boundary requires Caddy's upstream socket to arrive from
loopback on the FCC computer. It validates the configured HTTPS host and Caddy's
standard forwarded host, protocol and client address. Keep the public hostname
and forwarding headers intact.

Docker bridge addresses and proxies on a different computer require a separate
explicit proxy trust design before they can use this boundary. Use a same-machine
loopback proxy for this phase. Existing installations using another topology
need a migration review before upgrading.

## Step 3: Add FCC to the existing Caddyfile

A normal Caddyfile with two hostnames looks like this:

```caddyfile
{
    email you@example.com
}

home.example.com {
    reverse_proxy 127.0.0.1:APP_PORT
}

family.example.com {
    reverse_proxy 127.0.0.1:8123
}
```

Replace `APP_PORT` with the other app's local port. If the other app already has
a site block, leave it in place and add only the FCC block.

Validate and reload Caddy:

```bash
caddy validate --config /path/to/Caddyfile
caddy reload --config /path/to/Caddyfile
```

On Windows, use the configured Caddy service or the command that manages the
existing Caddy instance. Do not stop the other app's Caddy just to test FCC.

## Same hostname on a different HTTPS port

If the other app owns `home.duckdns.org` and you cannot add a separate hostname,
give FCC its own HTTPS port:

```caddyfile
home.duckdns.org {
    reverse_proxy 127.0.0.1:APP_PORT
}

home.duckdns.org:8443 {
    reverse_proxy 127.0.0.1:8123
}
```

Then:

- Forward router TCP `8443` to the server's TCP `8443`.
- Open FCC at `https://home.duckdns.org:8443`.
- Use that exact address, including `:8443`, as FCC's public URL and OAuth
  callback origin.

Caddy obtains a certificate for the hostname normally. This does not require a
second Caddy.

## If Caddy is embedded in another app

Some apps bundle and manage Caddy themselves. Home Library is one example: its
Caddy binary and Caddyfile live under its own installation, and its Caddyfile
contains a block like this:

```caddyfile
library.duckdns.org {
    reverse_proxy 127.0.0.1:4174
}
```

In that case, the app's Caddyfile is the shared public entry point. Add FCC as a
second site in that same file:

```caddyfile
library.duckdns.org {
    reverse_proxy 127.0.0.1:4174
}

library.duckdns.org:8443 {
    reverse_proxy 127.0.0.1:8123
}
```

Replace `4174` with the other app's actual port. FCC still listens on `8123`.
Forward TCP `8443` through the router to the server, then open FCC at
`https://library.duckdns.org:8443`.

Do not put the other app's `caddy.exe` into FCC's **Use an existing Caddy
installation** field and turn on FCC's public HTTPS. That starts a second Caddy
using the other app's executable, but with an FCC-generated Caddyfile. It does
not add FCC to the other app's Caddyfile, and it can create a second process
trying to manage the same certificates and ports.

Instead:

1. Leave FCC's **Use public HTTPS** off.
2. Add the FCC block to the other app's Caddyfile.
3. Restart the other app's Caddy, or use its own reload action.
4. Set FCC's public URL to the exact address users open.

If the other app rewrites its Caddyfile during startup or updates, the FCC block
will be lost unless the app has a supported custom-site or extra-domain setting.
Keep the block in that supported location, or use a system-wide Caddy instead.

## DuckDNS and static IP addresses

DuckDNS is only the DNS provider. Caddy still obtains the certificate from
Let's Encrypt or ZeroSSL.

With a static public IP and forwarded TCP `80`/`443`, stock Caddy can use the
normal HTTP challenge. No DuckDNS token is needed in Caddy:

```caddyfile
family.duckdns.org {
    reverse_proxy 127.0.0.1:8123
}
```

The DuckDNS updater in the other app can keep the record current. Caddy does not
need to call DuckDNS.

A DuckDNS token is only required for a DNS-01 challenge, usually when ports
`80`/`443` are unavailable or a wildcard certificate is required. That setup
needs a Caddy build containing `github.com/caddy-dns/duckdns`, plus the token in
Caddy's service environment. The stock FCC Caddy binary does not include that
module.

DuckDNS subdomains such as `family.name.duckdns.org` may resolve to the same IP;
verify with `nslookup family.name.duckdns.org` before using one. If it does not
resolve, use the same hostname with `:8443` as shown above, or use a real domain.

## Public URL and OAuth

For local-only use, Caddy can proxy FCC without changing FCC's public URL.
For Google or Microsoft sign-in, FCC must know the exact address users open,
including a non-standard port.

For a manually managed proxy, configure the public origin in the app's
`data/config.json` and restart the server:

```json
{
  "host": "127.0.0.1",
  "publicUrl": "https://family.example.com",
  "trustProxy": true,
  "allowedOrigins": ["https://family.example.com"]
}
```

Windows path:

```text
%LOCALAPPDATA%\Family Command Center\data\config.json
```

Linux paths are shown above. Keep the rest of the existing config file intact.
Do not put this configuration in `https.env`, which is managed by the HTTPS
panel and can be rewritten.

The Google or Microsoft redirect URI must then be exactly:

```text
https://family.example.com/api/calendar/connections/oauth/google/callback
```

or the equivalent Microsoft path. If the URL includes `:8443`, the callback must
include `:8443` too.

Saving the HTTPS panel in Server Setup can change `host`, `publicUrl` and the
managed Caddy settings. Do not use that panel for the external-Caddy
configuration until FCC has a dedicated external-Caddy mode.

## Verification checklist

1. `curl http://127.0.0.1:8123/api/health` returns a successful response on the
   FCC host.
2. `curl -I https://family.example.com` reaches FCC through Caddy.
3. A fresh browser sees the neutral welcome page at the public root.
4. A fresh browser also sees the welcome page at `https://family.example.com/settings/network`. Test an invitation and password sign-in separately.
5. Only one Caddy process is listening on `80` and `443`.
6. The other app still loads at its own address.
7. Google/Microsoft OAuth, if used, returns to the exact public URL.
8. Port `8123` is not forwarded from the router to the internet.

## Common problems

**502 Bad Gateway** — Caddy cannot reach FCC. Check that FCC is running and that the upstream is `127.0.0.1:8123` on the same computer.

**Certificate error or ACME challenge failure** — more than one process is
competing for `80`/`443`, DNS does not point at the public IP, or another Caddy
owns the challenge. Keep one public Caddy.

**FCC loads but assets are missing** — FCC was put under a path prefix. Serve it
at its own hostname or at the root of its own port.

**Login redirect loop** — the public URL, `trustProxy`, or allowed origin does
not match the address in the browser.

**OAuth redirect mismatch** — the provider has a different scheme, host, port or
path from FCC's public URL.

**The other app stops working after adding FCC** — both are probably trying to
serve the same hostname or port. Give them separate hostnames, or use the
same-hostname different-port example.


## Local-IP access alongside Shared HTTPS

Since 0.6.3, Shared HTTPS does not force Node to listen only on loopback.
`lanAccess` controls trusted home-network HTTP access independently. Caddy still
connects upstream to `127.0.0.1:8123`; its public forwarding headers are validated
only from a loopback socket. Setup and installation changes still require local
administration. The config example's loopback host is a legacy proxy-only
example; use `lanAccess: false` when that isolation is desired. See
[CONNECTIONS.md](CONNECTIONS.md) for QR sharing and local/public address cards.
