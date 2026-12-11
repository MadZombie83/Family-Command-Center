# Distribution and legal checklist

The in-app About, Privacy and Terms pages are starting templates. They are not legal advice, and an application cannot be made compliant by including generic text alone.

Before distributing Family Command Center:

1. Identify the legal entity or person operating the distribution and put its name, address and contact email in `web/src/pages/Legal.tsx`.
2. Replace `[jurisdiction]` and choose the governing law for the terms.
3. Confirm how backups, logs and support requests are actually retained, and make the privacy policy match.
4. If you operate the OAuth applications for Google or Microsoft, complete the provider's verification/registration process and use the public `/privacy` and `/terms` URLs.
5. Have qualified counsel review the privacy policy, terms, consumer rights, children's data and any required accessibility or export rules.
6. Include the software licence and source information in the distribution package. Keep `THIRD_PARTY_NOTICES.md` and the bundled Caddy, Node.js, font and dependency licence files with every build; the release packaging scripts copy them into the packages.
7. Give users a real way to request access, correction and deletion of their data. The app's backup, export and uninstall options help, but the operator must define the process.

8. Do not describe kiosk display protection as a warranty against screen burn-in. Panel rotation, pixel shifting, scheduled dimming and the black screen-off overlay are optional mitigations. The overlay does not power off the television, and the manufacturer's screen-care and warranty terms still apply.

Calendar providers' terms and API policies also apply to any integration. Do not use the CalDAV or OAuth implementation to access a calendar you are not authorised to modify.
