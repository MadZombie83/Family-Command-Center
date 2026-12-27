# TV profiles, navigation and optional visuals — 0.8.0

Source handoff, November 22, 2026. Package builds are left to the owner.

## TV viewers

Approve the TV using the existing phone QR flow. The TV opens **Who’s here?**
on launch. Choose a child/guest avatar to open that person's day. Adult profiles
and children with a PIN/password require it. **Family overview** opens without a
PIN, is read-only, and retains the shared household dashboard.

A signed-in person gets the Kiosk Studio display, not a fixed screen: the same
pages, rotation and layouts as the household kiosk, with the person's own
chores and dates in every module (see [TV.md](TV.md)). A profile with no saved
pages opens the household pages plus **My day** as Home. My day carries that
person's chores due today, overdue work from the past week, upcoming chores,
chore details/subtasks, approval status, points, reward goal and catalog, and
upcoming relevant dates. It is view-only; updates and reward requests continue
through the phone. This preserves the household's TV editing policy instead of
granting a child a parent session. The earlier fixed personal screen and its
`/api/tv/me` page were removed once the kiosk replaced them.

FCC events assigned to the viewer and events shared with the household appear.
Under Settings → Profiles → Edit, profile managers can select imported calendar
sources for that person's TV view. Unassigned imported calendars are excluded.
Only cached calendar data is used; this does not enable or connect new services.

The selector locks its current viewer server-side before enabling the tiles.
Personal mode cannot call the broad calendar, dashboard, profile administration,
recipe, reward-administration or finance endpoints. It uses a dedicated scoped
read API, strips unrelated profile details and never persists personal TV data
in the shared offline resource cache. The original TV grant, owner, cookie and
invitation lineage are retained. Revocation still removes device access.

A deactivated viewer returns to the selector without deleting device approval.
Opening the selector, or returning after the app was hidden, requires choosing
a viewer again. An adult's previous view cannot be restored with Back.

## Remote navigation

- Arrows move between controls, including rows below the current viewport.
- Focus scrolls into view and is repaired after a screen or dialog disappears.
- OK activates buttons, links, checkboxes and disclosure rows once.
- Back closes a dialog, leaves kiosk view, returns within FCC navigation, or
  opens the viewer selector from a personal/root view. It never uses unbounded
  browser history to return to the widget setup page or another website.
- Blue opens the profile selector. Red returns to the current home/day view.
- Tizen stays locked in TV mode. Browser TV previews retain their Exit TV option.
- Informational external links are excluded from remote arrow navigation.

## Countryside weather

