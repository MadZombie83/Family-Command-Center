# Shared background rendering (0.6.5)

The old owner was `body::before`: a fixed pseudo-element at z-index -1 with
inset-based sizing and forced `cover`. The background was not deliberately a
Calendar or Settings background, but document stacking could hide that negative
layer, and inset width changed when a scrollbar appeared. The browser test
measured 1270px for the old inset-sized surface in a 1280px viewport. Forced
Cover also cropped a landscape whenever screen/image aspect ratios differed.
Earlier kiosk roots painted their own opaque backdrop. Those roots now stay
transparent and use the same shared surface as every other route.

`ViewportBackground` renders one explicit `.app-backdrop` outside React route
content, at viewport origin with 100vw width and 100dvh height (100vh fallback).
It uses positive stacking below `.application-content`. Neither document height,
page scrolling, panel animation nor kiosk pixel shifting owns the image. When
the application root enters fullscreen, the portal moves into that root; on
exit it returns to body. Image settings remain CSS variables on html.

The existing image, baked blur, tint, theme, contrast checks and panel opacity
pipeline are retained. Selecting an image or changing its fit/position does not
automatically change the user's visual adjustments. No new brightness, opacity
or color adjustments were introduced.

- Cover fills the viewport and deliberately crops edges, using the saved position.
- Contain preserves image proportions and shows the whole picture. Remaining
  space uses the existing theme background color beneath the same tint.
- Stretch uses 100% width and height, with no cropping and altered proportions.
- Old saved backgrounds default to Cover and center, without losing the image.

Fit and image position are saved with local appearance and, when published by a
household manager, with the server display appearance. Paired TVs follow the
shared configuration. Browser kiosks retain the browser's selected look when
switching modes. A TV with no shared look falls back to its existing saved look.

Verification uses a marked 1600×800 test image and compares decoded viewport
pixels across Calendar, Settings and Cookbook, before and after scrolling, and
with calendar, chore, grocery and trip kiosk panels. The matrix covers Cover,
Contain and Stretch at desktop, full-HD, portrait-phone and landscape-phone
resolutions. Fullscreen entry/exit, resizing, settings persistence and avatar
editing are checked separately. Browser scrollbar chrome is excluded from image
comparisons; no UI adjustment settings are changed to make the tests pass.

The editor and shared appearance schema use the same 1,800,000-character data
URL budget. The earlier 720,000-character server limit was smaller than the
editor's accepted images and could prevent a full-sized selected image from
being published to the TV. Recipe-photo limits are unchanged.
