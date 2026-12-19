# Samsung Tizen TV app

Family Command Center on the television is not a mirror of the phone screen: it
is a ten-foot, Big Picture-style layout with large type, a clear focus ring,
directional navigation and a privacy-first dashboard. TV sessions are
**view-only by default**: the server blocks household mutations so the shared
screen cannot become an administration console. An administrator can set each
screen to **Display only**, **Interactive remote** or **Interactive touch**. The
two interactive modes allow only ticking the signed-in person's chores, checking
groceries and, for a parent, approving a waiting chore; each action still needs
the profile's permission. Every other write stays locked. The mode is bound to
the screen when the TV session is created by pairing or sign-in. A later request
header cannot move an existing session to another screen's mode, and a TV
session cannot change its own mode or PIN method. A TV with nobody signed in
stays passive. It is a normal app — you open it from the TV's Apps screen and
close it with Back. Nothing runs while it is closed.

This guide covers the Samsung Tizen app. Google TV/Android TV and Roku have
separate native clients; see [`ROKU_AND_GOOGLE_TV.md`](ROKU_AND_GOOGLE_TV.md).

Target hardware: **Samsung UHD8000F** (Tizen 8.0 class, 2025 model). The package
targets `tv-samsung` profile and `required_version="6.0"`, so 2019-and-later
Samsung TVs are supported. Older 2015–2018 sets use a different key handling and
may need their own testing.

## What the package contains

`tizen/` is a small, remote-friendly shell, not the whole app:

- `index.html`, `shell.js`, `shell.css` — connect screen: finds the household
  server, retries when it is unreachable, and lets you type its address once.
- `config.xml` — the Tizen widget manifest (`tv-samsung` profile, internet
  privilege, `access origin="*"` so the LAN server is reachable).
- `config.js` — generated at build time with your server address, so the TV
  normally needs no typing at all.

Once the server answers `/api/health`, the shell opens
`http://<server>:8123/?tv=1`, which is the same web app in TV mode: bigger type,
spatial remote navigation, and a finances panel that stays hidden until a parent
unlocks it with their PIN.

## Connecting a new TV

1. Open FCC on the TV. If its server address is not preset or saved, enter the
   household server address once. Shared HTTPS uses its HTTPS hostname.
2. The TV shows a QR code. Scan it with a phone already signed in to FCC as a
   parent or administrator. Tap **Approve TV**. No pairing code is entered.
3. The TV connects and opens the household dashboard automatically. Its server
   address and TV session are reused on subsequent launches.

If the phone is signed in through the Android app instead of its browser, select
**Open in FCC app** on the approval page. The app only opens approval links for
its currently configured server and uses its existing sign-in cookies. A newly
installed phone app must first be signed in through the normal household access
flow. A separate browser's session cannot silently authenticate the native app.

QR codes expire after ten minutes. Choose **Show a new QR code** if needed. The
six-digit reference printed on both screens helps identify the TV; it is never
an entry field. Only a parent or administrator on a non-TV session can approve.
The QR carries an approval capability distinct from the TV's private polling
and redemption credential. It does not carry a password or household session.
Approval requires an explicit tap. Expired or used requests cannot be redeemed.

Settings → Devices lists connected TVs and can sign them out or delete them.
Deleting a TV ends its session and removes its screen settings, but keeps the
household's albums and photos. Settings → Family Frame → TV screens also has a
**Delete TV** button. TV sessions are view-only with finances locked by default.
Existing household editing and finance-privacy settings remain in force. A
public TV cannot unlock finances with a PIN. Legacy six-digit pairing remains
available for older LAN TV apps.


## Build the package

Current release: **1.0.0**.

```bash
npm run build                                   # the web app the TV loads
npm run tizen:build -- --server http://192.168.1.20:8123
```

Output: `tizen/build/family-command-center.wgt`. Omit `--server` and the TV will
ask for the address on first launch (usable, but typing on a remote is slow —
worth doing once, correctly).

The Tizen package ID must be exactly 10 alphanumeric characters, and the
application ID must start with that package ID followed by a dot. The build
script rejects IDs that break this rule, because Tizen otherwise reports the
unhelpful `Load archive info fail` during installation.

