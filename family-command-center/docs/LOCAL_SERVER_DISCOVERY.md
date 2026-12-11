# Android local server discovery

Implemented December 7, 2026. Package versions were left unchanged; this work
does not build or replace Android, desktop or FCC OS packages.

Android's connection screen starts a 12-second local DNS-SD search and offers
verified servers as selectable buttons. It supports multiple servers, deduplicates
addresses, shows names as plain text, and retains QR/invitation/manual setup.
Selection uses the existing connection and sign-in flow. Browsing stops when
leaving setup or backgrounding the activity, releasing its multicast lock and
health-check workers. No camera or location permission is required for search
with the current target SDK.

The server advertises `_fcc._tcp.local` through Ciao after its HTTP listener
starts, using the actual port. LAN-disabled/loopback listeners do not advertise.
Only machine/port connection hints are published; household accounts, invitation
proofs, passwords and pairing state are not published. Shutdown withdraws the
service. Discovery failures are logged without blocking ordinary HTTP startup.

## Packaging handoff

- Rebuild the Android APK for its native NSD helper, setup screen and multicast
  manifest permission.
- Rebuild whichever household server package is distributed, including the new
  `@homebridge/ciao` production dependency and compiled discovery service.
- FCC OS images can incorporate that updated server payload when Freebuff next
  builds them. No ISO builder or USB file was changed by this work.
- Tizen does not need rebuilding for this Android feature.
- The Windows installer now offers/adds a local-subnet UDP 5353 rule for the
  Private network profile. Existing installations may need that rule separately.

## Validation

- Shared source typecheck passed.
- Full application regression suite: 143 passed, zero failures/skips.
- New UI regression checks automatic search, multiple servers, duplicate results,
  literal rendering of peer-supplied names, retry and explicit server selection.
- Discovery metadata checks cover LAN opt-out, loopback, alternate HTTP ports,
  restricted listener addresses and IPv4-only listeners.
- Android Java sources compile against the installed Android 36 SDK; standalone
  JVM address checks reject public/loopback/multicast/invalid-port candidates and
  accept private LAN IPv4/ULA IPv6 candidates.
- Real DNS-SD wire check passed: a temporary service on port 18873 answered a
  local PTR query with its SRV/A/TXT records and the expected address and port.
  The temporary advertiser was shut down after testing. No household DB was used.

Physical Android discovery through the household router and Windows firewall
remains unverified: the test phone was not reachable over wireless debugging
when the 0.9.3 APK was built. The app itself is rebuilt with the resume search,
the setup-screen address hint and the 0.9.3 package.

Verified on December 10, 2026 with the 0.9.3 server on a home network address:

- `_fcc._tcp` resolved through mDNS with SRV port 8123 and the server's A record.
- The old advertisement was withdrawn on stop; after a restart on port 8124 the
  same service answered with SRV port 8124 and the 8123 address refused.
- The setup wizard opened on the home-network address of an empty server and
  created the household there; the second attempt answered 409.
- A profile was added, the connection panel offered the home-network address,
  and the TV QR flow worked end to end on that address: start, pending, early
  redeem refused, approve, redeem.

Still to test on a real phone: first connection, two servers, no reachable
server, background/resume, QR invitation acceptance and an address change
followed by the automatic search. Guest Wi-Fi/client isolation and blocked
multicast should leave QR/manual setup usable.

See [connection instructions](CONNECTIONS.md),
[Android NSD](https://developer.android.com/reference/android/net/nsd/NsdManager),
[Android network permissions](https://developer.android.com/privacy-and-security/local-network-permission)
and [Ciao](https://github.com/homebridge/ciao).
