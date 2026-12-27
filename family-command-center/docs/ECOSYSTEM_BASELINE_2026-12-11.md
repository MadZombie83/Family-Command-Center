# Ecosystem stable baseline — December 11, 2026

This report records the state of the three applications as they exist today, what
was verified today, what could not be verified, and where the baseline copies
are. It is a record, not a release.

Milestone identifier: `ecosystem-baseline-2026-12-11`.

Backup root (outside every repository):
`/path/to/user/FCC-Ecosystem-Backups/2026-12-11/`

Each application keeps its own version number. No version was changed by this
work, and no package was rebuilt or replaced.

## 1. Repository status

| Item | Family Command Center | Carribrary | Dishweaver (`/path/to/user/Reelcipe`) |
| --- | --- | --- | --- |
| Location | `/path/to/user/Family Command Center` | `/path/to/carribrary` | `/path/to/user/Reelcipe` |
| Version control | Git, branch `main` | **No Git repository at the root** | Git repository with **no commits** before today |
| HEAD / source | `eeed0e1` "chore(release): 0.9.7 with reading covers" | `home-library-native/` with `VERSION` = `2.0.67-preview` | 243 source files, all untracked |
| Tags | None (before today) | None | None (before today) |
| Remotes | None | None | None |
| Uncommitted changes | 19 tracked files modified (13 docs, 6 web files), many untracked files | Not applicable (no history); version folders are full copies | Everything untracked; no ignored file was staged |
| Worktree repository size | `.git` 808 MB, `.temp` 218 GB, `release/` 22 GB | 20 GB, mostly full-folder version copies | `work/` 4.2 GB excluded from Git |

### The running FCC server is older than the source

Measured today:

- The household server is process 183531, started **2026-12-11 00:27:40** from
  `/path/to/user/Family Command Center` with `node dist/server/index.js`.
- `GET /api/health` answers `"version":"0.9.6"`, while `package.json` says 0.9.7
  and `dist/` was rebuilt at 09:57 for 0.9.7.
- The database schema is already 25.

So the house is served by the **0.9.6 process started before the 0.9.7 build**,
while the static files on disk are 0.9.7. A restart loads the verified 0.9.7
build; no migration or data change is involved, because the schema is current.
The restart was **not** performed in this pass, because it changes the running
service. **Recommendation: restart the server as the first action, then re-check
`/api/health` for 0.9.7.**

Notes:

- FCC had **no tags and no remote**, so the verified working tree existed only as
  local files. The modified docs and web files were committed today so that the
  annotated baseline tag points at the verified source.
- FCC's Roku application source (`roku/`, 56 KB) and the animation rig
  (`rig/`, 1.3 MB) were untracked. They are source, and they were committed.
- Carribrary is organized as whole-folder snapshots per version, not as history.
  Creating a repository at that root is a workflow decision and was **not** made
  in this pass. Its verified copy is the source archive listed in section 5.
- Dishweaver's empty repository was given an initial commit of the 0.2.13 source.
  Generated and private folders (`node_modules/`, `work/`, `releases/`,
  `backups/`, keystores) stay out of Git through the existing `.gitignore`.
- The stray file `family-command-center.db` at the FCC project root is **not** the
  live database (the server uses `data/family-command-center.db`). It is an old,
  empty development file: 0 profiles, schema 16. It is now ignored by Git so it
  cannot be committed by accident.

## 2. Current application versions

| Application | Version | Application ID | Android versionCode | Database schema |
| --- | --- | --- | --- | --- |
| Family Command Center | 0.9.7 | `com.familycommandcenter.app` (TV: `com.familycommandcenter.tv`) | 907 | 25 (`schema_migrations`) |
| Carribrary | 2.0.67-preview | `com.household.homelibrary` | 20067 | Not verified on this machine (no library database or .NET runtime here) |
| Dishweaver | 0.2.13 | `app.reelcipe.cookbook` | 58 | Local app database; schema not inspected in this pass |

## 3. Stable commit identifiers and tags

| Application | Commit | Tag | Tag state |
| --- | --- | --- | --- |
| Family Command Center | see `git rev-parse ecosystem-baseline-2026-12-11^{commit}` | `ecosystem-baseline-2026-12-11` | Annotated, created today |
| Dishweaver | see `git rev-parse ecosystem-baseline-2026-12-11^{commit}` in `/path/to/user/Reelcipe` | `ecosystem-baseline-2026-12-11` | Annotated, created today over the initial commit |
| Carribrary | No commit. Integrity is held by the source archive SHA-256 in section 5. | None | Not possible without a repository |