Weather starts disabled. In Settings → Branding & Appearance, search for a city
or ZIP/postal code, choose the matching place, select temperature units, enable
weather and save. A street address is unnecessary and not supported. Search is
explicit (no requests while typing), uses OpenStreetMap Nominatim, and sends only
the search text. Only coordinates are saved in household weather settings; the
typed text and result labels are not stored in the database. Search results are
cached in server memory for a day, with at most one new provider search per
second. Manual coordinates remain available under Advanced. Search does not
change the household timezone. See [Nominatim](https://nominatim.org/release-docs/latest/api/Search/)
and [OpenStreetMap attribution](https://www.openstreetmap.org/copyright).

Automatic weather uses the US National Weather Service in the US and MET Norway
elsewhere. A US reading falls back to MET Norway when NWS is unavailable. No
account, key or subscription is needed. Only coordinates, units, timezone and
weather parameters leave the server. No names, profiles, household events,
sessions or credentials are sent. See
[provider terms and cache rules](WEATHER_PROVIDERS.md).

The **Weather & time scene packs** panel in Appearance offers the protected
original **Countryside — Weather & Time** pack and any household landscape
packs. Enabling weather alone does not replace an existing photo. Each pack has
sixteen still landscape photos: clear, cloudy, rain and snow at dawn, day, dusk
and night. Clear, cloudy/foggy, rain/thunderstorm and snow/sleet conditions
select one of four images for dawn, day, dusk or night. Unknown weather falls
back to clear. The local solar calculation uses coordinates and household timezone,
including DST and polar day/night. Dawn and dusk span 45 minutes either side of
the computed sunrise/sunset. Without coordinates, a local clock fallback is used.

Provider requests are deduplicated and cached in SQLite for every screen on the
server. NWS caches for at least 30 minutes; MET Norway caches for 30 minutes in
the Nordic region and 3 hours elsewhere; the later provider `Expires` time wins.
Refreshes are delayed by a random pause. A failed refresh retains the last
available condition for up to 24 hours, then uses the clear fallback. Solar phase
is recalculated independently. A new image loads before replacing the current
one; a failed preload leaves the current image. The original sixteen images are
packaged locally and precached by the service worker. Uploaded pack photos are
served from the household database and are not cached in the service worker.

A manager on a phone or computer can download the original or any installed
pack as a ready-to-edit ZIP template, create an editable copy, upload a ZIP,
edit pack details and replace any single scene photo. JPEG, PNG and still WebP
files are accepted at 640×360 through 3840×2160, at most 2 MiB each; all sixteen
must have the same dimensions. A ZIP is limited to 34 MiB, and an import
validates all sixteen images before saving anything. The household can store up
to ten uploaded packs and 128 MiB of scene photos in its SQLite database;
database snapshots include them. Imported photos have metadata removed. Each
uploaded or copied pack can use `condition` to show all sixteen photos, or
`cloudy-under-animation` to use its cloudy photos under animated rain or snow;
the original uses the latter. A copy keeps the source pack's mode. The original
pack cannot be changed or removed. A manager can remove any uploaded pack from
the always-visible **Remove pack** button or from the **Installed packs** list.
The list removes a pack without first selecting it as the draft background,
including a pack that is currently in use. Removal deletes its stored photos and returns the household background to
the original pack while keeping fit, position, tint, blur and panel opacity.
A device whose private look names the removed pack also returns to the original
pack, and stale image requests fall back to the original scenes. Uploading never
activates a pack: choose it
and use the Appearance apply button. Replacing a photo in a pack that is already
in use refreshes screens using it. A replacement marks the pack as edited and
adds a separate edited-pack notice to downloads; review its attribution and
permission text before sharing the pack.

The shared viewport background renderer is reused. Cover, Contain, Stretch,
position, tint, blur and panel opacity keep their existing meanings. Switching
weather/time does not reset those adjustments. Blur is prepared as a bitmap,
not continuously filtered on the television. The previous scrolling/background
architecture fix remains intact.

Data credit links accompany displayed weather: NWS/public domain or MET
Norway/CC BY 4.0. FCC groups weather codes and rounds display temperatures. Local
solar formulas follow the NOAA fractional-year approach;
[calculation context](https://gml.noaa.gov/grad/solcalc/calcdetails.html).
These approximations select decorative scenes, not astronomical appointments.

## Living weather (0.8.0)

Weather is no longer only a background photograph. Ten conditions are mapped
from the WMO codes the provider returns — clear, partly cloudy, cloudy, fog,
drizzle, rain, thunderstorms, hail, snow and sleet — and both the badge and the
sky follow the live reading.

The badge replaces the old text line. It carries a drawn condition glyph, the
temperature, today's high and low, wind speed and a three-day forecast whose
days each show their own icon. The glyphs are SVG inside FCC (no font, no
remote images) and inherit theme colours for the cloud while keeping the sun,
bolt and precipitation colours literal.

The live sky uses the owner-supplied cartoon-only v3 pack: a sunbeam
illustration for clear daylight, a fog bank for cloud, overcast, fog and the
storm deck, high-wind art for gusts, and the pack's flood, tornado and wildfire
illustrations for official alert scenes. Each is a whole illustration rather
than a tiled texture, drawn scaled from the centre and drifted by two slow
sines. A hazard is fitted whole on both axes, so a phone keeps the funnel and a
television keeps the wall of water. The pack's painted rain, snowstorm and hail
sheets are deliberately never drawn as a backdrop: their frozen drops would sit
behind the moving ones, so falling precipitation is procedural at every size.

| Condition | Sky art | Motion |
| --- | --- | --- |
| Clear | sunbeams (day only) | warm rays, slow drift |
| Partly cloudy | sunbeams + fog bank | light haze over a soft cloud deck |
| Cloudy | fog bank | slow drifting cloud deck |
| Fog | fog bank | drifting banks with a slow opacity breath |
| Drizzle | none | light falling streaks |
| Rain | none | falling streaks with wind drift |
| Thunderstorms | fog bank | dark cloud deck, rain, irregular flash and a procedural bolt |
| Hail | none | fast pellets |
| Snow | none | drifting snowflake sprites |
| Sleet | none | mixed flakes and streaks |

The flash is a procedural bolt over a short two-stroke wash, never a painted
plate, and it fires at irregular 7–16 second intervals rather than strobing.
Wind at or above roughly 28 km/h adds gust arcs to any condition. Intensity
scales both the art's opacity and the number of particles.

Routine sky art is decoded during idle time, and the hazard plates are warmed
with the seasonal art, so the first alert scene never arrives as a blank sky.

Weather ambience is separate from seasonal scenes: it follows the weather rather
than the calendar, has its own switch and a Subtle/Standard/Enhanced intensity,
is drawn beneath the seasonal canvas, and pauses for reduced motion, low-power
mode, a hidden tab, the kiosk screen-off overlay and low battery.

Settings → Display and appearance → Weather & countryside scenes previews the
weather **as an animation**: the same scene the dashboard draws, over the matching
countryside frame, for every condition and time of day and for the flood,
tornado and wildfire art. `WeatherAnimationPreview` owns a small canvas and runs
`createWeatherScene` directly, so the preview keeps animating while the ambient
weather switch is off and never changes saved settings.

Flood, tornado and wildfire plates ship in two places: the settings previews and
the live alert-driven sky. When a watched place has a **Severe or Extreme**
National Weather Service alert whose event name is a tornado, flood or wildfire
**warning** (or emergency), `web/src/lib/alert-scene.ts` selects that hazard and
`DisplayVisuals` makes it the sky; seasonal showings stop until the alert ends.
A watch, an advisory, a Red Flag warning, a severe thunderstorm warning or any
unrelated warning never selects a scene, so the artwork cannot imply a hazard
the NWS did not publish — only its event name is read, never a headline. With no
live weather reading the hazard plate stands alone; with one, the real rain or
snow still falls over it. The banner and Alerts page remain the worded, official
source. A stale snapshot keeps the last official scene, like the banner, and
reduced motion, low power, a hidden tab or the kiosk screen-off still stop it.
The scene appears on the household dashboard, the kiosk and the family TV view;
a personal TV view reads only its own display and does not fetch the household
alert feed. The kiosk's official strip and the Alerts page carry the event name,
severity, issuer and instructions; its hazard scene accompanies that strip and
is only chosen when the strip's own alert is the painted hazard. See
`docs/DEVELOPMENT_STATUS.md`.

## Weather pack review

The owner's ZIP was checked for safe paths, all sixteen declared files, valid
1280×720 WebP images, and its 4×4 mapping. Visual review of the contact sheet
confirmed left/east dawn lighting, right/west dusk lighting and a consistent
south-facing countryside composition. Generated foliage/fence details vary
slightly, so the UI identifies the artwork as a preview pack rather than a
pixel-registered final seasonal set. Images were integrated without mirroring,
recoloring, changing the user's controls or adding third-party image requests.
A thumbnail selector previews every condition/time without changing the saved
background. Official FCC seasonal landscape variants remain a future extension;
households can supply their own 16-scene pack from Appearance.

## Optional celebrations

All decorative effects start disabled. The editor offers independent switches
for spiders/webs, witches, leaves, bats, pumpkins, turkeys, harvest, pilgrims,
Santa's sleigh, snowflakes, elves, lights, balloons, confetti, fireworks and
hearts. Each scene draws the owner-supplied cartoon art and the pack's own
24-frame loops where it has them (`FCC_Seasonal_Animation_Transparent_Sprites`
and `FCC_Missing_Seasonal_Effects_Sprites`): Santa's nine-reindeer team, the crimson
orb-weaver spider, the red-haired witch with her lantern and golden broom bristles, seven
autumn leaves, a snowflake swirl, a fireworks bouquet, a balloon bouquet, hearts
with roses, a jack-o'-lantern, a turkey, a harvest cornucopia, a pilgrim pair,
two Christmas elves with a present, a string of holiday lights, a confetti burst
and a colony of bats. The plates are transparent WebP files in
`web/public/effects`, shipped with the bundle — no video, no remote assets and
nothing downloaded at runtime.

Where the dashboard has a frame sequence, that loop carries the movement: the
elves, pilgrims, turkey, spider, witch and Santa each step through the art
package's own 24 frames. The seven autumn leaves remain separate sprites, each
falling with its own spin and sway. The earlier cut-parts assembly for the elves
and spider is no longer drawn by the dashboard.

Santa's nine reindeer are painted as one wide team with the harness joining them,
so no colour or component cut can isolate a single animal. The scene instead
draws the art package's own 24-frame loop (1250×279 at 8.33 fps): the legs,
harness and sleigh move in the drawing itself, and the dashboard glides the whole
framed team right to left across the top of the screen with a slow rise and fall.
The earlier six-band shear was an interim way to suggest a gallop; the frames
supersede it rather than being drawn on top of it. The witch's crossing is paced
by the showing: fifteen seconds is one slow pass at the default duration, and a
thirty-second showing is one slower pass rather than two crossings.

Schedules use the household's local date: Halloween October 15–November 1,
Christmas December 1–January 6 and Valentine's February 10–15. Optional calendar
birthdays trigger celebration effects, and anniversaries trigger hearts.
A custom start/end range adds selected effects; turn seasonal scheduling off for
an exclusively custom schedule. Each effect can be disabled individually.

Frequency (5–120 seconds), duration (5–40 seconds), speed (0.5–2), size
(24–160 pixels) and opacity (10–100%) are configurable. Opacity fades every
scene, so decoration never covers the words a household is trying to read; the
manual previews use the same opacity as scheduled showings. Manual previews affect only the current screen
and run for six seconds, so the sample reaches the screen within a second. A
Preview button is offered for every scene, including ones that are switched off
and out of season, so each animation can be judged on any date.

Showings also wait for a quiet screen. After a minute with no tap, key press,
wheel or touch input — the kiosk's own inactivity window — the first showing may
begin; further input stops new showings until the screen is quiet again. A
showing already on screen finishes rather than disappearing, and an official
hazard scene pauses seasonal showings entirely.

Effects are drawn into one canvas by a scene renderer. At most four scenes run at
once, and a second showing of the same effect is skipped while one is still
playing. The canvas is `aria-hidden`, cannot receive touch, clicks or remote
focus, and is painted above the dashboard background but below dialogs and TV
overlays, so a press always reaches the interface behind it.

Reduced-motion preferences always disable decoration. Hidden documents and
scheduled kiosk screen-off also pause it. Low-power mode can be selected
explicitly, or automatically detected from battery ≤20% while not charging, or
data-saving mode where the browser supports these APIs. None of these changes
the user's background, brightness, tint or panel settings.

## Validation and owner build handoff

Run source checks with `npm run typecheck` and `npm test`. Browser checks use an
isolated fixture with fake weather responses and synthetic household data.
No live Caddy, DNS, certificates, user accounts or household data were changed.

Verified November 22: typecheck and all 98 source tests passed, with no skips.
Run the additional source-only Chrome regression with
`node --import tsx tests/browser/tizen-display.mjs` (requires local Google
Chrome). It starts isolated development servers without building packages.

Run the focused TV weather fallback check with
`npm run test:browser:tv-weather` (also requires local Google Chrome). It makes
NWS fail, serves a MET Norway fallback, and checks the real Family overview
Kiosk Weather page for linked MET Norway and CC BY 4.0 attribution and the
“Backup provider” label.
Remote selection/scrolling, protected-profile PIN/password checks, no-PIN
Family overview, profile isolation, disclosure OK
activation, safe Back, weather changes, all sixteen cached images, effect limits,
city/ZIP selection and saving, and reduced-motion/low-power handling passed. Picker, personal day, weather and
settings screenshots were visually reviewed.

Verified December 3: typecheck and all 141 source tests pass. The same Chrome
regression now drives the canvas renderer directly (four-showing cap, painted
pixels before and after previews, a below-boundary and past-boundary check of
the exported 60-second idle window, reduced motion and low power), checks that
one alert broadcast makes one request for the banner, flood sky and Alerts page,
and expects the cloudy photograph for rain and snow because the animated
particles are the only precipitation.

Per-frame draw cost measured at 1920×1080 with software rasterisation: Santa
0.58 ms, fireworks 0.64 ms, pumpkin 0.42 ms, spider 0.29 ms and witch 0.24 ms
against a 16.7 ms frame budget. Sprite plates decode during idle time and are
cached per page. This is a bounded reference measurement on development
hardware, not a guarantee for every television
or a measurement on physical Samsung/Fire hardware.

The owner will build packages. Regenerate web/server output from current source
using the existing build workflow; do not reuse older preview output as a final
release payload. Database migration 13 is additive: TV viewer/source preferences
and a local weather cache. Back up the existing database before installing the
owner-built update. Physical Samsung/Fire tablet checks remain a rollout step.
