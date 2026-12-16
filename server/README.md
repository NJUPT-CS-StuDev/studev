# Shared community accounts

The site owner (站长, `owner`), administrators and ordinary users share this identity system.
Appointments and collection scope further restrict business operations. The platform role
does not grant storage access, recovery, DNS or deployment rights. See [operations](../ops/README.md).

Web, Android, Windows and the CLI use the same `/api/platform` identity endpoints and errors:

- `POST /auth/register`: `studentId`, `realName`, optional `nickname`, `qq`, `password`.
  Registration is open to every student as `user`. No invitation or email
  verification. Student IDs normalize NFKC and case, and have one atomic claim.
  Pre-recorded staff accounts require administrator activation; public
  registration cannot claim administrator privileges by knowing a student ID.
- `POST /auth/login`: `studentId`, `password`, optional `totp` (TOTP or recovery
  code), `deviceId` (16–128 URL-safe characters), `deviceName` (1–80 characters).
  Missing/invalid factors return `MFA_REQUIRED`/`MFA_INVALID`; used factors return
  `MFA_REPLAYED`, identically for all clients. Temporary-password and owner TOTP
  setup use the same restricted session and endpoints on every client.
- `POST /auth/password/forgot`: `studentId`. Mails a reset link to the account's
  QQ mailbox and answers `{ ok }` whether or not the student ID has an account.
  One mail per account per five minutes.
- `POST /auth/password/reset`: `token` (from the link `/login/?reset=<token>`),
  `password`. Sets the password, marks the mailbox verified and signs every device
  out. A link lasts 30 minutes, works once, and dies with any password change.
- `POST /auth/account/delete` (signed in, CSRF): `password`. Mails a confirmation
  link `/login/?delete=<token>`; `POST /auth/account/delete/confirm` with that
  `token` deletes the account, its student-ID claim and every device. The owner
  cannot be deleted.
- Mail is Resend's free plan (`RESEND_API_KEY`), capped at 90 a day so it is
  refused here before Resend refuses it. Every password change or reset also mails
  the account a note.
  All four clients manage profiles, passwords, authenticators and login devices
  in their own interface. Password-reset and account-deletion links confirm
  mailbox access on the website; native clients request these mails in the app.
- `POST /auth/refresh`: `deviceId`, plus a bearer client's `refreshToken`.
  Send `foreground: true` during active use to renew the idle deadline.
  Background refreshes rotate credentials without extending it.
- `GET /auth/session`, `POST /auth/logout`, `/auth/profile`, `/auth/password`,
  `/auth/totp/setup`, `/auth/totp/confirm`, `/auth/totp/disable` are shared.
  Clients renew credentials only for `TOKEN_INVALID` or `AUTH_REQUIRED`, never
  for a rejected password, verification code or recovery code.
- Changing a password after enabling an authenticator requires a fresh factor.
  Owners and administrators must use their own fresh factor for administrator
  provisioning, role changes and resets of member passwords or authenticators.
- `GET /auth/devices` lists both carriers with `kind`, `current`, `id`,
  `deviceName`, `createdAt`, `expiresAt`. `POST /auth/devices/<id>/revoke` revokes
  either kind, including the current session, from either client.

A request without Origin, cookies or browser fetch metadata bootstraps bearer
credentials. Browser requests require exact same Origin; credential-bearing
browser mutations also require the session CSRF token. Any Authorization header
is validated and never falls back to cookies. Browser responses deliver access
and refresh credentials only as HttpOnly, SameSite=Strict, Secure host cookies
(Secure is omitted for loopback HTTP development). Native clients protect tokens
using Android Keystore or Windows DPAPI. Refresh cookies never appear in JSON.

