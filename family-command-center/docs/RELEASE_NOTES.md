# 1.0.3

Built December 27, 2026. Safety and surfacing fixes for version 1.0.2. Packages are in `release/1.0.3/`; an FCC OS ISO is not part of this build.

- **Secrets stay masked on screen.** Settings → Connections masks the private ICS feed address until **Show address** is tapped. Settings → Server setup masks saved Google/Microsoft client IDs behind **Show saved values**, never fills saved secrets into fields, disables start/stop/restart actions that need the desktop manager while it is disconnected, and keeps credential saving available. Both screens carry a sensitive-screen note.
- **Push private key stays out of backups.** The Web Push VAPID private key now lives in the owner-only file `data/push-vapid.json`, outside SQLite and outside database snapshots. Existing database key rows move into that file on start. New snapshots and JSON exports omit the key; old snapshots still restore and migrate on start. `docs/BACKUP.md` lists what a leaked snapshot exposes and does not expose, including calendar credentials that still need `data/integration.key` or `FCC_SECRET`.
- **Push status is visible.** Device push status, **Turn on closed-app push**, test send and a **Subscribed devices** list are in Settings → Notifications. Each row shows browser and device labels and whether it is this device. Re-login re-registers the existing browser subscription against the new session; logout still deletes it. `GET /api/push/subscriptions` is profile-scoped.
- **Weather alert banner stays one line.** Multi-zone NWS areas are summarized server-side as the first zone plus “+N more”. The Alerts page keeps the full zone list. Long banner text ellipsizes instead of wrapping.
- **My Reading link.** A linked My Reading page has an **Open Carribrary** link to the configured Carribrary address. Carribrary accounts stay separate; there is no SSO.
- **Automatic backups with status.** The server runs scheduled backups from household settings (default: daily, keep 14) while it is running. Settings → Data & backups shows automatic backup controls, retention, last backup time and source, snapshot count and the error text from a failed attempt. Manual download and CLI backup use the same snapshot format. There is still no in-app restore.
- **Verification.** Typecheck and build passed; `npm test` ran 457 tests with 456 pass, 1 skipped and 0 fail. Browser checks passed for closed-app push (including logout, re-login and test push), masked secrets, disabled manager actions, backup status and a multi-zone one-line banner. These 1.0.3 UI changes were checked in desktop Chrome; no new real-phone run was made for this pass. The earlier Samsung Galaxy S26 Plus closed-app push test still applies to the push foundation.
- **Also included.** All 1.0.2 Web Push and 1.0.1 changes are included. The Android app and TV clients still do not receive closed-app push.

# 1.0.2

Built December 27, 2026. Self-hosted browser Web Push for closed apps, with a background server scheduler and no FCC cloud account. Packages are in `release/1.0.2/`; an FCC OS ISO is not part of this build.

- **Closed-app browser push without a cloud account.** FCC generates its own
  VAPID key pair on the household server and stores it in the local SQLite
  database. When notifications are allowed in a browser over HTTPS (or
  localhost), FCC registers that browser with Web Push and now sends a push
  test too. Settings → This device → Notifications shows whether closed-app
  push is on for the browser and explains when HTTPS or browser support is
  missing. Migration 34 adds `push_subscriptions`; each subscription is tied to
  the signed-in session and is deleted on logout, session expiry or a `410 Gone`
  response from the push endpoint. TV sessions and unauthenticated requests
  cannot subscribe.
- **What leaves the house.** The notification text is encrypted for that
  browser and sent to the browser maker's push service (Google, Mozilla or
  Apple). That service sees the device endpoint and when a message is sent, but
  cannot read the alert. There is no FCC cloud account, no subscription and no
  FCC push server. Reminders and official weather alerts follow the same inbox
  permissions and notification prefs as before, including finance privacy.
  The VAPID contact defaults to the project support address so Apple push
  accepts it; set `FCC_PUSH_SUBJECT` or `pushSubject` in the config file to an
  operator `mailto:` address or public `https:` URL.
- **Background scheduler.** `server/services/notification-scheduler.ts` runs a
  one-minute tick while the server is running. It generates due reminders and
  refreshes official NWS alerts with no FCC screen or browser tab open.
- **Quiet hours with urgent exceptions.** Non-urgent reminders are held during
  quiet hours. Emergency messages, official weather alerts and test pushes
  override quiet hours and use high urgency.
- **Browser only, with a real-phone check passed.** The Android app and TV
  clients do not receive closed-app push; they show notifications only while
  FCC is open. Closed-app browser push passed automated tests, a headless
  Chrome service-worker delivery check and a real-phone closed-app test on a
  Samsung Galaxy S26 Plus (SM-S947U) on December 27, 2026, with Chrome closed
  from recents while the Droid server was on 1.0.2. The standing honest limit
  for browser closed-app push is lifted. Keep a weather radio for real
  emergencies.
- **Notices and docs.** `web-push` (MPL-2.0) and its dependency licences are
  recorded in `THIRD_PARTY_NOTICES.md` and the packaged licence texts. Help,
  README, architecture and messaging/alert docs describe the limits and what
  leaves the house.

# 1.0.1

Built December 21, 2026. Private LAN HTTPS, better Family Frame photo uploads, larger Kiosk text, shared budget totals and security hardening. Packages and the FCC OS ISO are in `release/1.0.1/`.

- **Private LAN HTTPS.** Server setup can add an opt-in HTTPS address for the
  home network, separate from public HTTPS. FCC checks the owner-supplied
  full-chain certificate, host name, key and expiry before starting a separate
  Caddy listener on one TCP port. Normal LAN HTTP stays up when the files or
  Caddy are missing or invalid. Administrators can reload a valid replacement
  certificate without restarting FCC, and the card shows the address, QR code,
  expiry and errors. LAN HTTPS uses its own request boundary, secure cookies and
  HSTS; public checks stay public only. Automated tests pass; real phone tests
  remain unverified.
- **Family Frame photo uploads.** The browser prepares a display copy and a
  thumbnail for each photo, shows upload progress and clear retry errors, and
  rejects wrong file types or oversized files before upload. FCC keeps one copy
  of a duplicate photo, removes every stored copy when a photo is deleted, and
  detects duplicates in existing albums. Family Frame advanced settings now set
  the largest single photo and total household photo storage, and those limits
  apply to household and guest upload links. On Android phones and tablets,
  image-only fields open the system Photo Picker for local photos and cloud
  media providers such as Google Photos without storage permission, with
  document and content picker fallbacks; this Android change was not compiled
  or tested on a device in this pass. Migration 33 adds the hashes, display and
  thumbnail files, and storage settings; existing households upgrade in place.
- **Larger text for every screen.** Kiosk Studio text scaling covers 75–200% in
  5% steps, with named presets and an optional heavier weight. Set a default for
  each named display, then override the scale or weight for a slide or a single
  panel. Large text switches long pages to a scrolling layout where needed, and
  the preview updates live.
- **Bills, dashboard and kiosk agree.** One shared spending-versus-plan
  calculation counts each confirmed bill and manual expense once. Bills, the
  dashboard and the kiosk now show the same spent, planned, remaining and
  percentage-used values, including overspend. Locked TV sessions do not
  receive budget totals or finance notifications.
