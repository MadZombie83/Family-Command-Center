# Combined appliance plan — Carribrary and FCC on one OS

Status: **design and work plan only.** Nothing in this document is built,
installed or tested on hardware. December 11, 2026.

Goal: one OS image (a JEOS — a small Linux with only what the two apps need)
starts **Carribrary** and **Family Command Center (FCC)** together. The household
sets up outside access **once**. Each app keeps its **own DuckDNS name**, as it
does today. App features do not change.

## 1. Scope

In scope:

- One boot image, amd64 first, arm64 second.
- Both apps start at boot and survive a browser or kiosk restart.
- One public HTTPS front door with two names.
- One DuckDNS update job for both names.
- One local, one-time setup for the two public names.
- Persistence and recovery for both apps' data.

Out of scope:

- Any change to FCC or Carribrary application code or household features.
- Single sign-in, a shared account, or one database for both apps.
- A path prefix such as `https://name/family` or `https://name/library`.
- A cloud relay, VPN or tunnel.
- An in-place OS upgrade or a disk installer.
- Changing the existing Windows "Shared HTTPS" flow.

"Functionality does not change" means both apps behave as they do now. Only
packaging, service start-up, the public proxy and DNS update are new.

## 2. What exists today (verified in the two source trees)

| Area | Today | Evidence |
| --- | --- | --- |
| FCC OS image | Debian 13 Live, kiosk browser, FCC only; no Caddy and no Carribrary package | `platform/fcc-os/live/packages.list`, `build-guest.sh` |
| FCC network | Listens on 8123; a public path needs a loopback Caddy with forwarded headers | `docs/CADDY_WITH_OTHER_APPS.md`, `server/auth/request-boundary.ts` |
| FCC shared mode | `sharedHttpsDomain` marks the public origin; requests must arrive from loopback with `X-Forwarded-Proto: https`, `X-Forwarded-Host` and `X-Forwarded-For` | `server/config.ts`, `server/app.ts` |
| FCC hosting another app | FCC can write a Caddyfile with one hostname per app | `server/shared-sites.ts`, `server/services/installation.ts` |
| Carribrary service | Pi `.deb` installs `/opt/home-library/server`, unit `home-library`, user `home-library`, data `/var/lib/home-library`, env `/etc/home-library/home-library.env` | `linux/pi/home-library.service`, `postinst` |
| Carribrary ports | Admin `4173` and public catalog `4174` bind loopback only; phone TLS `7443` binds all interfaces; discovery `7445` | `server/Program.cs` |
| Carribrary public HTTPS | Managed Linux helper downloads Caddy and uses host `8080`/`8443`, then proxies to `127.0.0.1:4174` | `server/PublicConnection.cs` |
| Carribrary Shared HTTPS | Host/join screen is Windows only (`supported = OperatingSystem.IsWindows()`) | `server/PublicConnection.cs` |
| Carribrary public origin | Set by `Library__PublicCatalogOrigin`; mutating browser requests must send that exact `Origin` | `server/Program.cs`, `linux/pi/home-library.env` |
| Carribrary builds | Self-contained `linux-x64` and `linux-arm64` output already exists; shipped as Flatpak (x64) and Pi `.deb` (arm64) | `Build-Carribrary.py`, `linux/build-packages.py` |

Two gaps follow from this table:

1. The Carribrary Shared HTTPS screen cannot host FCC on Linux. It is a Windows
   feature. The combined image must not depend on it.
2. The image has no Carribrary package for amd64. The self-contained
   `release/linux-x64` output exists, but no x64 server package ships today.

## 3. Target architecture

```text
Internet
  |  TCP 80 and 443 only
  v
Caddy (one process, OS-owned)
  |-- https://family.example.duckdns.org  -> 127.0.0.1:8123  FCC
  `-- https://library.example.duckdns.org -> 127.0.0.1:4174  Carribrary public catalog

systemd
  |-- fcc-os-storage      (existing guard, extended)
  |-- fcc-os-server       (FCC, 8123)
  |-- home-library        (Carribrary, admin 4173 loopback, catalog 4174 loopback, phone 7443 LAN)
  |-- fcc-os-caddy        (public entry, after storage guard)
  |-- fcc-os-duckdns      (timer, both names, one account token)
  `-- fcc-os-kiosk        (browser, unchanged)
```

Decisions:

- **One Caddy owned by the OS.** Do not use FCC's Caddy and do not use
  Carribrary's managed helper. Two proxies would compete for ports 80/443 and
  for certificates. FCC OS has no Caddy today, so the image adds a pinned one.
- **Keep both apps on their current ports.** FCC stays on 8123. Carribrary stays
  on 4173/4174/7443/7445. No app configuration changes beyond the public origin.
