FCC Countryside Weather Pack v1
================================
16 pre-rendered WebP images: 4 weather conditions x 4 times of day.

Expected fixed south-facing camera:
  Dawn = rising sun / warm east-side glow to the left.
  Day = high daytime sun / daylight.
  Dusk = setting sun to the right.
  Night = moonlit night.

Cloudy, rainy, snowy dawn scenes deliberately use diffuse left/east sunrise lighting,
since the sun is obscured in those weather conditions.

This is a starter 1280x720 still-image pack, not a complete weather engine.
Do not embed festive animations into these still backgrounds. Render holiday effects
as optional separately controlled overlays (with reduced-motion support).

Mapping is defined in manifest.json. FCC should use its existing weather service
and local sunrise/sunset computations to select the variant. Cache images locally,
respect each device's kiosk mode, and honor custom background brightness and fit
controls. Weather must never be a prerequisite for the dashboard to load.