The two tags share a name but live in different repositories. They are not a
shared Git history.

## 4. Compatible application version matrix

| Pair | FCC version | Companion version | Transport | Verified today |
| --- | --- | --- | --- | --- |
| FCC ↔ Dishweaver | 0.9.7 | 0.2.13 | `POST /api/reelcipe/pair`, `GET /api/reelcipe/state`, `POST /api/reelcipe/push`, `POST /api/reelcipe/pull`, `GET /api/reelcipe/recipes/:id/photo` | Yes — real FCC server plus the real Dishweaver sync worker (`tests/integration/reelcipe-sync.mjs`) |
| FCC ↔ Carribrary | 0.9.7 | 2.0.67-preview | FCC `/api/reading/*`; Carribrary `/reader-link/{code,claim,progress,state,revoke}` | No live pair. FCC's reader-link test uses its controllable fake Carribrary; the live contract test is skipped without `CARRIBRARY_LIVE_MANIFEST` |

Neither integration sends an API version number or negotiates one. Both are
version 1 by convention: the field names are the contract. A change to a field
name would break an older companion without any warning. See section 8.

## 5. Build artifact inventory and checksums

### Family Command Center 0.9.7 — `release/0.9.7/`, copied to `fcc/artifacts/0.9.7/`

`SHA256SUMS` was copied with the files and re-checked in the copy.

| Artifact | SHA-256 |
| --- | --- |
| `family-command-center-0.9.7-android.apk` | `dabe24bd13754f0b09eb076fb21b4703382bc86ed031cdc218f510e380c68909` |
| `family-command-center-0.9.7-google-tv.apk` | `d57fd0fc722ed65ad07740796277c3eadf36dedc15c6d5bc8d3c0727505fe896` |
| `family-command-center-0.9.7-windows-setup.exe` | `8e52b9c615bfed830cb3a5009467e1cfb50b2637118e2887f8a879e065f4126d` |
| `family-command-center-0.9.7-windows.zip` | `52a9487b4b94a28ca55e281fd07146760c9c6eb7bb3057fed37e12df83aed4c6` |
| `family-command-center-0.9.7-amd64.deb` | `14fc860614e8e37332e707d1edab631b112d962ba361fc5228e92abfd601aaf3` |
| `family-command-center-0.9.7-x86_64.AppImage` | `2a23363203fe19a710d761bb7c53b317f9dabdf3df472bbb10194e3350101121` |
| `family-command-center-0.9.7-x86_64.flatpak` | `8961c5ff63d3ec7ffc5fa8db82e296c4a15d431ed391d594c9f698fbb8289837` |
| `family-command-center-0.9.7-macos-universal.zip` | `4805d4cd5625b9a62f050daa504f147ae0dc19e42360a0a94fa6c49ab89b5e38` |
| `family-command-center-0.9.7-linux.tar.gz` | `51f2feb28434f90319bc1195cddbd0bfcc0205b28c0a8c7747182c90a038642c` |
| `family-command-center-0.9.7-raspberry-pi-arm64.tar.gz` | `f85b17e6eed1ece89467f1f373a5e5d178920f0b44c50736206f232fea25e1a2` |
| `family-command-center-0.9.7-raspberry-pi-arm64.img` | `48677e3d21502c20e683b90a7465dfca2517aeda7344bba237dce351ddfd03e5` |
| `family-command-center-0.9.7-tizen.wgt` | `a1ab2f5f539acbc941e529791b704c847f8dbcd74eb3dfde665caf83499636e5` |
| `family-command-center-0.9.7-roku.zip` | `3cb9f5dae3a94527240425c255accb9a91af7071ad31dc9304ffdbeb27b9723a` |
| `FCC-OS-Live-amd64.iso` | `1242993b88931caa74c6ea4fb9afdc58063c749e790ffe9e1b07fa76d2ab7d95` |
| `FCC-OS-PC-amd64.img` | `1242993b88931caa74c6ea4fb9afdc58063c749e790ffe9e1b07fa76d2ab7d95` |

The ISO and the PC image are **byte-identical**. The PC image is a copy of the
live ISO, not a separate build. This is a known limitation, not a defect to fix
during baseline work.

