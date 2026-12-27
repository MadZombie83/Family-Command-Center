# FCC feature inventory

This describes current development source, not a published preview release.
Hardware validation and package availability are separate from source features.

| Area | Current capabilities |
| --- | --- |
| Household | Self-hosted server, local-network core use, live updates, timezone setup and optional sample data |
| Profiles | Administrator/parent/child/guest roles, server permissions, editable identity, emoji avatars, PIN/password management and revocable sessions |
| Connection | LAN HTTP and optional public/shared HTTPS, connection QR, expiring household invitations, phone-approved TV pairing and Android local discovery |
| Dashboard | Appointments, chores, groceries and bills; device-specific panel order and household appearance |
| Calendar | Month/week/day/agenda, person filters, all-day/timed events, recurrence and occurrence edits, categories, guest RSVP links and ICS export |
| Calendar integrations | Google, Microsoft 365, CalDAV, separate family accounts and read-only subscribed ICS feeds; cached imported events |
| Chores | Assignments, recurring intervals, weekdays/due times, subtasks, rotation, completion, parent approval, points and history |
| Rewards | Catalog, personal savings goals, available/reserved/redeemed points, requests, parent review and redemption history |
| Shopping/inventory | Shared lists, categories, amounts, shopping mode, low-stock inventory and transfers from recipes/meals/trips |
| Cookbook | Manual recipes, supported website imports with review, private photos, search/favorites, duplicate checks, printing and Reelcipe-file import |
| Meal planning | Weekly meal types, cooks, servings, recipe snapshots, rescheduling and reviewed/scaled ingredient transfers to groceries |
| Reelcipe | QR pairing, revocable access, two-way recipes, offline queued changes, conflicts and deletion handling; FCC meal plan shown on the phone |
| Bills | Recurrence, due/overdue views, payment records, autopay designation, category budgets, expenses and shared-screen finance privacy; no bank connection |
| Trips | Itinerary/reservations, packing templates, owned/to-buy items, tasks, budget, meals and shopping/chore transfers |
| Messaging | Direct/groups, adult announcements and emergency broadcasts, unread counts, confirmations and optional encrypted browser push for closed browsers |
| Weather | NWS/MET Norway automatic selection and fallback, optional configured Open-Meteo, cached forecasts, provider attribution, local countryside art, time-of-day scenes and animated conditions; location search needs an operator-configured service or explicit permitted public opt-in |
| Official alerts | Watched US NWS locations, official text, banners, stale-feed handling, background refresh and selected warning-driven visual scenes; severe alerts can use browser push |
| TV profiles | Personal day, chores, points/rewards and relevant dates; adult credentials and scoped calendar visibility |
| Kiosk Studio | Configurable household/profile display pages, panel compositions, rotation, transitions, remote navigation and display-protection controls |
| Appearance | Six themes, custom colors, image fit/position, backgrounds, tint/blur/panel opacity, branding and shared TV appearance |
| Decorations | Sixteen seasonal/celebration effects with previews, scheduling, timing/size/opacity controls and reduced-motion/low-power handling |
| Reading | Consent-based Carribrary connected reading, with private reader-scoped progress and optional permitted reading fields |
| Offline/notifications | Cached screens, safe queued changes, in-app reminders, quiet hours, permitted foreground device notifications and self-hosted browser Web Push over HTTPS for closed browsers, verified on a real Galaxy S26 Plus with Chrome closed from recents; Notifications shows push status and subscribed devices; Android and TV closed-app push is not included |
| Administration | Database snapshots, scheduled automatic backups with retention and failure status, restore checks, JSON export, diagnostics, provider/HTTPS setup with masked credentials and desktop server controls |
| Platforms | Web/PWA, Android, Tizen, Windows/Linux/macOS server packaging, ARM64 Pi server archive, Google TV/Fire TV and Fire tablet build flavors, initial Roku client and FCC OS prototype |

Important limits: Roku does not have full web/animation parity; physical TV/USB/Pi
acceptance remains device-specific. FCC OS is not a completed consumer installer.
Reelcipe does not edit FCC meals or download FCC-side photos back to the phone.
Publishing this source does not create a store listing, price or paid-app
entitlement. See the source documentation for the exact workflows and limits.