- **Remove scene packs.** Managers can remove any uploaded pack from the
  **Remove pack** button or the **Installed packs** list without first selecting
  it as the draft background. Removing a pack in use returns the household
  background to Countryside — Weather & Time, keeps the saved fit, position,
  tint, blur and transparency, and resets a device look that named the removed
  pack. The original pack stays protected.
- **Clearer screens and controls.** The Next event tile shows **All day** for
  an all-day event and **12:00 AM** for a timed midnight event. The Calendar
  page shows a selected-day agenda under the month grid, and the phone
  navigation keeps five main destinations plus a labelled **More** button.
  Module controls now say **Activate** and **Deactivate**, and bill rows reflow
  on narrow screens.
- **Security and privacy hardening.** Profile managers can change only lower
  roles, cannot grant admin-only permissions or permissions they do not hold,
  and a credential reset ends the profile's old sessions. TV unlock attempts are
  limited across new sign-ins and restarts. TV profiles cannot read Family Frame
  management data or invite tokens, sessions end when browser approval expires,
  and unauthenticated LAN bootstrap returns only sign-in cards. Only the Kiosk
  Studio preview may be framed, and only by the same origin. Outbound redirects
  drop credentials when the origin changes. Downloads, backups and restores use
  private file permissions, and Linux and macOS installs restrict their data
  folder.
- **FCC OS fixes.** The installer isolates bind mounts before cleanup and starts
  the reboot without blocking. The kiosk browser loop survives a browser exit
  and rotates its logs. Without a persistence volume, the startup screen names
  the missing `fcc-persistence` volume and Temporary live mode even when
  systemd bind-mounts the storage paths inside the storage guard.
- **Build.** The 1.0.1 packages are in `release/1.0.1/`: the Linux and Windows
  server archives, Debian package, Windows installer, macOS app, AppImage,
  Flatpak, Raspberry Pi arm64 archive, Android and Google TV APKs, unsigned
  generic Tizen widget and Roku sideload ZIP, with `SHA256SUMS`. The Android apps
  use version code 10001. Amazon Fire APKs remain separate builds with
  `npm run amazon:build`; the Raspberry Pi card image and FCC OS PC image are
  also built separately.
- **FCC OS ISO.** `release/1.0.1/FCC-OS-Live-1.0.1-amd64.iso` (2.5 GB, SHA-256
  `1f1ccc5e98bc9753cea0259e5766aa98bce57977a8692fb1ef762e7d88e3c2e9`) is in
  `release/1.0.1/` with its checksum in `SHA256SUMS`. The rebuilt FCC OS ISO passed
  two UEFI runs in the boot harness, one at a time: a temporary boot (`/api/health`
  reported version 1.0.1 and the kiosk painted its screen) and the
  persistent-entry refusal control (FCC did not start without a persistence
  volume, and the startup screen named the missing `fcc-persistence` volume and
  Temporary live mode). The image is not split into parts for GitHub upload and
  has no final-image license audit yet.

---

# 1.0.0

Built December 17, 2026. Shared household appearance across every screen, cleanup controls, and TV layout fixes.

- **Share the household look with all devices.** Appearance now has a **Use the
  household look on all devices** switch and an **Apply to all devices** action
  beside **Apply to TVs and kiosks** and **Save on this device only**. TVs, kiosks,
  phones and computers can follow the same household look, while a phone or
  computer can still keep a private look.
- **Delete what you no longer need.** Rewards, recipe categories, trip items,
  bills, recorded payments and grocery items now have delete controls. Linked
  packing chores and shopping links are cleared with the item, and deleting a
  reward keeps its request history.
- **Remove a TV screen.** Settings → Family Frame → TV screens and Signed-in
  screens now have **Delete TV**. Removing a screen deletes its settings and ends
  its TV sessions while keeping albums and photos. Non-managers can sign out only
  their own TV session.
- **Readable controls on narrow screens.** Appearance slider labels wrap above
  their controls in narrow settings columns, and the TV appearance preview sits
  below the sliders when the column is too narrow. Three-column TV pages stack,
  the settings panel uses the full width, and TV headers wrap up to 1650px so
  panels, buttons and the brand title do not clip at narrow TV widths.
- **Install FCC OS to a disk.** The FCC OS image now has a real installer.
  Pick **Install FCC OS to a disk - erases the disk** at the boot menu, choose
  the internal disk and type `ERASE`. Household data gets its own partition
  that uses the rest of the disk, not a 4 GB file. Settings → Household storage
  shows its free space and has a **Grow storage** control that grows the
  partition into unused disk space. The live USB stick works as before, and the
  kiosk draws in software so old graphics chips do not flicker.