If your server address changes later, rebuild with the new `--server`, or use
"Change server address" in the app.

## Connecting through Shared HTTPS

Use `https://family.example.org`, without port 8123. The loopback Node listener
cannot be reached by a phone or television. The TV's QR approval screen works
at the configured HTTPS address before household admission. A signed-in parent
approves the QR from their phone and the server creates a restricted TV session.
There is no TV invitation-link entry or password entry.

The connection-fix 0.6.2 Tizen candidate presets the owner's requested HTTPS
hostname. Its server address remains saved locally, and Back can return to the
launcher after handoff. Physical Samsung verification remains a release check.


## Signing (required for a retail TV)

A retail Samsung TV only installs packages signed with a **Samsung** certificate
whose distributor certificate includes that TV's DUID. A plain Tizen certificate
is rejected, and there is no way around this — plan for a one-time setup.

1. Install **Tizen Studio** with the Package Manager. Include:
   - `8.0 Tizen` (or the version matching your TV) from the Main SDK,
   - `TV Extensions-<version>` from the Extension SDK,
   - `Samsung Certificate Extension` from the Extension SDK — without it,
     Certificate Manager cannot create Samsung certificates.
2. Open **Tools → Certificate Manager → +**:
   - Type **Samsung**, then **TV**.
   - Sign in with your Samsung account, create an **author certificate**, then a
     **distributor certificate**.
   - Add the TV's DUID (read it with `sdb shell 0 getduid` once connected).
   - Remember the profile name; the examples below use `fcc`.
3. Keep the generated `.p12` files and their passwords **outside this
   repository**. They are credentials.

## Enable developer mode on the TV

1. TV → **Smart Hub → Apps → App Settings** (on some models, press `1 2 3 4 5`
   from the Apps screen).
2. Enter **12345**; the Developer mode dialog opens.
3. Developer mode **On**, then enter **your computer's** LAN IP (not the TV's).
4. OK, then fully restart the TV. With "Samsung Instant On" enabled, unplug it
   for a few seconds instead of just pressing power.

Connect from the computer:

```bash
sdb connect <tv-ip>:26101
sdb devices                 # the TV should appear as "connected"
```

`tizen install-permit -s <device>` (or Device Manager → right-click the TV →
**Permit to install applications**) is required once, or installs fail with an
unhelpful `install failed[118]`.

## Sign and install

```bash
TIZEN=~/tizen-studio/tools/ide/bin/tizen

# Sign a copy: the CLI writes the signed .wgt into the folder given after --
cp -r tizen/build/fcc-tizen /tmp/fcc-widget
"$TIZEN" package -t wgt -s fcc -- /tmp/fcc-widget
"$TIZEN" install -n /tmp/fcc-widget/family-command-center.wgt -t <device>
```

The app then appears in the TV's Apps list (in Developer mode it shows at the end
of the list) and launches like any other app.

`bash scripts/install-tizen.sh` does the last two steps for you once a signed
package exists: it finds the Tizen CLI, checks that the `.wgt` is signed, and
installs it on the connected TV (or `--device <name>`). Pass
`--server http://192.168.1.20:8123` to rebuild with the address preset, or
`--build-only` to produce the unsigned package.

## Updating the TV app

1. Build the new web client and TV package with the new release version:
   `npm run build && npm run tizen:build -- --server http://192.168.1.20:8123`.
2. Sign the new `.wgt` with the **same Samsung author and distributor
   certificate/profile** used for the installed app. The package ID must stay
   the same (`FamCmdCtr1` by default); only the version changes.
3. Install the signed package over the old app with `scripts/install-tizen.sh`
   or `tizen install`. There is no need to uninstall the old TV app first.
4. Open the app. Household data belongs to the server, so the database is
   unaffected; the saved server address and TV session normally stay in place.

If the TV refuses the replacement, close the app and retry. Removing the TV app
is a last resort: it clears the TV's local server address and pairing session,
but never touches the household database on the server.

## Using it with the remote

