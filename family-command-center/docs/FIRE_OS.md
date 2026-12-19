# Amazon Fire tablets and Fire TV

Family Command Center runs on Fire OS as a thin WebView app. The household
server does the work; the app stores only the server address, its session cookie
and the local screen key. No Google Play services, Amazon login or cloud service
is used.

## Packages and supported devices

| Target | Package | Minimum | Notes |
| --- | --- | --- | --- |
| Fire tablets | `com.familycommandcenter.app` | Fire OS 6 (Android 7.1) | The same app as the Android phone/tablet build. Camera QR scanning, notifications and local server search are included. |
| Fire TV, Fire TV Stick, Fire OS televisions | `com.familycommandcenter.tv` | Fire OS 5 (Android 5.1) | Landscape Leanback app with remote navigation, no camera permission and no touchscreen requirement. |

The Amazon Appstore accepts an APK or an AAB. These builds produce signed APKs,
which need no bundler or Google Play tooling. The tablet and TV binaries use
different application IDs, so they are **two app listings**. Amazon allows
multiple binaries in one listing only when they share a package name. FCC keeps
the TV package separate so a television cannot inherit a tablet's saved server
or household session.

The TV manifest declares:

- `android.software.leanback` and a `LEANBACK_LAUNCHER` activity.
- `android.hardware.touchscreen` as **not required**, so Amazon can classify the
  binary for Fire TV.
- Landscape orientation and no camera or notification permission.

The tablet manifest requests camera and notification permissions, and marks the
camera features as optional. Fire OS can install it on a tablet without a
camera.

## Build

Requirements: JDK 17 or newer and an Android SDK with Platform 34+ and
Build-Tools 34+. The build detects `.tools/jdk17` and `.tools/android-sdk`
automatically. It also uses `JAVA_HOME` and a JDK or SDK passed with `--jdk`
and `--sdk`.

```bash
npm run amazon:build -- --sdk "$HOME/Android/Sdk"
```

This writes:

```text
android/build-fire-tablet/family-command-center-fire-tablet.apk
android/build-fire-tv/family-command-center-fire-tv.apk
```

For one target:

```bash
npm run fire-tablet:build -- --sdk "$HOME/Android/Sdk"
npm run fire-tv:build -- --sdk "$HOME/Android/Sdk"
```

The default output is **debug signed**, suitable only for device checks. A debug
APK is not a store submission.

## Release signing

Amazon identifies updates by the application ID and signing key. Keep one release
key for every future update. Do not commit it or its passwords.

Create it once, outside the repository:

```bash
keytool -genkeypair \
  -keystore "$HOME/fcc-release.jks" \
  -alias fcc-release \
  -keyalg RSA -keysize 4096 -validity 10000
```

Then build both store APKs:

```bash
export FCC_ANDROID_KEYSTORE="$HOME/fcc-release.jks"
export FCC_ANDROID_STORE_PASS='...'
export FCC_ANDROID_KEY_ALIAS='fcc-release'
# Optional when the key password is the same as the store password:
# export FCC_ANDROID_KEY_PASS='...'

npm run amazon:build -- --sdk "$HOME/Android/Sdk" --release
```

PKCS#12 keystores normally use the store password for the key too. If the
keystore has a separate key password, set `FCC_ANDROID_KEY_PASS`.

The builder refuses `--release` without a keystore and passwords, and writes
`signing: "release"` in each `build-info.json`. Verify the certificate:

```bash
apksigner verify --print-certs \
  android/build-fire-tv/family-command-center-fire-tv.apk
```

Check the manifest values before upload:

```bash
aapt2 dump badging \
  android/build-fire-tv/family-command-center-fire-tv.apk
```

Expect `minSdkVersion:'22'`, `targetSdkVersion:'34'`, package
`com.familycommandcenter.tv`, `leanback-launchable-activity`, and
`uses-feature-not-required: android.hardware.touchscreen`.

## Amazon Appstore submission

1. Create one app listing for the tablet APK (`com.familycommandcenter.app`)
   and one for the TV APK (`com.familycommandcenter.tv`). Do not put both in one
   listing: Amazon requires the same package name for multiple binaries, and
   the separate TV package is deliberate.
2. On the **Supported devices** page, select Fire tablets for the tablet listing
   and Fire TV devices for the TV listing. The touchscreen manifest helps Amazon
   filter, but the console selection is still required.
3. Use the same version name and version code across both binaries. The code
   comes from `package.json` at build time; both currently report `10000` for
   `1.0.0`. Increase it for every submission.
4. Provide the store text, content rating, privacy-policy URL, support contact
   and export answers.
5. Add 3 to 10 screenshots for each target. Three sample screenshots for each
   target are in `store/amazon/`. Fire TV screenshots must be 1920 × 1080
   landscape. Fire tablet screenshots can be 1920 × 1080.