- **Download the split FCC OS ISO.** The live ISO is split into two parts under
  2 GiB on the
  [1.0.0 release](https://github.com/MadZombie83/Family-Command-Center/releases/tag/v1.0.0):
  `FCC-OS-Live-1.0.0-amd64.iso.part-aa` and
  `FCC-OS-Live-1.0.0-amd64.iso.part-ab`. Download both parts and
  `FCC-OS-Live-1.0.0-amd64.iso.sha256`, then rejoin and check them:
  ```bash
  cat FCC-OS-Live-1.0.0-amd64.iso.part-aa FCC-OS-Live-1.0.0-amd64.iso.part-ab > FCC-OS-Live-1.0.0-amd64.iso
  sha256sum -c FCC-OS-Live-1.0.0-amd64.iso.sha256
  ```
  `FCC-OS-Live-1.0.0-amd64.iso.REJOIN.txt` has macOS and Windows commands. The
  rejoined ISO SHA-256 is
  `3c19574b9cfb6b93249b53de76e0959224f63759acb48ea31db75b798e7121cd`.
- **Build.** The 1.0.0 packages are in `release/1.0.0/`: the Linux and Windows
  server archives, Debian package, Windows installer, macOS app, AppImage,
  Flatpak, Raspberry Pi arm64 archive, Android and Google TV APKs, unsigned
  generic Tizen widget and Roku sideload ZIP, with `SHA256SUMS`. The Android apps
  use version code 10000. Amazon Fire APKs remain separate builds with
  `npm run amazon:build`; the Raspberry Pi card image and FCC OS images are also
  built separately.

---

# 0.9.9

Built December 16, 2026. Choose your modules, guided first-run setup, and clearer screens.

- **Choose the modules your household uses.** Settings → Modules is a tile
  organizer: turn a module on or off, reorder active tiles and keep a separate
  inactive list. Disabled modules leave navigation and Kiosk Studio. Their API
  routes return `module_disabled`; Weather stays reachable for its settings, and
  Rewards keeps its existing toggle response. Their data and permissions stay
  safe, and dependencies move with the module they need. Per-profile and
  per-display visibility remain separate.
- **A simpler first start.** The first visit is now a guided setup wizard with one
  plain question per screen: family name, your name, a password with a live rule and
  show/hide control, an optional 4–8 digit PIN, the detected time zone, optional
  example data and the module organizer. You can review and edit every answer before
  creating the home. Passwords and PINs are never shown on the review screen.
- **Carribrary and Dishweaver marks.** The sidebar and module tiles show the
  Carribrary and Dishweaver logos where those modules appear.
- **Clearer dashboard and calendar screens.** The phone dashboard now fits its
  four stats in a 2×2 grid and keeps actions at the end of the page. Calendar and
  television screens use larger, readable titles and agenda rows, theme-aware event
  accents, and a stacked full-width Family overview calendar with a scrollable
  full-month agenda, including an Earlier this month section. The remote can scroll
  to earlier-month rows. The validation record and open hardware checks are in
  [`VISUAL-REFINEMENT-STATUS.md`](VISUAL-REFINEMENT-STATUS.md); captures keep their
  pre-bump 0.9.8 labels.
- **Kiosk Studio refinements.** A calendar page can use Month, Week or Day view.
  Kitchen meals and an open Cookbook recipe show saved recipe details and offer a
  reviewed ingredient-to-groceries action when permissions allow it. Pages can be
  limited to named displays, and the Page Manager shows each module's access and
  interaction rules. See [`KIOSK_STUDIO.md`](KIOSK_STUDIO.md).

- **Free weather without a mandatory Open-Meteo dependency.** Weather now selects
  the US National Weather Service in the US and MET Norway elsewhere, with an
  NWS-to-MET fallback. The shared server cache follows each provider's minimum
  lifetime, refreshes with a random delay, and marks stale or backup readings.
  Provider terms, the collective MET request limit, attribution and the optional
  Open-Meteo commercial key are in [`WEATHER_PROVIDERS.md`](WEATHER_PROVIDERS.md).
  Diagnostics show the active provider, backup status and last successful
  update. A reserved example-domain contact falls back to the project contact
  because MET Norway refuses those addresses.

- **Amazon Fire tablets and Fire TV.** Two explicit build targets now produce
  Amazon Appstore APKs: the existing tablet app and a Leanback TV app that works
  on Fire OS 5 and later. Store builds accept an owner's release key instead of
  the debug key. The Tablet and TV manifests, store icon assets, signing and
  reviewer-access checklist are in [`FIRE_OS.md`](FIRE_OS.md).

- **The remote can run the wall display.** A TV set to **Interactive remote** or
  **Interactive touch** can tick its own chores and check groceries from Kiosk
  Studio, with the same permissions as the signed-in profile. A parent who can
  approve chores can also approve a waiting chore. Display-only screens keep the
  existing lock, and every other write still needs a phone or computer.
- **The mode belongs to the paired screen.** The interaction mode and PIN method
  are stored on the TV session at pairing or sign-in. A later request header
  cannot move an existing session to another screen's mode. TV sessions from
  before this release are signed out once on upgrade, so pair or sign in again;
  a new session with no stored screen key stays display-only. The QR connection
  page also sends the screen key when it redeems the session. A TV cannot change
  its own mode or PIN method, and a TV with nobody signed in gets no action
  permissions.
- **PIN entry is private and physical.** Samsung number keys are registered with
  TVInputDevice, the on-screen keypad can be hidden, and physical digits never
  move or highlight a keypad key, show the digit, or make a digit-specific
  sound. Duplicate native/browser key events are swallowed; only masked dots
  appear. Each TV can choose physical keys, the on-screen keypad, or both.
- **Each screen chooses its mode.** Administrators set display-only, remote or
  touch interaction and the PIN method per TV in Settings → Family Frame → TV
  screens. Kiosk Back now closes an open dialog first, and action focus is
  restored after a refresh.

- **Build.** The 0.9.9 packages were rebuilt into `release/0.9.9/`: the Linux
  and Windows server archives, Debian package, Windows installer, macOS app,
  AppImage, Flatpak, Raspberry Pi arm64 archive, Android and Google TV APKs,
  unsigned generic Tizen widget and Roku sideload ZIP, with `SHA256SUMS`. The
  Android apps use version code 909. Amazon Fire APKs remain separate builds with
  `npm run amazon:build`; the Raspberry Pi card image and FCC OS images are also
  built separately.

---

# 0.9.8

Built December 11, 2026. The Cookbook page on the wall fills the screen.

- **Recipes are large on a wall.** A recipe that is open on the TV or kiosk
  uses the full page: a 38px title, a 26px ingredients list and method, and two
  columns of text. The list of recipes is larger too, so it reads from across
  the room.
- **The saved photo shows.** If a recipe has a photo, it sits beside the text.
  A recipe without a photo shows no empty frame.
- **The page still waits.** While a recipe is open, the kiosk does not rotate to
  another page. Back returns to the list first; the next Back leaves the kiosk.
- **FCC OS on old graphics.** The FCC OS kiosk now draws in software: the
  desktop session uses the pixman renderer and the browser runs without the
  graphics card. With this change, `FCC-OS-Live-0.9.8-sw-amd64.iso` passed a
  boot on an HP Pavilion p7-1234 (Radeon HD 6530D): clean boot, no flicker,
  responsive system. The image is in `release/0.9.8/`.
- **Build.** Every package is rebuilt for 0.9.8: the Linux and Windows archives,
  the Debian package, the Windows installer, the macOS app, the AppImage, the
  Flatpak, the Raspberry Pi archive and card image, the FCC OS ISO and PC image,
  the Android and Google TV APKs, the Tizen widget and the Roku sideload ZIP.
  The Android apps use version code 908. The phone and TV apps load the page
  from the household server. The Raspberry Pi card image and the other FCC OS
  images were rebuilt but were not boot-tested in this pass.

---

# 0.9.7

Built December 11, 2026. Book covers and the connected library mark on My
Reading.

- **Book covers.** My Reading shows the cover from Carribrary beside each book
  and each shared loan. FCC loads the image through its own server; the browser
  does not contact Carribrary for it.
- **The connected library's mark.** The library's own logo now sits in the
  shelf header beside its name, such as Queen B's Library. If the image cannot
  load, a book symbol holds its place.
- **Your look stays yours.** Apply to TVs and kiosks publishes the household
  look only. A manager's phone or computer keeps its saved look. **Save on this
  device only** changes just that screen, and Cancel puts the saved look back.
- **A librarian can share a reader.** A librarian can open Carribrary's Reading
  tracker, choose a household reader and select Share with FCC; no borrower
  sign-in is needed. The link shares progress only. Carribrary 2.0.66 issues no
  rating, goal, loan or hold grant, so those panels stay empty.
- **The bottom menu shows more.** On a phone, a small chevron at the right edge
  of the bottom menu shows that more pages are off-screen. It hides at the end,
  and a left chevron shows the way back. The 0.9.7 server and desktop builds,
  the Raspberry Pi card image and the FCC OS images carry this change. The
  phone app shows it after the server update.
- **Build.** The desktop installers, the Raspberry Pi card image and the FCC OS
  ISO and PC image are rebuilt for 0.9.7, including the bottom-menu chevron. The
  Android and Google TV APKs, the Tizen widget and the Roku sideload ZIP carry
  version 0.9.7 (Android version code 907); the phone app loads the updated
  server. The images were not boot-tested in this pass.

---

# 0.9.6

Built December 11, 2026. Cookbook categories, the signed-in TV kiosk, lighter
weather animation and boot-checked images.

- **The TV kiosk is the signed-in display.** A person who signs in on the TV now
gets the same Kiosk Studio pages, rotation and layouts as the household kiosk,
with only their own chores and calendar. A profile with no saved pages gets the
household pages plus **My day** as Home. The old fixed personal screen is gone.
The family display keeps the household view.
- **Weather and seasonal animation are lighter.** One ambient frame now paints at
most 1920 × 1080 canvas pixels, even on a 4K television (it was up to 2880 ×
1620). Rain stopped at 780 drops and now stops at 390; snow at 2520 flakes and
now 960; leaves at 360 and now 240. Each snowflake and seasonal sprite is looked
up once per frame instead of once per particle.

- **Cookbook categories.** Every recipe has a category. The Cookbook starts with
  Breakfast, Lunch, Dinner, Dessert, Snack, Side dish, Drink and Miscellaneous.
  A recipe saved with no category goes to **Miscellaneous**, so no recipe is
  left without a group. Recipes that had a blank category move there when the
  household upgrades.
- **Make your own category.** In the recipe editor, choose **Create a new
  category…** in the Category list, type a name of up to 40 characters and save.
  The name is trimmed, repeated spaces are collapsed, and names that differ only
  in capital letters count as one category. The new name stays on the list for
  every recipe and appears in the Cookbook filter. A profile that can edit
  recipes can add one; view-only profiles and TV sessions cannot.
- **Accessibility.** The category chooser keeps its visible label and hint, the
  new-name field has its own label, errors are announced, focus stays in the
  dialog, and a TV remote steps through the list with Left and Right.
- **Images rebuilt; the PC image boot-checked.** The rebuilt
  `FCC-OS-PC-amd64.img` booted a virtual machine in UEFI temporary mode: the
  health address answered and the kiosk painted its screen. Under software
  emulation this boot needs about 12 minutes, so the boot check used a longer
  health budget than the 5-minute default. The rebuilt Raspberry Pi card image
  carries the same application files but was not booted again in this rebuild;
  earlier in this release the card image started its own kernel, mounted its
  root filesystem and started systemd as arm64 with first-boot detection. The
  card does not start FCC until the owner runs `fcc-install`, so the card has no
  health check of its own.
- **Packages.** All installers and both images are rebuilt for 0.9.6. The
  Android APK and the Samsung TV widget carry version code 906.

---

# 0.9.5

Built December 10, 2026. One kiosk settings heading, security pass and fresh
packages.

- **One Kiosk Studio heading.** Settings → Kiosk Studio now holds the pages and,
  below them, display protection: rotation, transition, pixel shift, scheduled
  dimming and scheduled screen off. The separate display-protection page is
  gone. **My kiosk** remains the entry for a profile's own pages.
- **Security pass.** The hardening tests pass (response headers, session
  cookies, closed unauthenticated reads, cross-origin write refusal), and
  `npm audit` reports no vulnerabilities. Calendar feeds and CalDAV requests
  now check every server address they connect to, including each redirect, and
  refuse link-local and cloud-metadata addresses. Home-LAN and localhost
  addresses still work.
- **Packages and images.** All installers are rebuilt for 0.9.5. There are two
  new images: `FCC-OS-PC-amd64.img`, the FCC OS live system for a PC, and
  `family-command-center-0.9.5-raspberry-pi-arm64.img`, a Raspberry Pi OS Lite
  64-bit card image with FCC on it (`fcc-install` after the first boot). The FCC
  OS ISO is rebuilt with the same application version.

---

# 0.13.2

Built December 10, 2026. Custom shopping lists can be deleted.

- **Delete a custom list.** The Lists panel in Groceries shows a trash button
  beside each custom list. It asks first, then deletes the list and its items.
  The household list stays, and at least one list always remains. If the list on
  screen is deleted, the page falls back to the household list.

---

# 0.13.1

Built December 10, 2026. Saves, the settings merge and dead-code cleanup.

- **No more silent page loss.** A Kiosk Studio save carries the revision it
  started from. If another screen saved first, the server refuses it with a
  clear message, the draft stays on screen, and the newer pages are kept.
- **Display protection lives in Kiosk Studio.** Rotation, transition, pixel
  shift, scheduled dimming and scheduled screen off are now in Settings → Kiosk
  Studio, below the pages. The separate settings page is removed.
- **Removed dead kiosk code.** The old `kioskPanels` panel list and the unused
  `forceEnabled` option are gone, so there is one list of pages.

---

# 0.13.0

Built December 10, 2026. Kiosk Studio is now the only kiosk setup.

- **Kiosk Mode is gone.** There is no separate single-page setup and no "enable
  Studio" switch. Kiosk Studio chooses the pages, their layouts and the page
  each screen opens to. A household that used the old kiosk keeps its panels as
  the first Home page.
- **Launch kiosk** shows the saved result on this screen.
- **Display protection** keeps its own settings section (rotation, transition,
  pixel shift, dimming, screen off); it only looks after the screen.
- **Family Frame is a Studio module.** Put it on a page, or make that page Home
  so a screen opens in photos. The kiosk keeps its own **Photos** shortcut, and
  the TV menu keeps Photos.
- Settings → My kiosk no longer depends on an enable switch.

---

# 0.12.0

Built December 10, 2026. A parent can now start Family Frame from the TV itself.

- When the household has no photo album, **Settings → Photos on this TV** shows
  a name field and **Create album**, with the TV editing lock still on. The new
  album is chosen for that screen straight away.
- A locked TV may create only the first album. A second album, photo uploads and
  upload links still need a phone or computer (`403 tv_read_only`).

---

# 0.11.0

Built December 10, 2026. Families can set up **Family Frame** on the TV without
unlocking household administration, and choose which screen opens in photos.

- A TV now says hello to the server when it opens FCC, so **Settings → Family
  Frame → TV screens** lists every screen with its album and a **Starts in
  photos** switch. One TV can start in photos while another still starts on the
  calendar. Screens start as **TV 1**, **TV 2** and can be renamed.
- The TV editing lock no longer blocks photos. A parent can open **Settings →
  Photos on this TV** on the TV, pick the album and turn on startup, with the
  lock still on. Albums, uploads and upload links still need a phone or computer
  (`403 tv_read_only`).
- Per-screen timing moved into the screen list in Advanced mode, so a phone can
  set another TV's idle takeover and seconds per photo.
- New database migration 21 adds a screen name and a last-seen time to
  `frame_tv_settings`. Existing households upgrade in place.

---

# 0.10.0

Built December 10, 2026. **Family Frame** turns an FCC television into a photo
frame: one button on the remote opens a full-screen slideshow of the household's
own album, and Back returns. Photos live on the household server; no extra
hardware is needed.

- A **Family Frame** button in the legacy kiosk and a **Photos** tile in Kiosk
  Studio, plus Photos in the TV menu. Back closes the photos and stays in the
  kiosk. Left/Right change photos.
- Per-TV settings (album, start on photos, idle takeover, seconds per photo) are
  stored per screen and are **off by default**, so two TVs can behave
  differently.
- Family albums with upload from a phone; a relative outside the home can add
  photos through one-album upload link that cannot read anything back. Links can
  be revoked and new guest photos can wait for approval.
- EXIF/IPTC and PNG text metadata, including GPS, is removed before a photo is
  stored. Full details in [`FAMILY_FRAME.md`](FAMILY_FRAME.md).
- New database migration 20 (`frame_albums`, `frame_photos`, `frame_invites`,
  `frame_tv_settings`). Existing households upgrade in place.

Still photos only; no video, and no sharing between households.

---

# 0.9.1

Prepared December 9, 2026. This patch makes every Kiosk Studio and legacy kiosk
panel scroll when its content is taller than its slot. Up/Down on a TV remote
scrolls the focused panel; Left/Right still changes pages. A 720p television now
shows the same 1920 × 1080 16:9 composition as a 1080p television, scaled as one
picture instead of enlarged into a crop. Kiosk requests also use the full list,
so a panel scroll can reach every row.

The Android APK (`versionCode` 901) and the Samsung TV widget are rebuilt at
0.9.1, so the phone and TV packages match the updated server.

---

# 0.9.0

Built December 8, 2026. Every package, installer and the FCC OS image is
versioned **0.9.0**. This build was cut from the current source tree and
contains the 0.8.0 feature set below, the work listed as Unreleased under it,
and the changes made since the last 0.8.x package.

---

# 0.8.0 — Living weather, real icons and app notifications

Verified November 23, 2026. **0.7.1 is the previous release.**

**Unreleased**

- The alert banner, the alert-driven sky and the Alerts page now read one shared
  client feed: one snapshot, one in-flight request and one five-minute poll, so
  a warning cannot appear in one place and not another. A failed poll keeps the
  last official copy rather than clearing it.
- The alert-driven sky: a Severe or Extreme National Weather Service tornado,
  flood or wildfire **warning** draws the matching scene and pauses seasonal
  showings. Watches, advisories, Red Flag warnings and unrelated warnings stay
  text, and the banner and Alerts page remain the official source.
- Decorative showings wait for a minute with no tap, key press, scroll or wheel
  input — the kiosk's inactivity window — before the first one starts.
- The sky is drawn from the owner-supplied cartoon-only v3 pack: sunbeams, a fog
  bank and high wind for routine weather, and whole flood, tornado and wildfire
  illustrations for official warnings. Falling rain, snow, sleet and hail stay
  procedural; the pack's painted precipitation sheets are never composited. The
  drift is continuous and a hazard is fitted whole on both television and phone.

## Family messages and official weather alerts

- **Messages** is a new household section: direct messages, group
  conversations, and parent-written announcements. Every conversation is
  limited to its members on the server — a profile that is not in it gets a 404,
  not an empty thread — and guests are never members. Unread counts and
  confirmations appear in the sidebar badge and on the Messages page.
- **Announcements and emergency messages ask for confirmation.** Parents and
  administrators write announcements; children read and confirm them. An
  emergency message marks the thread red, is limited to adults, and records who
  has confirmed it. Confirmations are stored once per person.
- **Official weather alerts** come from the US National Weather Service. A
  parent saves one or more places (city/ZIP or coordinates); the server resolves
  the NWS forecast zone, polls `alerts/active` for those zones, and keeps the
  last official copy in SQLite. An active alert appears as a banner above every
  page, including a television, and on the new Alerts page with its full text,
  instructions, issuer and expiry.
- **An outage is never an all-clear.** If the feed cannot be reached the saved
  alerts stay visible and are labelled stale; they only end after a successful
  fetch that no longer lists them, or when their own expiry passes. Test
  messages from the weather service are discarded.
- Household messages are never presented as government warnings. The Alerts
  page can only be fed by the weather service, and the two features share the
  existing notification table, so an open device shows a system notification for
  a new message or a Severe/Extreme alert when notifications are allowed.
- New permissions: **Send family messages** (parents, children, administrators)
  and **Manage alert locations** (parents, administrators).
- A television can read messages and alerts but still cannot write: the TV
  read-only lock covers both.

## Weather is part of the dashboard now

- Weather understands ten conditions instead of four: clear, partly cloudy,
  cloudy, fog, drizzle, rain, thunderstorms, hail, snow and sleet. Every WMO
  code Open-Meteo can return maps to one of them, so freezing rain reads as
  sleet and thunder-with-hail reads as hail.
- The text-only weather line is gone. A badge on the dashboard and kiosk shows
  a condition icon, the reading, today's high and low, wind speed and a
  three-day forecast, each day with its own icon. The glyph set is drawn in
  FCC itself (sun, moon, lobed clouds, drops, flakes, bolt, pellets, fog bands),
  so it stays crisp at 18px in a forecast chip and at 64px on a television.
- The sky animates from the live condition: rain falls while it is raining,
  snow drifts while it is snowing, fog banks roll through in mist, hail falls
  fast and sharp, thunderstorms hold a dark cloud deck and flash sheet
  lightning at irregular intervals, and wind above roughly 28 km/h adds gusts
  to any condition. Clear daytime skies get a soft sun haze; nights do not.
- The supplied pack `FCC_Weather_Alert_Sprites_for_Freebuff` is integrated as
  eleven local WebP plates (`web/public/effects/weather`, 1600px, 4.2 MB):
  painted texture for clear, fog, rain, storm, snowstorm, hail, light snow and
  wind, plus flood, tornado and wildfire for alerts. Procedural motion carries
  the condition; the plate carries the art direction.
- The painted storm plate contains a lightning bolt, so it is only faded in for
  the 150 ms of an actual flash. A merely thundery sky never shows a bolt.
- Severity is honest about what exists: in 0.8.0 the flood, tornado and
  wildfire scenes were previewable in settings but not yet triggered by the
  alert feed. The unreleased alert-driven sky now draws one only for a Severe or
  Extreme NWS tornado, flood or wildfire warning.
- Weather ambience is independent of the seasonal calendar, has its own
  switch (`Animate the current weather on the dashboard`) and an intensity of
  Subtle, Standard or Enhanced. It is drawn under the seasonal scenes, and stops
  for reduced motion, low-power mode, a hidden tab, the kiosk screen-off overlay
  and low battery exactly as decorations do.
- Settings previews every condition live on the current device, plus the three
  severe plates.
- Cost at 1920×1080 in the scene harness: rain 0.13, thunder 0.14, hail 0.09,
  snow 0.09, fog 0.01, clear 0.01 ms. Plates are downscaled to a 1280px texture
  once and decoded during idle time.
- The server now requests `wind_speed_10m`, `precipitation` and `is_day`
  alongside temperature and code, and exposes them in `/api/weather`.

## Painted art for the remaining seasonal scenes

- The owner-supplied `FCC_Missing_Seasonal_Effects_Sprites` pack adds eight
  more transparent plates, integrated as local WebP files in
  `web/public/effects`: a Thanksgiving turkey, a harvest cornucopia, a pilgrim
  couple, two Christmas elves with a present, a string of holiday lights, a
  confetti burst, a colony of bats and a flying witch. They are cropped to their
  artwork and downscaled once, so the whole set adds about 1.3 MB to the bundle.
- Motion is built for each scene. The turkey, elves and pilgrims are drawn from
  the art package's own 24-frame loops, so their legs and heads move in the
  drawing itself; the spider, witch and Santa use the same frame player, adding
  their descent, glide and fly-by around it.
- The cornucopia floats above the existing leaf fall, the confetti scene pops
  painted bursts that fade fully in and out, the lights are a painted string with
  a slow additive shimmer instead of drawn bulbs, and the bats are three painted
  colonies drifting at different depths instead of flat silhouettes.
- The flying witch crosses the screen on her broom, taking the showing's own
  length — a slow fifteen-second pass at the default duration — with a slow rise
  and fall. Her hair, cape and the plate's own golden broom bristles move through
  her 24-frame loop. Her bats stay in the earlier scene's plate.
- **Every scene previews regardless of the calendar.** Settings → Display and
  appearance lists a Preview button for all sixteen scenes, not only the ones
  switched on, so a holiday animation can be judged on any date.
- Every plate is loaded once, prefetched during idle time and drawn from the same
  single canvas. Nothing is fetched at runtime and no dependency was added.

## Reindeer that gallop, and a weather preview you can watch

- **The team is no longer one rigid plate.** Santa's nine reindeer are drawn from
  the art package's own 24-frame loop (1250×279 at 8.33 fps): the legs, harness
  and sleigh move in the drawing itself, and the dashboard glides the whole
  framed team right to left across the top of the screen with a slow rise and
  fall.
- The earlier six-band shear was an interim way to suggest a gallop. It is
  superseded by the frames rather than drawn on top of them, so the dashboard no
  longer cuts the Santa painting into parts.
- **Weather can be previewed as an animation.** The weather panel now shows the
  live scene — the same drops, flakes, fog, lightning flashes and gust arcs the
  dashboard draws — over the matching countryside frame, for every condition and
  time of day, plus the flood, tornado and wildfire art. It runs on the current
  device, keeps animating while “Animate the current weather” is switched off,
  and changes nothing that is saved.

## Notifications actually work on Android

- The APK had no notification support at all: Android WebView does not
  implement the Web Notifications API, the manifest declared no
  `POST_NOTIFICATIONS`, and the app created no channel. Pressing Enable
  therefore did nothing on a phone.
- The shell now creates a `household` notification channel, asks for the
  Android 13+ runtime permission and posts through `NotificationManager`. A
  small JavaScript bridge (`notificationPermission`, `requestNotifyPermission`,
  `showNotification`) gives the web app the same three calls it uses in a
  browser, and the granted state is delivered back to the page.
- `web/src/lib/notifications.ts` is the single entry point for browsers and the
  app, and Settings reports the real state (Allowed, Blocked, not supported)
  instead of assuming the browser API exists.
- Household notifications now reach the device: a shell-level hook watches
  `/api/notifications`, and new unread items become system notifications while
  the app is open. The first load only primes existing items so a refresh never
  replays old reminders.
- Enable now proves the whole chain: permission, a server-side test
  notification (administrators), the live stream and the device alert. Without
  administrator rights it falls back to a local test alert.
- Still true, and documented in Help: there is no background push service yet.
  A phone with the app closed receives nothing.

## Documentation and help

- Help gains **Weather and the animated sky** and **Notifications on each
  device** topics; the effects and settings topics point at both.
- README, the TV guide, the TV visuals guide and this file describe the model,
  the art pack, the measurements and the remaining limits.
- `docs/DEVELOPMENT_STATUS.md` is new: an inspected inventory of FCC today and
  the milestone plan for family messaging and official emergency alerts.

# 0.7.1 — Photographic seasonal scenes

Verified November 23, 2026. **0.7.0 remains the previous release.**

## Display scenes

- The decorative layer is a single canvas renderer with sixteen simulated
  scenes instead of DOM nodes on CSS keyframes, so gusts move snow and leaves,
  fireworks drag and fall, silk swings on a pendulum and the sleigh flies over
  its own night sky. Scenes are created per showing and carry their own state.
- The supplier art pack (`FCC_Seasonal_Animation_Transparent_Sprites`) is
  integrated as local transparent WebP plates in `web/public/effects`: Santa's
  nine-reindeer team and sleigh, the hanging crimson orb-weaver spider, the
  witch with bats, an autumn leaf swirl, a snowflake swirl, a fireworks
  bouquet, a balloon bouquet, hearts with roses and a glowing jack-o'-lantern.
- Santa's team crosses the dashboard above a cached night sky (gradient, moon,
  stars, hill line) with stardust behind the runners. The spider hangs from the
  thread in its own plate and swings on a damped pendulum above a faint web.
  Leaves, snow, fireworks, balloons, hearts and the pumpkin combine their plates
  with the existing particle motion; the pumpkin arrives on a damped spring and
  pulses.
