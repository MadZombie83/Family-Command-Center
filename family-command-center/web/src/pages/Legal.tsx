import { Link } from 'react-router-dom';
import { PRODUCT_NAME } from '../../../shared/branding.js';
import { BrandMark } from '../components/ui.js';
import { useBranding } from '../lib/branding.js';
import { useApp } from '../lib/store.js';

const UPDATED = 'December 13, 2026';

function Shell({ title, subtitle, children }: { title: string; subtitle?: string; children: React.ReactNode }) {
  const { branding } = useBranding();
  return (
    <div className="legal-page">
      <div className="legal-card">
        <div className="legal-card__brand">
          <BrandMark branding={branding} size={44} />
          <div>
            <div className="legal-card__kicker">{PRODUCT_NAME}</div>
            <h1>{title}</h1>
            {subtitle ? <p className="legal-card__sub">{subtitle}</p> : null}
          </div>
        </div>
        {children}
        <footer className="legal-card__foot">
          <Link to="/help">Help</Link>
          <Link to="/about">About</Link>
          <Link to="/privacy">Privacy</Link>
          <Link to="/terms">Terms</Link>
          <Link to="/">Open the app</Link>
        </footer>
      </div>
    </div>
  );
}

export function AboutPage() {
  const { bootstrap } = useApp();
  const version = bootstrap?.version ?? __FCC_VERSION__;
  return (
    <Shell title="About Family Command Center" subtitle="A self-hosted home for the family schedule, chores and household admin.">
      <div className="legal-prose">
        <p>
          Family Command Center is a household organizer for the web, phone, desktop and television. It is designed to run on a
          computer in your home, on your own network, and to keep the household database on that computer. There is no required
          vendor cloud account and no advertising or behavioural tracking.
        </p>
        <h2>What it does</h2>
        <ul>
          <li>Shared calendar, chores, shopping lists, meals, recipes, trips and household bills.</li>
          <li>Family messages, announcements and official National Weather Service alerts.</li>
          <li>A private Carribrary reading link with book covers, progress and due dates.</li>
          <li>Profiles with PIN or password sign-in and server-enforced permissions.</li>
          <li>Read-only calendar subscriptions and optional write-capable Google Calendar, Microsoft 365 and CalDAV connections.</li>
          <li>An optional TV kiosk with calendar, chores, layout rotation, pixel shifting and scheduled dimming, plus native clients for Samsung Tizen, Google TV, Android TV and Roku.</li>
          <li>Local backups, exports and an offline-capable web app.</li>
        </ul>
        <h2>Display protection</h2>
        <p>
          Kiosk display protection is an optional set of mitigations: panel movement, whole-screen pixel shifting,
          scheduled dimming and a black screen-off overlay. It does not guarantee protection against OLED or LCD
          burn-in, image retention or panel wear, and the screen-off overlay does not power off the television. Use the
          television manufacturer&apos;s own screen-care, brightness and energy-saving settings as well.
        </p>
        <h2>Calendar connections</h2>
        <p>
          Read-only subscriptions are imported and cached on your server. If you connect a calendar you own or can edit, the
          server stores the provider credential encrypted and uses it to create and delete events on that calendar. Supporting
          OAuth apps for Google and Microsoft are operated by the person or organisation distributing this installation.
        </p>
        <h2>Version and source</h2>
        <p>
          Version <strong>{version}</strong>. The application is self-hosted software. Distribution builds include
          <code>THIRD_PARTY_NOTICES.md</code> with the Caddy, Node.js, font and dependency licences and attributions.
        </p>
        <p>
          FCC-original software is source-available proprietary under the{' '}
          <a href="/licenses/LICENSE.txt" target="_blank" rel="noreferrer">FCC license</a>.
          It permits source inspection and private household builds; resale and public redistribution require separate
          permission. Third-party components keep their own licenses. Read the{' '}
          <a href="/licenses/THIRD_PARTY_NOTICES.md" target="_blank" rel="noreferrer">third-party notices</a> and{' '}
          <a href="/licenses/frontend-dependencies.txt" target="_blank" rel="noreferrer">bundled license texts</a>.
          Future pricing remains undecided.
        </p>
        <h2>Contact</h2>
        <p>
          For access to your household data or installation-specific privacy requests, contact your household administrator.
          For FCC software support or private security reports, contact Chezburber Studios at{' '}
          <a href="mailto:chezburbermerch@gmail.com">chezburbermerch@gmail.com</a>. Do not send passwords, invitation
          links, signing keys or full household backups.
        </p>
      </div>
    </Shell>
  );
}