### Carribrary 2.0.67-preview — `release/2.0.67-preview/`, copied to `carribrary/artifacts/2.0.67-preview/`

Checksums as recorded by its own packaging script:

| Artifact | SHA-256 |
| --- | --- |
| `Carribrary-Setup-2.0.67-preview.exe` | `74784999b2917f9dad0104522f1156a7aaef5a290d623f854332e9a776ade5ea` |
| `Carribrary-Linux-x86_64-2.0.67-preview.flatpak` | `a2d352b4bba7e0de071ad05a2529224848ef50938e1019366e2806bfb06c5e2d` |
| `Carribrary-Pi-ARM64-2.0.67-preview.deb` | `817173ea4dd7d76e9523cce03cb0237b70407847d3d3b9a7fd5480d866ba28f8` |
| `Carribrary-Android-2.0.67-preview.apk` | `a43fea5269e76224e37ba96485ea0f67de69b5a2d9101d49bb7418234d3dbd0a` |
| `Carribrary-Android-2.0.67-preview.aab` | `102aa06a20c8726403c7b7b069b36e703a0cc8fd90751a899491aa19502c4bb4` |

### Dishweaver 0.2.13 — `releases/`, copied to `reelcipe/artifacts/`

| Artifact | SHA-256 |
| --- | --- |
| `dishweaver-0.2.13-debug.apk` (53,117,479 bytes) | `bcc77ea523288433d5d46b3343154f99140e0e43a99ba42ff3a9b0e6a3ee8ac1` |

### Source archives

| Archive | SHA-256 |
| --- | --- |
| `fcc/source/fcc-source-0.9.7-baseline.tar.gz` (1.9 GB, includes `.git` and `Assets/`; 36,801 entries) | recorded in `VERIFICATION.txt` |
| `carribrary/source/carribrary-source-2.0.67-preview.tar.gz` (54 MB) | `1a44d6f5f465c2da7f5210e0b0b0b7ccd13331fdb0ac83f97c22e06c6b2616ce` |
| `reelcipe/source/dishweaver-source-0.2.13-vc58.tar.gz` (69 MB) | `c6bbe76acb3b14d4bdab4804ddf6f46304645f962edb490119eb561a4deedbd0` |

## 6. Backup locations and integrity results

| Item | Location | Method | Integrity |
| --- | --- | --- | --- |
| FCC household database | `fcc/db/family-command-center-20261211-113442.db` (828.0 KB) | `npm run backup` → SQLite `VACUUM INTO` against the running server (PID 183531, port 8123) | `PRAGMA integrity_check` = `ok`; sha256 `bcdb468d3fa3e79c8d64f9a3584888f1e0c2f421fbedc9c5b69e8131b67dab1d` |
| FCC source, artwork, docs, Git history | `fcc/source/…tar.gz` | `tar` with the 218 GB `.temp` and reproducible folders excluded | Archive listing checked; SHA-256 recorded |
| FCC 0.9.7 packages | `fcc/artifacts/0.9.7/` | File copy of the whole release folder, 8.6 GB | `sha256sum -c SHA256SUMS` in the copy |
| Carribrary source | `carribrary/source/…tar.gz` | `tar` of `home-library-native/`, build output excluded | SHA-256 recorded |
| Carribrary 2.0.67-preview packages | `carribrary/artifacts/2.0.67-preview/` | File copy | Same checksums as the packaging record above |
| Carribrary last complete backup | `carribrary/artifacts/Private-Backups/` | File copy of the owner's encrypted complete backup, dated **2026-10-28** | Not decryptable here; not verified today |
| Dishweaver source | `reelcipe/source/…tar.gz` | `tar`, `work/` and build output excluded | SHA-256 recorded |
| Dishweaver 0.2.13 APK and local backups | `reelcipe/artifacts/` | File copy | APK SHA-256 matches the build record |

No database was copied with an ordinary file copy while it was open. The FCC
snapshot came from SQLite's own consistent copy mechanism.

**Household data is not in Git.** `data/` was already ignored; the missing rule
for a bare `*.db` file was added today.

**Sensitive files kept out of the backup report:** no passwords, PINs, tokens,
private notes or household names are reproduced in this document.

## 7. Isolated restoration test results

Performed today against the snapshot from section 6, in `/tmp/fcc-rehearsal`,
with the production server left untouched on port 8123:

1. `scripts/restore.mjs` verified `PRAGMA integrity_check` and the required
   tables: **passed**. Reported `profiles 4 · events 7 · chores 6`.
2. The restored database started as a real FCC server on port 8125 with LAN
   access off: `/api/health` answered `{"ok":true,"version":"0.9.7"}`.
3. Row counts read from the restored file: profiles 4, events 7, chores 6,
   recipes 0, `app_links` 0, `reader_links` 0.

Result: a consistent database restore works, and the restored server runs.

Limits of this test:

- It proves the FCC database restores. It does not prove a restore on a **different
  operating system or computer**, and it did not exercise a full machine-to-machine
  migration.
- `data/integration.key` does not exist today, so this household has no encrypted
  calendar or reader credential stored. On a future restore, that key must travel
  with the database or those links must be made again (`docs/BACKUP.md`,
  `docs/CARRIBRARY_READING.md`).
- There is no FCC end-user "portable application image" yet. Today's migration
  path is: copy the project folder and `data/`, install Node 22.5+, build, start.
- Carribrary restoration was **not** re-tested today: its live library database is
  not on this machine, the newest complete backup is dated 2026-10-28, and this
  machine has no .NET runtime to run its test suite or recovery tool.

## 8. Existing regression test results

| Application | Command | Result today |
| --- | --- | --- |
| FCC | `npm run typecheck` | Pass |
| FCC | `npm test` (run twice: before and after the baseline commits) | **258 tests, 257 pass, 0 fail, 1 skipped** (the skipped test is the live Carribrary contract test) |
| FCC | `node --import tsx tests/integration/reelcipe-sync.mjs` | **Pass** — real FCC server, real Dishweaver worker: pairing, upload, two-sided edit conflict, *Use theirs*, meal-plan servings, planned-recipe protection, FCC deletion propagation |
| Dishweaver | `npm test` | **231 tests, 231 pass, 0 fail** (29 files) |
| Carribrary | `.NET` test executable | **Not run.** No `dotnet` runtime on this machine. Last recorded run in `.tools/259-native-result.json` is exit 0; that is historical evidence, not today's check |

The cross-app check was broken before this pass: it imported the phone source
from a sibling folder named `reelcipe/`, which no longer exists under that name.
It now finds `reelcipe/` or `Reelcipe/`, or takes `DISHWEAVER_ROOT`. This is the
only code change made to a test in this pass.

Not verified today:

- Any install or upgrade on a physical phone, TV or TV box.
- FCC OS boot from USB.
- The fresh-install discovery → server → profile → PIN flow.
- Live FCC ↔ Carribrary reading sync.
- Carribrary's own suite, Android build, and complete backup/restore.
- Carribrary or Dishweaver behavior on Windows.
- Any cross-household or multi-device network test.

## 9. Cross-application regression coverage: what exists and what does not

Covered by automated tests in the source:

- FCC ↔ Dishweaver: pairing and token enforcement, idempotent push, adoption
  without duplicates, two-sided conflicts, deletion that spares a planned meal,
  shared plan, categories and aliases, revocation. Today's integration run adds
  the real worker against a real FCC server.
- FCC ↔ Carribrary: two-household isolation, two readers in one household, a
  reader in another household, two-way page updates, replay, outage retry,
  cache expiry, concurrent conflict, unlinked and TV access, revocation, restart
  persistence, disconnect, and consent scopes. Uses a fake Carribrary endpoint.
- Independent operation: each application has its own database and starts without
  the others. FCC has no mandatory integration; no test starts Carribrary or
  Dishweaver to boot FCC.

Not covered by any automated test:

- A real Carribrary server (the live contract test is skipped by default).
- Reading session synchronization (not implemented; only current page, total and
  finished state are written).
- Category deletion handling across FCC and Dishweaver.
- Image pull from FCC to Dishweaver (one-way today).
- Concurrent edits from more than two clients at once.
- Credential expiry and revocation on a real network with a real clock.
- Machine-to-machine migration of FCC with integrations live.
- Integration outage during a database restore.

Do not describe the untested rows as working.

## 10. Known defects and limitations

1. **No off-machine copy of any repository.** FCC and Dishweaver have no Git
   remote. Today's baseline folder is on the same physical disk.
2. **Carribrary has no version history.** Its "history" is 20 GB of full folder
   copies, which drift and cannot be compared.
