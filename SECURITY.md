# Report a security concern privately

Email **chezburbermerch@gmail.com** with subject **FCC security report**.
Describe the source version and safe reproduction steps using fictional records.
Do not publish exploit details, live credentials, private household links or
personal records in an issue. Never send signing keys, passwords or full backups.

Reports are reviewed as available; no response-time guarantee or paid bounty is
offered. Public preview builds are published in GitHub Releases. Treat database
snapshots as sensitive household data; new snapshots exclude the Web Push VAPID
private key (`data/push-vapid.json`), but old snapshots may contain it. Revoke
exposed credentials or device grants through the relevant service; removing a
public post does not invalidate a credential or erase copies.

## Source review

The [December 13 review](family-command-center/docs/REVIEW_2026-12-13.md)
records fixes and validation for current development source. It is not a
penetration test or a guarantee of security. Protect the server, signing keys,
backups and optional provider credentials, and keep every client updated.