export function PrivacyPage() {
  return (
    <Shell title="Privacy Policy" subtitle={`Effective ${UPDATED}`}>
      <div className="legal-prose">
        <p className="legal-note">
          This is a starting policy for a self-hosted installation. The person or organisation distributing the app must
          review it, fill in the bracketed details and make sure it matches their actual practices and local law.
        </p>
        <h2>1. Who is responsible</h2>
        <p>
          The household or organisation operating this installation (&quot;the operator&quot;) is responsible for the data in
          it. This policy describes the software&apos;s behaviour; it is not a promise that an independent operator follows it.
        </p>
        <h2>2. What the app stores</h2>
        <ul>
          <li>Household names, profile names, avatars, roles, PIN/password hashes, preferences, notification settings and kiosk display-protection schedules.</li>
          <li>Calendar events, chores, groceries, meals, trips, bills, notes and other information your household enters.</li>
          <li>Device sessions, IP-derived connection metadata and server logs needed to operate and secure the service.</li>
          <li>For optional calendar connections: encrypted OAuth refresh tokens or CalDAV app passwords, calendar identifiers and cached event copies.</li>
        </ul>
        <h2>3. Why it is used</h2>
        <p>
          The data is used only to provide the features you request: displaying the household schedule, syncing between your
          devices, enforcing permissions, sending local reminders and maintaining backups. The software does not sell data or
          use it for advertising.
        </p>
        <h2>4. Where it is stored</h2>
        <p>
          The database is stored on the computer running the server, normally in <code>data/family-command-center.db</code>.
          Calendar credentials are encrypted with an installation key in the same data directory or with the operator&apos;s{' '}
          <code>FCC_SECRET</code>. Anyone who can copy both the database and the key can read those credentials.
        </p>
        <h2>5. Third-party calendar providers</h2>
        <p>
          If you connect Google Calendar, Microsoft 365 or a CalDAV account, the server sends the minimum event data needed to
          create, update or delete events to that provider, and reads events from it. The provider&apos;s own privacy policy and
          terms apply to that processing. Removing a connection stops future syncs; it does not automatically delete events
          already created in the external calendar.
        </p>
        <h2>6. Sharing</h2>
        <p>
          The software does not share household data with the app distributor. Data may be disclosed if the operator is legally
          required to do so, or as part of a backup or export the operator deliberately creates. Guest invitation links expose
          only the single event described on the invitation page. Household invitations and TV approval links are
          different: accepting one grants the access described on its approval screen. Treat every invitation and QR
          sign-in link as sensitive.
        </p>
        <p>
          Optional weather requests send your configured coordinates and request options to the selected weather provider,
          along with the server&apos;s IP address and an application identifier and contact. Automatic weather may use
          MET Norway as a backup to the US National Weather Service. If location search is configured, the text you
          explicitly submit goes to the operator&apos;s configured Nominatim-compatible service; it also receives the
          server&apos;s IP address and application contact. Use a nearby city instead of a street address, or enter
          coordinates manually to avoid a search request. Provider privacy policies and terms apply separately.
        </p>
        <p>
          Optional Carribrary and Reelcipe connections exchange the reading, recipe or meal information you explicitly
          authorize with those services. Scanned QR codes can contain server addresses and invitation credentials.
          The Android scanner decodes camera frames on the device; camera images are not sent to a QR service.
        </p>
        <h2>7. Retention and deletion</h2>
        <p>
          Data remains until the operator deletes it. Deleting a profile removes its sign-in access and retains historical
          household records. The uninstaller can optionally delete the whole data directory. Backups are retained wherever the
          operator stores them, so delete those separately.
        </p>
        <h2>8. Security</h2>
        <p>
          Passwords and PINs are stored as salted scrypt hashes. Session cookies are HttpOnly and SameSite=Lax. Calendar
          credentials are encrypted at rest. No system can be guaranteed completely secure; keep the server updated, use HTTPS
          when exposing it beyond a trusted local network, and protect backups.
        </p>
        <h2>9. Children</h2>
        <p>
          The app is intended for use by a household, including children, under the supervision of the household operator. The
          operator decides what each profile can see and do.
        </p>
        <h2>10. Your choices</h2>
        <p>
          You can access, correct, export or delete household data through the app or by contacting the operator. Depending on
          where you live, you may have additional statutory rights. The operator must respond according to applicable law.
        </p>
        <h2>11. Cookies and local storage</h2>
        <p>
          The app uses a first-party session cookie to keep you signed in and browser local storage for display preferences,
          theme and offline support. It does not use advertising cookies or third-party analytics.
        </p>
        <h2>12. Contact</h2>
        <p>
          Replace this paragraph with the operator&apos;s privacy contact: <strong>[name and email]</strong>. Also replace the
          governing-law and representative details where required.
        </p>
        <p className="legal-note">Last updated: {UPDATED}.</p>
      </div>
    </Shell>
  );
}