3. **Carribrary's newest complete backup is six weeks old** (2026-10-28) and was
   not verified today.
4. **FCC `.temp` is 218 GB** and the disk is 90% full (49 GB free). This blocks
   large new builds and weakens backup headroom.
5. **FCC OS PC image is a byte copy of the live ISO.**
6. **FCC and Dishweaver APKs are signed with Android debug keys** (see section 10).
7. **No API version handshake** in either integration.
8. **Dishweaver cover images travel one way** (Dishweaver → FCC).
9. **Meal planning stays in FCC**; Dishweaver has no meal model.
10. **FCC has no background push**; a closed app receives nothing.
11. **Reading bridge**: progress only; no sessions, notes, streaks, goals, loans or
    holds. FCC's documentation records that Carribrary 2.0.66 issues only
    `reading:read`/`reading:write`; the 2.0.67 grant list was not exercised today,
    so treat any wider grant as unproven.
12. **One Carribrary library per FCC profile.**
13. **FCC's Android app has `allowBackup=false`**, so Android backup does not keep
    its saved server address. An uninstall always means a fresh setup.
14. **Carribrary preview and production share one application ID**, so a preview
    APK replaces a production install of the same code.
15. **No automated versionCode guard** in any of the three release pipelines.

## 11. Android release versioning audit

Measured from the shipped APKs with `aapt2` and `apksigner` today.

| Application | Package | versionCode | versionName | Signer certificate SHA-256 |
| --- | --- | --- | --- | --- |
| FCC phone | `com.familycommandcenter.app` | 907 | 0.9.7 | `0c9231d42d4edcc61ffcf956c716a75c2344c3192b3b450a7e973c78bacdb705` (CN=Android Debug) |
| FCC TV | `com.familycommandcenter.tv` | 907 | 0.9.7 | `0c9231d42d4edcc61ffcf956c716a75c2344c3192b3b450a7e973c78bacdb705` (same key) |
| Dishweaver | `app.reelcipe.cookbook` | 58 | 0.2.13 | `5b2032e2d087141c3eff53d8a84a4d81b45d9814197292566ef1cac596a86258` (CN=Android Debug) |
| Carribrary | `com.household.homelibrary` | 20067 | 2.0.67-preview | `323e070c7c70edf0f36617466756c5a69a1506d1b521b74e713e18343aa4830a` (CN=Home Library Household App) |

Findings:

- **FCC versionCode is computed**, `major*10000 + minor*100 + patch`, in
  `scripts/build-android.mjs` and checked against the manifest by
  `tests/release-version.test.ts`. It rises with every normal version. It can
  collide if a patch number reaches 100: 0.9.100 and 0.10.0 both give 1000.
  A three-digit patch is unlikely, but the rule has no guard.
- **Dishweaver's versionCode is typed by hand** in `android/app/build.gradle`
  (58 today). It rose correctly from 55 to 58 across releases, but only because
  each release remembered to edit it. Nothing checks it.
- **Carribrary's versionCode is computed** (20067) from its own version script and
  matches its release convention.
- **FCC and Dishweaver are debug-signed.** A debug key is not a production
  identity. It is not protected, it can be regenerated by any machine, and Google
  Play will not accept it. Worse, FCC's build script **creates a new debug
  keystore when the file is missing**. If `~/.android/debug.keystore` is lost or
  a build runs on a new machine, the next APK has a different signature and
  Android demands an uninstall, which clears the saved server address. This is the
  same class of failure as the recent downgrade.
- **No pipeline refuses a downgrade.** Android enforces this at install time by
  refusing the package, which is how an update turns into an uninstall. Nothing
  warns the builder before distribution.
- **Signing keys were local only.** FCC's key lived in `~/.android/debug.keystore`
  and Dishweaver's in `work/android-build/debug.keystore`, which Git ignores.
  Carribrary's release identity is `~/Carribrary/.tools/signing/`. All three were
  copied today to `keys/` in the backup folder, mode 0600, outside every
  repository. Back that folder up separately and keep it off shared storage: it
  is the only way a future APK can install over an existing one.
- Settings survive a normal in-place upgrade because the package name and signer
  stay the same. They do not survive an uninstall.

Recommended guards, not implemented in this pass:

1. Store the highest published versionCode per package in a small tracked file;
   make each Android build fail when the new code is not higher.
