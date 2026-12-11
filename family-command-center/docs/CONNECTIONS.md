# Connect devices to FCC

Open Settings → Devices or Settings → Server setup → Connect another device.
Choose **Home Wi-Fi** for a local IP address or **Anywhere** for public HTTPS.
The page shows actual server addresses and a QR for the selected connection.
Localhost is never offered as a phone/TV QR target. The public address and local
IP can both work at the same time, including with Shared HTTPS.

## Phone and tablet

The Android connection screen automatically looks for nearby FCC servers for
12 seconds. Tap a server to connect, or **Search again** to repeat the search.
If several households are on the network, choose by server name and address.
Each result is checked against FCC's health endpoint before it appears; finding
a server does not sign in, accept an invitation or approve a device.

Discovery uses local mDNS/DNS-SD (`_fcc._tcp`, UDP 5353), with no cloud lookup or
IP-range scan. The server must include discovery support and have LAN access
enabled. Android and server must be on the same network with multicast allowed;
guest Wi-Fi, client isolation, VPNs and host firewalls can prevent results.
Windows installations need the private-network discovery firewall rule included
in the updated installer. For existing installations, allow inbound UDP 5353
from the local subnet on the trusted private home network. Keep TCP access to
the configured FCC port allowed too. No router port forwarding is needed for
discovery. Loopback-only servers do not advertise.

The Android scan stops when you leave setup or background the app. It uses the
existing network permission and an install-time Wi-Fi multicast permission;
camera and location permissions are not needed to search at the current Android
target SDK. QR codes and typed public HTTPS addresses remain available, including
when no server is found. A server discovered through HTTP is a local connection;
use the public HTTPS address when away from home.

In the Android app, tap **Scan QR code**. The built-in camera scanner recognizes
server, invitation and TV approval QR codes. A first-time invitation QR can choose
the server and open the invitation in one scan. Confirm the server if prompted,
then accept the invitation and sign in inside FCC. No separate camera app or
browser is needed. Scan is available on setup, sign-in and connection screens.
Camera permission is requested only when scanning is opened. Frames are decoded
on the phone and are not saved or uploaded. A flashlight toggle helps in low light.
Cancel returns to FCC without changing the saved server. A denied camera can be
enabled in Android settings, or the link can be pasted instead.

For a browser/PWA, scan the connection QR with the phone camera and choose
Continue in browser. External Android scans can also use Open in FCC app.
A new or changed native server is shown for confirmation before it is saved.
You can paste an address, connection link or private invitation into Android's
setup field. A local IP needs the same home network; the public HTTPS address
works at home or away. Generic packages contain no household address.

## First run and a server that moved

A new server shows the setup wizard on the server computer and, on the home
network, to any phone or computer that opens its address. Setup from the home
network stays open for the first hour after the server starts and closes for
good once the household exists. Restart the server to reopen that hour; set
`FCC_SETUP_WINDOW_MINUTES=0` to keep setup on the server computer only. Every
LAN setup is written to the server log with the client address.

When the server restarts on another address, the Android app cannot reach the
saved one. It opens the setup screen, shows the address it tried, and starts a
fresh search on its own. Tap the server it finds, then sign in with your PIN or
password: a new address is a new origin, so the app asks for a sign-in there.
Coming back to the setup screen from another app searches again instead of
showing an old list.

## Accept a private invitation in the right place

Create an invitation at the server computer under Settings → Server setup →
Household invitations. Copy/share its link or have the intended Android app use **Scan QR code**.
The invitation opens and is accepted inside FCC. If scanning with an external
camera instead, choose **Open invitation in FCC app** before accepting.
Otherwise, accept in the browser. The invitation is consumed only when Accept
invitation is pressed, so opening the QR does not waste it. The app opens the
invitation in its own WebView so approval and sign-in stay in its own cookie
store. A browser's sign-in does not silently sign in a separate native app.
Invitations still expire after 15 minutes, work once and require the profile's
household password. Private links and QR codes stay out of app preferences.

## TV

Generic TV apps ask for a server address once. Enter an address from the
connection card; no household address is preset. The TV then displays a QR.
In an Android phone already signed in as a parent, choose **Scan QR code**
and scan the TV, then tap **Approve TV**. A signed-in browser can also approve
a TV after scanning with the phone camera.
The Android app can approve a public-HTTPS TV while connected through the same
server's home-network address; approval stays on the phone's saved server.
If needed, use **Open in FCC app** on the phone. The TV automatically opens FCC
with its restricted session. No pairing code, invitation link or password is
entered on the TV. The session and server address are reused on later launches.
Older LAN apps can still use the legacy code field under Settings → Devices.

## Server network controls

Home-network access is enabled by default. On the server computer, use Settings →
Server setup → Home-network access to turn it off or on, then restart FCC.
The setting is independent of public HTTPS and Shared HTTPS. Network cards tell
you when a restart is needed. Public HTTPS routing remains through Caddy on
loopback, with validated forwarding headers. Direct HTTP is accepted only on
trusted LAN/local boundaries; public clients cannot disguise themselves with
forwarding headers. Installation changes remain restricted to local admin use.

The explicit configuration switch is `lanAccess` or `FCC_LAN_ACCESS=1/0`.
`FCC_HOST` sets the bind address and is honoured as written, loopback included;
turning LAN access off keeps the listener on this machine either way.
`FCC_HOST=127.0.0.1` keeps the server on this machine, so leave it unset (or
`0.0.0.0`) when phones and TVs need to reach it. The LAN switch is the other way
to ask for localhost-only access. Explicitly disabled LAN access is preserved by
installation-setting saves. If the LAN address still cannot be
reached, check home Wi-Fi/guest-network isolation and allow FCC through Windows
Firewall on private networks. The app cannot inspect or change a remote PC's
firewall from a phone.

## Generic versus household-only builds

Default Android and Tizen packages contain no household address. Running the
Tizen builder with `--server` creates a clearly labeled household-only widget
under `tizen/build/household/`. It leaves the generic widget untouched. The full
release packager checks the actual generic widget and refuses to distribute a
preset address, even when reusing a previous build. Samsung signing and target-TV
certificate requirements still apply separately from server configuration.

## Verification and rollout

API/native parser, real QR-frame decoder and browser checks cover actual LAN listening alongside HTTPS,
forged-header rejection, admin-only network changes, local/public connection QR,
invitation handoff before consumption and phone-approved TV sign-in. Generic
package guards are also tested. Physical Windows firewall, Android camera-to-app
handoff and Samsung installation/remote checks remain rollout checks.