- **Two names, one setup.** Each name points at the same public address. Caddy
  obtains one certificate per name.
- **DuckDNS is only DNS.** Caddy still uses the normal HTTP or TLS challenge.
  No DNS-01 module and no token in Caddy.

### Caddyfile contract

```caddyfile
{
	email you@example.com
	admin off
}

family.example.duckdns.org {
	reverse_proxy 127.0.0.1:8123 {
		header_up X-Carribrary-Shared-Https 1
	}
}

library.example.duckdns.org {
	reverse_proxy 127.0.0.1:4174
}
```

Why each part is needed:

- Caddy sets `X-Forwarded-Proto`, `X-Forwarded-Host` and `X-Forwarded-For`, and
  keeps the original `Host`. FCC's boundary requires exactly those headers and
  a loopback peer.
- The FCC site adds the shared marker. FCC accepts the public request with or
  without it, but if the header is present it must be `1` and the host must
  match `sharedHttpsDomain`. Sending it states the intended contract and keeps
  parity with Carribrary's own route.
- The Carribrary site proxies only the public catalog port. Never proxy `4173`
  (administrator), and never forward `7443` or `7445` from the router.

Names ending in `.duckdns.org` are required by this plan because the household
asked for DuckDNS. Caddy itself would accept any public name.

## 4. One-time outside setup

The household enters four things once:

| Field | Rule |
| --- | --- |
| FCC public name | `family.<sub>.duckdns.org` |
| Library public name | `library.<sub>.duckdns.org` |
| Email for ACME | Valid address; Caddy uses it for expiry notices |
| DuckDNS token | Private; stored `0600`; one token can update both names |

Steps:

1. Check that the two names are different and valid DuckDNS names.
2. Update both names in one DuckDNS request:
   `https://www.duckdns.org/update?domains=<fcc>,<library>&token=<token>&ip=`.
   If the names belong to two DuckDNS accounts, accept a second token and send
   two requests. Never print the token.
3. Write the Caddyfile and validate it with `caddy validate` before use.
4. Write FCC `config.json` with `sharedHttpsDomain` set to the FCC name, so FCC
   treats the public origin correctly. FCC needs port 8123 for this mode.
5. Write `Library__PublicCatalogOrigin=https://<library name>` in
   `/etc/home-library/home-library.env`.
6. Ensure Carribrary's managed public HTTPS stays off. It is off by default, and
   its Windows-only Shared HTTPS flow is not used.
7. Start or reload Caddy. Obtain both certificates.
8. Show both addresses, then require a test from a phone with Wi-Fi **off**.

Where the setup runs is an open decision:

- **Option A (recommended): a root-owned, loopback-only setup page.** It runs
  once, before the kiosk opens, on `127.0.0.1` with a random one-time token in
  the URL. The kiosk shows it, the household types the four fields, and the
  service exits and closes its port. No app code changes.
- **Option B: a panel in FCC Server Setup.** Better ergonomics, but FCC then
  needs a privileged helper to write `/etc/caddy` and restart units. That is a
  larger security surface and an FCC code change.

Both options need a narrow root helper. Option A keeps both applications
untouched. The helper must validate every field, write files atomically, and
keep the last working Caddyfile when validation fails.

A later local command (`fcc-os-public-setup --change`) may repeat the flow. It
must never run from a public request, and it must show which files change first.

### First-run access to Carribrary on a headless image

Carribrary's administrator port binds loopback. Its normal Pi path assumes a
desktop or an SSH tunnel, and FCC OS has no SSH. The combined image therefore
needs a local way to finish Carribrary's first administrator setup:

- The setup page opens `http://localhost:4173` in the kiosk browser while public
  setup is incomplete.
- The Chromium allowlist includes `http://localhost:4173` only in that setup
  state, then the service writes the normal allowlist and restarts the kiosk.
- `4173` is never proxied and never forwarded.
- After setup, the library is used through its public name, or from the local
  screen with the administrator sign-in.

This is a deployment-only change. It does not change Carribrary's sign-in or
permissions.

## 5. Boot, start order and failure behavior

Order:

1. `fcc-os-storage` checks the persistence volume and writes
   `/run/fcc-os/server-ready`. Extend it to check `/var/lib/home-library` too.
2. `fcc-os-server` and `home-library` start.
3. `fcc-os-caddy` starts only when `/run/fcc-os/server-ready` exists.
4. `fcc-os-shell` and `fcc-os-kiosk` start as today.

Rules:

- If storage is missing, neither app starts and Caddy does not take public
  traffic. The existing refusal screen must also name the library storage.
- If one app is down, its name returns 502 and the other name still works.
- Caddy keeps the last valid Caddyfile. A bad edit must never remove a working
  route.
