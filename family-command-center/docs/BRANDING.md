# Branding and white-labelling

Family Command Center is the default name, icon and welcome text. Any household
can replace them from **Settings → Branding & Appearance → Branding** without
editing source code, and get the defaults back at any time. There is one
application and one code path; a different name is configuration, not a fork.

## What can be changed

| Group | Controls |
| --- | --- |
| Identity | Application name, tagline, welcome message, dashboard greeting, optional product credit |
| Marks | Logo (header and welcome card), home/launcher icon, welcome/loading image |
| Type | One of four bundled fonts: Modern (Inter), Classic (Source Serif 4), Accessible (Atkinson Hyperlegible Next) or System |
| This device | Dashboard panel order (personal, stored per device) |

The colour scheme, background photograph, overlay, blur and panel opacity are in
**Appearance** directly below. By default a phone or computer keeps its own saved
look; TVs and kiosks follow the published household look when sharing is on, or
their own saved look when it is off. Turn on **Use the household look on all
devices**, or press **Apply to all devices**, to make every signed-in screen
follow the household look. Profiles, names, avatars, calendar colours and
permissions stay where they belong — see *Household personalisation* below.

The greeting accepts `{name}` (the signed-in person) and `{household}` (the
household name), for example `Evening, {name}`.

## Theme-aware artwork

The shipped logo and splash screen are not bitmaps. They are layered SVG
components (`web/src/components/BrandArtwork.tsx`) whose gradients, silhouettes,
glow, window light, module tiles and people are painted from the same CSS custom
properties as the interface — `--bg-0`, `--accent`, `--teal`, `--amber`, and so
on. A theme change repaints them in the same frame, with no image request, no
rebuild and no filter over a finished PNG.

That means the six schemes get genuine variants by construction: Modern Slate is
teal on charcoal, Warm Home is sage and terracotta on cream, Forest is gold on
deep green, Sunset is coral on plum, Midnight Blue is electric blue on navy, and
High Contrast is yellow and white on black. A custom scheme supplies its own
tokens, so it produces a matching variant too. The approved composition is kept:
rounded tile, outlined house, the household ring, the four module tiles, the
family at the centre, and the dusk splash with the lit house, low sun and layered
ridges. Light schemes get a darker key line for the house and deeper ridge
silhouettes, because cream-on-cream would otherwise disappear.

Uploaded artwork always wins: a household logo replaces the mark, and an uploaded
welcome image replaces the drawn splash scene. Uploads are photographs or
finished art, so they are shown as-is rather than tinted.

Where each surface gets its scheme:

| Surface | Scheme source | Notes |
| --- | --- | --- |
| Login and splash | This device's saved scheme, or the household scheme after bootstrap when all devices follow it | Remote sign-in uses the device scheme until sign-in; the scene is drawn locally |
| Header / sidebar and dashboard | This device's saved scheme, or the household scheme when all devices follow it | Mark inherits the device's tokens |
| Settings preview | The draft scheme being edited | Lets an administrator see the mark before saving |
| TV (browser, Tizen, Google TV or Roku) | The published household scheme when sharing is on (or all-device sharing is on); otherwise the television's saved scheme | Launcher icon and native startup image stay static |
| Installed PWA launcher icon | Static, or the household's uploaded icon | The operating system cannot vary an icon per device theme |

When **Use the household look on all devices** is on, every signed-in surface
above uses the household look. Otherwise a TV or kiosk that follows the
household look uses it for every row, and its own saved scheme is used only when
household sharing is off.

### No flash of the wrong theme

The saved scheme is applied by a small blocking script in `<head>` before the
bundle loads. It is generated at build time from `THEMES` in
`web/src/lib/themes.ts` (see `themeBoot` in `vite.config.ts`), so it cannot drift
from the real tokens; it reads `fcc.appearance.v2`, resolves automatic light/dark,
and paints the background, panel, text and accent colours. The React entry then
applies the complete token set, including the artwork, before rendering. Without
it, a light-themed phone could show one dark frame while the module loads. A
screen that follows a different household look repaints when bootstrap finishes
and the shared appearance arrives.

### Platform limits

- **Samsung Tizen.** The launcher name and icon live in `config.xml`, and the
  native startup image is part of the package, so both are static and only change
  by rebuilding the `.wgt`. Once the app starts, its own splash screen is the
  theme-matched scene above. The shell's pre-connection card uses the packaged
  identity for the same reason.
- **Installed PWAs.** The manifest is generated per household and served
  `no-cache`, so name and icons update when the browser next reads it, but the
  launcher label and icon may require reinstalling or at least relaunching. The
  device theme cannot be expressed in the manifest, because a manifest is shared
  by every device on the origin; the browser chrome colour does follow the device
  through `theme-color`.
