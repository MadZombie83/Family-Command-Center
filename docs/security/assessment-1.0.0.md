# Security assessment — Family Command Center 1.0.0

- **Version:** 1.0.0
- **Commit tested:** `b039ac0a7aaefe2630d9321c616377d69a52ec52` (default branch `main`, 2026-12-20)
- **Assessment date:** 2026-12-21
- **Assessment ID:** SEC-ASSESS-FCC-2026-12-21-1
- **Data handled:** household calendars, chores, rewards, groceries, recipes, meal plans, bills, trips, family messages, profiles, reading progress, weather locations, invite/pairing codes, kiosk device grants, encrypted calendar/weather provider credentials, backups
- **Important:** Automated scanning is **not** an independent third-party security certification. This report records automated tool results, triage and known gaps only.

## 1. Summary

| Item | Result |
| --- | --- |
| Release gate (`node scripts/security/release-gate.mjs`) | **PASS** (no open critical/high findings; one medium open) |
| Tool runs | Gitleaks pass, Semgrep pass (no ERROR-level), OSV-Scanner pass, Trivy pass, fuzz pass |
| Findings (register) | Critical 0, High 0, Medium 1 open, Low 3 open, False positives 6 (incl. 2 Gitleaks allowlisted groups) |
| Not executed | OWASP ZAP baseline (no Docker locally; CI job added), CI workflows (not pushed), full typecheck/test suite in this setup |

## 2. Tool results

All tools were installed from `docs/security/tool-versions.lock` with checksum verification. Reports were redacted.

| Tool | Version | Command | Result | Notes |
| --- | --- | --- | --- | --- |
| Gitleaks | 8.30.1 | `bash scripts/security/run-gitleaks.sh` | PASS | Initially 14 history + 14 tree hits: Go module `h1:` checksums and Debian `passwd` package entries in FCC OS licensing inventories (SEC-FCC-004), and localStorage cache-key name constants (SEC-FCC-005). Verified false positives; allowlisted by exact line patterns in `.gitleaks.toml`. Re-run: 0 findings |
| Semgrep CE | 1.190.0 | `bash scripts/security/run-semgrep.sh` | PASS (0 ERROR) | 13 warnings triaged in SEC-FCC-006..013: exported launcher activities, GCM tag length, JSON response write and 0o700 chmod are false positives with evidence; CORS reflection (medium) and local tooling URL/RegExp items are open low/medium findings |
| OSV-Scanner | 2.8.0 | `bash scripts/security/run-osv.sh` | PASS | 0 known vulnerabilities in `family-command-center/package-lock.json` |
| Trivy | 0.77.0 | `bash scripts/security/run-trivy.sh` | PASS | Filesystem/config scan: 0 HIGH/CRITICAL, 0 other misconfigurations; no container image |
| fast-check fuzz | 5.0.1 | `npm run fuzz` (`tests/fuzz/outbound.fuzz.test.ts`) | PASS | 4 properties, 300 runs each: outbound address guard returns boolean for arbitrary strings, always blocks link-local/metadata addresses, allows public addresses, blocks all of 169.254.0.0/16 |
| OWASP ZAP baseline | 2.17.1 image `sha256:d0fa...` | `run-zap-baseline.sh` / CI job | **NOT RUN** | No Docker engine in the audit environment. CI job added: `npm ci && npm run build && npm start` loopback server at `http://127.0.0.1:8123/` (first-run setup page, no household data) |
| Trivy image | 0.77.0 | `run-trivy.sh --image` | NOT APPLICABLE | No Dockerfile/compose/OCI image |
| AFL++ | — | — | NOT APPLICABLE | No C/C++ code |

## 3. Changes made in this setup

- Added `.github/workflows/security.yml` (Gitleaks, Semgrep, OSV-Scanner, Trivy, typecheck + unit + fuzz tests job, loopback ZAP baseline job, release gate job). No CI workflow existed before.
- Added `.github/dependabot.yml` for npm (`family-command-center`) and GitHub Actions, with cooldown.
- Added `.gitleaks.toml` with evidence-backed false-positive allowlists (SEC-FCC-004, SEC-FCC-005), `.githooks/pre-commit`, `scripts/security/`, `docs/security/tool-versions.lock`, `.gitignore` entries and the local toolkit.
- Added fuzz target `family-command-center/tests/fuzz/outbound.fuzz.test.ts` and the `fuzz` script with exact `fast-check@5.0.1`.
- Rewrote `SECURITY.md` to add response-time goal, scope, safe harbor and the certification note; kept the link to the internal December 13 review.
- Existing security tests (`tests/security.test.ts`, public access/proxy/weather tests, etc.) were kept and reused.

## 4. Findings and triage

Full fields are in `docs/security/findings-register.md`.

- **SEC-FCC-007 (medium, open):** `server/routes/reelcipe-sync.ts:40` reflects any request `Origin` in `Access-Control-Allow-Origin` for the Dishweaver sync API. Requests still require a pairing bearer token. Restrict origins to the Capacitor app/configured web origin and add a test. Not a release blocker (medium); fix recommended before the next release.
- **SEC-FCC-004/005 (false positives, allowlisted):** FCC OS licensing inventory files and localStorage key names; evidence recorded and allowlist patterns match only those lines.
- **SEC-FCC-006/008/009/012 (false positives):** exported launcher activities (phone + TV), AES-GCM tag length (setAuthTag called with stored 16-byte tag), JSON response from internal inject, and 0o700 owner-only chmod. Evidence recorded.
- **SEC-FCC-010/011/013 (low, open):** constructed URLs in tray/licensing scripts; appliance shell allows http for a configured household URL; RegExp from non-literal input in the Raspberry Pi image build script.

## 5. Exclusions, tool failures and untested areas

- **Tool failures:** none during the local run.
- **Excluded from Semgrep:** `node_modules`, `.git`, `.security-tools`, `security-reports`, `docs/security`, `dist`, `build`, `release`, `.gradle`, files over 2 MB.
- **Semgrep rules:** community registry rulesets fetched at run time (engine pinned, rule content not content-pinned).
- **Untested:** OWASP ZAP baseline (no Docker here); CI workflows; full typecheck/unit suite in this setup; Tizen/Android/Roku/Windows/Linux packages and FCC OS image; provider integrations (calendar, weather) and Caddy public sharing with real certificates.
- **No real household records, provider credentials or invite codes were used.**

## 6. Regression and verification

- Fuzz target: PASS (4/4 properties, 300 runs each).
- Existing unit/security tests are unchanged; the new CI tests job runs `npm run typecheck`, `npm test` and `npm run fuzz` in `family-command-center/`.
- Local pipeline: `bash scripts/security/run-all.sh` → all tools pass after the Gitleaks allowlist and register wording fixes.
- Release gate: PASS (one medium, three low open).
