# Independent FCC OS production-readiness review — December 14, 2026

Verdict: **not ready for a general production release**. Buffy's licensing and
boot work is useful candidate evidence; it does not complete household storage,
recovery, update or physical-device acceptance. No build or release was performed
in this review.

Reviewed candidate SHA-256:
`22ef558c5e44f554f58b46f3ff2ad3ce243310ae318bbf019cacfd84b5854101`.
The independent SHA-256 matched Buffy's record. Notices were extracted directly
from this image's ISO root and platform squashfs, independently checksum-checked,
and their manifests matched byte for byte. Both identify FCC 0.9.8 and correctly
separate the prior audit basis from the candidate's final audit. The 1,868 notice
files and 2,384 retained source checksum records verified successfully.

## Source findings fixed; existing ISO remains unchanged

### P1: privileged ownership repair followed household-controlled links

The existing image's root-run storage guard followed `backups` and database-file
symlinks during chown/chmod. A writable persistence directory could redirect those
operations outside the intended data directory. The original ISO code reproduced
this by changing an outside **temporary fixture** directory from 0755 to 0700;
no privileged host files were accessed or changed.

Source now opens the data root, backup directory and database/WAL/SHM through
non-following file descriptors, rejects non-regular and multiply hardlinked DB
files, validates before repairing ownership, and uses descriptor-based ownership
changes. The root systemd service is also restricted to writes under the declared
persistence paths and runtime-status directory; the rest of the filesystem is
protected. The allowlist matches the guard’s persistence paths so namespace
protection does not falsely turn valid mounts read-only during its checks.
Regression tests verify symlink and hardlink refusal and unchanged outside targets.

**The candidate ISO still contains the vulnerable original code. Do not distribute
it as the corrected production image.** A separately authorized later build and
re-audit are required to include this fix.

### P2: archived source integrity was not checked when staging

The helper checked notice bytes but only the existence of source archives. A
corrupt source archive could retain its filename and pass staging. It now streams
and verifies every corresponding-source SHA-256 before allowing notice staging.
The regression test rejects a corrupt but still present source file.

### P2: the new image version label came from the prior audit

Buffy's fix correctly removed stale audit README/summary claims from the image.
However, the generated application version still came from the prior audit.
It now comes from the actual staged payload package.json; the prior image hash
and audit basis remain explicitly separate. A regression uses a payload version
different from the basis version. Existing payload runtime/lockfile checks remain.

## Evidence checked

- TypeScript checking passed. The application unit/API/security suite passed
  both on the host runtime and on the exact packaged Node v22.23.5 runtime:
  288 passed, 1 skipped, 0 failures in each run.
- Storage/solar Python tests and audit-tool Python regressions passed.
- License staging and selected existing platform-staging tests passed without
  creating a persistence image or building an ISO/package.
- Real compliance source/notice checksums passed; both directly extracted image
  notice locations passed staged-file validation.
- Buffy's retained QEMU reports identify this exact ISO and record successful UEFI
  temporary boot and missing-storage refusal. Those are retained reports, not new
  VM boots performed by this review. The original /tmp boot-run directories were
  absent; preserve durable screenshots, serial logs and VM results for future runs.

## Required production acceptance, in order

1. Incorporate the storage guard fix in a newly identified candidate once a build
   is authorized. Apply the project's version/build-identity rules and keep the
   current candidate immutable. Re-audit its notices and matching sources.
2. Boot with **copied synthetic household storage**, complete setup, edit records,
   reboot and prove they persist. Test migration backup, downgrade refusal,
   missing/corrupt/read-only/full storage and restore. Never use the only real
   household database as the test fixture. Current retained results cover only
   temporary mode and refusal without storage, not successful persistence.
3. Define and demonstrate a supported security-update and rollback process. This
   immutable prototype masks automatic apt update timers and has no completed
   authenticated maintenance/update UI. Preserve a recoverable data backup and a
   known-good image before moving households between images.
4. Test the declared supported hardware: cold boot, Wi-Fi/network configuration,
   touch or remote input, screen wake, graceful poweroff and restart, and direct
   USB/Ventoy persistence if those are advertised. Secure Boot support remains
   unverified. A working /api/health or painted frame does not prove these flows.
5. State the release scope honestly. The installer entry says unavailable and
   recovery/maintenance remain prototype features. Complete required consumer
   workflows or limit any release to an accurately documented supported scope.
6. Arrange and verify recipient source access, final product/privacy/service
   terms, signing/distribution identity and hardware installation obligations.
   Private source retention alone is not recipient access; in-app operator/legal
   placeholders are still templates. No jurisdiction or legal entity was invented.

This record is an engineering review, not a security certification or legal opinion.
The final-image licensing audit is historical evidence and has not been rewritten
as though new source fixes were already present in the shipped bytes.
