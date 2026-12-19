# FCC OS notices

FCC OS combines Chezburber Studios' FCC-original application/deployment software
with independently licensed Debian, firmware, font and runtime components.
FCC-original software uses the FCC Source-Available Proprietary License. It does
not relicense Linux, GRUB, Syslinux, Chromium, system libraries, firmware, fonts,
Go, Caddy, Node.js or their dependencies.

Package copyright/common-license texts are preserved in `licenses/usr/share/`;
uninstalled ISO archive notices are in `licenses/iso-package-notices/`. Respect
per-file firmware conditions. Non-free firmware is not one uniform license or
FCC-owned material. Preserve attribution, unmodified blobs where required and
hardware-use restrictions; do not imply vendor endorsement.

Recovered FCC/npm/Caddy notices are in `licenses/fcc-in-image/`; full additional
Go module notices are in `licenses/caddy-go-modules/` and runtime terms in
`licenses/go-runtime/`. The matching full Node license, FCC license, boot-font
and artwork notices are in `licenses/supplemental-for-next-build/` and at the
top level.

Matching source archives are not embedded in this image. They are retained with
the distribution and listed by `SOURCE-SHA256SUMS`; checksums and identities are
in the licensing record. This image contains this notice summary at both
`/FCC-OS-LICENSES/` and `/usr/share/doc/fcc-os/licensing/`. The image's own
final-image audit is a separate record supplied with distribution.

The owner identifies FCC-supplied artwork as generated with ChatGPT. Its separate
provenance/use notice does not grant third-party input, font, trademark, imported
image or household-content rights. No OpenAI, Debian, weather-provider or
hardware-vendor endorsement is implied.

FCC licensing/support: chezburbermerch@gmail.com.
