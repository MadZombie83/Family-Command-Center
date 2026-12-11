# Two-way calendar connections

Family Command Center supports Google, Microsoft 365 and CalDAV accounts in addition to read-only ICS subscriptions. A Google or Microsoft authorization imports every calendar in the account; calendars you cannot edit are imported read-only:

| Provider | Authentication | Writes |
| --- | --- | --- |
| Google Calendar | Google OAuth 2.0 | Create, update and delete events |
| Microsoft 365 / Outlook | Microsoft Graph delegated OAuth | Create, update and delete events |
| CalDAV (iCloud, Fastmail, Nextcloud, …) | Username + app-specific password | Create, update and delete events |

Read-only subscriptions are intentionally different: an `https://…/calendar.ics` feed or a school/club subscription cannot be written back to, even when the source is Google or Microsoft. Use a connected calendar for write access.

More than one family member can connect a calendar. Each administrator or parent can add a separate Google, Microsoft 365 or CalDAV account; every connected calendar appears together on the shared household calendar. Connections are independent, so one person can reconnect or remove their account without touching anyone else's.

The same directions are shown in the app under **Settings → Connections** and **Help → Calendar connections**. Settings displays the exact callback URL and a Copy button, so use that value rather than copying the examples verbatim.

## Before you start

The app uses a server-side OAuth callback. The provider must be given the **exact** callback URL the app displays under **Settings → Connections**. It is built from `FCC_PUBLIC_URL` plus a fixed path:

- Google: `<FCC_PUBLIC_URL>/api/calendar/connections/oauth/google/callback`
- Microsoft: `<FCC_PUBLIC_URL>/api/calendar/connections/oauth/microsoft/callback`

`FCC_PUBLIC_URL` is the origin users actually open: scheme, host and, if used, port. Do not add a trailing slash. With the bundled Caddy public-HTTPS setup it is normally `https://family.example.com`.

Google and Microsoft generally require an HTTPS redirect URI. Plain HTTP is accepted only for localhost development, so an address such as `http://192.168.1.20:8123` usually produces a redirect error. Use the public HTTPS address or test from `http://localhost:<port>`.

Provider credentials are saved immediately in the app. Open **Settings → Server
setup** as an administrator and use the **Google Calendar** or **Microsoft 365**
card. The page masks the secret, shows whether the provider is ready, and has a
**Clear secret** button. No restart is needed and no config file is edited.

Advanced service deployments can still use environment variables
(`FCC_GOOGLE_CLIENT_ID`, etc.) or `config.json`; environment values override the
saved GUI settings. The data-folder file and its owner-only permissions are
managed for you when you use the page. Do **not** put provider values in
`https.env`, which only controls HTTPS.

## Permissions

- Administrators and parents connect and disconnect calendars in **Settings → Connections** by default. The **Connect calendars** permission controls this and can be granted to any other family profile, including a child, under **Profiles → Permissions**.
- Parents and administrators can add, edit and delete events.
- Children can add events but cannot edit or delete them, including events they created. The server enforces this; the UI only hides actions.
- A provider token may have broader permission than a child. The server never forwards a child's edit or delete request to the provider.

## Google Calendar