2. Make the build fail when a release keystore is missing instead of creating one.
3. Move FCC and Dishweaver to dedicated release keystores, copied to offline
   media, and record their certificate fingerprints here. Do not rotate an
   existing installed key without a migration plan.
4. Keep a distinct application ID suffix for preview builds (`…​.preview`) so a
   preview can never replace a production install.
5. Split channels explicitly: debug (`…​.debug`), beta (same ID, higher code,
   beta track), production.

## 12. Integration security findings

Verified in code and docs:

- Dishweaver pairing uses a one-time secret in the QR (10-minute life) or a
  six-digit fallback, exchanged for a long-lived token stored server-side only as
  a SHA-256 hash. Twelve attempts per address per ten minutes, counted in the
  database. The approving profile's `edit_recipes` permission and the link's own
  active state are both re-checked on every call. Revocation is immediate.
- FCC reader links store an encrypted Carribrary token under the FCC installation
  key, plus an explicit scope list; `reading:progress` is required before a link
  can be saved. A `401`/`403` clears the cache, outbox, receipts and token at
  once. Remote addresses must use HTTPS; plain HTTP is allowed only for loopback,
  RFC 1918, link-local/ULA and `.local`/`.lan` names. The preview and link routes
  reject any request that carries a passphrase, recovery code or vault key.
- Sync requests carry bearer tokens, not cookies. `POST /api/reelcipe/*` is the
  only cross-origin write surface and echoes the origin only for
  token-authenticated calls.
- Household isolation is enforced by profile-scoped queries; FCC's reading test
  builds two households and proves neither sees the other's reader.

Gaps and risks:

1. **No server identity check on the FCC side of the Carribrary link.** FCC trusts
   whatever answers at the address the person typed, and a valid pairing code
   proves only that *a* server issued it. A household member who is tricked into
   entering a hostile address and code would link to the wrong library. A
   published public key or a signed server identity would close this.
2. **No API version negotiation**, so a companion newer than the server (or the
   reverse) is not detected. It fails on a missing field instead.
3. **The live Carribrary contract is untested**; the fake endpoint cannot prove
   that Carribrary itself enforces the consent scope.
4. **The installation key is a single point of failure.** If it is lost, every
   encrypted credential is unreadable, and FCC treats that as lost authorization
   (correct, but silent to the household until they open the page).
5. **Integration outage during a restore** was not tested; queued writes and
   receipts are in the same database, which should make it safe, but this is
   reasoning, not evidence.
6. **Debug-signed APKs** (section 11) let anyone with the public debug key build a
   package that Android accepts as an update to a household's installed app. This
   is the most serious release-security finding in this report.

## 13. Accessibility gap assessment

Present:

- FCC: labelled controls, live regions, focus handling and contrast checks on the
  reading screens (documented in `docs/CARRIBRARY_READING.md`); `aria` usage and
  reduced-motion handling across the web app; readability font option; TV remote
  navigation.
- Dishweaver: a browser accessibility suite (`tests/accessibility-browser.mjs`)
  that runs in the seven-suite browser pass.
- Carribrary: a `security-accessibility-ui.mjs` browser check.

Missing or unproven:

- **No axe-core scan, no screen-reader session and no TalkBack run** on any of the
  three applications. No WCAG 2.2 AA conformance claim can be made.
- No measurement of touch target sizes, focus visibility on every page, or text
  scaling at 200%.
- No reduced-motion coverage check for every animation channel (weather, seasonal
  showings, TV transitions).
- No accessible-authentication review of the FCC PIN and profile screens.
- No household-, device- or profile-level accessibility preferences; settings are
  per screen today.
- No independent usability test with people with disabilities.
- Flashing and animation safety: the seasonal scenes have an idle window and a
  pause, but no documented photosensitivity limit audit.

These are recommendations, not findings of failure.

## 14. Remote connectivity architecture recommendation

Problem: households behind CGNAT cannot accept inbound connections, and no
mandatory port forwarding, public IPv4, or cloud account is acceptable.

Facts about today's system:

- LAN discovery uses DNS-SD (`_fcc._tcp.local`) and works without the internet.
- FCC already supports Caddy with DuckDNS for a public HTTPS origin. That works
  only where an inbound port can be reached, so it does not solve CGNAT.
- Carribrary has its own Caddy/DuckDNS guidance and a public-origin claim check.
- Both applications authenticate users themselves; neither relies on the network
  path for identity.

