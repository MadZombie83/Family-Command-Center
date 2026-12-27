# Household display expansion audit and implementation plan

November 23, 2026 — FCC 0.8.0 source

## Current status (1.0.3, December 27, 2026)

This plan keeps its November 23, 2026 (0.8.0) baseline. Since then:

- The signed-in TV uses Kiosk Studio pages, layouts, timed rotation and per-page
  day/time schedules (0.9.6).
- Family Frame adds household photo albums and guest uploads; messaging adds
  announcements. Dedicated display widgets and countdowns remain future work.
- Per-screen names are stored for Family Frame (`frame_tv_settings.name`).
- Google TV and a Roku sideload source package now ship; the FCC OS images use
  the same application package.
- Weather and NWS alert scenes are implemented. Arbitrary drag/resize layouts,
  remote preview and reusable named templates remain open as described below.
- The module organizer can turn a module and its Kiosk Studio modules off without
  deleting data or settings.
- Appearance can publish the household look to all devices, and Settings →
  Family Frame → TV screens can delete a TV screen without deleting its albums or
  photos.
- Kiosk Studio supports 75–200% text scaling per display, slide and panel, and
  large text switches pages to scrolling layouts.
- Family Frame uploads prepare display and thumbnail copies, detect duplicates
  and enforce household photo storage limits. Managers can remove uploaded
  scene packs, including a pack in use, without losing the original pack.

The supplied roadmap and [Mango Display's feature page](https://mangodisplay.com/features/)
are product references. FCC uses original UI, artwork and code. No Mango assets,
animations, interface implementation or cloud account were copied.

## Implemented versus missing

| Capability | FCC status after this change |
| --- | --- |
| Calendar, events, reminders, groceries, meals, recipes, chores, points/rewards, bills and trips | Existing modules retained; the household dashboard remains the default family display |
| Profile personalization | New TV selector; a signed-in person gets the Kiosk Studio pages with a scoped My day page: individual chores, points/goals and dates; explicit imported-calendar selection per profile |
| TV remote usability | Focus can reach off-screen controls; explicit OK activation, safe Back behavior, Blue profiles, Red home, and locked Tizen TV mode |
| Clock and date | Existing dashboard/kiosk clock and date retained |
| Weather and forecast | Ten WMO conditions with a condition layer (0.8.0); icon badge with temperature, high/low, wind and a three-day icon forecast; animated sky from the supplied weather pack (rain, snow, fog, hail, thunderstorm, gusts); live previews; local sunrise/sunset scene selection; cached conditions and offline static imagery. NWS alerts now drive tornado, flood and wildfire hazard scenes |
| Countryside landscapes | Owner's 16-image pack integrated and visually reviewed as a preview set; full seasonal asset variants remain future work |
| Seasonal and celebration effects | Canvas scene renderer with sixteen scenes, local photographic art pack plus original drawing, individual switches, frequency/duration/speed/size, custom dates, calendar celebrations, reduced motion and low-power pause. Weather sits beneath these scenes on the same canvas |
| Dashboard customization | Existing device-local panel order and shared kiosk panel visibility retained; arbitrary drag/resize/layering and named templates are not implemented |
| Multiple pages and automatic page rotation | Kiosk Studio pages, layouts and timed rotation exist; each page can have day/time schedules. Reusable named templates remain missing |
| Multiple screens | Separate revocable TV grants and per-session viewers work independently; Family Frame stores per-screen names (`frame_tv_settings.name`). Per-room assigned layouts, mirrored templates and remote preview remain missing |
| Night and screen protection | Existing dimming, screen-off, inactivity, reduced-motion handling and pixel shifting retained |
| Household announcements, photo albums and countdowns | Messaging announcements and Family Frame photo albums exist; dedicated display widgets and countdowns remain future work |
| Calendar integrations | Existing ICS, CalDAV, Google and Microsoft calendar sources retained; importing a source does not automatically grant a child's personal view access |
| Other task/photo/smart-home/media/document services | Candidate integrations only; no new provider accounts, tokens or data sharing enabled |
| Signage/business features | Future architecture work; no authenticated snapshot or arbitrary embedded-website endpoint added |

## Prioritized plan

1. **This release: usable personal TV displays and optional visual foundation.**
   Finish profile isolation, remote navigation, local landscape selection,
   effect scheduling, controls/previews, tests and documentation. Weather and
   effects stay off until enabled; families need no customization to use the TV.
2. **Display registry and layouts.** Attach room names and non-secret display
   preferences to stable device grants. Store validated reusable layout schemas,
   named templates and per-screen assignments. Add duplication, constrained
   drag/resize, portrait previews and mirroring without replacing authentication.
   Keep the default household dashboard. Do not store session tokens in layouts.
3. **Scheduling and useful household widgets.** Add morning/afternoon/evening
   template schedules, page rotation and temporary overrides that cooperate with
   current screen-off protection. Then add announcements, countdowns and local
   photo albums. Reuse current calendar, meal and chore services, snapshots and
   permissions rather than parallel databases.
4. **Selected opt-in connectors.** Evaluate Google Tasks, Microsoft To Do,
   Todoist and RSS first, then photo providers, Home Assistant and SmartThings.
   Document APIs, requested scopes, revocation and cache behavior before enabling
   each. Severe-weather alerts now come from the separate NWS alert service, not
   the display-weather adapter.
5. **Documents and controlled signage.** Add safe local document/media viewers
   and playlists only when household needs justify them. Arbitrary website
   embedding, third-party analytics and authenticated snapshots need separate
   CSP/sandbox/SSRF and credential-handling review. Business features remain
   optional and must not complicate family setup.

## Remaining integration opportunities

Cozi/other ICS calendars use existing feed support. Google Photos and Apple
shared albums need provider-specific sharing and revocation design. Google
Docs/Sheets/Slides, Office/PDF, Airtable, YouTube/Vimeo, stocks and news require
separate data/resource contracts and cache/privacy policies. None is activated
by this release. Commercial weather usage should select an appropriately
licensed provider arrangement instead of silently using a personal free tier.

## Performance and regression gates

The source suite covers legacy modules and new TV scope, adult authentication,
calendar source visibility, revocation, weather deduplication/offline fallback,
solar/DST/polar cases and effect schedules. Browser checks cover remote focus,
private-data exclusion, return navigation, weather image preloading, local asset
cache, unchanged fit/opacity, bounded decorations, reduced motion and low-power
pause. Browser measurements establish a reference only; physical Samsung and
Fire tablet responsiveness remains a device rollout check.

No production deployment was part of this handoff. The 1.0.0 packages are in
`release/1.0.0/`, and the 1.0.1 packages plus `FCC-OS-Live-1.0.1-amd64.iso` are
built in `release/1.0.1/` with matching `SHA256SUMS` (checked December 27,
2026). The card and FCC OS images remain separate builds, and physical device
checks remain open. See
[TV profiles and visuals](TV_PROFILES_AND_VISUALS.md) for configuration and the
owner's build handoff.