All devices share `platform-v1/identity/devices/`: immutable sessions, per-user
indices, hashed refresh tickets, spent/revoked markers, login generations,
versioned security state and the current deadline used by device inventory.
An access credential is not stored: it is an HMAC-sealed claim of its session,
owner, deadline and the revisions of the session state, login head and account it
was issued against. Each request reads those authoritative records in one round of
simple reads: a revision n is proven latest by n + 1 being absent (revisions are
reserved densely), and only a newer revision falls back to a listing. Revocation
stays immediate. An app's access token expires in at most 600 seconds; a web
credential lasts its session's idle window, since its cookie carries the refresh
credential beside it anyway, and the first request of a page in use renews that
window at most once a day. Foreground use renews the 30-day idle
window on credential rotation, up to 180 days from the sign-in for ordinary
accounts and 90 days for administrators and owners. Existing valid sessions
adopt this policy on their next foreground refresh. Rotation records that a ticket was spent and checks whether its derived successor
has been spent. Asking again with the same ticket
(a lost answer, two requests at once, a killed app) gets the same successor,
and once that successor has been spent the old ticket coming back revokes the
family. A device re-login replaces its old session;
at most 20 active devices exist across both carriers. Logout, role/status
changes, password changes and account deletion invalidate both carriers. TOTP
enrollment elevates only its own session. Clients keep their ticket through an ambiguous
refresh and ask again with it; only the server refusing it signs a device out.
Browser tabs serialize refreshes with Web Locks. No credentials
enter browser localStorage. All navigation/session checks use that same client.
Reads cost no round trip on screen: the web client keeps an IndexedDB copy of each
GET answer per account (`web/platform/replica.ts`), shows it at once and then the server's
answer when it differs. Any write, sign-in or sign-out drops the whole copy; an
answer that began before a write is never kept; a 401/403/404 in the background drops
the copy and reloads the page; a session copy whose access fields differ from the
server's reloads the page through the gate. The copy never authorizes anything:
writes and the AI stream confirm the session with the server first.

Platform roles descend from `owner` through `admin` to `user`. The owner manages
roles and other administrators. Owners and admins may list or look up users
through `/admin/users` and `/admin/users/<id>`. Admins may edit ordinary users.
Account responses carry currently effective `memberships`. Authorized account
management additionally reads the subject's appointment history. A membership
records an organization, title, roster order and optional direct-child assignment.
A student development center appointment has a China civil `startsOn` date and
exclusive `endsBefore` date. The normal dates cover both terms of one academic
year. Separate periods in the same organization may follow each other. Class
affiliations can be undated. Each admin update applies to the current account
revision. Class preferences are synchronized separately.

`GET /public/roster` shows appointments effective today in China.
`GET /public/roster?year=YYYY-YYYY` shows appointments that intersect the selected
academic year, retaining the date range of each appointment. Both queries read
the same public per-person projection of the account's dated appointments. The
projection includes eligible pending appointments, excludes disabled accounts
and returns published organizational fields and opaque avatar addresses.
Signed-in member browsing remains limited
to active accounts. Ordinary students'
identity and contact details, including staff identities, are available only to
themselves and authorized staff. Other
students see only the avatar, nickname and signature. An unset nickname uses the
final character of the real name; the raw empty nickname stays unset in storage.
`GET /members?query=&offset=0&limit=50` and `GET /members/<id>` require sign-in
and return only `id`, `nickname`, `signature`, and an opaque `avatarUrl` that
does not disclose QQ. Search matches nicknames only; pages contain at most 100.
On `/members/`, the signed-in role determines whether the list shows member
profiles or administrative tools. A shared `/members/?id=<id>` link opens the
same limited profile for any signed-in role.
The public image proxy admits fixed image types and reads at most 2 MiB.
Member reads use `members/<id>/<account-revision>.json`, never private account
history; account changes publish the minimal public projection at that revision.
An inactive projection hides disabled/deleted accounts, and an older delayed
publisher cannot replace a newer revision. Unchanged public fields need no new
projection.