- Only one showing of an effect runs at a time, so a long display duration can
  no longer put two sleighs on screen. Six scenes may still overlap.
- Measured at 1920×1080 with software rasterisation: 0.24–0.64 ms per frame
  (Santa 0.58, fireworks 0.64, spider 0.29, witch 0.24, pumpkin 0.42) against a
  16.7 ms budget. Plates are decoded during idle time and cached per page.
- **Painted parts move on their own.** Seven leaves were cut out of the autumn
  plate, the two elves were cut apart, and the spider is now a body plus eight
  separately cut legs. Each leaf falls with its own spin, sway and size; the
  elves walk together with different bobs; every spider leg rotates from its own
  root around the silk while the body swings. The parts are transparent WebP
  files in `web/public/effects/parts`, generated once by
  `scripts/extract-effect-parts.py` and described in
  `web/src/lib/effect-parts.ts`. Santa's team stays one connected painting
  (reins and antlers join every animal), so it canters as a formation rather
  than being cut into pieces.
- **Effect opacity** is a household setting (10–100%). Every scene's fade
  envelope is multiplied by it, so a leaf, snowflake or plate can never hide
  the text behind it; 100% keeps the artwork at full strength.
- Reduced motion, a hidden tab, kiosk screen-off and low-power mode pause
  drawing and clear the canvas. The layer stays `aria-hidden`, cannot take
  focus and never intercepts a remote or touch press.