- If DNS or the network is down, both apps still work on the home network.
- Caddy must not start before storage is ready, or a temporary boot could
  publish a fresh household.

## 6. Data, persistence and backup

Add these paths to `platform/fcc-os/live/persistence.conf`:

```text
/var/lib/home-library
/var/lib/home-library-libraries
/etc/home-library
/var/lib/caddy
/etc/caddy
```

Notes:

- `/var/lib/home-library` holds the library database, keys and settings.
  `/var/lib/home-library-libraries` holds additional libraries.
- `/etc/home-library` holds the service environment, including the public
  origin. Losing it breaks public links but not the catalog.
- `/var/lib/caddy` holds certificates and Caddy's saved state. Losing it forces
  new certificates; it does not lose household data.
- Keep `/etc/caddy/Caddyfile` in persistence so a reboot does not lose the two
  names. The setup state file belongs in `/var/lib/fcc-os`.

Backups stay separate:

- FCC keeps its own backup command and export.
- Carribrary keeps its complete portable backup.
- Phase 1 does **not** offer one combined archive. A combined backup must find a
  consistent point across two live SQLite files and two key sets; that is a
  separate design. Say so plainly in the image notes.

Never copy live SQLite, WAL or SHM files from an appliance.

## 7. Packaging and build changes

| Item | Change | Owner |
| --- | --- | --- |
| Carribrary amd64 | Add a self-contained `linux-x64` server tarball (or `.deb`) built from the existing `release/linux-x64` output. No app code change. | Carribrary |
| Carribrary arm64 | Reuse the existing Pi `.deb` payload. | Carribrary |
| FCC | Reuse the existing amd64 `.deb` and arm64 archive. | FCC |
| Caddy | Pin the official static build. Carribrary already pins `2.11.7`; use the same version and verify its SHA-256 for `amd64` and `arm64`. | FCC OS |
| Runtime libraries | Carribrary's `.deb` requires `libicu`, `libssl3`, `libgcc-s1`, `libstdc++6` and `zlib1g`. Add them to the image package list. `pkexec` and `xdg-utils` are desktop helpers; do not add them for the server. | FCC OS |
| Build input | `build-live.sh` currently takes one FCC payload. Add a Carribrary payload and a component manifest, and verify both versions. | FCC OS |
| Image staging | Extracting a `.deb` does not run `postinst`. Create the `home-library` user, directories, unit and env file in `prepare.mjs`. | FCC OS |
| Version stamp | `platform.json` should name both app versions and the Caddy version. | FCC OS |

Estimated size: the Carribrary server is about 38 MB compressed as a package;
the Caddy binary is about 15 MB compressed. Expect roughly 60–100 MB more image
size. This is an estimate, not a measurement.

Licence and distribution: Carribrary is **source-available proprietary**
software. Its licence does not grant redistribution to other parties. The
Carribrary owner granted permission on **December 11, 2026** for the combined
image to include Carribrary. Keep that written permission with each release,
and keep the Carribrary licence text in the image. The permission covers this
combined appliance only; it does not change the source licence for any other
use. Add Caddy and Carribrary entries to `THIRD_PARTY_NOTICES.md`; a notice is
not a licence grant.

## 8. Security and network rules

- Router forwards only TCP 80 and TCP 443 to the appliance.
- Never forward 8123, 4173, 4174, 8080, 8443, 7443 or 7445.
- nftables input policy stays `drop`. Add only:
  - TCP 80 and 443 for Caddy,
  - TCP 8123 for home-network FCC clients,
  - TCP 7443 and UDP 7445 for the optional Carribrary Android librarian on the
    home network.
- Keep Carribrary's public route allowlist. Do not proxy administrator paths.
- Run Caddy as a dedicated user with only `CAP_NET_BIND_SERVICE`.
- Keep the DuckDNS token `0600` and out of logs, process arguments and the kiosk.
- Keep the kiosk browser's certificate checks. Do not add a bypass.
- Do not add SSH, a shared root password or a public setup endpoint.

## 9. Failure and recovery cases

| Case | Expected result |
| --- | --- |
| DuckDNS token wrong | Names keep their last address. Setup shows the DuckDNS `KO` answer. No app data changes. |
| Port 80 blocked | Caddy can still use the TLS challenge on 443. If both are blocked, public access fails; LAN still works. |
| Caddyfile invalid | Validation fails, the last working file stays, and the setup reports the exact error. |
| FCC down | Library name works; FCC name returns 502. |
| Library down | FCC name works; library name returns 502. |
| Persistence missing | Neither app starts; Caddy takes no public traffic; the screen names both stores. |
| Power loss | SQLite WAL on ext4 recovers each app independently. Test both. |
| App upgrade | Replace the image and keep persistence. Make both app backups first. |
| User turns on Carribrary managed HTTPS | Ports 8080/8443 conflict with the design. The image must detect it and show a clear error instead of starting a second proxy. |