The API runs in two places (`server/routes.mjs`). Requests with small,
bounded Blob work (session, config, refresh, sync, AI) are answered by the edge
function `edge-functions/api/platform/` (`.server-build/edge.mjs`, Web APIs only);
an edge function may send only about 50 subrequests per request. Every other
request is forwarded by the edge to the Node function `/node/platform`
(`.server-build/node.mjs`) with the visitor's address bound to the platform secret;
sign-in and password changes run there with native scrypt. `edge-budget.test.mjs`
keeps the edge requests within their budget. Deploy the static output and both
functions together.

`POST /sync` exchanges `{ account, client, tasks, settings, schedules, known }`.
One switch on this device belongs to the signed-in account and spans terms.
Saving, coming online and resuming all use this same exchange. Turning the
switch off keeps both copies and cancels scheduled sends, including tasks and
preferences. The response includes tasks, settings, the selected term, known
revisions and the most recent change. Tasks are merged
by id and modification time, including deletion markers. Settings contain only
the sections named in `server/contract/merge.mjs`, each `{ value, modified }`;
`null` clears a section. The later modification wins for each section. Existing
local preferences without timestamps migrate with an epoch timestamp so that
they can be uploaded without replacing a newer explicit choice. These records
are private to the authenticated account. The account must match the session.
Data with no known owner stays in the guest profile. Device appearance, memory,
conversations and provider keys never enter the account settings.

`POST /ai` streams the shared assistant contract without persisting message
bodies. Free inference is bounded per account, including continuation requests
after tool calls. Each request tries configured providers in order. The first
visible answer text or complete tool turn selects the provider. Once text was
sent, a later interruption ends that turn. Provider warnings record the model
and failure stage (and HTTP status when relevant) without prompts or credentials.
A device using its own provider key calls that provider directly.

A successful edit carries one optional `activity` with server acceptance time `at`,
server-derived `actions` and the optional `client` (web, android, windows or cli).
A missing label leaves the time and actions visible without attributing a device.
The last change travels with each record. Reads and retries return the same
receipt. The ordinary exchange returns the latest change across tasks, settings and the term,
combining edits from the same exchange. There is no device ID, user-supplied
activity text, separate activity stream, or claim about the time of an offline edit.

## Personal schedules

The optional `schedules` array carries one entry per term. Read a term with
`{term}`, or edit it with `{term, revision, changes}`. The reply maps each
requested term to its own `{revision, plan, conflicts?}` under `schedules`.
All edits are validated before the first write. Each document commits independently.
A conflict in one term leaves its local changes pending while other terms converge.
Files are parsed on the device. The account has one sync switch for the whole year.

An exam keeps the original sitting and an optional `confirmation` with `at`,
`revision` (a digest of the relevant public alternatives) and `slot` (date,
start, end, campus and location). One row owns both the original and effective
sitting. Undo removes the confirmation. Only effective sittings that the student
attends enter the calendar. `skip` lists the excluded sitting IDs. For these IDs
alone, `dismissed` may hold the revision seen when the student declined. New
evidence for an excluded sitting appears separately from pending reviews.
Restoring a sitting clears its dismissal. A changed sitting never inherits one.
Another row cannot claim either sitting. A file or seat number is never needed.

To change the plan, include the observed `revision` and a `changes` object.
A course row can bind its meeting ID, teaching group and optional course code
at confirmation. No class roster is copied. Unchanged sets of rows for the same
time and place retain the grouping across reimport. A new teacher rotation must
establish its own assignment. Cutoffs in `last` apply to a single teaching group.

Only supplied sections (`courses`, `exams`, `labs`, `last`) change. A null section removes
it. Sending `changes: null` clears the term. The server retains the revision so an
offline device cannot restore a cleared schedule silently. A clear requires
the displayed revision (409 on mismatch). For an edit the server compares each
changed section with the revision where it last changed. Independent changes
merge. A repeated value succeeds without a write. Overlap returns the current
snapshot with `conflicts` naming sections to review, with nothing persisted.
Send only the chosen local changes against that revision. Choosing all remote
changes needs only a read. Opt-in starts with a read for an empty device, or
just its populated sections at revision zero. Never send records before consent.
Accounts and terms are isolated. Deleting an account removes its schedules.
Operator snapshots exclude personal schedules.