export function TermsPage() {
  return (
    <Shell title="Terms of Use" subtitle={`Effective ${UPDATED}`}>
      <div className="legal-prose">
        <p className="legal-note">
          This is a starting template, not legal advice. A distributor should have qualified counsel review it and complete
          the bracketed sections before publishing or selling the app.
        </p>
        <h2>1. Acceptance</h2>
        <p>
          By using this installation you agree to these terms. If you use it on behalf of a household or organisation, you
          confirm you have authority to accept them for that household or organisation.
        </p>
        <h2>2. The service</h2>
        <p>
          Family Command Center is self-hosted software. The operator supplies the server, storage, network access and any
          support. The software is provided as-is; features may change and integrations depend on third parties.
        </p>
        <p>
          Use of FCC-original code and builds is governed by the{' '}
          <a href="/licenses/LICENSE.txt" target="_blank" rel="noreferrer">FCC Source-Available Proprietary License</a>.
          These installation terms do not grant additional rights to redistribute or sell FCC and do not limit rights
          granted by third-party licenses. Separate purchase terms may apply to future paid products or services.
        </p>
        <h2>3. Accounts and household rules</h2>
        <p>
          Keep PINs and passwords confidential. The household administrator controls profiles and permissions. You are
          responsible for activity under your profile and for the accuracy of information you enter.
        </p>
        <h2>4. Acceptable use</h2>
        <p>
          Do not use the app to break the law, infringe rights, distribute malware, harass others, or attempt to access data
          you are not authorised to see. Do not use calendar integrations in violation of a provider&apos;s terms or API
          policies.
        </p>
        <h2>5. Third-party services</h2>
        <p>
          Google Calendar, Microsoft 365, CalDAV servers and other linked services are independent third parties. Their terms
          and availability apply. The operator is not responsible for a provider suspending an account, changing an API,
          rejecting a write or losing data.
        </p>
        <h2>6. Your content</h2>
        <p>
          You retain ownership of the information you enter. You grant the operator only the permission needed to store,
          process, back up and display it as part of running the installation. You are responsible for having the right to
          share calendar data and guest invitations.
        </p>
        <h2>7. Availability and backups</h2>
        <p>
          The operator decides maintenance, availability and backup policy. Backups are not automatic unless the operator
          configures them. Keep independent copies of important data.
        </p>
        <h2>8. Disclaimer</h2>
        <p>
          To the maximum extent permitted by law, the software and service are provided without warranties of merchantability,
          fitness for a particular purpose, non-infringement or uninterrupted availability. Nothing in these terms excludes
          rights that cannot legally be excluded.
        </p>
        <p>
          Kiosk display protection is a convenience feature, not a warranty or guarantee against screen burn-in, image
          retention or panel damage. The operator remains responsible for the television&apos;s own screen-care and
          energy-saving settings and for how long a static interface is displayed.
        </p>
        <h2>9. Limitation of liability</h2>
        <p>
          To the maximum extent permitted by law, the operator and distributors are not liable for indirect, incidental,
          special, consequential or punitive damages, or for lost data, profits or calendar access, arising from use of the
          app. Where liability cannot be excluded, it is limited to the amount the operator charged for the installation in
          the previous twelve months, or the minimum allowed by law.
        </p>
        <h2>10. Termination</h2>
        <p>
          The operator may suspend access for misuse, security risk or non-payment where applicable. You may stop using the
          app at any time. Provisions that by their nature should survive termination will do so.
        </p>
        <h2>11. Changes</h2>
        <p>
          The operator may update these terms. Material changes should be communicated through the app or the contact method
          the operator uses. Continued use after the effective date means acceptance.
        </p>
        <h2>12. Governing law and contact</h2>
        <p>
          These terms are governed by the laws of <strong>[jurisdiction]</strong>. Questions and notices should go to{' '}
          <strong>[legal name, address and email]</strong>. Consumer rights that cannot be waived remain unaffected.
        </p>
        <p className="legal-note">Last updated: {UPDATED}.</p>
      </div>
    </Shell>
  );
}