Recommendation, in order:

1. **Keep direct local connections first.** Discovery plus the LAN address stays
   the default. No household traffic should leave the house when both ends are on
   the same network. This needs split-horizon name resolution so a remote hostname
   still resolves locally when the device is at home.
2. **Adopt a WireGuard-based mesh as the primary remote path.** Tailscale is the
   lowest-effort option to evaluate first (free personal tier, no port forwarding,
   works through CGNAT, per-device identity, ACLs per device, IPv4 and IPv6). The
   tunnel is end-to-end between the household server and the member's device;
   Tailscale's coordination server sees metadata, not application payload. It
   covers Android and television clients only where a Tailscale client exists, so
   it suits family phones, laptops and the FCC Home Hub, not a stock TV.
3. **Evaluate Cloudflare Tunnel as the secondary, browser-oriented path.** It
   works through CGNAT with no inbound port and gives a public HTTPS name for a
   browser or a TV with no VPN client. Be precise about encryption: Cloudflare
   terminates TLS at its edge, so application traffic is **not** end-to-end
   encrypted between the household server and the visitor unless the application
   adds its own layer. Do not describe it as end-to-end.
4. **Do not build a custom relay** until 2 and 3 are measured. A self-hosted relay
   is the fallback for a household that rejects both vendors, and it carries real
   operating cost.

Shared-agent design, if a choice is made later:

- One small agent per household server, started by the existing service manager.
- One route per application, enabled and authorized separately, so exposing
  Dishweaver never exposes FCC financial pages.
- Each application keeps its own sign-in. The agent never issues application
  sessions and never sees them.
- Local discovery and direct LAN remain available when the agent is down.
- Health state is visible in Settings, with a clear "local only" state.

Evaluation items still open: commercial terms and acceptable-use rules, monthly
cost at 1/10/100/1000 households, bandwidth for photo sync and TV streaming,
whether Android TV and Roku clients can use the chosen path, and how a household
revokes a device. Do not change the working Caddy or DuckDNS setup until a
replacement has been tested on the real network.

## 15. Recommended next implementation priorities

1. **Copy today's baseline off this computer** (external drive or NAS). It is
   currently only on the same disk. This is the highest-value, lowest-risk action.
2. **Make a fresh Carribrary complete backup** on the machine that holds the
   library, and verify it with `--verify-complete-backup`. Today's newest is six
   weeks old and unverified.
3. **Put Carribrary under version control**, or at minimum archive each version
   folder with checksums. The current 12 GB of drifted copies is the weakest link
   in the ecosystem.
4. **Add the versionCode guard** to FCC and Dishweaver builds, then move both to
   release keystores and record the fingerprints.
5. **Free disk space** (`.temp`, old release folders) before the next build round.
6. **Run one physical-device pass**: fresh FCC install, discovery, profile, PIN,
   and an upgrade over the installed APK without uninstalling.
7. **Run the live Carribrary contract test** with a real server and record it.
8. **Accessibility audit** with axe, TalkBack and one screen-reader user, before
   any conformance claim.
9. **Connectivity prototype** on one household behind CGNAT, measured, before any
   production infrastructure work.

## 16. Files changed during this assignment

Family Command Center:

- `.gitignore` — ignore bare database files.
- `tests/integration/reelcipe-sync.mjs` — find the Dishweaver checkout (`reelcipe/`,
  `Reelcipe/`, or `DISHWEAVER_ROOT`).
- `docs/ECOSYSTEM_BASELINE_2026-12-11.md` — this report.
- `docs/ecosystem-baseline-2026-12-11.json` — machine-readable manifest.
- `docs/ECOSYSTEM_RECOVERY.md` — recovery procedure.
- A baseline commit of the 13 modified docs and 6 modified web files that were
  already in the working tree, plus the untracked `roku/` and `rig/` source.
- Annotated tag `ecosystem-baseline-2026-12-11`.

Dishweaver:

- Initial commit of the existing 0.2.13 source and an annotated tag with the same
  name. No source file was changed.

Carribrary:

- No source change. No repository was created.

Outside the repositories:

- `/path/to/user/FCC-Ecosystem-Backups/2026-12-11/` — database snapshot, source
  archives, package copies, signing keys (`keys/`, mode 0600) and the
  `VERIFICATION.txt` checksum list.
