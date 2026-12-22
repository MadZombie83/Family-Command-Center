# Security policy

Family Command Center (FCC) is a self-hosted household organizer. It stores
household calendars, chores, rewards, groceries, recipes, meal plans, bills,
trips, family messages, profiles, weather locations and reading progress.
Optional provider credentials (calendar, weather) are encrypted on the server.
Treat all household data, profiles, invite links, kiosk device grants and
backups as private.

## Report a vulnerability privately

Email **chezburbermerch@gmail.com** with the subject **FCC security report**.
Do not open a public issue for a suspected vulnerability. Do not publish
exploit details, live credentials, private household links, personal records,
invite codes, kiosk grants or backups.

If a credential was exposed, revoke or rotate it with the relevant service and
remove the public post. Deleting a post does not invalidate a credential or
erase copies that others may have made.

## What to include

- The affected version (`1.0.0` or a later release) or commit.
- The affected part: server API, web/PWA, Android or TV client, Roku channel,
  Tizen widget, FCC OS appliance, Carribrary/Dishweaver sync, or setup wizard.
- Safe steps to reproduce using **fictional household records**.
- The impact you expect, and any proof-of-concept you can share safely.
- Your preferred contact name and whether you want credit.

Never send passwords, signing keys, passwords to provider accounts, household
databases, full backups, invite links or personal records.

## Response time goal

Chezburber Studios is a small independent studio. We aim to:

- acknowledge a private report within **3 business days**;
- give an initial assessment (scope, severity, next step) within **10 business days**;
- tell you when a fix or mitigation is planned or released.

These are goals, not guarantees. There is no paid bounty program.

## Scope

In scope: source in this repository, release packages built from it, household
authentication and sessions, invite and pairing flows, kiosk device grants,
provider credential storage, outbound URL handling, Carribrary and Dishweaver
sync endpoints, Caddy/public-sharing setup and the FCC OS appliance scripts.

Out of scope: vulnerabilities in third-party dependencies (report them
upstream; tell us so we can update), attacks that need physical access to an
unlocked device, denial of service against a household server you do not own,
social engineering, and third-party calendar, weather or media services.

## Safe harbor

We support good-faith security research. If you test only on your own test
install with fictional household data, do not access other people's servers or
records, do not destroy or change data that is not yours, and give us a
reasonable time to fix the issue before public disclosure, Chezburber Studios
will not pursue legal action against you for that research. This safe harbor
does not protect actions that break the law, violate privacy or harm other
users.

## Automated scanning is not a security certification

This repository uses automated tools (Gitleaks, Semgrep Community Edition,
OSV-Scanner, Trivy, OWASP ZAP and fast-check fuzzing) in CI, in local scripts
and in a pre-commit hook. Automated scan results help find issues, but they are
**not** an independent third-party security audit, penetration test or
certification. A clean scan does not prove that the software is secure.

The [December 13 source review](family-command-center/docs/REVIEW_2026-12-13.md)
is an internal review record, not a penetration test or a certification.

See [docs/security/assessment-1.0.0.md](docs/security/assessment-1.0.0.md) for
the current security assessment and [docs/security/findings-register.md](docs/security/findings-register.md)
for open findings. Run the local pipeline with `bash scripts/security/run-all.sh`
from the repository root.