1. Open [Google Cloud Console](https://console.cloud.google.com/), create or select a project, then open **APIs & Services → Library**, search for **Google Calendar API** and choose **Enable**.
2. Open **Google Auth platform → Branding** and complete the consent-screen fields. Choose **External** for a personal Gmail account, or **Internal** if everyone uses the same Google Workspace organization.
3. For an **External** app, open **Audience** and choose **Publish app** before connecting. Publishing is the step that removes the weekly reauthorization; leave the app in Production, not Testing. If Google asks for a homepage, privacy-policy URL and authorized domain, use the server's `/about` and `/privacy` pages. A household normally sees Google's unverified-app warning; verification is only required for public distribution. An **Internal** Workspace app can skip this step.
4. Open **Data Access → Add or remove scopes** and add:
   - `https://www.googleapis.com/auth/calendar.events`
   - `https://www.googleapis.com/auth/calendar.calendarlist.readonly`
5. Open **APIs & Services → Credentials → Create credentials → OAuth client ID**, choose **Web application**, and add the exact callback shown in Settings under **Authorized redirect URIs**. No Authorized JavaScript origin is needed for this server-side flow.
6. Open **Settings → Server setup → Google Calendar**, paste the client ID and
   secret, and choose **Save**. The provider status changes to Ready.
7. Open **Settings → Connections**, leave the calendar ID blank, keep **Add every
   calendar** on, and choose **Connect Google**. Approve the Google account. FCC
   imports the main calendar plus shared calendars, Birthdays, Tasks and Holidays;
   calendars you cannot edit are imported read-only.

### Publish Google before connecting

Google gives an **External** app in **Testing** a refresh token that expires after **7 days**. That is the cause of “authorize again every week” — reconnecting only resets the same seven-day timer. Publish the app under **Audience → Publish app**; published refresh tokens are not on that fixed weekly timer. Complete verification only if Google requires it for public distribution. Test users and Testing mode are useful for the first afternoon of setup, not for a household's permanent connection. An **Internal** Google Workspace app has no public-verification or test-user limits for accounts in that organization.

If a Google connection already expired, publish the app, then use **Reconnect** on the connection card in **Settings → Connections**. If the app cannot be published because Google asks for branding URLs, use the server's public `/about` and `/privacy` pages and verify the domain in Google Search Console.

`redirect_uri_mismatch` means the redirect URI registered in Google is not character-for-character identical to the one in Settings. Check the scheme, host, port, path and trailing slash, then make sure the server was restarted after changing `FCC_PUBLIC_URL`.

### "It synced, but the calendar is empty"

The connection card shows the calendar name, the account email (when available),
the number of cached events and the date range of those events. The sync window
is 90 days back and 420 days forward. If the events are outside the month you are
looking at, use the month arrows; the Calendar page also shows a banner when a
connected calendar has events but none fall in the current view.

**Add every calendar** is enabled by default when connecting a Google or
Microsoft account. If an older connection was created before that option
existed, choose **Add all** on its card. This imports every calendar in the
account without another sign-in, including read-only calendars such as Holidays
and Birthdays. Editable calendars remain available as event destinations;
read-only calendars never offer edit or delete actions.

If a calendar is missing, it is not visible to the connected account. In Google
Calendar, open the calendar's **Settings and sharing** and check that the account
can see it. If it is shared read-only it will appear as **Read-only** in FCC. A
calendar that is not in the Google account at all needs to be added as an **ICS
subscription** or shared with that account first.

## Microsoft 365 / Outlook

1. Open [Microsoft Entra admin center](https://entra.microsoft.com/) and go to **App registrations → New registration**.
2. Choose **Supported account types** to match `FCC_MICROSOFT_TENANT`:
   - `common`: choose **Accounts in any organizational directory and personal Microsoft accounts**.
   - A single tenant: choose **Accounts in this organizational directory only**, and set `FCC_MICROSOFT_TENANT` to that **Directory (tenant) ID**.
3. Open **Authentication → Add a platform → Web**, then add the exact callback shown in Settings. Do not choose **Single-page application**; this server exchanges the authorization code.
4. Open **Certificates & secrets → New client secret**. Copy the secret **Value** immediately, not the Secret ID, and note the expiry date.
5. Open **API permissions → Add a permission → Microsoft Graph → Delegated permissions**, add `Calendars.ReadWrite`, and add it to the app. If users in the tenant cannot grant consent themselves, choose **Grant admin consent**.
6. Open **Settings → Server setup → Microsoft 365**, paste the client ID, secret
   and tenant, and choose **Save**.
7. Open **Settings → Connections**, leave the calendar ID blank, keep **Add every
   calendar** on, and choose **Connect Microsoft 365**. Approve the account. Every
   calendar visible to the account is imported; editable calendars remain write
   destinations.

`offline_access` is requested by the app automatically; it does not need to be added separately in the portal. A client secret is not permanent: create a new secret before the expiry date shown in Entra and replace it in **Settings → Server setup → Microsoft 365**.

| Microsoft error | Usual cause |
| --- | --- |
| `AADSTS50011` | Redirect URI does not exactly match the value shown in Settings. |
| `AADSTS65001` | The user or tenant has not consented to `Calendars.ReadWrite`; grant admin consent. |
| `AADSTS7000215` | The client secret Value is wrong or has expired. |
| `AADSTS700016` | The app is not in the selected tenant, or `FCC_MICROSOFT_TENANT` does not match the app registration. |

## CalDAV

Use the URL of the **calendar collection**, not the server root. Examples:

- iCloud: the calendar URL shown in Calendar → Share Calendar → Calendar URL (use an app-specific password from your Apple ID).
- Fastmail: the calendar's CalDAV URL with an app password.
- Nextcloud: the calendar URL, usually ending in `/remote.php/dav/calendars/USER/CALENDAR/`.

The server tests the URL with `PROPFIND`, then reads with `REPORT` and writes with `PUT`/`DELETE`. Credentials are encrypted before being stored.

## Credential storage and backups

- Google/Microsoft refresh tokens and CalDAV passwords are encrypted with AES-256-GCM.
- Set `FCC_SECRET` to a long random value to make the key portable. If it is not set, the server creates `data/integration.key` with restrictive permissions.
- **Back up the key with the database.** A database restored without its key cannot decrypt calendar credentials; reconnect the calendars in that case.
- Disconnecting a calendar deletes the local connection and its cached events, but does not delete events already written to the external calendar. Revoke the app's access in the provider's security settings if you want to invalidate the grant.

## Limitations

- Events are synced on a one-hour schedule and when **Sync** is pressed. A local event created in the app is written immediately.
- The app pulls external events into a local cache; it does not silently rewrite or merge unrelated events edited elsewhere. Provider-side conflicts are reported by the provider and leave the local event in place.
- A calendar that is read-only for the signed-in account is imported for viewing but is never offered as a write destination.
- A read-only ICS subscription cannot be upgraded to a write connection. Add the same calendar through the provider connection instead.

## Distribution and legal pages

The public pages are available without signing in:

- `/about` — product and version information
- `/privacy` — privacy-policy template, suitable as the OAuth privacy-policy URL
- `/terms` — terms-of-use template

These are templates, not legal advice. Before distributing or selling the app, replace the bracketed operator/contact/jurisdiction details and have qualified counsel review them. See `docs/LEGAL.md`.