| Key | Action |
| --- | --- |
| Arrows | Move focus spatially — nearest element in that direction |
| Enter / OK | Select or open, or tick the focused chore or grocery item |
| Back | Close a dialog, otherwise go back one screen; from the dashboard, exit |
| 0–9 | Enter a PIN directly when the screen uses physical number keys |
| Backspace / Delete | Remove the last PIN digit |
| Red (A) | Jump to the dashboard from anywhere |
| Play/Pause | No effect (nothing plays) |

Each television chooses its PIN method in **Settings → Family Frame → TV
screens**: **Physical number keys** hides the on-screen keypad, **On-screen
keypad** uses the arrows and OK, and **Both** accepts either. Physical digits
never move, highlight or animate a keypad key, never show the digit, and never
make a digit-specific sound; the screen shows only a row of masked dots. A
Samsung remote whose number keys are registered through TVInputDevice sends the
digits once, and duplicate native/browser events are swallowed. The chosen
method applies to the household sign-in screen and also controls physical
number keys in the profile picker. The profile picker always keeps the
arrow-key keypad visible, so a remote that sends no number keys cannot block
profile selection.

The selected mode belongs to this TV session. Signing in or pairing stores the
screen key on the server session; a later request header cannot move the session
to another screen's mode. A TV session created before this release has no stored
screen key, so the upgrade signs it out once; pair or sign in again on that TV.
A new session with no key stays display-only. The screen key is a name, not a
secret. It tells the server which saved settings apply, and only a phone or
computer can change those settings. To bind a TV to a different screen setting,
sign out and sign in again on that TV.

Focus is always visible: a bright ring plus scale. No feature requires hover, a
mouse, or scrolling a long way; panels scroll under the focus as it moves. The
header carries a persistent **TV mode** badge. Browser previews also offer an
**Exit TV** button. Tizen stays locked in TV mode and hides exit controls. The
hint bar offers **Kiosk mode**.

## Kiosk wall display

Kiosk mode turns the TV into a selectable household display for a kitchen, hallway
or living room. It is a single full-screen view, not a slideshow of unrelated
pages:

- The calendar panel lists today and the next seven days, with times, titles and
  locations where they fit.
- The chores panel groups today's assignments by person and shows completion and
  approval status.
- Data refreshes every minute, so a phone can add an event or check off a chore
  and the wall display catches up without anyone touching the TV. The layout
  transition never replaces or refetches the page data.
- Pages, their layouts and what each screen opens to are chosen in **Settings →
  Kiosk Studio**. A new household starts with a Home page that shows the
  calendar and chores.

To open it, press **Kiosk mode** in the TV hint bar, or open
`http://<server>:8123/?kiosk=1` directly (this also forces TV mode). The choice is
stored on that device, so a power cycle returns to the kiosk rather than the
dashboard. Leave it with **Exit kiosk** or Back/Escape. Browser previews also
offer **Exit TV**; Exit TV also
clears the saved kiosk preference. The kiosk is display-only until an
administrator chooses **Interactive remote** or **Interactive touch** for that
screen. In either interactive mode, a signed-in profile can tick its own chores
and check groceries from the kiosk; a parent with the approval permission can
also approve another member's waiting chore on the **Chores & rewards** page,
where waiting rows appear above the person cards. All other household writes
stay behind the TV editing lock. Back closes an open dialog before it leaves the
kiosk, and the focus returns to the control that opened the dialog.

## Family Frame

The kiosk has a **Photos** shortcut: one press shows a full-screen slideshow of
a family album, and Back returns to the kiosk. Family Frame is also a module in
Kiosk Studio, so a page can show the album like any other panel, and a page can
be Home for a screen that should open in photos. The TV menu also has **Photos**.