## Packaging and versioning

- Every package builds as **0.7.1**: web bundle, server, Tizen widget, Android
  APK, Windows installer, Linux .deb/.tar.gz and the macOS app.
- `__FCC_VERSION__` now reads `package.json` directly instead of an environment
  fallback, and the Tizen `config.xml` and Android manifest templates are
  stamped from the same version, so the help footer, About page and package
  metadata cannot drift apart.
- `npm run package` now refuses to bundle an APK built for another version: it
  reads `android/build/build-info.json` and skips Android when the APK is
  stale, instead of copying it under the new version's name. The first-run note
  and the artifact table follow suit, and `--nsis /path/to/makensis` is
  forwarded to the Windows builder so the installer can be built on a machine
  without system NSIS.

## Documentation

- README, TV guide, TV visuals guide and the display audit describe the canvas
  renderer, the art pack and the measured cost. The help centre gains a
  **Seasonal and celebration effects** topic covering where to switch scenes on,
  schedules, previews and low-power behaviour.

# 0.7.0 — Kiosk calendars, remote PIN entry and a closing TV Exit

Verified November 23, 2026.

Everything built since 0.6.6 ships as this one release. The intermediate build
numbers were internal only and are folded in here, so **0.6.6 stays the
previous release**.

## Kiosk and display

