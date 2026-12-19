# Goals, profile editing and invitation QR codes

## Chore points, goals and rewards

Open **Chores → Goals & rewards**. A parent or administrator with **Manage chore
rewards** permission can add a reward, describe it and set its point cost.
Members choose a reward as their savings goal. Parents can select a member and
choose the goal on their behalf.

Points come from existing completed chore assignments. A chore requiring
approval contributes only after its parent approval. Repeated approval of the
same assignment contributes its points once.

The balance shows earned, redeemed, reserved and available points. Choose
**Request reward** when enough points are available. A pending request reserves
its points so another request cannot spend them. Parent approval converts that
reservation to redeemed points. Declining or cancelling a pending request
releases the reservation. Reopening a completed chore lowers earned points.
Existing spending stays in the history, and further requests or approvals
require enough currently earned points to cover the commitments.

Requests keep the title, description and point cost shown when they were made.
Editing a reward updates future requests and the current savings goal. Clearing
**Available to request** archives a reward and preserves its request history.
A parent can choose **Edit → Delete reward** to remove a reward from the catalog.
Any member goal for that reward is cleared, and existing requests keep their
saved titles, descriptions, point costs and review history.

Members see their own balance, goal and requests. Managing parents can select
other members. Guests have no rewards access, and the TV editing lock applies.
Turning **Settings → Profiles → Rewards & points** off hides balances and blocks
reward changes while retaining history.

Reopening or reassigning a completed chore changes the earned total using FCC's
existing assignment rules. Reserved and redeemed costs remain recorded. New
requests and approvals require sufficient approved earnings. A past redemption
is preserved, and later earnings first cover any resulting deficit.

## What the repeat interval means

**Repeat every (weeks)** is the spacing between scheduled weeks. With Tuesday
selected, 1 means each Tuesday and 2 means every other Tuesday. Daily and monthly
chores use days and months respectively. One-time chores omit the interval.
Rotation advances to the next selected person each scheduled occurrence.

## Edit profiles and avatars

In **Settings → Profiles**, choose **Edit** beside a profile. Administrators can
edit household profiles. Members can edit their own identity fields. The editor
supports name, avatar, color, optional email, role and display order, subject to
server permissions. Lower display-order numbers appear first.

The emoji picker has categorized choices, search, skin-tone/family options and
a custom input for an emoji from the device keyboard. Existing avatars remain
selected when a profile is opened.

Blank replacement PIN and password fields retain current credentials. Enter
the current secret when changing your own PIN or password. Remote sign-in
requires a full password. Profile edits use version checks to avoid silently
overwriting another device.

Administrative role, activation and ordering changes require Manage profiles
permission. The household must retain an active administrator. Deactivation
invalidates the profile's sessions.

## Invite by QR code

On the server computer, sign in at localhost and open **Settings → Server setup →
Household invitations**. Create a private link. FCC shows a QR code beside it.

Scan the code using the intended phone's camera, open the link, select
**Accept invitation**, then sign in with the profile name or ID and household
password. The code carries the complete fragment-based invitation link.
It has the same 15-minute expiry and single-use redemption as the copied link.

The QR encoder runs locally in the admin browser. Invitation secrets stay out
of external QR services, analytics and browser storage. The code is displayed
when a link is created and is cleared on expiry, revocation or observed
redemption. Reloading requires creating a new link because FCC stores only
the invitation's digest.

Protect the QR code as you would the private link. Revoking the invitation
also removes its browser approval and sessions started with that approval.
