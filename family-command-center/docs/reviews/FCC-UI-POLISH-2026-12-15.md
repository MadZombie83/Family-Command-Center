# FCC visual polish review — December 15, 2026

## Decision

Finish the everyday experience before adding more features. FCC already demonstrates a substantial household workflow. The largest competitive gap in these screenshots is how quickly someone can understand a screen and act on it, especially on a phone or from across a room.

Start with **phone layout, calendar clarity, TV legibility, and connection onboarding**. Resolve contradictory numbers and status labels before calling the result production ready.

This is a review of the **55 saved screenshots from the 0.9.8 source interface**, not a review of Buffy's ongoing changes. No application source, household settings, packages, or releases were changed for this review. The sample household is fictional. The findings below distinguish visible problems, issues needing reproduction, and weaknesses in the captures themselves.

[Original screenshot gallery](../../demo/screenshots-2026-12-15/index.html) · [Visual review with per-screen notes](../../demo/screenshots-2026-12-15/polish-review.html)

## Competitive benchmark

**Mango Display:** its published offering emphasizes configurable layouts, multiple pages/screens, portrait and landscape presentation, browser management, and interaction by touch or TV remote. The useful benchmark for FCC is a display that looks deliberately composed, with understandable screen management. This does not establish that its performance or reliability is better. [Official features](https://mangodisplay.com/features/), [family display examples](https://mangodisplay.com/home-command-center/).

**Skylight:** its published product examples emphasize family schedules, person-based tasks, visible reward progress, meal planning, and lists. Its task illustrations put people and their activities ahead of administrative statistics. FCC should benchmark the clarity of these common family actions. This review did not operate a Skylight device or subscription. [Official Calendar examples](https://myskylight.com/calendar), [task and reward guidance](https://myskylight.com/how-to-manage-chores-and-family-tasks-with-skylight-calendar/).

The shared standard is a short path from “What needs doing?” to “Done.” FCC can retain its own identity: private household control, personal TV views, recipes connected to meals and shopping, and trip planning. These are strengths to present clearly; they are not claims that competitors lack equivalent features.

## Prioritized findings

P0 means verify and resolve before production claims. P1 means the first polish pass. P2 means the next refinement pass. Effort is relative scope, not a delivery estimate.

| ID | Priority | Finding | Evidence | Scope |
| --- | --- | --- | --- | --- |
| F01 | P0 | Budget totals do not reconcile in the captured state | 12 | Medium; reproduce first |
| F02 | P0 | Time and notification summaries can give the wrong impression | 02, 17, 20 | Medium; reproduce first |
| F03 | P1 | Phone pages put statistics and action trays ahead of useful content | 30–35 | Large; shared layout |
| F04 | P1 | Calendar loses meaning when event titles are cut short | 03, 31, 38–39 | Large; responsive calendar |
| F05 | P1 | TV layouts combine small text, wasted space, and clipped content | 37–43 | Large; shared kiosk layout |
| F06 | P1 | TV controls and page navigation need one clear hierarchy | 36–44 | Medium; navigation |
| F07 | P1 | Setup and QR flows need to explain the next step, not server concepts | 01, 26, 29, 45, 51–52 | Large; onboarding |
| F08 | P1 | Desktop screens have too many competing actions and repeated panels | 02, 04, 06, 12 | Medium; shared components |
| F09 | P1 | Recipes, meals and shopping need a clearer joined workflow | 06–11, 34, 41–42, 55 | Large; information architecture |
| F10 | P1 | Children's chores and rewards should lead with action and progress | 04–05, 32, 37, 40, 49 | Medium |
| F11 | P2 | Settings and integrations require too much navigation and reading | 14, 17–29, 35 | Large; settings organization |
| F12 | P2 | Typography, labels and button meaning need consistency | Throughout | Medium; shared design system |
| F13 | P2 | Empty, unconfigured and unavailable states need different treatments | 14, 16, 25, 44 | Medium |
| F14 | P2 | Appearance and scene management need a visual editing workspace | 21–24, 53 | Medium |
| F15 | P1 | Decorations need a content-safe presentation preset | 54 | Medium; preserve customization |
| F16 | P2 | Profiles and conversations need clearer everyday presentation | 15, 17–18, 36–37 | Small/medium |
| E01 | Evidence | Several captures need replacement before marketing or behavior claims | 23–24, 32–33, 46–47, 52 | Capture work only |

### F01 — Reconcile financial summaries before styling them

[Screen 12](../../demo/screenshots-2026-12-15/12-finances.png) shows category spending of **$54.00 + $245.60 + $82.00 = $381.60**, but the total budget reads **$0.00 / $1,030.00** and the remaining budget reads **$1,030.00**. If these are the same period and spending basis, remaining should be **$648.40**. If they intentionally use different bases, that distinction is absent from the labels.

This is a visible inconsistency, not a confirmed diagnosis of its source. Reproduce with a fixed month and known expenses. Compute category bars, total spending and remaining from the same snapshot, and label planned bills separately from actual expenses. The warning about unconfirmed bills and the green “on track” message also need distinct meanings.

**Acceptance:** a known expense updates the category, total and remaining together; month switching cannot temporarily combine periods; zero, over-budget, refunds and pending bills have unambiguous labels.

### F02 — Make summary cards truthful and specific

The dashboard's “Next event” shows **8:00 AM school drop-off**, while the same capture session's TV clock is in the late afternoon. Check whether the card selects the first event of today instead of the next future event. This needs reproduction with a fixed clock and household timezone.

Settings reports **Notifications On** while the device panel still offers **Enable**. In-app reminders and permission to send device notifications are different states, and should be named separately. A screenshot cannot prove that Android permission requests or background delivery work.

Screen 29 says the desktop server manager is stopped while other screens show the application online. The test server was launched independently, so this is not proof of a server failure. It does show why manager status and reachable-server status need separate labels.

**Acceptance:** past events are not labelled next; device permission, reminder settings and actual server reachability are shown separately; stale or unknown state is not presented as a confirmed success.

### F03 — Design phone pages around their task

In [screen 30](../../demo/screenshots-2026-12-15/30-phone-dashboard.png), four large summary cards push appointments down the page. A three-button action tray occupies roughly another 190 pixels above bottom navigation. The same pattern appears in calendar, chores and groceries. Phone Settings uses most of its first screen for status cards and the settings menu before showing the selected section.

Use a compact summary row or expandable summary. Put today's next action first. Prefer one contextual primary action, with additional actions in a menu or a compact toolbar. Reserve space for fixed controls so they do not cover the final rows. Keep persistent navigation understandable and expose overflow with a labelled **More** destination rather than relying on a chevron and horizontal scrollbar.

**Acceptance:** at 360, 390 and 430 pixels wide, the first viewport contains an actual appointment, chore, shopping item or useful setup prompt; action bars do not cover content or the keyboard; the last navigation item and last content row remain reachable. Proposed target: 44-pixel touch areas for primary controls. Verify rather than assume from these images.

### F04 — Make the calendar useful at each size

The phone month view cuts titles down to fragments such as “School,” “Piano p,” and “Family…”. The split TV overview also truncates calendar and upcoming-event labels despite being a 1920-pixel screen. A calendar grid should not be the only way to discover what a date contains.

Offer a compact month plus a full selected-day agenda on phones, or an agenda-first phone preference. Keep month/week/day/agenda controls close to the calendar heading. On TV, give the calendar enough width or show a readable rolling agenda in the smaller slot. Keep person identity visible in addition to color. Avoid duplicating the same events in several panels unless each panel has a clear purpose.

**Acceptance:** users can read an event's full name, time and participants without guessing; choosing a date and changing views keep one selected date; busy days show an explicit expansion affordance. A child or parent can find the next family event in five seconds in a usability check.

### F05 — Rework TV layouts for viewing distance and content size

[Screen 38](../../demo/screenshots-2026-12-15/38-kiosk-overview.png) truncates chore titles such as “Prepare din…” and “Load the di…”. [Screen 40](../../demo/screenshots-2026-12-15/40-kiosk-chores.png) uses very tall person rows, yet Maya's tasks and goal are cut off at the bottom. Personal day, cookbook and trip screens leave substantial empty areas while their content stays small and near the top.

Choose layout rules by module and content amount. Use a readable person-card grid or pagination for family chores. Increase core task and event text before increasing padding. Let names wrap where practical, and expose full details on selection. Long lists need a clear page or scroll mechanism that works with a remote. A sparse page can use a more comfortable reading width instead of stretching a short list across the full display.

**Acceptance:** four people with six chores each, eight profiles, long event names, and busy calendars remain usable at 1280×720 and 1920×1080. Nobody's task or goal becomes permanently hidden below a clipped panel. Proposed starting target: core TV task text around 24 pixels at 1080p, validated on physical TVs from 2–3 metres away.

### F06 — Give TV mode one obvious navigation model

The clock and three top-right controls compete with the content. The footer has tiny page dots and hints; page names are not visible until the user already knows what the dots mean. **Exit kiosk** and **Exit app** are adjacent despite having different consequences.

Keep **Switch profile** accessible, put display controls in one intentional menu, and show the current page name with an understandable page chooser. Provide a strong focused state distinct from selection and completion. A locked Tizen build should expose only safe exits under the existing product rule. These are browser-rendered captures, so the visible Exit kiosk button is a reason to verify the installed shell, not proof that its lock is broken.

**Acceptance:** remote users can open a profile, change page, open a recipe, return and switch profile without losing their place; Back behavior is predictable; focus never disappears behind a modal or offscreen; TV mode cannot lead to an unusable desktop page.

### F07 — Make connection and invitation flows feel like one product

Android's discovery and scan buttons are a good starting point. The Tizen connection capture instead leads with typing an address on a remote. Device connection, household admission and TV approval are separate security actions, but their difference is mostly explained in small text spread across several settings pages.

Use plain actions: **Find my household**, **Scan an invitation**, and **Connect this TV**. On a TV, discover nearby households where supported, choose the server, then show its approval QR for a signed-in parent's phone. Keep address entry as a fallback. Explain who scans whose screen and show progress: server found, awaiting approval, connected, choose profile. An unknown remote household still needs a discovery/address/bootstrap mechanism; a QR cannot safely invent that server address.

Move invitation creation to a discoverable **Family → Invite someone** entry as well as its current location. Show expiry and acceptance clearly. Keep the server connection QR, invitation QR and TV approval QR visually labelled by purpose. Preserve existing approval, expiry and revocation rules. Distributable apps must not contain the owner's server URL.

**Acceptance:** a new phone can use discovery or scan an invitation; a TV on the supported LAN can get to approval without typing a long link; invalid, expired, already-used and unreachable states say exactly how to recover. Test local and public addresses on real devices.

### F08 — Reduce competing panels and repeated actions

The desktop dashboard gives similar weight to statistics, several lists, card actions and three large bottom actions. Many pages repeat top actions in the bottom bar. Groceries devotes a whole column to one list and an empty “recently added” section while the main list is narrow.

Use a clear hierarchy: page purpose, useful content, primary action, secondary controls. Consolidate repeated actions and show supporting panels only when useful. Treat color as a meaningful state or accent rather than assigning unrelated green, teal and purple equally prominent buttons on every page. This is a layout recommendation; it does not require changing any selected background or transparency setting.

**Acceptance:** a new user can identify the main action on each page without reading all controls; a one-list household gets a useful grocery list width; empty support panels do not displace active work.

### F09 — Present recipes → meals → groceries as a visible workflow

This is one of FCC's strongest demonstrated flows. However, meal planning is a narrow grocery sidebar, recipe cards use large blank photo placeholders, and importing competes visually with finding or cooking a saved recipe. TV cookbook is a small text list in a large panel. The ingredient review shows useful control but immediately presents many editable fields.

Give **Meals** a clear destination or a prominent tab beside **Shopping** and **Pantry**. Show tonight and the week ahead. Keep **Plan a meal** and **Add ingredients** as contextual recipe actions; group import sources under one action. Use a compact, intentional recipe fallback when no photo exists, rather than a large repeated empty rectangle. The sample recipes deliberately have no photos; that absence is not an import failure.

In ingredient review, make the ordinary path select ingredients → choose list → add. Keep serving scaling visible, but expand per-ingredient editing when needed. Preserve duplicate protection and the saved recipe snapshot behavior.

**Acceptance:** a user can choose a saved recipe, schedule it, adjust servings and add needed ingredients without losing the context of the meal. Show a clear result and a link to the destination shopping list.

### F10 — Make chores rewarding for children and manageable for parents

The person colors and emoji avatars are useful. The reward catalog and current goal already exist. But children's work is visually presented much like administrative reporting: available, earned, waiting and redeemed totals, generic points labels, and small action text.

For a personal profile, lead with **Today's chores**, one clear completion control, and **Your next reward**. Give the selected reward a recognizable icon and an understandable “10 of 250 points” progress message. Separate parent approval controls from the child's task list. Use brief completion feedback and Undo without replacing the household's decorative-effect preferences.

The chore editor has already improved the old ambiguous “Every” label to **Repeat every (weeks)** with an example. Keep that improvement. A live sentence such as “Every Tuesday at 6 PM · 10 points · parent approval” can make the full schedule easier to check before saving.

**Acceptance:** a child can identify and complete their own chore without visiting a management screen; earned and spendable points remain distinct when needed, but secondary totals do not dominate; awaiting approval looks different from completed and approved.

### F11 — Reorganize settings around household tasks

Settings has the main app sidebar, a second settings sidebar, top status cards, a central editor and a persistent right-hand status column. This makes detailed forms narrow. On a phone the status cards and menu consume most of the first viewport. Invitations are advertised under Family rules but creation is shown under Server setup. Calendar connections sit below another product's integration.

Use compact settings categories with a wide detail area. Prioritize **People & invitations**, **Calendars**, **TVs & displays**, **Appearance**, and **Notifications**. Put technical server details, provider credentials and diagnostic tools behind an advanced section. Do not move or expose secrets to ordinary household users. Offer a restore guide from the backup screen instead of relying only on a repository file path.

**Acceptance:** users can find invite, calendar connection, per-device notification status and display editing from their expected category; selected sections open directly on phones; role-based visibility and existing permissions are preserved.

### F12 — Establish shared typography and language rules

Small uppercase secondary labels, low-emphasis inline actions, multiple panel borders, separate styles of buttons and icon-only help controls accumulate across screens. Data can be dense, but the principal event, task or recipe should be unmistakable.

Define shared type sizes, spacing, button hierarchy, focus, selected, pending, destructive and disabled states. Use one glossary for household, profile, device, display, TV and kiosk. Keep “server,” “Caddy,” “ICS” and “Node” in the places where they help administrators. Give every help control a meaningful accessible label. Keep brand names current across the recipe import flow and help; the captures use Dishweaver, so a review should not assume the older Reelcipe label remains current.

**Acceptance:** common controls look and behave consistently on every route; normal phone text is comfortably readable; keyboard/remote focus and selection are visibly different; destructive controls are not peers of routine actions.

### F13 — Make empty and unavailable states useful

Reading is unconnected, the album is empty, alerts have no watched places, and weather has no configured location. These are deliberate sample states, not evidence of broken integrations. They still deserve better first impressions.

Use one concise explanation and one next action. Hide an optional reading destination until linked, or make its connection screen brief. Give alerts an obvious place search. For weather, distinguish **Set up weather**, **Temporarily unavailable**, and **Last updated…** instead of repeating “Weather unavailable” on a mostly empty screen. Offer a useful clock/photo fallback while keeping availability truthful.

**Acceptance:** first-time, empty, disconnected, stale and error states are visually distinguishable and each has a practical next step. Do not fabricate live data or claim that a configured provider has returned a result.

### F14 — Make display customization visual

Kiosk Studio has useful page/layout controls, but is presented as a long configuration list. Scene editing and appearance settings are deep within one long page. Seasonal controls expose many checkboxes and raw numeric settings at once.

Use page thumbnails, a device-size preview, clear selected pack state, and an obvious **Apply to this device / Apply to displays** decision. Group scene-library selection separately from editing sixteen images. Show compact content previews for schedule and animation presets, with advanced controls expandable. Preserve existing save scope so a phone does not unexpectedly change every TV.

**Acceptance:** users can tell what is selected, what is only being previewed, where it will apply and whether it has been saved; upload progress and rejected-file reasons are clear; replacement photos retain attribution and rights notes.

### F15 — Keep decorations compatible with reading

[Screen 54](../../demo/screenshots-2026-12-15/54-seasonal-scene.png) shows large reindeer covering appointment and summary text. This was intentionally captured at an enlarged effect size and is **not proof of a default-setting defect**. It does demonstrate that a valid customization can overwhelm content.

Offer an optional content-safe effect presentation: edge routes, a dedicated decorative band, or animation during idle display periods. Preview the effect at the actual target screen size. Keep reduced-motion and low-power behavior understandable. Do not change the user's chosen opacity, blur, brightness, contrast, tint, image fit, background position or panel transparency. Preserve the full customization range, with a clearly labelled safe preset rather than silently resetting choices.

**Acceptance:** the recommended preset keeps the next event and primary task readable while the effect runs; interaction and reduced-motion settings behave as documented; switching routes or modes does not reset appearance choices. Static images cannot establish frame rate or animation smoothness.

### F16 — Build on the strong profile experience

The TV profile chooser is one of the clearest screens in the collection. Emoji selection has search, categories and many choices. Retain these. Make the active personal profile more obvious in My day, and move advanced imported-calendar settings out of the basic avatar edit flow.

Messages should prioritize reading and replying. Put delete controls in a message menu rather than beside every bubble. Give emergency acknowledgement a distinct deliberate action rather than leaving it as a small checkbox beside routine sending.

**Acceptance:** people recognize whose view they are in, can change their avatar without navigating advanced options, and can send a routine message without confusion with an emergency request.

## Screenshot evidence corrections

The previous capture pass missed several presentation problems. These are limitations of the supplied evidence and should be corrected before using the collection as marketing or functional proof.

- **23:** shows scene thumbnails scrolled below the management toolbar. It does not demonstrate pack upload, download or selection controls.
- **24:** labelled weather animation preview, but the image shows the top of Branding & Appearance. It does not show the weather preview.
- **32–33:** phone chore/grocery summaries show zeros despite populated desktop data. These captures were not gated on completed data loading. Use them to assess layout, not to claim data loss or synchronization failure.
- **35:** labelled phone profiles, but the actual profile rows are below the status cards and settings navigation. This is also evidence of the phone settings hierarchy problem.
- **46:** labelled week view, but the calendar visibly remains in month view. The capture selected a different date. It does not prove week view works or is absent.
- **47:** the main heading says December 15 while the side panel says December 19 and displays a temporary empty state. Reproduce the date/view transition before classifying it as a product defect; do not publish this as a finished day-view screenshot.
- **52:** the logo is broken in the standalone HTML preview. Its relative asset path was not supplied by the native container. This does not prove the APK has a broken logo. Recapture the actual app, including permissions and discovery.
- **54:** enlarged manual effect preview, not the default animation size.
- Backgrounds differ across some captured routes and sessions. These stills do not establish whether the cause is local appearance, loading, or a rendering regression. Verify with one saved configuration before reopening the background-container bug. Preserve all existing visual adjustment controls.

## Recommended sequence

1. **Trust and evidence:** reconcile budget totals and time/status cards; replace misleading captures; record what Buffy has already fixed.
2. **Shared layout:** compact phone summaries and action trays, reclaim settings width, standardize control hierarchy and focus states.
3. **Calendar and television:** readable selected-day information, non-clipping chore layouts, predictable page/profile/back navigation.
4. **Onboarding:** discovery and QR paths with clear progress and distinct admission/approval purposes.
5. **Daily family flows:** meals/shopping, child's chores/reward progress, useful empty states and visual display editing.
6. **Showcase:** capture the same complete workflow on a real Android phone and Tizen TV, then create a polished twelve-image marketing selection.

## Validation plan for the polish release

These are proposed checks, not checks performed by this screenshot review.

- Phone widths 360, 390 and 430, portrait and landscape, keyboard open, long names, large text and the last row of each scrolling page.
- TVs at 720p and 1080p, portrait wall display where supported, remote-only use, focus after dialogs, profile changes, restart, fullscreen entry/exit and kiosk return.
- Four and eight members; long events; many chores; empty and busy calendar days; recipes with and without photos; a long ingredient list.
- One fixed household timezone and clock for calendar, next-event cards and meal dates. Known expenses for budget totals.
- New phone by discovery, QR invitation and manual fallback; TV approval by an already signed-in phone; local-only and public address scenarios; declined permission and expired invitation recovery.
- An unchanged custom background through short and long routes, scrolling, kiosk, fullscreen and resizing. Verify Cover, Contain and Stretch without altering any existing visual-adjustment choices.
- At least one parent and child usability session. Proposed success targets: identify the next event within five seconds; complete a chore without help; find the active reward; plan a saved recipe and add its ingredients without losing context.

## Per-screen review

Each original capture was visually inspected. See the visual review for the image beside its findings. A screenshot is evidence of layout and displayed state, not proof of delivery, sync, permissions, performance or hardware behavior.

| Screen | Priority | Findings | Review |
| --- | --- | --- | --- |
| [01-first-run](../../demo/screenshots-2026-12-15/01-first-run.png) | P1 | F07, F12 | The setup form is compact, but starts with credentials and server language. Use a short guided setup, neutral examples and a clear next step to connect a calendar or another screen. |
| [02-dashboard](../../demo/screenshots-2026-12-15/02-dashboard.png) | P1 | F02, F08 | Dense dashboard with many equally weighted cards and three repeated bottom actions. Verify why an 8 AM event is still labelled next during an afternoon capture session. |
| [03-calendar](../../demo/screenshots-2026-12-15/03-calendar.png) | P1 | F04, F08 | Calendar and selected-day detail are useful. Event names truncate, legends and view controls are small, and the large bottom action bar repeats navigation already inside the calendar. |
| [04-chores](../../demo/screenshots-2026-12-15/04-chores.png) | P1 | F08, F10 | Person colors help. Stats, rotations, approvals, task list and rewards all compete. Separate the child’s daily action from parent management and keep completion/approval states distinct. |
| [05-rewards](../../demo/screenshots-2026-12-15/05-rewards.png) | P1 | F10 | The goal and catalog already exist. Emphasize the selected reward and progress; put accounting totals and catalog editing behind secondary controls. |
| [06-groceries](../../demo/screenshots-2026-12-15/06-groceries.png) | P1 | F08, F09 | Shopping is squeezed between a mostly empty list/history column and meal planning. Expand the active list and give Meals and Pantry obvious destinations. |
| [07-meal-plan](../../demo/screenshots-2026-12-15/07-meal-plan.png) | P1 | F09 | The week’s meals are present but confined to a narrow sidebar. Provide a meal-focused view with tonight, the full week, cook assignment and ingredient actions. |
| [08-pantry](../../demo/screenshots-2026-12-15/08-pantry.png) | P2 | F09, F13 | Low-stock reminders are useful but sit at the bottom of a side column. Make pantry status easy to reach from shopping and explain what Add will do. |
| [09-cookbook](../../demo/screenshots-2026-12-15/09-cookbook.png) | P1 | F09 | Large identical empty-photo blocks dominate no-photo recipes. Use a compact fallback and clearer recipe hierarchy; group import sources so they do not compete with browsing. |
| [10-recipe](../../demo/screenshots-2026-12-15/10-recipe.png) | P2 | F09, F12 | Readable recipe title and ingredients. Too many peer actions compete with Plan a meal and shopping; separate cooking actions from Edit/Delete/Print. |
| [11-meal-details](../../demo/screenshots-2026-12-15/11-meal-details.png) | P1 | F09, F12 | Recipe-linked meals preserve useful context, but the modal is long and field-heavy. Separate scheduling, serving adjustments and read-only cooking detail, with one clear primary action. |
| [12-finances](../../demo/screenshots-2026-12-15/12-finances.png) | P0 | F01, F08 | Category expenses total $381.60 while total spend is $0 and remaining is $1,030. Reproduce and reconcile these before production claims; distinguish bill confirmation from budget health. |
| [13-trips](../../demo/screenshots-2026-12-15/13-trips.png) | P2 | F08, F12 | Strong trip feature depth. Packing is narrow, empty panels occupy space and “Trip budget” ambiguously shows planned spend. Label planned, spent and limit explicitly. |
| [14-reading](../../demo/screenshots-2026-12-15/14-reading.png) | P2 | F11, F13 | An unconnected optional service fills the page with instructions. Offer a short Connect action and expandable help; do not imply a linked account in marketing. |
| [15-messages](../../demo/screenshots-2026-12-15/15-messages.png) | P2 | F12, F16 | Conversation and composer are understandable. Deletion and emergency acknowledgement should be less entangled with routine reading and sending; preserve clear participant identity. |
| [16-alerts](../../demo/screenshots-2026-12-15/16-alerts.png) | P2 | F13 | No watched place is configured. Lead with a compact place-search action, and keep explanatory text on a readable surface. This is not evidence of failed live alerts. |
| [17-profiles](../../demo/screenshots-2026-12-15/17-profiles.png) | P2 | F11, F16 | Profile rows and roles are clear. Two sidebars, top stats and a right status column narrow the useful editor; keep deletion secondary to routine profile editing. |
| [18-avatar-editor](../../demo/screenshots-2026-12-15/18-avatar-editor.png) | P2 | F16 | Searchable emoji categories and avatar preview are a strength. Move advanced imported-calendar options out of the basic identity editor and preserve these avatar choices. |
| [19-family-rules](../../demo/screenshots-2026-12-15/19-family-rules.png) | P2 | F11 | Family rules displays role summaries while its navigation description promises approvals, visibility and invites. Make the category contents match those expectations. |
| [20-notifications](../../demo/screenshots-2026-12-15/20-notifications.png) | P0 | F02, F11 | Summary says Notifications On while the device panel offers Enable. Distinguish in-app reminders from device permission and background delivery; no permission behavior is proven here. |
| [21-kiosk-studio](../../demo/screenshots-2026-12-15/21-kiosk-studio.png) | P2 | F11, F14 | Kiosk Studio is a long configuration list with small controls. Add page thumbnails, target-screen preview and clear save scope; manual mode should not emphasize rotation timing. |
| [22-appearance](../../demo/screenshots-2026-12-15/22-appearance.png) | P2 | F11, F14 | Brand identity, general clock settings, TV entry and appearance are mixed in a narrow editor. Group related controls and clearly show local versus shared application scope. |
| [23-scene-packs](../../demo/screenshots-2026-12-15/23-scene-packs.png) | Evidence | E01, F14 | This capture shows scene thumbnails without the pack-management toolbar. Useful for artwork review, but it needs replacement to demonstrate uploading, downloading or selecting a pack. |
| [24-weather-effects](../../demo/screenshots-2026-12-15/24-weather-effects.png) | Evidence | E01 | The filename says weather preview; the actual image shows the top of Branding & Appearance. Do not use it as evidence that the live weather preview was visually reviewed. |
| [25-family-frame](../../demo/screenshots-2026-12-15/25-family-frame.png) | P2 | F11, F13 | An intentionally empty album is shown. Make Add photos the clear starting action; introduce guest upload links and device assignment progressively. |
| [26-devices](../../demo/screenshots-2026-12-15/26-devices.png) | P1 | F07, F11 | Connection QR is a strength. Clarify that choosing a server differs from accepting an invitation or approving a TV; reduce address instructions and group integration pairing separately. |
| [27-connections](../../demo/screenshots-2026-12-15/27-connections.png) | P2 | F07, F11 | Integration setup leads with Carribrary and long instructions; calendar setup is lower down. Give Calendars a direct entry and expandable provider-specific technical details. |
| [28-backups](../../demo/screenshots-2026-12-15/28-backups.png) | P2 | F02, F11 | Backup/export actions are concise. Add last-successful-backup status and an accessible restore guide; move runtime details and diagnostics into advanced disclosure. |
| [29-server-setup](../../demo/screenshots-2026-12-15/29-server-setup.png) | P1 | F02, F07 | Server-manager Stopped and application Online need different labels. The independent test server explains this fixture state. Prefer connection guidance over technical configuration for ordinary family users. |
| [30-phone-dashboard](../../demo/screenshots-2026-12-15/30-phone-dashboard.png) | P1 | F03, F08 | Four tall stat cards delay appointments, and the three-button action tray obscures lower content above bottom navigation. Compact summaries and one contextual primary action should lead the phone pass. |
| [31-phone-calendar](../../demo/screenshots-2026-12-15/31-phone-calendar.png) | P1 | F03, F04 | Month cells show only fragments of event names and the action tray covers the lower calendar. Offer a readable selected-day agenda and compact view controls. |
| [32-phone-chores](../../demo/screenshots-2026-12-15/32-phone-chores.png) | Evidence | E01, F03, F10 | Captured zero/loading summaries are not representative of the populated household. The visible layout still shows the problem: stats and buttons precede actual chores. Recapture after data readiness. |
| [33-phone-shopping](../../demo/screenshots-2026-12-15/33-phone-shopping.png) | Evidence | E01, F03, F09 | Captured zero/loading summaries do not prove missing shopping data. The screen allocates its first view to statistics and list navigation rather than shopping items. Recapture populated. |
| [34-phone-cookbook](../../demo/screenshots-2026-12-15/34-phone-cookbook.png) | P1 | F03, F09 | Import actions, search and filters consume much of the phone view; the first recipe then uses a large empty-photo block. Collapse secondary filters and use a compact no-photo recipe layout. |
| [35-phone-profiles](../../demo/screenshots-2026-12-15/35-phone-profiles.png) | P1 | F03, F11 | Although profile data was loaded, actual profile rows remain below four status cards and settings navigation. Open the chosen settings section directly on phones. |
| [36-tv-profiles](../../demo/screenshots-2026-12-15/36-tv-profiles.png) | P2 | F06, F16 | A strong, recognizable profile chooser. Preserve its simple cards and family overview option; verify focus, larger profile counts and protected profile entry on installed TVs. |
| [37-tv-personal](../../demo/screenshots-2026-12-15/37-tv-personal.png) | P1 | F05, F06, F10 | Personal My day is a useful differentiator. Make the selected child explicit, enlarge tasks and reward progress, and use the large unused area more deliberately. |
| [38-kiosk-overview](../../demo/screenshots-2026-12-15/38-kiosk-overview.png) | P1 | F04, F05 | The side-by-side overview truncates chore names and coming-up events. Use content-aware layouts and a readable agenda in smaller slots. |
| [39-kiosk-calendar](../../demo/screenshots-2026-12-15/39-kiosk-calendar.png) | P1 | F04, F05 | Full-screen calendar is clearer than the split version, but event type remains small. Validate viewing-distance legibility and give selected events full details. |
| [40-kiosk-chores](../../demo/screenshots-2026-12-15/40-kiosk-chores.png) | P1 | F05, F10 | Very tall person rows consume the panel while the fourth member’s chores and goal are clipped. Use readable grids or explicit pagination/remote scrolling. |
| [41-kiosk-kitchen](../../demo/screenshots-2026-12-15/41-kiosk-kitchen.png) | P1 | F05, F09 | Tonight is visibly emphasized and meal/grocery/pantry grouping is promising. Enlarge the weekly meal names and cook assignments for viewing distance; validate remote actions. |
| [42-kiosk-cookbook](../../demo/screenshots-2026-12-15/42-kiosk-cookbook.png) | P1 | F05, F09 | Six recipes become a tiny text list at the top of a large panel. Use readable recipe cards or an intentional narrow list with visible focus and a useful detail pane. |
| [43-kiosk-trips](../../demo/screenshots-2026-12-15/43-kiosk-trips.png) | P2 | F05 | Trip and packing modules have useful information but small text and substantial unused space. Size type and layout to the amount of content; make next preparation action prominent. |
| [44-kiosk-weather](../../demo/screenshots-2026-12-15/44-kiosk-weather.png) | P2 | F13 | Weather is deliberately unconfigured. Repeated unavailable labels and a large empty area make the fallback feel unfinished. Offer clock/photo mode and setup guidance without inventing live conditions. |
| [45-invitation-qr](../../demo/screenshots-2026-12-15/45-invitation-qr.png) | P1 | F07 | The QR, expiry and link are present. Shorten the surrounding explanation, emphasize who should scan it and clearly distinguish invitation acceptance from server connection. |
| [46-calendar-week](../../demo/screenshots-2026-12-15/46-calendar-week.png) | Evidence | E01 | Labelled week view, but the image visibly remains in Month view with a different date selected. Replace it; do not infer a broken week view from this capture mistake. |
| [47-calendar-day](../../demo/screenshots-2026-12-15/47-calendar-day.png) | Evidence | E01 | The heading and side panel use different dates and a temporary empty result is visible. Reproduce the transition and recapture settled data before assigning a product defect. |
| [48-calendar-agenda](../../demo/screenshots-2026-12-15/48-calendar-agenda.png) | P2 | F04, F08 | Agenda is a good reading alternative, but its small text and repeated upcoming panel dilute the main list. Keep one selected date and emphasize the next relevant event. |
| [49-chore-editor](../../demo/screenshots-2026-12-15/49-chore-editor.png) | P2 | F10, F12 | Repeat every (weeks) and its example improve the old Every field. Keep them, add a readable schedule summary and progressively disclose advanced rotation/subtask options. |
| [50-help](../../demo/screenshots-2026-12-15/50-help.png) | P2 | F11, F12 | Search and topic navigation are strong. Reduce the amount a new user must read by leading with common tasks and short answers before reference detail. |
| [51-tv-server-connection](../../demo/screenshots-2026-12-15/51-tv-server-connection.png) | P1 | F07 | The standalone Tizen shell preview leads with manual server-address typing. Prioritize supported discovery then parent-phone approval; retain address entry as a fallback. Native behavior was not tested. |
| [52-android-server-connection](../../demo/screenshots-2026-12-15/52-android-server-connection.png) | Evidence | E01, F07 | Discovery and scan actions are promising. The logo is broken in the standalone preview, not necessarily in the APK. Recapture the installed app before making an asset or permission defect claim. |
| [53-seasonal-controls](../../demo/screenshots-2026-12-15/53-seasonal-controls.png) | P2 | F12, F14 | Many checkboxes and raw numeric effect fields are exposed together. Offer visual presets and a compact preview, with advanced settings expandable and all existing controls preserved. |
| [54-seasonal-scene](../../demo/screenshots-2026-12-15/54-seasonal-scene.png) | P1 | F15 | An enlarged manual reindeer preview crosses important text. It is not the default setting. Offer a content-safe animation preset/route without resetting user appearance choices. |
| [55-recipe-to-shopping](../../demo/screenshots-2026-12-15/55-recipe-to-shopping.png) | P1 | F09 | Ingredient selection and serving scaling are useful. The ordinary add-to-list path is field-heavy; keep ingredient editing expandable and show a clear transfer result. |