- The household kiosk now shows every enabled connected and subscribed
  calendar, merged from the same cached provider data the Calendar screen
  already uses: no extra Google accounts, no provider requests per render and
  no change to profile permissions. A shared Google/ICS copy duplicated across
  feeds collapses to one occurrence, recurring and all-day events keep their
  local dates, and the panel pages through events instead of hiding everything
  past the old four-per-day and ten-event cut-offs.
- Seasonal effects are visible again. The decorative layer sat behind the app
  shell, so previews and kiosk decorations were drawn but effectively hidden;
  it now paints above the dashboard content and below dialogs and TV overlays.
  Previews also run a short cycle instead of waiting out the full display
  duration, so a sample appears within a second.
- Autumn leaves fall from the September equinox through November 30, and a new
  Thanksgiving theme (turkey, harvest, pilgrims) runs from the Tuesday before
  Thanksgiving through the weekend after it. Migration 14 adds the new effects
  to existing households once, without touching other display choices.

## TV profiles

- PIN and password entry no longer focuses a text box, so the TV's on-screen
  keyboard stays closed and digits remain masked. Both TV sign-in screens — the
  profile chooser's adult dialog and the TV's own sign-in screen — now take the
  remote's number keys, Delete and Back directly; the on-screen keypad still
  works, and "Use the TV keyboard for a password" keeps letter passwords
  usable.