- **Favicon.** It follows an uploaded icon or the shipped PNG; a per-theme
  favicon would be cached inconsistently by browsers, so the tab icon is stable
  while the in-app mark is themed.

## Who can change it

Only a profile with `manage_household` — the household administrator — can save,
import, export or reset branding. Everyone else sees the current branding, and
the panel explains that only an administrator can change it. Branding is
independent of household data and of other permissions: changing a child's
permissions never changes branding, and resetting branding never touches
profiles, events, chores, groceries, bills or trips.

## Where it is stored

One row in the `branding` table on the household server (JSON payload, revision,
who changed it and when). Images are stored inside that JSON as data URLs, so a
backup, an export or a move to new hardware carries the complete identity with
it. Nothing is sent to any external service.

`GET /api/branding` is public — the welcome screen must show the household's
name before sign-in — and contains no secrets and no personal data. Saving uses
`PUT /api/admin/branding`, restoring uses `DELETE /api/admin/branding`, both
same-origin and administrator-only. Other screens pick up a change through the
normal revision/SSE path.

## Platform coverage and limits

| Surface | Follows branding | Notes |
| --- | --- | --- |
| Login / welcome screen | Yes | Name, logo, tagline, welcome text, image backdrop, credit |
| Loading splash | Yes | Image backdrop, name, tagline |
| Header and navigation | Yes | Logo and name |
| Browser tab | Yes | Title, description, favicon, Apple touch icon |
| Installed PWA (Android, iOS, desktop) | Name and icon | Manifest is generated per request; an existing installation may need to be reinstalled or relaunched before the launcher label and icon update |
| Samsung Tizen app | Welcome screen and in-app chrome | The launcher name and icon are `config.xml` metadata and only change by rebuilding and reinstalling the `.wgt` |
| Settings and dashboard | Yes | Greeting and credit follow the brand |
| Notifications | Yes | In-app notification text uses the application name |

Platform launchers cache aggressively. The PWA manifest is served with
`Cache-Control: no-cache`, but the operating system still decides when to
re-read it; the Tizen launcher is fixed at install time. Neither limitation
affects the app's own screens, which update as soon as the change is saved.

## Uploads

- PNG, JPEG or WebP. SVG is refused: it can carry script and would be served
  from the app's own origin.
- The browser downscales before upload (logo and icon to 512×512, welcome image
  to 2560×1440) and the server re-checks the media type, file signature and
  decoded size (logo 400 kB, icon 300 kB, welcome image 1.4 MB).
- Photographs are encoded as WebP when the browser supports it, with a JPEG
  fallback. This keeps a larger welcome image from becoming a larger download.
- Background photos are per-device and size themselves from that device’s
  pixel density: 1920px on ordinary screens, 2560px on high-density screens,
  and up to 3840px only on a large 4K desktop window. A Tizen TV stays on the
  1080p path because Samsung exposes a 1920×1080 web-app surface even on UHD
  televisions.
- Transparent PNGs work well for logos on dark and light schemes. A photo works
  as a welcome image; it is dimmed behind the card so text keeps its contrast.

## Portability

- **Export** downloads a JSON file (`<name>-branding.json`) containing only the
  identity: name, text, images and font.
- **Import** accepts that file and validates it before saving; a file from a
  different application is refused.
- **Restore default branding** returns the Family Command Center name, text and
  icons. The device colour scheme is untouched.

A typical use is staging a rebrand on one server, exporting it, and importing it
on another household's installation. Because the format is versioned
(`kind: "family-command-center-branding"`, `version: 1`), later releases can
migrate an old file instead of rejecting it.

## Household personalisation

Profiles and avatars, member names, per-person calendar colours and notification
preferences are household data, changed in **Settings → Profiles** and
**Settings → Calendar** — not in branding. Display preferences that differ by
device (scheme, background, readability, blur, panel opacity, dashboard panel
order) are per device by design, so the TV in the living room and a phone in
daylight can look different while sharing one brand.

## Fonts and licensing

The three bundled families are SIL Open Font License 1.1, self-hosted by the
build so they work offline:

- Inter — Modern (default)
- Source Serif 4 — Classic
- Atkinson Hyperlegible Next — Accessible (designed for low vision)

Their licence files ship in `node_modules/@fontsource-variable/*/LICENSE` and are
included in the built app's font assets. No font is fetched from a CDN, and no
network connection is needed after install.

## Implementing it in code

`shared/branding.ts` is the single source of truth (`Branding`,
`DEFAULT_BRANDING`, limits, `normalizeBranding`, `renderGreeting`). The server
uses it for storage and validation; the web app applies it once in
`web/src/lib/branding.tsx`; the Tizen shell reads the public endpoint for its
welcome screen. Adding a new branded surface means reading the context (web) or
`GET /api/branding` (TV), not adding a second definition of the name.