6. Fire TV needs a 1280 × 720 PNG app icon with no transparency and a
   1920 × 1080 background image. The tablet app needs transparent 114 × 114 and
   512 × 512 PNG icons. Source images are in `store/amazon/`.
7. Test with the **Amazon App Tester** or on a Fire device before submitting.

### Reviewer access is a real requirement

FCC is self-hosted and has no public account system. An Amazon reviewer cannot
open a household unless you provide one.

Prepare a separate review server before submission:

- Public HTTPS, reachable from the internet, with a valid certificate.
- Sample household data only. Do not use a real family's database.
- One parent test profile. Give Amazon its PIN and password in the reviewer
  notes, never in the store description.
- A short note that the app asks for the server address on first launch.
- For the TV app, the reviewer can choose **Enter a PIN** and use the parent
  test profile's PIN. If you want them to test QR approval too, also provide a
  signed-in FCC phone or a recording of that step.
- Remove the review household after the review.

Without this access, Amazon can only test the connection screen. That is a
submission risk, not a code problem.

### Store assets

```text
store/amazon/
  fire-tv/icon-1280x720.png          required, RGB, no transparency
  fire-tv/background-1920x1080.jpg   required, no text or logo
  tablet/icon-114.png                required, transparent
  tablet/icon-512.png                required, transparent
  tablet/promotional-1024x500.jpg    optional tablet promotion
  fire-tv/screenshot-1-my-day.png    sample, 1920 × 1080
  fire-tv/screenshot-2-calendar.png  sample, 1920 × 1080
  fire-tv/screenshot-3-kitchen.png   sample, 1920 × 1080
  tablet/screenshot-1-dashboard.png  sample, 1920 × 1080
  tablet/screenshot-2-calendar.png   sample, 1920 × 1080
  tablet/screenshot-3-groceries.png  sample, 1920 × 1080
```

The Fire TV icon has its title inside Amazon's 882 × 448 safe area. Replace the
art if the household uses custom branding.

The sample screenshots show the seeded **Preview House** household. They contain
no real names, PINs, server addresses or personal calendar entries. Replace them
with your own review household if you prefer; keep the 1920 × 1080 RGB format.

## Fire TV remote check

1. Install the TV APK on a Fire TV Stick or Fire TV.
2. Start FCC. Use the D-pad to select the server, or search the local network.
3. Approve the QR from a signed-in parent's phone, or choose **Enter a PIN** and
   use the parent PIN. The Fire TV shell opens the server's connection page.
4. Choose a profile with the D-pad and OK. Enter the PIN with the number keys if
   the remote has them.
5. Confirm these controls work:
   - Up/Down/Left/Right move a visible focus ring.
   - OK selects the focused control.
   - Back closes a dialog first, then returns through pages.
   - Menu opens profile, server and exit choices on remotes that have it.
6. Open **Kiosk mode** and leave it running for at least five minutes. Confirm
   the clock, calendar and chores update, and the screen does not sleep.
7. On a screen set to **Interactive remote**, tick a chore or grocery and confirm
   the phone sees it. Set the screen to **Display only** and confirm the TV shows
   no action buttons.

## Fire tablet check

1. Install the tablet APK. Android may ask to allow installs from the file
   manager used to open it.
2. Enter the server address. Confirm local discovery, camera QR scanning and
   the sign-in page work.
3. Rotate between portrait and landscape. Confirm the layout and keyboard stay
   usable.
4. Enable notifications and confirm the Fire tablet receives a household alert.
5. Check the navigation bar and multi-window/soft-key behavior; the app uses the
   normal Fire OS window, not a full-screen game mode.

## Current limits

- These APKs were compiled and inspected, not installed on physical Fire
  hardware. Amazon compatibility testing remains required.
- The app has no Fire TV voice-search integration, Amazon catalog deep links,
  in-app purchases or Second Screen features. It does not need them for a
  WebView household app.
- The Fire TV app still needs Android System WebView (Amazon WebView on Fire OS).
  A device without a usable WebView shows a native error.
- The app is self-hosted. The Amazon listing must explain that the household
  needs its own FCC server on the same network or a public HTTPS address.

## Official references

- [Device filtering and compatibility](https://developer.amazon.com/docs/app-submission/device-filtering-and-compatibility)
- [Submit an app](https://developer.amazon.com/docs/app-submission/submitting-apps-to-amazon-appstore)
- [Store listing assets](https://developer.amazon.com/docs/app-submission/add-store-listing-information)
- [Fire TV test criteria](https://developer.amazon.com/docs/app-testing/test-criteria)
- [Fire TV web apps](https://developer.amazon.com/docs/fire-tv/getting-started-with-web-apps)