- A profile's chore list no longer repeats itself. A repeating chore left
  unfinished on several past days is listed once, at its most recent missed
  occurrence, and the "Coming up" list shows each chore's next occurrence
  instead of one line per day.
- The merged calendar helper now scopes imported feeds and connected accounts
  to a signed-in TV viewer's granted sources, instead of relying only on the
  dashboard route refusing viewer sessions. A viewer with no grants sees no
  imported calendar at all; a regression test covers it.
- The dashboard reads today and the week ahead in one calendar pass rather than
  two, and the kiosk builds its event pages once per refresh instead of on
  every render.

## TV Exit

- TV builds gain an **Exit** control (dashboard header, kiosk header, profile
  chooser and personal view) that terminates the app so the television can
  reclaim its memory. Holding the remote's Return/Exit key still works as the
  platform's own exit.
- Samsung only exposes the Tizen application API to packaged documents, so a
  TV page served by the household server cannot call `exit()` itself. The
  packaged launcher is now the authority: it marks its history entry when it
  hands over to the server (`#app` plus a session handoff flag) and terminates
  the application whenever it is restored — from the cache, from a full reload,
  or by a popstate return. The server page's Exit returns a deterministic
  number of history entries to reach it instead of guessing one step back, so
  landing on the server-address screen is no longer possible.
- A cold launch at `#app` without the handoff flag still starts normally, so
  relaunching the TV app cannot close it by itself.
- Every **Exit** control now asks "Are you sure you want to exit?" with
  **Stay** focused first. Only **Exit and close** ends the application, so a
  stray OK press on the remote can no longer close the household display; Back
  or Escape dismisses the dialog.

Typecheck and all **102 source tests** pass, including cached-Google kiosk,
autumn/Thanksgiving date, viewer-calendar-scoping and chore-grouping checks.
Effects were exercised in a browser (server-reported active list, rendered
overlay positions and PIN sign-in driven by simulated remote keys). Physical TV
and phone checks remain with the owner.

# 0.6.6 — TV profiles and optional display visuals (source ready)

Verified November 22, 2026. No packages were built for this update; the owner
will build from current source. Physical TV/tablet verification remains pending.

- Approved TVs open an avatar chooser with personal chores, subtasks, points,
  reward goals and relevant dates. Adult views require their credentials.
  Personal views are read-only and isolated server-side; device approval and
  revocation stay intact. Profile managers can assign imported calendar sources.
- Improved remote focus, off-screen scrolling, OK activation, safe Back,
  Blue profile switching and Red home. Tizen remains locked in TV mode.
- Integrated the supplied sixteen-image countryside preview pack, optional
  cached weather/three-day forecast and local sunrise/sunset scene selection.
  Existing image fit, position, blur and transparency settings are preserved.
- Weather setup includes city or ZIP/postal-code search and matching-location
  selection; entering coordinates is now an advanced option. Search uses
  Open-Meteo/GeoNames and does not require a street address.
- Added original optional seasonal/calendar celebrations with individual
  switches, timing/size/speed controls, previews and reduced-motion/power pause.
  Weather and automatic effects start disabled.
- Additive migration 13 stores viewer/calendar preferences and weather cache.
  Existing household records and paired-device grants are retained.

Typecheck, all **98 source tests**, and the source-only Chrome TV/display
regression passed. Screenshots were reviewed. No live household or production
server configuration was changed. See [setup and validation details](TV_PROFILES_AND_VISUALS.md)
and the [feature audit and remaining roadmap](DISPLAY_EXPANSION_AUDIT.md).

# Earlier unreleased household workflow update

Source changes verified November 19, 2026. Windows installation, mobile shells
and TV hardware rehearsals remain release gates.

## Added

- A household Cookbook with manual recipes, safe JSON-LD URL previews, editable
  review, attribution, private photos, browsing/search/filtering, favorites,
  duplicate warnings, print view and version-aware edits.
- Recipe → meal → groceries: saved cooking details, dates/meal types/cooks,
  serving adjustments, rescheduling, pantry exclusions, list selection and
  reviewed quantity combination. Transfers are atomic with persistent retry
  receipts. Checked items and existing notes are preserved.
- Separate Cookbook read, edit and outbound import permissions.
- Chore rewards with point costs, per-member savings goals, pending point
  reservations, parent approval/decline, cancellation and request snapshots.
- Profile editing for identity fields, administrative fields and optional
  replacement credentials, plus a categorized/searchable emoji picker.
- Locally generated QR codes beside newly created household invitation links.

## Corrected

- Chore recurrence labels now name days, weeks or months and explain the interval.
  The rotation label describes advancement on each occurrence.
- Profile mutation checks prevent self-service role/activation escalation and
  removal of the last active administrator.
- Dialogs render above mobile navigation and outside animated page containers.
- Partial profile updates retain omitted role, color and avatar fields instead
  of applying creation defaults.

## Migration and verification

Migrations 9–12 add Cookbook/reward records, planned recipe snapshots, serving
counts and ingredient transfer receipts. Existing meals, groceries,
accounts, pairings, sessions, household invitation mode and Shared HTTPS roles
retain their source workflows. Backups and portable exports include the new
tables.

Typecheck, the full test suite and web/server builds pass. The suite has 89
tests. Live imports were checked against BBC Good Food, King Arthur Baking and
Allrecipes. An isolated Chrome/Caddy run also passed profile/emoji editing, manual recipe
entry, search, website import/review/save, desktop and phone-sized layout checks,
reward goals/reservations/approval, QR decoding and same-link redemption,
authenticated remote recipe access and revocation. The mobile avatar picker and print view were also checked. Screenshots were inspected.
The QR decoder confirmed that the QR contains the complete invitation fragment.
The follow-up Chrome run verified recipe scheduling into a future week, cook and
serving selection, phone-sized ingredient review, scaled shopping amounts,
rescheduling, saved directions and explicit combination with an existing item.
Meal snapshots and transfer receipts also pass migration, export/restart,
authorization, stale-item and concurrent retry regression checks.