Each TV stores its own album and its own startup behavior, so the kitchen TV can
start in photos while the bedroom TV still starts on the calendar. Only a screen
using Kiosk Studio counts as a TV: a TV app adds itself to **Settings → Family
Frame → TV screens** when it opens Kiosk Studio, and a tablet adds itself only
when locked into Kiosk Studio from **Settings → Kiosk Studio → Use this device as
a kiosk**. The server remembers that tablet lock for the same browser on the
home network, so clearing browser data or opening another address does not
escape Kiosk Studio; a signed-in screen also stays locked if the server address
changes. If both browser data and the network address change, unlock it from
another device. A tablet kept on the dashboard and Settings stays off that list. A
parent ticks **Starts in photos** for the screens that should open there; both
settings are off by default. A screen can also open the photos after a chosen
number of idle minutes, and any remote key returns to the kiosk. The Tizen app
sends a stable key derived from the television's hardware ID, so installing a
widget update reuses the same TV row instead of adding another TV.

The household editing lock stays on. Because photos and input preferences only
change what that one screen shows, the TV offers **Settings → Photos on this TV**
while the lock is on: album, startup behaviour, timing, the screen name, the
interaction mode and the PIN entry method. A phone administrator can change the
same settings for every listed TV in **Settings → Family Frame → TV screens**.
The new mode takes effect when that screen next reloads. **Unlock** on that list
returns a tablet kiosk to the normal dashboard and Settings. **Delete TV** signs
a TV out and removes its settings while keeping the photos. When the household
has no album yet, the TV can also create the first one; photos, upload links and
any further album need a phone or computer.

Photos come from the household's albums. An invited relative can add photos with
a link for one album; the TV picks them up within seconds. The link cannot read
the album, the calendar or anything else. Removed photos stop showing when the TV
reconnects, and the last photo stays visible during a short outage. Full setup,
limits and privacy details: [`FAMILY_FRAME.md`](FAMILY_FRAME.md).

## Profile kiosk: the signed-in TV display

When a person signs in on the TV, the screen runs Kiosk Studio. It uses the same
pages, Home, rotation, layouts, display protection and alerts as the household
kiosk. There is no separate TV screen any more.

- A profile with saved pages in **Settings → Kiosk Studio**
  (`Profile · <name>`) sees those pages.
- A profile with no saved pages sees the household pages plus a **My day** page,
  and My day is Home. Nobody has to save pages first.
- The **Chores & rewards** module shows only that person's chores and points.
- The **Appointments** and **Full calendar** modules show the events that person
  takes part in. An event with no participants stays visible to everyone.
- The **Family overview**, where nobody signs in, opens without a PIN. It is
  read-only and keeps every person's chore card and the whole household calendar.
- **Switch profile**, **Exit kiosk** and Back return to the profile picker, so
  the next person can sign in.

The My day page shows the signed-in person's chores, points, reward goal and
their own events. A manager can let a profile edit its own pages in **Settings →
Kiosk Studio** on a phone or computer; that switch is off for children when their
page set is first made. Page access rules still apply, so a child cannot reach a
finances page.

## Display protection

Display protection is optional, independent of the selected theme, and configured
once for the household from **Settings → Kiosk Studio → Display protection**.

- **Panel rotation:** every 2, 5 or 10 minutes. The default is 5 minutes.
- **Transition:** Slide, Crossfade, or None. The transition only changes opacity
  and transform, and the outgoing layout is hidden before column widths change,
  so it stays cheap on Tizen and other low-power TV browsers.
- **Pixel shifting:** nudges the entire kiosk page — clock, header, logo, panels
  and footer — by one or two pixels on a slow held cycle. It is not restricted to
  the two panels.
- **Scheduled dimming:** a black overlay at 58% opacity during a household-local
  time window. Times can cross midnight.
- **Scheduled screen off:** a black overlay during a time window. This blanks the
  app's display; it does **not** power off the television, and the TV's own sleep
  or energy-saving timer still applies. Any remote key or touch wakes the display
  for two minutes.
- **Interaction pause:** a remote key, pointer press, wheel or touch cancels a
  pending rearrange and pauses further movement for one minute. The clock and
  live data keep updating. A dimmed or blanked screen wakes on the same input.
- **Idle chrome:** when nobody has interacted for a minute, the branding/logo and
  footer fade back so they are not permanently bright. The exit controls remain
  available and visible.

On a device with `prefers-reduced-motion: reduce`, animated panel transitions and
the full-page pixel shift are skipped; layouts change instantly and scheduled
dimming/screen-off remain available. If the household wants a completely static
kiosk, turn display protection off. The kiosk footer states the active interval
and transition so the setting is verifiable at the screen.