## Collections

Collect Kit defines participation, timing and shared field rules. StuDev owns
authentication, authorization, record storage, signed attachments and the HTTP
contract. Operator exports use the [machine routes](../ops/docs/platform-state-export.md).

Collections live at `/forms/` on desktop and mobile Web. Android and Windows
open a collection in the browser and share the account service with Web.
The product configuration identifies the campus feedback, location photos and
data contributions. Links use `/forms/?id=<collection>&round=<round>` and may
prefill public answer fields with `a.<field>=<value>`.

A collection has an issuing organization, audience, academic semester, status,
tags and one or more rounds. A collection with a specified audience keeps one
shared roster for all rounds. Its audience organization determines the grouping
scope in the organization tree. Changes to the roster affect the progress counts
of all rounds and retain any submissions already made. The public campus entries
stay at the top of the catalog. Other collections are grouped by semester and ordered by publication
within each semester. Search matches tags and courses. The optional course
reference copies the stable campus course ID, code and display name, and remains
usable across search index updates.

Managers may set `attachmentNamePattern` on the collection, shared by all rounds.
The authenticated submission view and staff export return an `archiveName`
generated from the same rule, with the original `name` retained for individual
downloads. An empty rule leaves names to the manager's export settings.

- Visitors browse published public collections. Submission requires a logged-in
  eligible account. Stopping a collection closes submissions and leaves its
  published detail visible to the same audience. Unpublishing returns the
  collection to draft. Prior participants retain their own receipts.
- A draft may be permanently deleted if it has no submissions or outstanding
  upload authorizations. A student with verified identity can retrieve earlier
  submissions filed against their student ID before they had an account.
- Owners can manage every collection. Admins manage collections whose issuing
  organizations fall within their current assignments. Admins publish
  within those assignments. The people picker exposes only the authorized
  directory scope.
- Collection reads and writes use the signed-in account's role. The same
  role checks apply to every record, progress report and download.
- Participant progress is disabled by default and can be enabled for all rounds
  in a collection. A participant with a verified student ID on the roster sees
  counts for the round and each group, plus their own status. Open collections
  show submitter and submission counts to signed-in accounts that can submit.
  Other participants' names, student identifiers, answers and attachment metadata
  remain staff-only.
- Round fields cover text, long text, single choice, multiple choice, number,
  date and attachments. Each round defines its deadline, late policy, edit and
  review rules, and quotas. A published round with `strict` automatically
  stops accepting submissions at its deadline. Managers can set `allow-late`
  after the deadline to reopen it while retaining the original cutoff, or use
  `closed` to stop it manually. Rounds without a deadline remain open until
  stopped. Catalog and detail responses include the server time used for
  their round statuses. Replacement rounds keep a single submission per
  student. Each successful submission counts toward the round limit and, in
  multiple-submission rounds, toward the student limit. Pending uploads hold
  their place temporarily. Cancellation or expiry releases the reservation.
  An attempt holds its place only while whoever finishes it can still be alive:
  before saving that is the student's page, which the server cannot observe, so
  the student's next attempt replaces an unsaved one (in a multiple-submission
  round, only when it would otherwise exceed the student limit); while saving it
  is a platform function, so a save that has not landed within five minutes
  stops holding the place.

All API paths below are relative to `/api/platform/collections`.