## Remaining work

- Cookbook follow-ups cover dedicated cooking mode, native share sheets
  and device-scoped offline downloads. Scaling preserves uncertain wording
  for review and does not convert between measurement systems.
- Roku is now explicitly evaluated in FEATURE_REVIEW.md. A native client,
  hardware validation and store distribution remain future work.
- Later dashboard work covers deterministic briefings, general countdowns,
  richer onboarding, layouts and optional integrations. The comparison and
  ordering are in FEATURE_REVIEW.md.
- Continue the security items in PUBLIC_ACCESS_AUDIT.md, including OAuth
  initiating-session binding and legacy offline-cache profile separation.
- The dependency audit reports five high-severity entries through the existing
  Vite/picomatch build-tool chain. The registry's current picomatch release is
  4.0.7, within the advisory range. The suggested automatic fix changes major
  build-tool versions. The new QR encoder adds no transitive dependencies.
  Track the build-tool advisory separately before release.
- Existing Vite configuration-loader and large-chunk build warnings remain.
- Actual Windows upgrades, Android/PWA/iOS sharing and cookie behavior, TV
  interaction and cellular/public-host tests remain pending.

## Build and package

From the project folder, run:

```bash
npm run typecheck
npm test
npm run build
```

For release packaging after platform checks and selection of the release
version, use the existing full packaging entry point:

```bash
npm run package
```

It rebuilds web and server code, recreates the release stage and creates the
Windows stage before invoking NSIS. Use the documented platform skip flags
only for intentionally excluded targets. Reusing --skip-build or invoking
windows:exe against an old stage can omit changes.

Before publishing a Windows installer, check its staged dist/server/routes
contains recipes.js and rewards.js, and its staged dist/web contains the new
Cookbook, profile, rewards and QR assets. Verify docs/licenses/qrcode-generator.txt
and THIRD_PARTY_NOTICES.md are present. Private configuration, databases,
backups and signing material stay outside installer payloads.

The established signing behavior is described in INSTALL.md. Windows and
macOS release signing remains a separate release task. Source verification
does not replace the Windows upgrade rehearsal.


## Android and shared HTTPS TV connection correction

The Android setup screen now validates a server origin using Java URI parsing and
checks the active bundled setup page on the UI thread before saving. The bridge
no longer rejects that page using an unsynchronized state check. A successful
save waits for preferences to be committed. Failed loads and certificate errors
return to setup with a readable message. Certificate verification is preserved.

The generic public welcome has explicit readable colors and a same-origin
private invitation input for normal browser/phone onboarding. TV connections use
a separate QR approval screen. A signed-in parent scans the QR and taps Approve
TV. The TV automatically receives a restricted session. No invitation link,
password or pairing code is typed on the TV. Migration 12 stores only hashed
connection capabilities, with distinct approval and redemption secrets,
ten-minute expiry and atomic single-use redemption. Creation is rate limited.
Approval requires a current parent/admin session and exact-origin POSTs. Expiry,
approver session invalidation and inherited invitation revocation are checked.

Android registers a narrowly scoped approval deep link, validates the link's
server against its saved server origin and preserves its signed-in WebView
cookies. The QR approval link erases its fragment before network requests.
The Tizen connection-fix candidate presets the household's requested HTTPS
hostname and retains the launcher in history. Existing anonymous code-pairing
routes and public PIN finance unlock remain refused. The QR reference number
only helps match the screens and is not entered anywhere.

The Android APK is signed with the existing sideload key. Windows Authenticode
signing and physical Windows/Android/Samsung verification remain release tasks.
The Tizen build output is unsigned unless explicitly signed with the existing
Samsung certificate for the target TV. Connection-fix candidate packages are
kept separately from earlier release files.

The 0.6.2 candidates replace the earlier manual-TV-invitation candidate. Full
regressions and a two-session Chrome/Caddy test verify actual QR decoding,
phone approval, automatic TV sign-in, editing restrictions and locked finances.


## 0.6.3 connection and usability polish

- LAN HTTP works alongside both HTTPS hosting modes. A separate home-network
  switch supports explicit opt-out, restart feedback and preservation on save.
- Settings → Devices and Server setup show actual local/public address cards,
  connection QR, copy and share. Localhost is excluded from device QR targets.
- Connection landing pages offer native Android or browser continuation.
  Android setup accepts origins, connection links and invitations. Scanned
  links require confirmation before changing to a different server.
- Invitations offer native-app handoff before their one-use acceptance, keeping
  admission/sign-in in the intended client's cookie store. Sharing and copying
  also work with a fallback on ordinary LAN HTTP.
- Default packages stay generic. Household-only Tizen builds have a separate
  output path/name. Release packaging rejects reused widgets with preset URLs.
- Verification: 89 tests, actual LAN socket reachability, both real Caddy/TLS
  proxy modes, native Java link parsing, desktop/mobile address and invitation
  screens, decoded connection QR and isolated phone-approved TV sign-in.
  Physical Windows/Android/Samsung rollout checks remain required.

- Android now includes a camera QR scanner on setup, sign-in and connection
  screens. It accepts invitations inside FCC, chooses a server from connection
  QR and opens TV approval in the current app session. ZXing core 3.5.4 is
  bundled with a pinned checksum and Apache licence. Images are decoded locally.
  Permission-denial/cancellation paths keep manual paste available.


The Android emulator camera test scanned a synthetic invitation QR, confirmed
its server, accepted it inside FCC's WebView and retained the client's own cookie.
The permission-denied and Cancel paths also passed. Real-backend invitation
security is covered separately by API and browser tests. No production household
or physical phone was used for emulator verification.

## 0.6.4 phone, kiosk and Reelcipe polish

- Phone bottom navigation scrolls horizontally instead of squeezing all pages.
- Shared kiosk selection supports calendar, chores, groceries and trips, with
  at least one visible panel and a full-width layout for a single panel.
- Managers applying appearance publish the complete look to TVs and kiosks,
  including locked TV sessions. Other phones retain their local preferences.
- Cookbook imports Reelcipe 0.1.11 JSON backups with preview, selection,
  duplicate skipping, original attribution and an atomic save.
- Tizen stays in TV mode. Exit TV controls are removed; kiosk Back still returns
  to the TV dashboard. Browser TV previews retain their exit controls.

## 0.6.5 viewport backgrounds and avatars

- A shared positive-stacked viewport background replaces the body pseudo-element.
  Its dimensions stay independent of route length, scrollbars and kiosk content.
- Saved Cover, Contain and Stretch options plus image position work in normal,
  kiosk and application fullscreen views. Existing visual adjustments are kept.
- Selecting a photo no longer automatically alters the chosen tint, blur or
  panel opacity. Legacy images retain Cover/center defaults.
- Paired TVs follow shared appearance; browser kiosks retain their local look,
  and TVs without a shared look preserve their existing saved image.
- All profile roles remain editable by household profile managers; each member
  can edit their own avatar. Clicking the avatar opens profile editing. The
  searchable picker now offers 270 distinct emoji and custom emoji paste.
- Shared display photos now use the same size budget as the photo editor, so
  editor-approved backgrounds above the former sharing limit reach the TV.