Panel movement, pixel shifting and scheduled dimming reduce prolonged
static-image exposure, but they are **not a guarantee against OLED burn-in**.
Use the television's own screen-care, brightness and energy-saving settings as
well, and avoid leaving any high-contrast static image on screen for long periods.

## Readability

The TV stylesheet uses 17–21px for primary body text and 21–29px for labels and
titles, with 14–15px reserved for short supporting labels, rather than the
10–13px used in dense desktop tables. That keeps the important status text
comfortable on a **32-inch** 1080p set at normal viewing distance while still
using a 65-inch screen for more visible events and chores. Calendar month cells
are enlarged too, but the kiosk agenda is the intended view when the TV is
across the room.

**Financial privacy:** on a TV session, bills show that they exist and whether
they are overdue, but amounts and names stay hidden. A parent presses **Unlock
finances**, enters their PIN on the TV, and the details appear for that session.
The server enforces this — the browser never receives the hidden values while
locked. Unlocking money does not unlock editing; that is a separate **TV editing
lock**. Both toggles live under **Settings → Profiles → Family management &
safety** on a phone or computer.

**Look and readability:** by default, every phone and computer keeps its own
theme and colors. Household managers use Settings → Branding & Appearance on a
phone or computer, choose the household look and press **Apply to TVs and
kiosks**. That publishes the complete look (colors, background, readability and
panel opacity) to the server, and it follows every TV and kiosk through normal
sync, including TVs with editing locked. The manager's own phone or computer
keeps its private look. With **Use this device's themes and colors on connected
devices** off, each TV and kiosk keeps the look saved on that screen. Until a
household appearance is first applied, TVs use the default look. Use **Save on
this device only** to set a private look on this phone or computer while TVs and
kiosks keep the household look.

To make every phone, computer, TV and kiosk match, press **Apply to all devices**,
or turn on **Use the household look on all devices**. That publishes the look
and makes every signed-in screen follow it. Turn the switch off to let phones and
computers return to their private looks; TVs and kiosks still follow the
household look.

Settings → Kiosk Studio chooses the kiosk pages. Add, remove and order pages,
pick a layout for each, and choose which page each screen opens to. **Launch
kiosk** shows the saved result. Family Frame is one of the modules you can put on
a page, and the kiosk also keeps its own Photos shortcut. Photos are chosen on a
phone or computer and pre-blurred for the TV.

**Long text entry:** adding a full itinerary item or editing a recipe is much
easier from a phone. With the default editing lock, the TV handles viewing and
navigation; the phone handles every change. If the household opts out, the TV
uses the signed-in profile's normal permissions.

## Troubleshooting

| Symptom | Likely cause |
| --- | --- |
| "Cannot reach the household server" | TV and server on different networks/VLANs, server stopped, or wrong port. Test `http://<server>:8123/api/health` from a phone on the same Wi-Fi. |
| Install fails `[118]` | Missing `install-permit` for that TV, or the distributor certificate does not name the TV's DUID. |
| "Certificate is invalid" at launch | Installed a Tizen-signed package instead of a Samsung-signed one. |
| App opens to a blank screen | The server's web build is missing (`npm run build`) — the shell needs the server to serve the UI. |
| Focus jumps oddly | A panel grew past the viewport; Back returns to the dashboard, Red recentres. Report the screen in the issue list. |
| Kiosk stays black | A scheduled screen-off period is active. Press any remote key or touch the screen; settings live under Settings → Kiosk Studio → Display protection. |
| Kiosk panels no longer move | Display protection is off, the device requests reduced motion, or someone interacted in the last minute. Check the kiosk footer for the active interval. |

## Roku and Google TV

Source clients now exist for Google TV/Android TV and Roku. Google TV has a
dedicated launcher, app identity, server discovery and WebView TV shell; Roku
uses a native SceneGraph client with QR approval, profiles and read-only lists.
Neither new client has been hardware-validated or submitted to a store.
See [build handoff, supported features and limits](ROKU_AND_GOOGLE_TV.md).
Fire TV uses the same TV shell with a Fire OS 5+ minimum and a separate package;
see [`FIRE_OS.md`](FIRE_OS.md). It has not been hardware-validated or submitted
to Amazon.


