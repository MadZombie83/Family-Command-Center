# Amazon Appstore assets

These are source assets for the Amazon Developer Console. They are not bundled
into the APK. Amazon requires separate tablet and Fire TV listings.

| File | Use | Requirement |
| --- | --- | --- |
| `fire-tv/icon-1280x720.png` | Fire TV app icon | 1280 × 720, RGB PNG, no transparency |
| `fire-tv/background-1920x1080.jpg` | Fire TV background | 1920 × 1080, landscape, no text or logo |
| `tablet/icon-114.png` | Tablet small icon | 114 × 114, transparent PNG |
| `tablet/icon-512.png` | Tablet large icon | 512 × 512, transparent PNG |
| `tablet/promotional-1024x500.jpg` | Optional tablet promotion | 1024 × 500 |
| `fire-tv/screenshot-1-my-day.png` | Fire TV screenshot | 1920 × 1080, RGB PNG |
| `fire-tv/screenshot-2-calendar.png` | Fire TV screenshot | 1920 × 1080, RGB PNG |
| `fire-tv/screenshot-3-kitchen.png` | Fire TV screenshot | 1920 × 1080, RGB PNG |
| `tablet/screenshot-1-dashboard.png` | Fire tablet screenshot | 1920 × 1080, RGB PNG |
| `tablet/screenshot-2-calendar.png` | Fire tablet screenshot | 1920 × 1080, RGB PNG |
| `tablet/screenshot-3-groceries.png` | Fire tablet screenshot | 1920 × 1080, RGB PNG |

The Fire TV icon keeps its subject and title inside Amazon's 882 × 448 safe
area. The background is deliberately plain; Amazon says not to put a logo or
title in it.

## Screenshots

The six screenshots show the seeded **Preview House** sample household, not a
real family. They contain no real server address, PIN, private calendar entry
or personal photo. Replace them with screenshots from your own review
household if you prefer; keep the same 1920 × 1080 RGB format.

- Fire TV: **My day**, **Family calendar**, **Kitchen**.
- Fire tablet: **Dashboard**, **Calendar**, **Groceries**.

Amazon requires 3–10 screenshots per listing. Upload these in the Amazon
Developer Console. The `docs/FIRE_OS.md` submission checklist has the rest of
the steps.
