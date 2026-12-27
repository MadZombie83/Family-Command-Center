import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { PRODUCT_NAME } from '../../../shared/branding.js';
import { Icon, type IconName } from '../components/Icon.js';
import { BrandMark } from '../components/ui.js';
import { useBranding } from '../lib/branding.js';
import { useApp } from '../lib/store.js';

interface HelpSection {
  heading: string;
  body?: string[];
  steps?: string[];
  bullets?: string[];
  commands?: { label: string; value: string }[];
  note?: string;
}

interface HelpTopic {
  id: string;
  title: string;
  summary: string;
  icon: IconName;
  keywords: string[];
  sections: HelpSection[];
}

const TOPICS: HelpTopic[] = [
  {
    id: 'start',
    title: 'Start here',
    summary: 'The first five minutes: sign in, find your way around and understand who can do what.',
    icon: 'home',
    keywords: ['getting started', 'first time', 'new', 'setup', 'welcome', 'roles', 'admin', 'parent', 'child'],
    sections: [
      {
        heading: 'Signing in',
        steps: [
          'Open the address of your household server in a browser. On a phone or tablet you can install it to the home screen after it loads.',
          'Choose your profile, then enter your PIN or choose Password and enter your password.',
          'If this is a new installation, the guided first screen asks one question at a time, creates the household and administrator profile, and lets you choose which modules to keep active.',
          'Forgot your secret? A household administrator can reset it from Settings → Profiles on another signed-in device.',
        ],
      },
      {
        heading: 'What each role can do',
        bullets: [
          'Administrator: everything, including profiles, household settings, calendar connections and backups.',
          'Parent: adds and manages events, chores, groceries, bills and trips. Parents can connect and manage their own Google, Microsoft 365 or CalDAV calendars and edit or delete anyone’s events.',
          'Child: sees the family dashboard, can add calendar events, complete chores and edit groceries according to the permissions chosen for them. Children cannot edit or delete events.',
          'Guest: a guest link opens one invitation and nothing else. Guests do not get a household profile or access to the app.',
        ],
        note: 'More than one family member can connect a calendar: every administrator and parent can add a separate account, and all of those calendars appear on the shared household calendar. Administrators can grant the Connect calendars permission to any family profile, including a child, under Settings → Profiles → Permissions. Permissions are enforced by the server, not only hidden in the interface. A television session is view-only by default, regardless of who is signed in.',
      },
      {
        heading: 'The main areas',
        bullets: [
          'Dashboard — today’s appointments, chores, groceries and bills at a glance.',
          'Calendar — the shared family schedule and connected external calendars.',
          'Chores — assigned work, rotations, approvals and points.',
          'Groceries — shopping lists, inventory and the weekly meal plan.',
          'Cookbook — family recipes, categories and meal planning.',
          'Photos — Family Frame albums and photos for the TV.',
          'My Reading — your own Carribrary progress and book covers.',
          'Messages — family conversations, announcements and confirmations.',
          'Bills — recurring bills, payments and budgets.',
          'Trips — itineraries, reservations and packing lists.',
          'Alerts — official National Weather Service alerts for watched places.',
          'Settings — people, permissions, modules, appearance, devices, connections and backups.',
        ],
      },
    ],
  },
  {
    id: 'install',
    title: 'Installing on your devices',
    summary: 'Choose the right package for Windows, Linux, macOS, Android, Fire tablets, Fire TV, Google TV, a Samsung Tizen television, Roku, a Raspberry Pi or a PC that boots into FCC OS.',
    icon: 'download',
    keywords: [
      'install',
      'installation',
      'download',
      'windows',
      'linux',
      'macos',
      'apple',
      'android',
      'google tv',
      'android tv',
      'amazon',
      'fire tv',
      'fire tablet',
      'fire os',
      'tizen',
      'samsung',
      'roku',
      'raspberry pi',
      'raspberry',
      'fcc os',
      'iso',
      'split iso',
      'rejoin',
      'checksum',
      'image',
      'card',
      'tv',
      'apk',
      'wgt',
      'setup',
      'installer',
      'appimage',
      'flatpak',
      'deb',
      'firewall',
    ],
    sections: [
      {
        heading: 'One server, many screens',
        body: [
          'Family Command Center runs once on a computer that stays on and stays reachable on your home network. Phones, tablets and televisions are clients that open that same server; they do not each keep their own copy of the household database.',
        ],
        bullets: [
          'On the server computer, open http://localhost:8123 for first-run setup. The wizard creates the household and the administrator profile.',
          'Every device needs the server address, usually something like http://192.168.1.20:8123. Port 8123 is the default unless the operator chose another one.',
          'A plain-HTTP server should only be reachable on your home network. Use a VPN or the installer’s built-in HTTPS option if you need access from outside the home.',
        ],
      },
      {
        heading: 'Private household invitations',
        steps: [
          'On the server computer, open FCC at http://localhost:8123 and sign in as a household administrator. First-run setup also runs here.',
          'Open Settings → Server setup → Household invitations. Create a private link for the browser or phone and copy it immediately. The link can be used once and expires after 15 minutes.',
          'Open the private link or scan its QR code with the intended phone’s camera. Choose Accept invitation, then enter your exact profile name or ID and household password. The QR code uses the same one-use link and expiry.',
          'Approval lasts 30 days in that browser. Create another link after approval expires, cookies are cleared, or the person changes browsers. Household invitations lists approved browsers and lets you revoke their links and associated sessions.',
          'An upgraded household starts with transition sign-in at the public address followed by /sign-in. Test a private link in a fresh browser, then choose Require invitations. Existing signed-in devices keep their sessions until expiry or revocation.',
        ],
        note: 'A person opening the public address sees a neutral welcome page. An event RSVP link opens its event. Pair new televisions on the home network. Server controls and invitation management require localhost on the server computer.',
      },
      {
        heading: 'Shared HTTPS on Windows',
        steps: [
          'On the Windows computer running both apps, open Settings → Server setup → Shared HTTPS.',
          'If FCC already runs Caddy, choose Host another app. Use the app’s public hostname and local web port, then Add app and Restart FCC to apply. Choose Carribrary for guided discovery.',
          'If another app runs Caddy, choose Join an existing HTTPS host. Save the FCC hostname and add it at the host using port 8123. Use Continue in Carribrary if it is the host.',
          'Keep the existing router rules and test both public addresses with the phone’s Wi-Fi off.',
        ],
      },
      {
        heading: 'Public HTTPS with the built-in Caddy',
        body: [
          'The packaged installers include Caddy. Give it a real DNS name that points to your router, and it obtains and renews a publicly trusted certificate automatically. Phones and TVs will trust it without installing anything.',
        ],
        bullets: [
          'Open Settings → Server setup, or the “Family Command Center Server Setup” entry in the Start menu. Enter the domain, choose Save & restart, and the app writes the Caddy configuration for you.',
          'Already have Caddy? On that same page choose “Use an existing Caddy installation” and pick the program from the detected list. You do not need to read Caddy documentation or edit a config file.',
          'Running another app behind the same Caddy? Keep one Caddy and add FCC as another reverse-proxy site; do not start FCC’s Caddy. The project guide docs/CADDY_WITH_OTHER_APPS.md covers separate hostnames, DuckDNS, Docker and same-hostname ports.',
          'Windows, Debian, AppImage and Flatpak all use the same Server setup page. No config file or command line is needed.',
          'Forward router TCP 80 to the server’s port 8080 and TCP 443 to port 8443. Caddy uses those unprivileged local ports.',
          'Public address: https://family.example.com. On the home network, use https://family.example.com:8443 when the name resolves to the server.',
          'The Server setup page also has a Check Caddy button and shows the exact Caddy status if something does not work.',
          'Not sure what a DNS name or router port forwarding is? Leave HTTPS off for now. The app works on the home Wi-Fi without it.',
        ],
        note: 'A VPN is still safer than exposing the server. HTTPS cannot be issued for a bare LAN IP; use a DNS name. Do not forward port 8123 to the internet.',
      },
      {
        heading: 'Windows 10 and 11',
        steps: [
          'Download family-command-center-<version>-windows-setup.exe from the release folder. The installer includes its own Node.js runtime, so no separate download is needed.',
          'Double-click the installer. It installs under your user account, adds Family Command Center shortcuts and starts the server in the background.',
          'The browser opens at http://localhost:8123. Complete the household setup wizard there.',
          'A notification-area icon appears next to the clock. Right-click it to Open, stop, restart or start the server, or to open Server & Caddy settings. The same controls are on the Start menu.',
          'If another device cannot reach the PC, allow TCP port 8123 through Windows Security → Firewall & network protection → Allow an app through firewall.',
          'Household data lives under %LOCALAPPDATA% → Family Command Center → data. The uninstaller keeps that folder by default; choose explicitly if you want to remove it.',
        ],
        note: 'The portable windows.zip is a manual fallback for advanced users. A normal Windows install should use the setup executable.',
      },
      {
        heading: 'Linux',
        body: [
          'Linux can run the server bundle, a Debian/Ubuntu desktop package, the AppImage, or the sandboxed Flatpak. The desktop packages include Node.js and the production dependencies; a source checkout or server tarball needs Node.js 22.5 or newer.',
        ],
        steps: [
          'For a server, extract the Linux tarball and run the installer. It builds the app, writes a systemd user service and keeps running after you sign out when linger is available.',
          'For Debian or Ubuntu desktop, double-click the .deb and choose Install, then open Family Command Center from the application menu. A tray icon starts automatically and the Server Setup entry is in the same menu.',
          'The AppImage is a single executable: make it executable once, then double-click it. It starts the server, adds the tray icon and opens the browser.',
          'The Flatpak is sandboxed and menu-integrated. Install the org.freedesktop.Platform 25.08 runtime if Flatpak does not fetch it automatically. Open Server setup from Settings for Caddy and provider values.',
          'On Windows and Linux desktop packages, the tray menu has Open, Start server, Stop server, Restart server, Server & Caddy settings and Quit. On macOS, open the app and use Settings → Server setup.',
        ],
        commands: [
          {
            label: 'Server tarball',
            value: 'tar xzf family-command-center-*-linux.tar.gz\ncd family-command-center-*\nbash scripts/install.sh',
          },
          { label: 'Debian / Ubuntu', value: 'sudo apt install ./family-command-center-*-amd64.deb' },
          { label: 'AppImage', value: 'chmod +x family-command-center-*-x86_64.AppImage\n./family-command-center-*-x86_64.AppImage' },
          { label: 'Flatpak', value: 'flatpak install --user family-command-center-*-x86_64.flatpak\nflatpak run org.familycommandcenter.FamilyCommandCenter' },
        ],
        note: 'The server, AppImage and Flatpak use port 8123 by default. Do not run two of them at once on the same port; a desktop package detects an existing server and opens it instead.',
      },
      {
        heading: 'macOS',
        steps: [
          'Unzip family-command-center-<version>-macos-universal.zip and open “Family Command Center.app”. The app includes Node.js for Intel and Apple Silicon, so no separate runtime is needed.',
          'The app is unsigned. If Gatekeeper blocks it, right-click the app, choose Open and confirm.',
          'The server starts and the browser opens at http://localhost:8123. Complete the household setup there.',
          'Use Settings → Server setup for public HTTPS and calendar credentials. Household data stays in Application Support when you replace the app with a newer version.',
        ],
        note: 'Quit the app before replacing it during an update. Caddy is included for public HTTPS.',
      },
      {
        heading: 'Android phone or tablet',
        steps: [
          'Copy family-command-center-<version>-android.apk to the device and open it.',
          'Allow installing unknown apps for the file manager or browser you used, then confirm the install.',
          'On first launch, choose a discovered local server, scan an FCC connection or invitation QR, or enter the server address, for example http://192.168.1.20:8123. For a local address the phone and server must be on the same network; a public HTTPS address also works.',
          'The address is remembered. Change it later from Settings → This device → Change server address.',
        ],
        note: 'The Android app is a thin WebView shell. Development packages are debug-signed for sideloading; a store distribution needs release signing and review. Camera permission is requested only when opening the QR scanner; notifications have their own permission or app-settings control. No broad storage permission is needed for the system file picker. The browser PWA is an alternative when the server is served over HTTPS or from localhost.',
      },
      {
        heading: 'Samsung Tizen television',
        steps: [
          'Use the generic TV package when distributing FCC. Enter the household server address once on first launch. An optional --server build presets an address for one household only; do not distribute that package to other households.',
          'A retail Samsung TV only installs a package signed with a Samsung certificate whose distributor certificate includes that TV’s DUID. Create the author and distributor certificates in Tizen Studio → Certificate Manager, using the TV certificate type.',
          'Enable Developer mode on the TV, connect it with sdb, and permit installation from your computer.',
          'Sign the widget with your Samsung profile, then install it. The TV opens the app from its Apps screen and pairs with a phone or computer.',
          'Scan the TV’s QR with a phone already signed in as a parent or administrator, then tap Approve TV. No pairing code is needed. The Android FCC app can scan it using its Scan QR control.',
        ],
        commands: [
          {
            label: 'Build for the TV',
            value: 'npm run build\nnpm run tizen:build',
          },
          { label: 'Sign and install with the helper', value: 'bash scripts/install-tizen.sh' },
        ],
        note: 'The package targets Tizen 6.0 and later; model compatibility still needs device testing. TV sessions are view-only by default; add, edit and approve from a phone or computer. The Tizen shell stays locked in TV mode. Exit kiosk and Back return through the TV interface; they do not switch to the phone layout.',
      },
      {
        heading: 'Google TV and Android TV',
        steps: [
          'Copy family-command-center-<version>-google-tv.apk to the television, or install it over the network with adb install -r. Allow installing unknown apps if the television asks.',
          'Open the app. It searches your home network for FCC servers for a few seconds; choose the server, or enter its address by hand.',
          'Approve the television with a phone already signed in as a parent: scan the QR code and tap Approve TV.',
          'Choose a profile or Family display. The client is read-only and uses the same television interface as the other TV apps.',
        ],
        note: 'The Google TV APK is separate from the phone APK and is debug-signed for sideloading, not a Play Store package. The television needs a working Android System WebView.',
      },
      {
        heading: 'Amazon Fire tablets and Fire TV',
        steps: [
          'Use the Fire tablet APK for a Fire tablet, or the separate Fire TV APK for a television or Fire TV Stick. These are client apps; your household still needs its own running FCC server.',
          'Open the app and choose a local server or enter its address. Public HTTPS also works. A Fire tablet can scan an FCC connection or invitation QR.',
          'On Fire TV, scan the displayed QR with a signed-in parent’s phone and approve the TV, then choose a profile or Family display. D-pad moves focus, OK selects and Back returns. Menu offers profile, server and exit controls on remotes that provide it.',
        ],
        note: 'Fire tablets target Fire OS 6 or newer; Fire TV builds target Fire OS 5 or newer, but both need a usable WebView and physical-device validation. Development APKs are for sideloading; Amazon Appstore publication is a separate release and review step. Fire TV requests no camera permission. Tablet notifications currently need FCC running; they are not closed-app background push.',
      },
      {
        heading: 'Roku',
        steps: [
          'Activate Roku developer mode using the remote: Home three times, Up twice, then Right, Left, Right, Left, Right. Enable the Development Application Installer, accept the developer terms and set its password. Note the developer page address shown on the screen.',
          'Open that address in a browser on the same network, sign in as rokudev with the password you created, and upload family-command-center-<version>-roku.zip as a new app.',
          'Open the app, enter the household server address, then approve the television with a signed-in parent’s phone by scanning the QR code.',
          'Choose a personal profile or Family display. Up and Down move through the read-only list, OK opens a row, and Back returns to the profiles.',
        ],
        note: 'The Roku ZIP is a developer-mode sideload source package, not a signed Roku store channel. It does not show the web dashboard, Kiosk Studio pages, custom photos or weather animation yet. Developer-mode instructions: https://developer.roku.com/dev/docs/developer-setup.',
      },
      {
        heading: 'Raspberry Pi card image',
        steps: [
          'Download family-command-center-<version>-raspberry-pi-arm64.img. Write it to a microSD card of 16 GB or more with Raspberry Pi Imager, Etcher or dd.',
          'Boot the Pi and finish the Raspberry Pi OS setup. The image is 64-bit Raspberry Pi OS Lite with FCC already on the card.',
          'Sign in and run fcc-install. It unpacks FCC into ~/family-command-center and starts the normal per-user service; no sudo is needed.',
          'Open the address it prints from a phone, tablet or computer on the same network. To keep the server running after you sign out, run sudo loginctl enable-linger $USER.',
        ],
        note: 'The card does not start FCC by itself; fcc-install is the step that creates the household server. If the Pi already runs 64-bit Raspberry Pi OS, use the raspberry-pi-arm64.tar.gz archive instead: unpack it and run bash install-raspberry-pi.sh.',
      },
      {
        heading: 'PC that boots into FCC OS',
        steps: [
          'Download FCC-OS-Live-1.0.0-amd64.iso.part-aa and FCC-OS-Live-1.0.0-amd64.iso.part-ab from the 1.0.0 release (https://github.com/MadZombie83/Family-Command-Center/releases/tag/v1.0.0), and download FCC-OS-Live-1.0.0-amd64.iso.sha256. The live ISO is split into two parts under 2 GiB each.',
          'Join the two parts and check the result with the commands below. FCC-OS-Live-1.0.0-amd64.iso.REJOIN.txt has the macOS and Windows commands.',
          'Write FCC-OS-Live-1.0.0-amd64.iso to a DVD or virtual machine, or write FCC-OS-PC-amd64.img to a USB stick or disk. Use dd, Etcher or a similar image writer.',
          'Boot the PC from the image. The menu offers persistent live, temporary live and recovery. Persistent live needs a separate fcc-persistence volume; the FCC OS release README and tools/create-persistence.mjs explain how to make one.',
          'Read the FCC OS release README for the persistence image, roles and boot checks.',
        ],
        commands: [
          {
            label: 'Join and check the ISO',
            value: 'cat FCC-OS-Live-1.0.0-amd64.iso.part-aa FCC-OS-Live-1.0.0-amd64.iso.part-ab > FCC-OS-Live-1.0.0-amd64.iso\nsha256sum -c FCC-OS-Live-1.0.0-amd64.iso.sha256',
          },
        ],
        note: 'FCC OS is an engineering prototype, not a consumer-ready operating system. Persistent mode refuses to start without its saved storage, temporary mode saves nothing, and the image must not hold the only copy of a real household.',
      },
      {
        heading: 'Updating to a new version',
        steps: [
          'Take a backup first from Settings → Data & backups, or run npm run backup on the server.',
          'Windows: run the new windows-setup.exe. It detects the existing version, stops the old server, replaces the program files and keeps your data. Do not run the uninstaller first.',
          'Debian or Ubuntu: install the new .deb over the old one. AppImage: stop the old app with --stop, replace the file and launch the new one.',
          'Flatpak: install the new .flatpak with flatpak install --user, then run it. macOS: quit the app, replace the .app and open it.',
          'Linux server: stop the service, unpack the new archive and run bash scripts/install.sh. It reuses the existing data folder and HTTPS settings automatically.',
          'Android: tap the new APK over the old app and keep the same signing key. Samsung TV: sign the new package with the same certificate and install it over the old app.',
          'Google TV: install the new Google TV APK over the old app with the same signing key. Roku: upload the new ZIP in developer mode and let the television sign it.',
        ],
        note: 'No supported package requires an uninstall for an upgrade. The database, backups, calendar credential key, Caddy certificates and https.env settings stay in the data folder. The full platform guide is docs/UPGRADING.md.',
      },
    ],
  },
  {
    id: 'navigation',
    title: 'Finding your way around',
    summary: 'The sidebar, page actions, filters, offline state and the controls shared by every page.',
    icon: 'list',
    keywords: ['navigation', 'sidebar', 'menu', 'header', 'buttons', 'filters', 'offline', 'keyboard', 'remote'],
    sections: [
      {
        heading: 'Page structure',
        bullets: [
          'The left sidebar switches between the main areas. On a television, use the arrow keys or remote to move and OK to select.',
          'The page title sits at the top with the actions that apply to that page on the right.',
          'Panels group related information. A panel action such as Add, Refresh or Filter applies only to that panel.',
          'The action bar at the bottom of some pages offers the primary actions: add an item, switch view or open an agenda.',
        ],
      },
      {
        heading: 'Online, offline and syncing',
        bullets: [
          'The header shows an Offline badge when the server cannot be reached. Changes that are safe to replay are queued locally and sent when the connection returns.',
          'A yellow or red status on a feed or connection means the last refresh had a problem. Open the item to see the message and try again.',
          'Live updates mean another signed-in screen usually sees a change without a manual refresh.',
        ],
      },
      {
        heading: 'Keyboard and television controls',
        bullets: [
          'Tab and Shift+Tab move between controls on a computer. Enter or Space activates the focused control.',
          'On a Samsung remote, the arrow keys move, OK selects, and Back/Escape closes dialogs. The Help page has the same navigation links as the rest of the app.',
          'The Skip to content link is the first focusable item for keyboard and screen-reader users.',
        ],
      },
    ],
  },
  {
    id: 'dashboard',
    title: 'Dashboard',
    summary: 'Read the household at a glance and jump into the thing that needs attention.',
    icon: 'dashboard',
    keywords: ['home', 'today', 'appointments', 'overview', 'greeting', 'chores', 'bills', 'groceries'],
    sections: [
      {
        heading: 'What the cards mean',
        bullets: [
          'Appointments shows today’s events and the next important items. Select an event to open it, or use Add to create one.',
          'Chores shows who has work today and how much is done. A parent can approve work waiting for a check.',
          'Groceries shows the active shopping list and remaining items. Select it to open the full list.',
          'Bills shows upcoming and overdue payments. Amounts remain hidden on a locked television.',
        ],
      },
      {
        heading: 'A quick daily routine',
        steps: [
          'Open the Dashboard and check today’s appointments and chores.',
          'Approve any chores marked “awaiting approval” if you are a parent.',
          'Check the shopping list before leaving the house.',
          'Review overdue bills and upcoming trips from their pages.',
        ],
      },
    ],
  },
  {
    id: 'calendar',
    title: 'Calendar',
    summary: 'Create, repeat, filter and share the family schedule — and understand read-only versus connected calendars.',
    icon: 'calendar',
    keywords: ['events', 'appointment', 'month', 'week', 'day', 'agenda', 'repeat', 'recurrence', 'participants', 'category', 'ical', 'google', 'outlook', 'caldav', 'delete', 'children'],
    sections: [
      {
        heading: 'Create or change an event',
        steps: [
          'Select Add Event, or double-click a day in the month view.',
          'Give the event a title, date, optional end date and times. Turn on All day for birthdays, trips and full-day activities.',
          'Choose a category, location and the family members who are going.',
          'Set Repeats to daily, weekly, monthly or yearly. Weekly events can use specific weekdays.',
          'Choose whether a change to a repeating event applies to this occurrence only or the whole series.',
          'Choose Calendar to keep the event in Family Command Center, or select a connected calendar to also write it to Google, Microsoft 365 or CalDAV.',
        ],
      },
      {
        heading: 'Views and filters',
        bullets: [
          'Month is best for the big picture; week and day show the detailed schedule; Agenda lists the next 30 days.',
          'The person filter at the top limits the calendar to events involving that family member.',
          'Event categories are colour-coded and appear in the legend with subscribed and connected calendars.',
          'The side panel shows the selected day and a short Coming up list.',
        ],
      },
      {
        heading: 'Read-only subscriptions versus two-way connections',
        bullets: [
          'Subscribed calendars (ICS) are imported and cached. They refresh automatically but are read-only: a school, club or public link cannot be changed from this app.',
          'A two-way connection is a calendar your own account can edit. The app can add events and delete them upstream.',
          'Children can add events to a connected calendar but cannot edit or delete them. Parents and administrators can delete them.',
          'Events pulled from a connected calendar appear with their provider name. A parent can delete one from the day or agenda view; other external events remain read-only until deleted at the provider.',
          'A calendar that is read-only for the signed-in account is rejected when you connect it. Use an ICS subscription if you only need to read it.',
        ],
      },
      {
        heading: 'Invitations and guests',
        bullets: [
          'A guest link shows one event — not the household — and lets the guest answer going, maybe or can’t make it.',
          'Guest links can be revoked or left to expire. Creating them requires the invite permission.',
          'External invitations are separate from the household’s own participants and do not create accounts.',
        ],
      },
      {
        heading: 'If an event will not save',
        bullets: [
          'If the selected external calendar rejects the write, the local event is removed and the error is shown. Check that the provider account still has write access.',
          'If an event was changed on another device, reload the page and try again rather than overwriting a newer version.',
          'An event ending before it starts is rejected. Check the date, start time and end time.',
        ],
      },
    ],
  },
  {
    id: 'chores',
    title: 'Chores',
    summary: 'Set up recurring work, rotate it fairly, approve completed work and understand points.',
    icon: 'checkSquare',
    keywords: ['chores', 'tasks', 'approval', 'rotate', 'rotation', 'points', 'rewards', 'assign', 'complete'],
    sections: [
      {
        heading: 'For parents and administrators',
        steps: [
          'Create a chore with a title, category, points and recurrence: once, daily, weekly or monthly.',
          'Choose a family member, or turn on rotation and select the people who should take turns.',
          'Decide whether the chore needs a parent’s approval before it counts as complete.',
          'Open a completed chore to approve it or send it back with a reason.',
        ],
      },
      {
        heading: 'For children',
        bullets: [
          'Open Chores to see what is due today and what is coming next.',
          'Mark a chore complete when it is finished. If approval is required it moves to Awaiting approval.',
          'Completed and approved work contributes to points and streaks when rewards are enabled.',
        ],
      },
      {
        heading: 'Repeat intervals',
        bullets: [
          'Repeat every (weeks) controls the gap between scheduled weeks. Use 1 for every week or 2 for every other week, on the selected days.',
          'Daily and monthly chores use the same interval idea in days or months. One-time chores have no repeat interval.',
          'Rotation moves to the next selected person for each scheduled occurrence.',
        ],
      },
      {
        heading: 'Goals and rewards',
        steps: [
          'A parent or administrator opens Chores → Goals & rewards → Add reward, enters its point cost and describes what the reward means.',
          'Each member chooses a reward as a savings goal. Parents can choose a goal for a member using the Member selector.',
          'Approved completed chores earn points. When a chore needs approval, its points stay unavailable until a parent approves it.',
          'Choose Request reward when enough points are available. The request reserves those points while a parent reviews it.',
          'A parent approves or declines the request. Approval spends the reserved points. Declining or cancelling a pending request releases them.',
          'Choose Edit, then Delete reward to remove a reward. Member goals for it are cleared, and existing requests keep their saved titles and points.',
        ],
        note: 'The balance shows earned, reserved, redeemed and available points. Reward edits and deletions keep existing requests at their original description and point cost. Household settings can turn points and rewards off.',
      },
      {
        heading: 'Rotations and history',
        bullets: [
          'A rotation assigns each occurrence once and advances to the next person, so two devices cannot both claim the same turn.',
          'Approval history and completion history stay on the household record even if a profile is later deleted.',
        ],
      },
    ],
  },
  {
    id: 'groceries',
    title: 'Groceries and meals',
    summary: 'Keep one shopping list, shop without losing your place, and turn meal ideas into ingredients.',
    icon: 'cart',
    keywords: ['groceries', 'shopping', 'list', 'inventory', 'meal', 'meal plan', 'ingredients', 'store', 'check off'],
    sections: [
      {
        heading: 'Shopping lists',
        steps: [
          'Open Groceries and add an item with a name, quantity and category.',
          'Check items off as you shop. The remaining count updates on the Dashboard.',
          'Use shopping mode for a larger, focused view while walking around the store.',
          'Choose New list to make a custom list, such as one for a single store. Choose the trash button beside a custom list to delete it and its items; the household list stays.',
          'Choose the trash button beside an item to delete it, or Clear completed to remove all checked-off items.',
          'Keep low-stock inventory items and move them onto the list when you run out.',
        ],
      },
      {
        heading: 'Meal plan',
        bullets: [
          'The weekly meal plan holds a separate entry for each meal type. Open a meal to edit its date or cook, or use its cart to review ingredients for a chosen shopping list.',
          'Packing needs from a trip can also become shopping items, so you do not maintain the same list twice.',
        ],
      },
    ],
  },
  {
    id: 'cookbook',
    title: 'Cookbook',
    summary: 'Keep family recipes, import structured recipe data and review every recipe before saving.',
    icon: 'utensils',
    keywords: ['cookbook', 'recipe', 'ingredients', 'food', 'import', 'photo', 'favorite', 'dietary', 'category', 'categories', 'miscellaneous'],
    sections: [
      {
        heading: 'Save a family recipe',
        steps: [
          'Open Cookbook → Add recipe and enter a title, ingredients, quantities, units and instructions.',
          'Add servings, preparation and cooking times, a category, verified dietary labels and household notes.',
          'Keep the original source address and attribution when adapting a published recipe. Upload an optional PNG, JPEG or WebP photo up to 512 KB.',
          'Choose Save recipe. Search by title, ingredient or note, filter by category or known total time, and use Family favorites to find shared favorites.',
        ],
      },
      {
        heading: 'Categories',
        steps: [
          'Every recipe has a category. Choose Breakfast, Lunch, Dinner, Dessert, Snack, Side dish, Drink or Miscellaneous.',
          'Choose Create a new category… in the Category list, type a name of up to 40 characters and save. The name stays on the list for other recipes.',
          'Choose Manage categories to delete a custom category. Recipes in it move to Miscellaneous; starter categories stay on the list.',
          'A recipe saved with no category goes to Miscellaneous, and the Cookbook filter lists every category. The same name in different capital letters counts as one category.',
        ],
        note: 'A profile that can edit recipes can add or delete a category. A profile with view access reads the list, and a TV session stays read-only.',
      },
      {
        heading: 'Import from a website',
        steps: [
          'Copy a public recipe URL, then open Cookbook → Import from website → Read recipe.',
          'Choose a recipe if the page has several, then select Review recipe. Review the original ingredient wording, instructions, times and source attribution.',
          'Use Import website photo if you want FCC to retrieve and store the suggested image privately. Saving a recipe does not load that image from the external website.',
          'Complete missing fields manually and save. A duplicate warning lets you keep an intentional adaptation as a separate recipe.',
        ],
        note: 'Website importing uses published Recipe JSON-LD. Restricted pages, unsupported markup or blocked destinations can require manual entry. FCC keeps the source address and offers manual completion.',
      },
      {
        heading: 'Permissions and devices',
        bullets: [
          'View Cookbook permits reading recipes, photos and household notes. Editing and website importing have separate permissions under Settings → Profiles → Permissions.',
          'Administrators and parents can edit and import by default. Children can view by default. TV editing restrictions still apply.',
          'Use Edit to update a recipe and Print recipe for a paper copy. An edit conflict asks you to reload before replacing another device’s changes.',
          'Choose Plan a meal to save recipe details with a day, cook and servings. Recipe changes do not change planned cooking details. Choose Add ingredients to shopping list to open a review where you can skip pantry items, edit amounts and explicitly combine compatible unchecked groceries. Native sharing and device-specific offline downloads remain planned.',
        ],
      },
    ],
  },
  {
    id: 'bills',
    title: 'Bills and budgets',
    summary: 'Track recurring payments, mark what is paid and keep money private on shared screens.',
    icon: 'receipt',
    keywords: ['bills', 'budget', 'autopay', 'paid', 'overdue', 'money', 'finance', 'privacy', 'recurring'],
    sections: [
      {
        heading: 'Add and pay a bill',
        steps: [
          'Create a bill with its name, amount, due day and recurrence.',
          'Mark it paid when the payment is made, or record it as autopay if it is taken automatically.',
          'Choose Undo beside a paid bill to remove that recorded payment, or the trash button to delete the bill and its recorded payments.',
          'Use the month summary and category budgets to see what is left.',
        ],
      },
      {
        heading: 'Who sees the money',
        bullets: [
          'Parents and administrators can view finances by default. Children do not unless an administrator overrides that permission.',
          'A television session starts with finances hidden. A parent can unlock the TV view when needed.',
          'Overdue items are highlighted so they stand out without opening every bill.',
        ],
      },
    ],
  },
  {
    id: 'trips',
    title: 'Trips',
    summary: 'Plan dates, reservations, packing and a trip budget in one place.',
    icon: 'compass',
    keywords: ['trip', 'travel', 'vacation', 'packing', 'reservation', 'itinerary', 'budget', 'pack'],
    sections: [
      {
        heading: 'Plan a trip',
        steps: [
          'Create a trip with its destination and dates.',
          'Add itinerary items and reservations so the schedule and confirmation details stay together.',
          'Build a packing list and mark each item owned, packed or still to buy.',
          'Promote to-buy packing items into the shopping list, or turn a packing task into a chore.',
          'Choose Delete trip to remove the trip and its linked calendar event. Trash buttons remove individual itinerary items, packing items, tasks and meals.',
        ],
      },
      {
        heading: 'Trip money and dates',
        bullets: [
          'The trip budget is separate from household bills but follows the same finance privacy rules.',
          'Trip dates appear on the calendar, and the Trips page counts down to departure.',
        ],
      },
    ],
  },
  {
    id: 'profiles',
    title: 'Profiles, PINs and permissions',
    summary: 'Add family members, reset a forgotten secret and decide who can see or change what.',
    icon: 'users',
    keywords: ['profile', 'member', 'pin', 'password', 'login', 'permissions', 'role', 'delete', 'reset', 'lockout'],
    sections: [
      {
        heading: 'Add or edit a family member',
        steps: [
          'An administrator opens Settings → Profiles and chooses Add profile.',
          'Enter a display name, role, avatar, colour, optional email and display order. Search the expanded emoji picker or paste an emoji from your device.',
          'Set a 4–8 digit PIN for local use and a full password for remote sign-in. Use Edit beside an existing profile to change it later.',
          'Use Permissions to override the role defaults for that person. Members can edit their own name, avatar, colour and email. Administrative fields require Manage profiles permission.',
        ],
      },
      {
        heading: 'Locked out or changing a secret',
        bullets: [
          'A household administrator can reset another member’s PIN or password from Settings → Profiles.',
          'A signed-in member can change their own PIN from Settings → Change my PIN or Edit on their profile. Enter the current secret when changing your own PIN or password. Blank replacement fields keep existing secrets.',
          'If the administrator is locked out, use the server’s local recovery procedure; do not delete the database to regain access.',
        ],
      },
      {
        heading: 'Deleting a profile',
        bullets: [
          'Delete removes the profile’s sign-in access and signs that member out. It does not erase their historical chores, events or approvals.',
          'You cannot delete the profile you are currently signed in with from that same panel; another administrator must do it.',
          'To erase the entire household, use the server’s data deletion or uninstall option — not a profile deletion.',
        ],
      },
      {
        heading: 'Permissions that matter most',
        bullets: [
          'Create events is on for children by default; edit/delete is not.',
          'Manage profiles and household settings are administrator-only.',
          'View bills and budget controls money visibility; Manage bills and budget controls changes. Invite guests controls outside invitation links.',
          'Every rule is checked again by the server, so a changed browser cannot bypass it.',
        ],
      },
    ],
  },
  {
    id: 'tv',
    title: 'Television and remote',
    summary: 'Use TV mode or a protected kiosk wall display, pair a television without typing a PIN, and leave either view again.',
    icon: 'server',
    keywords: ['tv', 'television', 'samsung', 'tizen', 'remote', 'pair', 'pairing', 'delete tv', 'remove tv', 'finances', 'tv mode', 'exit', 'view only', 'read only', 'editing lock', 'kiosk', 'wall display', 'burn in', 'calendar display', 'display protection', 'pixel shift', 'dim', 'screen off', 'oled'],
    sections: [
      {
        heading: 'Open TV mode',
        bullets: [
          'Add ?tv=1 to the app address, or use the Open TV layout button in Settings → Branding & Appearance.',
          'The TV layout uses larger text and focusable controls designed for arrow-key navigation. Ordinary browsers have an Exit TV button; the dedicated TV apps stay in TV mode.',
          'An ordinary browser leaves TV mode when ?tv=1 is removed or ?tv=0 is used. Exit TV is also in the TV hint bar.',
        ],
      },
      {
        heading: 'Kiosk wall display',
        steps: [
          'Open TV mode, then choose Kiosk mode in the TV hint bar. You can also add ?kiosk=1 to the address.',
          'The kiosk shows today and the week ahead on the calendar, plus today’s chores for each person.',
          'Leave it running: household data refreshes every minute, and the pages come from Settings → Kiosk Studio.',
          'Display protection can rearrange the panels through four positions every 2, 5 or 10 minutes, using a slide, crossfade or instant transition.',
          'Choose Exit kiosk, press Back or Escape, or press Exit TV to leave. The kiosk stays view-only like the rest of TV mode.',
        ],
        note: 'The kiosk preference is remembered on that device. Exit TV clears it. On a 32-inch TV the smallest supporting text is still about 17px at a typical ten-foot layout, with titles at 21–29px; larger screens use the extra space for more visible events.',
      },
      {
        heading: 'Kiosk display protection',
        steps: [
          'On a phone or computer, open Settings → Kiosk Studio → Display protection.',
          'Choose whether protection is on, how often panels rearrange, and whether the transition is Slide, Crossfade or None.',
          'Pixel shifting nudges the entire kiosk — clock, header, logo and footer included — by a pixel or two on a slow cycle.',
          'Optionally set a dim period and a screen-off period. Both cross midnight, and are shared by every kiosk in the household.',
          'Panel movement pauses for one minute after any remote or pointer input, then resumes; a dimmed or blanked screen wakes for two minutes when touched or when any remote key is pressed.',
        ],
        note: 'Display protection is optional and independent of the theme. It reduces prolonged static-image exposure but is not a guarantee against burn-in. Use the television’s own screen-care, brightness and energy-saving settings as well. Reduced-motion devices skip the animated transitions and full-screen pixel shift; scheduled dimming and screen-off remain available.',
      },
      {
        heading: 'Pair a television',
        steps: [
          'Open the app on the TV. It shows a QR code.',
          'Scan the QR with a phone already signed in as a parent. If you use the Android app, choose Open in FCC app to use that session.',
          'Tap Approve TV. The television connects automatically, without entering a pairing code, invitation link or password on the TV.',
          'Only a screen using Kiosk Studio counts as a TV: a TV app appears in Settings → Family Frame → TV screens when it opens Kiosk Studio, and a tablet appears when it is locked into Kiosk Studio. A tablet on the dashboard and Settings stays off the TV list. Unlock a tablet from that list to return it to the dashboard; Delete TV signs a TV out and removes its screen settings.',
        ],
      },
      {
        heading: 'Remote keys',
        bullets: [
          'Arrow keys move focus; OK selects; Back or Escape closes a dialog.',
          'On a dropdown such as the cookbook filters, Left and Right step through the choices and Up and Down keep moving through the page.',
          'A TV session starts with household finances hidden. A parent can unlock them on the TV.',
          'TVs are view-only: they cannot add, edit, check off, approve or delete household items. Do that from a phone or computer.',
          'Unlocking finances only reveals amounts. It does not unlock editing, so the TV remains read-only.',
          'In an ordinary browser, use Exit TV mode or remove the tv parameter from the address. Dedicated Tizen, Google TV and Fire TV apps stay in TV mode; use their profile, server and app-exit controls instead. Back leaves kiosk mode first.',
        ],
        note: 'The TV editing lock is on by default and is separate from finance privacy. An administrator can turn it off under Settings → Profiles → Family management & safety on another device. Turning it off lets TV sessions use the signed-in profile’s normal editing permissions.',
      },
    ],
  },
  {
    id: 'notifications',
    title: 'Notifications on each device',
    summary: 'Allowing alerts in a browser and in the Android app, what closed-app Web Push can deliver, and what leaves the house.',
    icon: 'bell',
    keywords: ['notifications', 'alerts', 'permission', 'android', 'apk', 'allow', 'blocked', 'test alert', 'quiet hours', 'badge', 'bell', 'closed app', 'web push', 'background', 'https'],
    sections: [
      {
        heading: 'Allow notifications',
        steps: [
          'Open Settings → This device → Notifications.',
          'Press Enable. A browser shows its own permission prompt; the Android app shows the Android notification prompt.',
          'When permission is granted FCC posts a test alert so you can confirm the device really delivers it.',
          'In a browser that supports Web Push and is served over HTTPS (or localhost), FCC also registers this browser for closed-app push and sends a push test.',
        ],
        note: 'The row always shows the current state: Allowed, Blocked, or not supported by this browser. When notifications are allowed it also says whether closed-app push is on for this browser or why it is unavailable.',
      },
      {
        heading: 'Android app',
        bullets: [
          'The installed app uses Android notifications rather than the browser API, because Android WebView has no working web notifications. It creates a “Household updates” channel and asks for the Android 13+ notification permission.',
          'If you dismissed the prompt, allow notifications for Family Command Center in Android Settings → Apps → Notifications, then press Enable again.',
          'The app posts the test alert through that channel, so a successful test means the device is actually showing FCC notifications.',
          'The Android app and TV clients do not receive closed-app push; alerts arrive only while FCC is open on that device.',
        ],
      },
      {
        heading: 'What is delivered today',
        bullets: [
          'FCC shows in-app banners and toasts on every screen, and system notifications while a device has the app open and permission is granted.',
          'Browser push is on in this release: in a browser that supports Web Push over HTTPS, a notification can arrive while FCC is closed. Settings → This device → Notifications shows whether it is on for that browser.',
          'What leaves the house: the alert is encrypted for that browser and passed to the browser maker’s push service (Google, Mozilla or Apple). That service sees the device endpoint and when a message is sent, but not the alert text. There is no FCC cloud account, no subscription and no FCC push server.',
          'The household server checks reminders and official weather alerts in the background while it is running, so a closed browser tab is not needed for browser push.',
          'The Android app and TV clients do not receive closed-app push. A TV shows alerts only inside the running app, and the Android app shows notifications only while FCC is open.',
          'Closed-app browser push has passed automated tests, a headless-browser delivery check and a real-phone test with Chrome closed on a Samsung Galaxy S26 Plus. Keep a weather radio for real emergencies.',
          'Family messages and official weather alerts share this delivery path, so their limits are the same as chores and bills.',
          'Quiet hours hold non-urgent reminders overnight; emergency messages, official weather alerts and test alerts override them.',
        ],
      },
    ],
  },
  {
    id: 'messages',
    title: 'Family messages',
    summary: 'Direct messages, group conversations, household announcements and emergency confirmations.',
    icon: 'message',
    keywords: ['messages', 'message', 'chat', 'text', 'direct', 'group', 'announcement', 'emergency', 'broadcast', 'confirm', 'acknowledge', 'unread'],
    sections: [
      {
        heading: 'Start a conversation',
        steps: [
          'Open Messages and press New conversation.',
          'Choose one family member for a direct message, or several for a group.',
          'Parents and administrators can also start a household announcement. Everyone in it is asked to confirm they saw it.',
        ],
        note: 'Guests are never part of household messaging, and only members of a conversation can read it. The server refuses a thread to anyone else.',
      },
      {
        heading: 'Announcements and emergency messages',
        bullets: [
          'Announcements are written by parents and administrators; children read and confirm them.',
          'An emergency message marks the thread red, asks every other member to confirm, and shows who has confirmed.',
          'Confirm with I’ve seen this. A confirmation is stored once, so pressing it twice changes nothing.',
        ],
        note: 'These are household messages. They are never shown as, or styled like, a government warning — only the National Weather Service can produce an alert on the Alerts page.',
      },
      {
        heading: 'How messages arrive',
        bullets: [
          'Messages update live on every signed-in screen through the household server, on the LAN as well as at home over Caddyshack.',
          'A device with the app open can show a system notification when notifications are allowed. In a browser with Web Push over HTTPS, new messages — including emergency messages — can also arrive while FCC is closed; the Android app and TV clients need the app open.',
          'A television can read conversations but not send, because TV sessions are view-only.',
        ],
      },
    ],
  },
  {
    id: 'alerts',
    title: 'Official weather alerts',
    summary: 'Watching places with the National Weather Service feed, what the banner means, and what happens when the source is unreachable.',
    icon: 'alert',
    keywords: ['alerts', 'weather', 'nws', 'national weather service', 'warning', 'watch', 'tornado', 'flood', 'wildfire', 'emergency', 'evacuate', 'location', 'zone'],
    sections: [
      {
        heading: 'Watch a place',
        steps: [
          'Open Alerts and, as a parent or administrator, add a city or ZIP code under Watched places.',
          'The server resolves the place to a National Weather Service forecast zone and stores it once.',
          'Press Check now to fetch immediately; otherwise the server checks the National Weather Service in the background while it is running, even with no FCC screen open.',
        ],
        note: 'Only the household server contacts weather.gov. Coordinates stay on your server, and no family member is named in the request.',
      },
      {
        heading: 'What you will see',
        bullets: [
          'An active alert appears as a banner above every page — including a television — with the event, severity and area.',
          'The Alerts page lists each alert with its official text, instructions, issuer and expiry.',
          'Severe and Extreme alerts also create a household notification, so an open device shows a system notification when notifications are allowed. A browser registered for Web Push can receive it while FCC is closed; the Android app and TV clients need the app open.',
        ],
        note: 'Alerts are relayed exactly as published. FCC never invents a warning, never turns a household message into one, and a test message from the weather service is discarded.',
      },
      {
        heading: 'When the source is unreachable',
        bullets: [
          'The last saved alerts stay visible and the page says they are stale: an outage is not an all-clear.',
          'Existing alerts end only after a successful fetch that no longer lists them, or when their stated expiry passes.',
          'If the household has no internet, nothing new can arrive — keep a weather radio for real emergencies.',
        ],
      },
    ],
  },
  {
    id: 'settings',
    title: 'Settings and appearance',
    summary: 'Household identity, time zone, notifications, kiosk protection, devices, branding and the household, all-device or private look.',
    icon: 'settings',
    keywords: ['settings', 'timezone', 'household name', 'theme', 'appearance', 'branding', 'logo', 'notifications', 'devices', 'font', 'colour', 'kiosk mode', 'display protection', 'dimming', 'screen off', 'household look', 'all devices', 'server-wide', 'apply to all devices', 'private look', 'apply', 'publish', 'save on this device'],
    sections: [
      {
        heading: 'Household',
        bullets: [
          'Change the household name and time zone. The time zone controls how dates, all-day events and reminders are interpreted.',
          'Review role defaults and the permissions attached to each role.',
        ],
      },
      {
        heading: 'Notifications and devices',
        bullets: [
          'Quiet hours hold non-urgent reminders overnight.',
          'Allow notifications per device under Settings → This device; the Help topic “Notifications on each device” covers browsers and the Android app.',
          'In-app reminders are local to the household server. Closed-app browser alerts use your browser’s own push service and an encrypted payload; no FCC cloud account or email is needed.',
          'Settings → Devices lists signed-in screens. Sign out a lost or retired device immediately. Delete TV removes the TV, its screen settings and its session.',
        ],
      },
      {
        heading: 'Kiosk pages and display protection',
        bullets: [
          'Kiosk Studio is the kiosk: Settings → Kiosk Studio chooses the pages, their layouts and the page each screen opens to.',
          'If another screen saved the pages first, FCC refuses your save and says so; reload, make the change again, and nothing is lost.',
          'Launch kiosk shows the saved result on this screen.',
          'In a page editor, drag module tiles between panels and columns to rearrange them. Drag a tile from the module list onto a panel to add it, or drop a placed tile on Remove to take it off the page.',
          'Use this device as a kiosk locks this tablet into Kiosk Studio and counts it as a TV screen. Off, it keeps the dashboard and Settings. The server holds the lock for that browser on the home network, so clearing browser data or opening another address does not escape Kiosk Studio; a signed-in screen also stays locked if the server address changes. If both browser data and the network address change, unlock it from another device. A parent unlocks it on another device under Settings → Family Frame → TV screens.',
          'Family Frame is one of the modules you can put on a page; the kiosk also keeps its own Photos shortcut.',
          'Display protection, below the pages in Settings → Kiosk Studio, holds the rotation interval, transition style, pixel shifting, scheduled dimming and scheduled screen off.',
          'Turning display protection off leaves the kiosk layout fixed. It does not change the selected theme or any other appearance setting.',
          'Panel movement and dimming are not a guarantee against OLED burn-in; the television’s own screen-care settings still matter.',
        ],
      },
      {
        heading: 'Branding and appearance',
        body: [
          'Administrators can rename the installation and change its logo, launcher icon, welcome image, tagline and typeface. The colour scheme editor is separate from the brand and has two saved scopes: the household look for TVs and kiosks (or every device when all-device sharing is on), and a private look for this phone or computer.',
        ],
        bullets: [
          'Apply to TVs and kiosks publishes the household look only. This phone or computer keeps its own saved look; the manager’s screen does not change.',
          'Apply to all devices publishes the household look and turns on Use the household look on all devices. Every phone, computer, TV and kiosk follows it, including this screen.',
          'Save on this device only keeps a private look in this browser. TVs, kiosks and other family members do not change.',
          'Cancel returns to this screen’s saved look, so an unapplied preview is never kept by accident. On a screen that follows the household look, that is the household look.',
          'The switch “Use this device’s themes and colors on connected devices” decides whether TVs and kiosks follow the published household look. The switch “Use the household look on all devices” also applies it to phones and computers; turning it off returns phones and computers to their private looks.',
          'A TV or kiosk that follows the household look starts its editor from that look. The TV editing lock still applies, so change the household look from a phone or computer unless the lock is off.',
          'Themes are checked for readable contrast before they can be saved. A custom brand can be exported or reset without touching household data.',
        ],
        note: 'The notice above the editor says which action applies to this screen. Publishing changes the household look for TVs and kiosks or all devices; saving on this device changes only this browser.',
      },
      {
        heading: 'Landscape packs',
        body: [
          'Settings → Branding & Appearance → Background includes the protected original Countryside — Weather & Time pack and any household landscape packs. Each pack has 16 still landscape photos: clear, cloudy, rain and snow at dawn, day, dusk and night.',
        ],
        bullets: [
          'A manager on a phone or computer can download the original or any installed pack as a ready-to-edit ZIP template. Keep manifest.json and its 16 mapped image paths. Use JPEG, PNG or still WebP, 16:9, 640×360 to 3840×2160, up to 2 MiB each, and make all 16 the same size.',
          'Upload a ZIP or create an editable copy. The original pack cannot be changed or removed. Uploading never activates a pack: choose it and use the Appearance apply button.',
          'On an editable copy, replace any one of the 16 photos, edit its name, attribution and permission notes, or choose whether rain and snow keep their own photos or show cloudy photos under animated weather. A copy keeps the source pack’s mode. Replacing a photo marks the pack as edited and adds a separate edited-pack notice to downloads; review its attribution and permission text before sharing.',
          'Up to 10 uploaded packs and 128 MiB of scene photos are allowed. Every import is checked completely before saving; an invalid ZIP changes nothing. Uploaded photos have their metadata removed.',
          'Packs are stored in the household database and included in database backups. Download a copy before replacing photos or removing a pack.',
        ],
        note: 'Landscape packs replace still background photos only. They do not install character animations, change your fit, position, tint, blur or panel transparency, or replace the separate Kiosk Studio weather page.',
      },
      {
        heading: 'Television editing lock',
        bullets: [
          'TV editing is locked by default so nobody can change household data from the shared screen.',
          'The toggle lives in Settings → Profiles → Family management & safety on a phone or computer.',
          'Finance privacy is separate: a parent can reveal amounts on the TV without allowing any edits.',
        ],
      },
    ],
  },
  {
    id: 'weather',
    title: 'Weather and the animated sky',
    summary: 'Live conditions with icons, a three-day forecast and rain, snow, fog or lightning drawn across the dashboard.',
    icon: 'sun',
    keywords: ['weather', 'forecast', 'rain', 'snow', 'thunder', 'lightning', 'hail', 'fog', 'wind', 'temperature', 'nws', 'met norway', 'open-meteo', 'location', 'icons', 'conditions', 'animation', 'reduced motion'],
    sections: [
      {
        heading: 'Turn weather on',
        steps: [
          'Sign in as an administrator.',
          'Open Settings → Colour scheme and household display appearance → Weather & countryside scenes.',
          'If location search is configured, search for your city or ZIP code and pick the closest match. Otherwise enter latitude and longitude under Advanced, or ask the server operator to configure location search. A nearby city is enough; a street address is never needed.',
          'Keep “Automatic” selected. It uses the US National Weather Service in the US and MET Norway elsewhere.',
          'Choose Fahrenheit or Celsius, leave “Animate the current weather on the dashboard” switched on, and save.',
        ],
        note: 'The selected coordinates and any units or time-zone parameters needed by the weather provider leave the household. Configured location search also sends the text you type to its search provider. The household server caches results for every screen. Provider requests identify FCC and include the configured operator contact (FCC_WEATHER_CONTACT), or the published project support contact. NWS and MET Norway need no account. Open-Meteo is optional and needs a commercial key, or FCC_OPEN_METEO_ALLOW_FREE=1 for a non-commercial install.',
      },
      {
        heading: 'What you see',
        bullets: [
          'A weather badge on the dashboard and kiosk shows a condition icon, the temperature, the high and low, wind speed and a three-day forecast with its own icons.',
          'Ten conditions are recognised: clear, partly cloudy, cloudy, fog, drizzle, rain, thunderstorms, hail, snow and sleet. Each has its own glyph, so “cloudy” is never just a word.',
          'The dashboard sky animates to match: rain falls while it is raining, snow drifts while it is snowing, fog banks roll through in mist, hail falls fast and sharp, and thunderstorms flash with sheet lightning.',
          'Wind above roughly 28 km/h adds gusts to any condition. Clear skies get a soft sun haze during the day and nothing at night.',
          'The sky is drawn beneath the seasonal and celebration scenes, so a holiday overlay never hides that it is raining.',
          'When a watched place has a Severe or Extreme National Weather Service warning for a tornado, flood or wildfire, the matching scene becomes the sky and seasonal scenes pause until the alert ends. Only the warning’s own event name selects a scene; watches, advisories, Red Flag warnings and unrelated warnings do not.',
        ],
      },
      {
        heading: 'Intensity and pausing',
        bullets: [
          'Subtle, Standard or Enhanced changes how much weather is drawn. Subtle suits a low-power TV.',
          'Reduced motion, low-power display mode, a hidden tab, the kiosk screen-off overlay and low battery stop the sky, exactly as they stop decorative scenes.',
          'Switch “Animate the current weather” off for a still dashboard; the badge and forecast stay.',
          'Settings has preview buttons for every condition, including the flood, tornado and wildfire art. The Preview countryside pack panel shows the animation itself in a live box over the matching countryside frame, before anything is saved.',
        ],
        note: 'The flood, tornado and wildfire scenes decorate a real alert; they are never a warning of their own. The banner and Alerts page carry the official text, issuer and instructions, and the scene appears only for a Severe or Extreme tornado, flood or wildfire warning from the National Weather Service.',
      },
      {
        heading: 'When data is missing',
        bullets: [
          'If the selected provider cannot be reached, the last saved condition is shown and marked “last update”. A US location tries MET Norway as a backup before it falls back to a clear sky.',
          'If no provider succeeds for 24 hours, the last reading is discarded and the sky uses the clear-weather fallback. The badge never invents a condition.',
          'Weather is optional and independent of the calendar, chores and the rest of the household data.',
        ],
      },
    ],
  },
  {
    id: 'effects',
    title: 'Seasonal and celebration effects',
    summary: 'Optional animated scenes for holidays and celebrations, with schedules, previews and low-power behaviour.',
    icon: 'star',
    keywords: ['effects', 'seasonal', 'celebration', 'halloween', 'christmas', 'thanksgiving', 'valentine', 'autumn', 'santa', 'reindeer', 'sleigh', 'spider', 'witch', 'pumpkin', 'snow', 'leaves', 'hearts', 'balloons', 'fireworks', 'confetti', 'animation', 'preview', 'low power', 'reduced motion'],
    sections: [
      {
        heading: 'Turning scenes on',
        steps: [
          'Sign in as an administrator on a phone or computer.',
          'Open Settings → Colour scheme and household display appearance → Optional seasonal & celebration effects.',
          'Switch on Enable decorative effects, then choose which scenes you want from the list.',
          'Save. Scenes begin with the next scheduled showing.',
        ],
        note: 'Effects are off in a new household, and the TV editing lock does not need to be lifted to watch them.',
      },
      {
        heading: 'What plays',
        bullets: [
          'Santa’s sleigh crosses the top of the dashboard once per showing, in whichever direction he picks, mirrored when he flies right to left: Rudolph’s nose appears over the near edge first and the sleigh is the last thing to leave the far edge, taking the showing’s own length like the witch. The nine-reindeer team gallops through its own 24-frame loop, so the legs and harness move in the drawing while the whole team glides, never bouncing as one rigid plate.',
          'The witch crosses the screen once per showing on her broom, taking the showing’s own length — a slow fifteen-second pass at the default duration — while her hair, cape and golden broom bristles move through her own 24-frame loop. The jack-o’-lantern arrives, settles and glows.',
          'The spider hangs from its painted web, which is pinned to the top of the screen with the silk running down to the body, its eight legs stepping through their 24-frame loop instead of travelling down with it; the turkey struts in place through its own loop, the two elves step through theirs with their present, each moving on its own beat, and the pilgrim pair walk in place through their own loop.',
          'The harvest cornucopia stands still among the falling leaves, painted confetti bursts behind the falling pieces, the holiday lights are a painted string with a slow shimmer, and the bats fly as painted colonies rather than silhouettes.',
          'The seven painted autumn leaves are cut apart, so each one falls with its own spin, sway and size when the leaves or harvest scene plays. Snowflakes, fireworks, balloons and hearts combine their own plate with matching particle motion.',
          'Only one showing of the same scene runs at a time, so you never see two sleighs at once. Up to four different scenes can overlap.',
        ],
      },
      {
        heading: 'When they appear',
        bullets: [
          'Seasonal scheduling follows the household time zone: autumn from late September, Halloween from 15 October, Thanksgiving week, Christmas from 1 December to 6 January and Valentine’s Day in mid-February.',
          'Birthday and anniversary scenes need Celebrate birthdays and anniversaries switched on and an all-day calendar entry marked as a birthday or anniversary.',
          'A custom start and end date adds the scenes you select for that window; turn seasonal scheduling off for a purely custom schedule.',
          'Scenes wait for a quiet screen: a minute with no tap, key press, scroll or wheel input, the same inactivity window the kiosk uses. Touching the screen stops new showings until it has been quiet again; one already on screen finishes.',
          'Frequency (5–120 seconds), duration (5–40 seconds), speed and size control how often and how large a scene appears. Opacity (10–100%) controls how strong it is: turn it down so a leaf or snowflake never hides what you are reading. Previews use the same opacity.',
        ],
      },
      {
        heading: 'Weather is separate',
        bullets: [
          'The animated sky (rain, snow, fog, thunder) follows live weather, not the seasonal calendar, and has its own switch under Weather & countryside scenes.',
          'A decorative scene never replaces the weather sky: both are drawn, with the weather underneath.',
          'One exception is an official hazard: a Severe or Extreme tornado, flood or wildfire warning from the National Weather Service replaces the sky with the matching scene and pauses seasonal showings until the alert ends. That scene needs no weather location and still shows when ambient weather is switched off.',
        ],
      },
      {
        heading: 'Previews and pausing',
        bullets: [
          'Every scene has a Preview button, even one that is switched off or out of season. A six-second preview runs on the screen you are using and does not change the household schedule.',
          'Reduced motion always stops the scenes, and they pause while the tab is hidden, while the kiosk screen-off overlay is showing, when the battery is low or data saving is on, and in low-power display mode.',
          'Nothing in the effects layer can take remote or touch focus, so it never blocks a button behind it.',
        ],
        note: 'On a television the scenes are drawn behind modal dialogs, but over the dashboard’s header, hint strip and action bar; the kiosk screen-off hides them. If the panel looks still, check the Preview tab is in the foreground and reduced motion is off on that device.',
      },
    ],
  },
  {
    id: 'connections',
    title: 'Calendar connections',
    summary: 'Connect Google, Microsoft 365 or CalDAV. Import every calendar in an account and understand what stays read-only.',
    icon: 'wifi',
    keywords: ['connections', 'google', 'microsoft', 'outlook', 'caldav', 'apple', 'icloud', 'fastmail', 'nextcloud', 'oauth', 'sync', 'ics', 'subscribed', 'credentials'],
    sections: [
      {
        heading: 'Which connection do I need?',
        bullets: [
          'Read-only ICS: use this for a school, club, public or shared calendar that you do not own. It imports events and refreshes automatically, but nothing is written back.',
          'Google Calendar: use this for a calendar you own or can edit. It requires a Google OAuth app configured on the server.',
          'Microsoft 365 / Outlook: use this for a calendar your Microsoft account can edit. It requires a Microsoft Entra app registration.',
          'CalDAV: use this for Apple iCloud, Fastmail, Nextcloud and similar servers with an app-specific password.',
        ],
      },
      {
        heading: 'Adding a connection',
        steps: [
          'Open Settings → Connections as an administrator or parent. Each family member can connect their own provider account; the calendars are shared with the household.',
          'For Google or Microsoft, finish the server setup below first. The Connect button stays disabled until that provider has a client ID and secret on the server.',
          'Use primary for the account’s main calendar. For a shared calendar, paste its calendar ID, not its public ICS subscription link.',
          'Approve the provider sign-in and return to Settings. Press Sync to pull the current events.',
          'Choose the connection as the Calendar destination when adding an event to write it upstream.',
        ],
      },
      {
        heading: 'Where to enter the provider settings',
        body: [
          'Open Settings → Server setup as an administrator. The Google Calendar and Microsoft 365 cards accept the client ID and secret directly. Save there; no config file, terminal or app restart is needed.',
        ],
        bullets: [
          'The page masks saved secrets, shows whether each provider is ready, and has a Clear secret button if you need to rotate or remove one.',
          'Use the exact public address shown on the Server setup page. Google and Microsoft reject plain HTTP except localhost.',
          'The same page configures public HTTPS and Caddy, so the redirect origin and the browser address always agree.',
          'If an older install already has credentials, the page shows the client ID and whether the secret is present without displaying the secret itself.',
        ],
        note: 'Advanced server operators can still use environment variables or config.json, but a normal install never needs to open either one.',
      },
      {
        heading: 'Google Calendar setup',
        steps: [
          'In Google Cloud Console, create or select a project, then open APIs & Services → Library, search for Google Calendar API and choose Enable.',
          'Open Google Auth platform → Branding and complete the consent screen. Use External for a personal Gmail account or Internal for Google Workspace.',
          'For an External app, open Audience and choose Publish app before connecting. Publishing is the step that removes the weekly Google reauthorization. A household normally sees Google’s unverified-app warning; verification is only required for public distribution. If Google asks for a homepage, privacy policy and authorized domain, use this server’s /about and /privacy pages. An Internal Workspace app can skip publishing.',
          'Under Data Access, add the scopes https://www.googleapis.com/auth/calendar.events and https://www.googleapis.com/auth/calendar.calendarlist.readonly.',
          'Open APIs & Services → Credentials → Create credentials → OAuth client ID and choose Web application. Add the Authorized redirect URI shown in Settings → Connections. It ends in /api/calendar/connections/oauth/google/callback and must match exactly, with no trailing slash.',
          'Open Settings → Server setup → Google Calendar, paste the client ID and secret, and choose Save. The Connect button stays disabled until the server sees both values.',
          'In Settings → Connections, leave the calendar ID blank and keep Add every calendar on, then choose Connect Google. Approve the Google account. The main calendar plus Family, Birthdays, Tasks and Holidays are imported; read-only calendars are shown but cannot be edited.',
        ],
        note: 'Do not connect while the Google app is in Testing. Google expires Testing-mode refresh tokens after 7 days, so every Google account would need to reconnect weekly; publishing removes that timer. If a connection has already expired, publish the app and use the connection’s Reconnect button. redirect_uri_mismatch means the URI in Google does not exactly match Settings, or FCC_PUBLIC_URL changed without a restart.',
      },
      {
        heading: 'Microsoft 365 / Outlook setup',
        steps: [
          'In Microsoft Entra admin center, open App registrations → New registration.',
          'Choose Supported account types to match FCC_MICROSOFT_TENANT. common requires “Accounts in any organizational directory and personal Microsoft accounts”. For a single tenant, choose “Accounts in this organizational directory only” and set FCC_MICROSOFT_TENANT to the Directory (tenant) ID.',
          'Open Authentication → Add a platform → Web and add the exact redirect URI shown in Settings → Connections. It ends in /api/calendar/connections/oauth/microsoft/callback. Do not use Single-page application; this server exchanges the code.',
          'Open Certificates & secrets → New client secret. Copy the secret Value immediately, not the Secret ID, and note its expiry date.',
          'Open API permissions → Add a permission → Microsoft Graph → Delegated permissions → Calendars.ReadWrite. If users cannot consent, choose Grant admin consent. offline_access is requested automatically.',
          'Open Settings → Server setup → Microsoft 365, paste the client ID, secret and tenant, and choose Save.',
          'In Settings → Connections, leave the calendar ID blank and keep Add every calendar on, then choose Connect Microsoft 365. Approve the account. Every visible calendar is imported; editable ones remain write destinations.',
        ],
        note: 'AADSTS50011 means the redirect URI does not match; AADSTS65001 means consent is missing; AADSTS7000215 means the client secret Value is wrong or expired; AADSTS700016 usually means the tenant does not match the app registration. Client secrets expire, so rotate the secret in Settings → Server setup before that date.',
      },
      {
        heading: 'What is stored and what is not',
        bullets: [
          'OAuth refresh tokens and CalDAV passwords are encrypted on the server with a key derived from FCC_SECRET or the installation key file.',
          'Disconnecting deletes the local connection and cache but does not delete events already written to the provider.',
          'Revoke the app’s access in the provider’s security settings if you want to invalidate the grant completely.',
          'Back up the database and the integration key together, or reconnect the calendars after restoring elsewhere.',
        ],
      },
      {
        heading: 'Common connection problems',
        bullets: [
          '“Read-only for this account”: choose a calendar you own or have writer access to; a subscription link cannot be upgraded.',
          'OAuth buttons disabled: enter a calendar ID and make sure that provider has its client ID and secret on the server. Reload Settings after restarting the server.',
          'redirect_uri_mismatch or AADSTS50011: the provider has a different callback URL from the one shown in Settings. Fix the provider registration, not only the server variables.',
          'Provider error after connecting: the token may have expired or been revoked. Use Reconnect on the connection card. If Google asks again every 7 days, publish the Google OAuth app under Audience; Testing mode is the cause. Microsoft client secrets expire independently of the token.',
          'External deletion fails: the provider may have changed permissions or the event may already be gone. Refresh and try again.',
        ],
      },
    ],
  },
  {
    id: 'reading',
    title: 'Carribrary reading',
    summary: 'Link one Carribrary reader to your own FCC profile to share reading progress privately, and see book covers and the library’s mark in My Reading. The reader can be an approved borrower account or a librarian-managed household reader. The link shares progress only.',
    icon: 'book',
    keywords: ['carribrary', 'reading', 'library', 'book', 'book cover', 'cover', 'library mark', 'logo', 'shelf', 'borrow', 'due date', 'progress', 'private', 'link', 'code'],
    sections: [
      {
        heading: 'What this link shares',
        bullets: [
          'Progress only: the current title, the current page and whether the book is finished, in both directions. Notes and the encrypted My Reading list stay in Carribrary and are never copied here.',
          'Carribrary 2.0.66 grants progress only, so ratings, the yearly goal, loans, due dates and holds are not included in this link.',
          'Pairing on its own shares nothing. Carribrary must allow progress for that reader first; without it FCC links nothing and offers Open in Carribrary instead.',
          'FCC never asks for the private-list passphrase or recovery code and has nowhere to store one.',
          'The link belongs to one FCC profile. Other profiles, administrators and TV or kiosk screens cannot read it. A guest profile cannot keep a long-lived link.',
          'Carribrary stays the source of truth. FCC stores only the current-page copy needed for My Reading and an unsent edit when Carribrary is offline.',
        ],
      },
      {
        heading: 'Book covers and the library mark',
        bullets: [
          'My Reading shows the cover from Carribrary beside each book. FCC loads the cover through its own server, so the browser does not contact Carribrary for it.',
          'The connected library’s own logo sits in the shelf header beside its name, such as Queen B’s Library. If the image cannot load, a book symbol holds its place.',
        ],
        note: 'Covers and the library mark are display only. They do not change what the link shares or which permissions Carribrary has granted.',
      },
      {
        heading: 'Link a reader',
        steps: [
          'For a borrower account, sign in to your approved account in Carribrary and open Account → Connected reading. A librarian can instead open Reading tracker, select a household reader and choose Share with FCC; that route needs no borrower account.',
          'For a borrower account, allow progress sharing for Family Command Center there, then choose Create a one-time code. The admin household-reader route creates the code directly. The code expires after 10 minutes and works once.',
          'In FCC open Settings → Connections → Carribrary reading. Enter the library’s full public HTTPS address and the code.',
          'Check the library address, the named Carribrary reader and your FCC profile, then confirm. The preview shows all three before anything is saved.',
          'Open My Reading to see the current page. Change the page there or in Carribrary.',
        ],
        note: 'Remote links must use HTTPS. Plain HTTP is accepted only for a loopback or home-network address. A Carribrary server without public HTTPS does not offer the link endpoint; FCC says so instead of opening a port or weakening certificate checks.',
      },
      {
        heading: 'Updates, retries and conflicts',
        bullets: [
          'A repeated page submission keeps the same request ID, so it cannot add a second reading record or advance progress twice.',
          'If Carribrary has a newer page, FCC refuses the stale edit and shows the newer page. It never silently overwrites Carribrary.',
          'When Carribrary is offline, the page shows as waiting or needs review. It does not claim the edit was saved.',
          'If Carribrary cannot verify the link for more than 15 minutes, cached titles and pages are hidden. A failed authorization clears the local copy and pending edits immediately.',
        ],
      },
      {
        heading: 'Disconnect or revoke',
        bullets: [
          'Disconnect in FCC under Settings → Connections. This removes the FCC token, cached reading and unsent edits. Carribrary records are not deleted.',
          'Revoke the app in Carribrary under Account → Connected reading, or under Reading tracker → Share with FCC for a household reader. FCC notices on the next refresh and clears its copy.',
          'A friend who borrows from the same Carribrary links their own borrower account to their own FCC. The two FCC servers never connect or share household data.',
        ],
      },
    ],
  },
  {
    id: 'backups',
    title: 'Backups, export and moving',
    summary: 'Protect the household database and know what to take when moving to another computer.',
    icon: 'download',
    keywords: ['backup', 'restore', 'export', 'move', 'database', 'uninstall', 'delete data', 'json'],
    sections: [
      {
        heading: 'Back up',
        steps: [
          'An administrator opens Settings → Data & backups and chooses Backup now, or turns on automatic backups there. Automatic backups run on the server on a schedule, keep only the chosen number of snapshots, and show the last backup time or failure on the same page.',
          'Keep downloaded or automatic snapshots somewhere other than the server computer. Treat every snapshot as sensitive household data; it contains password hashes and private calendar addresses.',
          'New snapshots exclude the Web Push private key. The server keeps that key in data/push-vapid.json; keep it private and copy it with data/ when moving computers if existing browser push should keep working.',
          'Back up the calendar credential key (data/integration.key) or remember FCC_SECRET if you use calendar connections.',
          'Export everything (JSON) for a human-readable copy without password hashes.',
        ],
      },
      {
        heading: 'Restore or move',
        bullets: [
          'Stop the server, replace the database file with the backup, then start the server again. Migrations run automatically. Restore stays a command-line step; there is no restore button in the app.',
          'Existing old snapshots still restore. A restored database without push-vapid.json gets a new push key and clears old browser subscriptions; turn push on again in each browser.',
          'A restored database without its credential key cannot decrypt provider tokens; reconnect the calendars if necessary.',
          'The Windows uninstaller asks whether to delete household data. The default is No, which keeps the database for a future reinstall.',
        ],
      },
    ],
  },
  {
    id: 'troubleshooting',
    title: 'Troubleshooting',
    summary: 'Fast checks for the problems people hit most often.',
    icon: 'alert',
    keywords: ['problem', 'error', 'broken', 'cannot', 'not working', 'offline', 'login', 'feed', 'sync', 'help', 'fix'],
    sections: [
      {
        heading: 'The app cannot reach the household server',
        bullets: [
          'Check that the server computer is awake and connected to the same network.',
          'Open the server address from another device. If it also fails, the server process may be stopped.',
          'On the server computer, use the Family Command Center tray icon and choose Start server or Restart server. The same controls are on Settings → Server setup.',
          'The data is on disk; restarting the server does not erase it.',
        ],
      },
      {
        heading: 'I cannot sign in',
        bullets: [
          'Use PIN for a 4–8 digit PIN, or switch to Password if you set a password.',
          'PINs are masked, but the keypad accepts the full length. There is no automatic submit after four digits.',
          'Too many failed attempts trigger a short lockout. Wait five minutes or restart the server if you control it.',
          'Ask another administrator to reset the secret from Settings → Profiles.',
        ],
      },
      {
        heading: 'A chore or event did not save',
        bullets: [
          'If the header says Offline, the change may be queued. Reconnect and wait for the queue to clear.',
          'If another device changed the same item, reload before editing so you do not overwrite newer data.',
          'A child account cannot edit or delete events or change parent-only settings; that is intentional and enforced by the server.',
        ],
      },
      {
        heading: 'A calendar feed or connection shows a problem',
        bullets: [
          'Press Refresh or Sync and read the error. A feed keeps its last good copy while the source is unavailable.',
          'For an ICS link, confirm it still opens and has not been rotated by the publisher.',
          'For OAuth, reconnect the provider. For CalDAV, confirm the app password and calendar URL.',
        ],
      },
      {
        heading: 'The television is stuck',
        bullets: [
          'Use Exit TV in the header or hint bar, or remove ?tv=1 / use ?tv=0 in the address.',
          'If kiosk mode is still open, press Exit kiosk or Back first, then Exit TV.',
          'If the remote cannot move, reload the page. If it still cannot pair, generate a fresh six-digit code on the TV.',
          'Finances on a TV stay hidden until a parent unlocks them; that is not a bug.',
        ],
      },
      {
        heading: 'Add, edit or check-off controls are missing on the TV',
        bullets: [
          'That is the TV editing lock. TVs are view-only by default, even for an administrator.',
          'Use a signed-in phone or computer for that change. The TV updates when the change is saved.',
          'If this household deliberately allows editing from the TV, an administrator can turn the lock off in Settings → Profiles → Family management & safety.',
        ],
      },
    ],
  },
  {
    id: 'privacy',
    title: 'Privacy and security',
    summary: 'Where household data lives, how guest links work and what to protect.',
    icon: 'shield',
    keywords: ['privacy', 'security', 'data', 'https', 'guest', 'links', 'password', 'encryption', 'legal', 'terms'],
    sections: [
      {
        heading: 'Local by default',
        bullets: [
          'The database lives on the computer running the server. There is no required vendor cloud account and no advertising tracker.',
          'The server may be reached over the household network. Use HTTPS when exposing it beyond a trusted local network.',
          'Passwords and PINs are salted scrypt hashes. Session cookies are HttpOnly and SameSite=Lax.',
        ],
      },
      {
        heading: 'Guest links and calendar credentials',
        bullets: [
          'A guest link exposes one event, not the household. Revoke it when the invitation is finished.',
          'Calendar OAuth tokens and app passwords are encrypted at rest. Treat the database and integration key as sensitive.',
          'A provider token can have broader permission than a child profile; the server still enforces child add-only rules before contacting the provider.',
        ],
      },
      {
        heading: 'Legal pages',
        bullets: [
          'About, Privacy and Terms are available from the links in the sidebar and as public pages at /about, /privacy and /terms.',
          'They are templates for the operator to adapt, not legal advice. Replace the contact and jurisdiction placeholders before distribution.',
          'FCC is source-available proprietary. The full software license is available at /licenses/LICENSE.txt; dependency notices and licenses are at /licenses/THIRD_PARTY_NOTICES.md and /licenses/frontend-dependencies.txt. These software licenses are separate from the operator’s privacy policy and service terms.',
        ],
      },
    ],
  },
];