## 0.6.3 generic setup and sharing

Connection cards in Settings → Devices and Server setup show home-network and
public addresses with shareable QR codes. Generic TV apps retain no preset
household address. Personalized `--server` builds are now isolated in
`tizen/build/household/` with a household-only filename; generic release packaging
rejects a preset address. See [CONNECTIONS.md](CONNECTIONS.md).

Android parents can use FCC’s in-app Scan QR code button on the connection screen to approve the TV without opening a separate camera or browser.

The Tizen shell locks TV mode. Exit TV controls are hidden, and an explicit web
mode URL cannot switch the app to the phone layout. Exit kiosk and remote Back
still return to the TV dashboard. Ordinary browser previews can still exit TV mode.

## Profile chooser and optional display visuals (0.6.6)

A paired TV opens a profile chooser. Children select their avatar for their own
chores, points/reward goal and dates. Adults enter their PIN/password; Family
display retains the existing household dashboard. Blue opens profiles and Back
stays within FCC. Imported calendars are selected per profile by a profile
manager. Personal mode is a scoped, view-only server capability, not a parent
session with hidden menu items.

Weather landscapes and original seasonal effects are optional. See
[TV profiles and visuals](TV_PROFILES_AND_VISUALS.md) for setup, caching,
previews, schedules, accessibility and build handoff, and
[display expansion audit](DISPLAY_EXPANSION_AUDIT.md) for the remaining roadmap.

## Weather on the TV (0.8.0)

The badge on the kiosk and dashboard shows a condition icon, temperature, high
and low, wind and a three-day forecast, scaled up for viewing distance. The sky
behind the panels animates from the live condition — rain, snow, fog, hail or
thunderstorm — and sits under the seasonal scenes so a holiday overlay never
hides the weather.

Weather animation has its own switch and a Subtle/Standard/Enhanced intensity;
Subtle is the safe choice for a low-power panel. Reduced motion, low-power
display mode, the screen-off overlay and low battery stop it exactly as they
stop decorative scenes. It runs independently of the seasonal schedule.

## Seasonal scenes (0.7.1)

Decorative effects are drawn by one canvas layer: sixteen scenes, optional
seasonal scheduling, and one showing per effect at a time so two sleighs (or two
spiders) cannot appear together. The photographic art pack ships inside the
build — nothing is fetched from the network and there is no video. The layer is
`aria-hidden`, never takes remote focus, and pauses for reduced motion, a hidden
document, kiosk screen-off and low-power mode. At 1920×1080 the scenes measured
0.24–0.64 ms per frame. See
[TV profiles and visuals](TV_PROFILES_AND_VISUALS.md) for the controls.

## Remote PIN entry

The TV's own sign-in screen offers **Enter a PIN** beside **Show the QR code**, so
a person can sign in with the remote's number keys when no phone is at hand.
Its digits are only ever shown as masked dots. The profile picker's dialog
accepts the remote's number keys and also keeps the on-screen arrow-key keypad
available, so a remote without usable number keys can still select a profile.
The dialog never focuses a text box, so the TV keyboard stays closed until
**Use the TV keyboard for a password** opens an input for a letter-based
password.

## Leaving the app (0.7.0)

Samsung televisions keep a widget in memory after it leaves the screen until it
is explicitly terminated, so the TV header, kiosk header and profile screens
carry an **Exit** control. Exit asks "Are you sure you want to exit?" and puts
**Stay** first, so a stray OK press on the remote cannot close the display;
Back or Escape dismisses the question. Samsung exposes the Tizen application API only to
packaged documents, and the app itself is served by the household server, so
the packaged launcher closes the application on its behalf: it records that it
handed over to the app (`#app` in its own URL plus a session flag) and exits the
application whenever it is restored, whether from the cache or after a full
reload. The Exit control therefore returns to the launcher, which terminates
the app. Holding the remote's Return/Exit key always terminates it as well.