## 10. Work plan

### Phase A — prerequisites (no image work)

1. Carribrary produces a self-contained `linux-x64` server package or tarball
   from the existing publish output, with a checksum. No app change.
2. Record the owner's distribution permission (granted December 11, 2026) in the
   release record, and keep the Carribrary licence text in the image.
3. Pin the Caddy version and record both architecture hashes.

Acceptance: both payloads install on a clean Debian 13 test host, and both
services start by hand.

### Phase B — image plumbing

1. Extend `platform/fcc-os/live/packages.list` with the Caddy runtime
   libraries.
2. Extend `build-guest.sh` and `build-live.sh` to accept the second payload,
   verify it and copy both into the image.
3. Add units: `home-library.service`, `fcc-os-caddy.service`,
   `fcc-os-duckdns.service` and `.timer`.
4. Add the `home-library` user, data directories and tmpfiles entries in
   `prepare.mjs`. Do not rely on the `.deb` maintainer scripts.
5. Extend the nftables rules and the storage guard.
6. Add the five persistence paths.

Acceptance: an image boots in a VM, both services are active, FCC health answers
on 8123, and the Carribrary welcome page answers on `127.0.0.1:4174`.

### Phase C — one-time public setup

1. Implement the root helper: validation, DuckDNS update, Caddyfile write and
   validate, FCC config write, Carribrary env write, reload, status output.
2. Add the loopback setup page and its one-time token.
3. Add the setup-state allowlist switch for `localhost:4173`, then restore the
   normal kiosk policy.
4. Add a rerun command that requires local console access.
5. Unit-test the renderer and validation with fixtures; no network in tests.

Acceptance: a VM with two test names gets two certificates; FCC's public origin
works; Carribrary's public origin works; `4173` is unreachable from another
machine; a bad token, a duplicate name and an invalid name are refused with a
clear message.

### Phase D — verification

1. `sh platform/fcc-os/tests/check.sh` passes.
2. Boot the image under BIOS and UEFI in a VM.
3. Test both names from a phone with Wi-Fi off.
4. Test a reboot with persistence: both databases are unchanged.
5. Test missing persistence: neither app nor a public route starts.
6. Test one app down, then the other.
7. Test a power cut during a write on each app.
8. Test the existing FCC and Carribrary test suites; no source change means
   they must pass unchanged.
9. Record every result. A build is not a boot test.

### Phase E — documentation

1. Write the household guide: one-time setup, the two addresses, how to change
   a name, how to back up each app, and what to do when one name fails.
2. Link it from `platform/fcc-os/README.md` and the Caddy guide.
3. Update `THIRD_PARTY_NOTICES.md`.

## 11. Risks and open questions

| Risk | Effect | Mitigation |
| --- | --- | --- |
| Permission record is lost | A later release cannot show why it may include Carribrary | Keep the owner's December 11, 2026 permission with the release checksums and licence files |
| No amd64 Carribrary package yet | Blocks the amd64 image | Phase A produces one from existing output |
| Memory use of Node + .NET + Chromium + Caddy | Small boxes may swap or fail | Measure on 2 GB and 4 GB; state a minimum |
| NAT loopback is absent on some routers | A home device cannot open the public library name from inside | Test; document the public name as the outside address; consider local name resolution later |
| Carribrary managed HTTPS can be turned on | Port conflict with the OS Caddy | Detect the saved setting at boot and refuse with a clear message |
| No in-place OS upgrade | Household must write a new image | Persistence keeps data; document backups and the update steps |
| Two backups, no combined archive | Restore is two procedures | State it; design a combined archive later if needed |
| Caddy challenge needs inbound 80/443 | Some providers block it | Same limit as today; no tunnel in this phase |

Open questions for the owner:

1. Which app should own the public entry if the OS Caddy is rejected? On Linux
   neither app can host the other through its own UI today.
2. Should the image ship one combined setup page, or add the panel to FCC?
3. Is a Carribrary administrator login on the kiosk acceptable, or should the
   first-run use a temporary local port exposed only during setup?
4. Which minimum hardware should the plan target: 2 GB or 4 GB?

## 12. What does not change

- FCC's routes, permissions, household model and UI.
- Carribrary's library model, permissions, backups and administrator flow.
- The existing reader link between the two apps.
- The existing Windows Shared HTTPS instructions.
- Each app's own sign-in. The public proxy adds no identity and sees no
  session.