function articleText(topic: HelpTopic): string {
  const sectionText = topic.sections.flatMap((section) => [
    section.heading,
    ...(section.body ?? []),
    ...(section.steps ?? []),
    ...(section.bullets ?? []),
    ...(section.commands?.flatMap((command) => [command.label, command.value]) ?? []),
    section.note ?? '',
  ]);
  return [topic.title, topic.summary, ...topic.keywords, ...sectionText].join(' ').toLowerCase();
}

export function HelpPage() {
  const location = useLocation();
  const { bootstrap } = useApp();
  const version = bootstrap?.version ?? __FCC_VERSION__;
  const { branding } = useBranding();
  const [query, setQuery] = useState('');
  const [activeTopic, setActiveTopic] = useState<string | null>(null);
  const normalized = query.trim().toLowerCase();
  const filtered = useMemo(() => {
    if (!normalized) return TOPICS;
    const terms = normalized.split(/\s+/).filter(Boolean);
    return TOPICS.filter((topic) => {
      const haystack = articleText(topic);
      return terms.every((term) => haystack.includes(term));
    });
  }, [normalized]);

  // Page-level help links arrive as /help#chores. React renders the topic after
  // the browser's own hash scroll, so position it again once it exists.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.replace(/^#/, ''));
    if (!id || !TOPICS.some((topic) => topic.id === id)) {
      setActiveTopic(null);
      return;
    }
    setActiveTopic(id);
    setQuery('');
    const timer = window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({
        block: 'start',
        behavior: window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      });
    }, 60);
    return () => window.clearTimeout(timer);
  }, [location.hash]);

  return (
    <div className="help-page">
      <header className="help-header">
        <Link className="help-header__brand" to="/" aria-label={`Open ${PRODUCT_NAME}`}>
          <span className="help-header__mark">
            <BrandMark branding={branding} size={34} />
          </span>
          <span>
            <strong>{PRODUCT_NAME}</strong>
            <small>Help center</small>
          </span>
        </Link>
        <div className="help-header__links">
          <Link to="/about">About</Link>
          <Link to="/settings">Settings</Link>
          <Link to="/">Open the app</Link>
        </div>
      </header>

      <div className="help-hero">
        <div className="help-hero__text">
          <span className="help-eyebrow">Household handbook</span>
          <h1>How can we help?</h1>
          <p>
            Practical answers for setting up the household, using every page and fixing the things that go wrong. Search a word
            like <em>PIN</em>, <em>calendar</em>, <em>chores</em> or <em>backup</em>.
          </p>
        </div>
        <label className="help-search">
          <Icon name="help" size={19} />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search the handbook…"
            aria-label="Search help topics"
            autoComplete="off"
          />
          {query ? (
            <button type="button" className="help-search__clear" onClick={() => setQuery('')} aria-label="Clear search">
              <Icon name="x" size={15} />
            </button>
          ) : null}
        </label>
        <div className="help-result" aria-live="polite">
          {normalized
            ? `${filtered.length} topic${filtered.length === 1 ? '' : 's'} match “${query.trim()}”`
            : `${TOPICS.length} topics · use the contents to jump around`}
        </div>
      </div>

      <div className="help-layout">
        <aside className="help-toc" aria-label="Help contents">
          <div className="help-toc__title">Contents</div>
          {filtered.map((topic) => (
            <a
              key={topic.id}
              href={`#${topic.id}`}
              className={activeTopic === topic.id ? 'is-active' : undefined}
              aria-current={activeTopic === topic.id ? 'location' : undefined}
              data-focusable
            >
              <Icon name={topic.icon} size={14} /> {topic.title}
            </a>
          ))}
          <div className="help-toc__foot">
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <a href="#still-stuck">Still stuck?</a>
          </div>
        </aside>

        <main className="help-content">
          {filtered.length === 0 ? (
            <div className="help-empty">
              <Icon name="help" size={30} />
              <h2>No matching topics</h2>
              <p>Try a shorter word, or browse the contents on the left.</p>
              <button className="btn btn--sm" onClick={() => setQuery('')}>
                Show all topics
              </button>
            </div>
          ) : (
            filtered.map((topic) => (
              <article
                key={topic.id}
                id={topic.id}
                className={`help-topic ${activeTopic === topic.id ? 'help-topic--target' : ''}`.trim()}
              >
                <div className="help-topic__head">
                  <span className="help-topic__icon">
                    <Icon name={topic.icon} size={20} />
                  </span>
                  <div>
                    <h2>{topic.title}</h2>
                    <p>{topic.summary}</p>
                  </div>
                </div>
                {topic.sections.map((section) => (
                  <section key={section.heading} className="help-section">
                    <h3>{section.heading}</h3>
                    {section.body?.map((paragraph) => (
                      <p key={paragraph}>{paragraph}</p>
                    ))}
                    {section.steps ? (
                      <ol>
                        {section.steps.map((step) => (
                          <li key={step}>{step}</li>
                        ))}
                      </ol>
                    ) : null}
                    {section.bullets ? (
                      <ul>
                        {section.bullets.map((bullet) => (
                          <li key={bullet}>{bullet}</li>
                        ))}
                      </ul>
                    ) : null}
                    {section.commands?.map((command) => (
                      <div className="help-command" key={`${command.label}:${command.value}`}>
                        <span>{command.label}</span>
                        <code>{command.value}</code>
                      </div>
                    ))}
                    {section.note ? <div className="help-note">{section.note}</div> : null}
                  </section>
                ))}
              </article>
            ))
          )}

          <section id="still-stuck" className="help-topic help-topic--contact">
            <div className="help-topic__head">
              <span className="help-topic__icon">
                <Icon name="bell" size={20} />
              </span>
              <div>
                <h2>Still stuck?</h2>
                <p>Contact the person or organisation that operates this installation.</p>
              </div>
            </div>
            <p>
              They can reset a profile, check the server, review calendar credentials, restore a backup or update the app. Include
              what you were doing, the exact error message and whether other devices can reach the server.
            </p>
            <p className="help-note">
              Replace this paragraph with the operator’s support contact before distributing the app. Do not send passwords, PINs,
              calendar refresh tokens or app passwords in a support message.
            </p>
          </section>

          <footer className="help-footer">
            <span>Family Command Center · Help center · version {version}</span>
            <span>
              <Link to="/about">About</Link> · <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link>
              {' · '}<a href="/licenses/LICENSE.txt">Software license</a>
              {' · '}<a href="/licenses/THIRD_PARTY_NOTICES.md">Third-party notices</a>
              {' · '}<a href="/licenses/frontend-dependencies.txt">Frontend licenses</a>
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}