| Request | Result |
| --- | --- |
| `GET /` | Scoped catalog with account role, organization list, summary rounds and the person's own statuses |
| `GET /items/<id>` | Collection definition and own submissions. Authorized managers can also see recipient names and IDs, and include one round's report with `?board=1&round=<round>` |
| `GET /people` | Scoped staff directory for recipient selection |
| `POST /items` | New draft or published collection with issuing identity, rounds and audience |
| `POST /items/<id>` | Collection metadata, audience or lifecycle update using the current revision |
| `POST /items/<id>/unpublish` | Return a collection to draft at its current revision, retaining receipts |
| `DELETE /items/<id>` | Permanently delete an eligible draft at its current revision |
| `POST /items/<id>/duplicate` | New draft with copied collection fields and cleared deadlines |
| `POST /items/<id>/rounds`, `POST /items/<id>/rounds/<round>` | Add or revise a round using the collection revision |
| `POST /items/<id>/rounds/<round>/submissions` | Validate answers and attachment descriptors, then either finalize or issue the upload receipt |
| `GET /items/<id>/rounds/<round>/submissions` | Staff report with compact records, or the aggregate progress allowed for the participant |
| `GET /items/<id>/rounds/<round>/csv` | Staff CSV |
| `POST /items/<id>/rounds/<round>/files` | Staff attachment manifest for selected submissions and naming fields, or download authorization for exactly the requested file revisions |
| `GET /mine`, `GET /submissions/<id>` | Own history or one authorized record |
| `POST /submissions/<receiptId>/complete`, `POST /submissions/<receiptId>/cancel` | Confirm an upload or return its unused place |
| `POST /submissions/<id>/edit`, `POST /submissions/<id>/review` | Edit answers or record a staff review at the current submission revision |
| `POST /submissions/<id>/files/<file>/download` | Authorize one private immutable attachment download |

Submit with `{ answers, files, keepFiles?, attemptId? }`. Reuse the same UUID
for the same attempt if the connection drops. Each new file supplies
`{ fieldId, name, size, type }`. A submission with no new files commits within
that request. When new files are present, PUT them to the returned signed URLs
in order, then send `{ receiptToken }` to `POST /submissions/<receiptId>/complete`.
A valid receipt can confirm its upload after the login session or collection
deadline passes. Timeliness uses the server time when the submission request
arrives. Reopened submissions at or after the cutoff are late, including saved
changes to answers. A submission's deadline snapshot keeps its late flag
stable through review and later changes to round settings. The receipt response
contains the submission ID, status, late flag and timestamps. Answers,
identity and attachment names require account authorization. File uploads and
downloads go directly to one S3-compatible object store. `product.json` names
the stores the platform can use (OSCA, R2) and the current one. To switch stores, pause writes and run
`studev-ops move --from ID --to ID`. Review the plan and repeat with
`--confirm DIGEST` to copy missing objects and verify their bytes and ETags.
Change `storage.store` only after the final check. For backup use
`studev-ops mirror`. See the [command reference](../ops/README.md).
OSCA is the primary store for students in mainland China. Storage calls from the backend, browser uploads, and starting and
confirming a submission all repeat after a dropped connection or a 5xx, since
each of them is safe to repeat. The page computes each file's MD5 and the
signed upload address binds it as Content-MD5, so the address writes only the
declared bytes, straight to the final object; confirming checks the stored
size, type and ETag (that MD5), then binds the record and every signed download
to that ETag. Uploads the winning confirmation does not hold are deleted, and
swept again once their addresses expire. Bookkeeping and
cleanup after a saved revision never hold the response; their durable records
let later requests finish them. A replacement commits
its latest files before the superseded objects are cleaned up. Files that the
participant kept and imported objects with unproven ownership stay available.

Metadata uses one canonical EdgeOne Blob collection model. Immutable definition
and submission revisions support concurrent editors, review, and retained
schema snapshots. The catalog reads definition heads and the caller's history.
Staff reports read only the requested round. Course search reads the public
campus release locally. Attachments live in the current store. The browser builds ZIPs from the authorized files. Its preview uses the
same paths and counts as the archive. Folder order, filename fields and root
summary files can be saved as a personal scheme in the browser.

The private data pipeline consumes approved campus contributions. Run the export
with `STUDEV_PRIVATE_DIR` pointing to the existing private storage.

```powershell
node scripts/platform/export-contributions.mjs --output <the private evidence directory for contributions>
```

The export carries public answers, original files and review provenance.
Account identity and signed download credentials stay private. The evidence
parser and release pipeline handle reviewed materials and stop on undecided cells.
