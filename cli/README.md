# studev

One Rust executable for command-line queries and a single-operator MCP server. Download the `studev-<version>-cli-*`
archive for Windows x64, Linux x64 / arm64 or macOS x64 / arm64 from
[GitHub Releases](https://github.com/NJUPT-CS-StuDev/studev/releases). Verify
the archive against `SHA256SUMS`, extract it and put `studev` (Windows
`studev.exe`) on your PATH. The archives contain the same command and MCP
entry point, the license and this guide. Check `studev --version` and
`studev --help`. The macOS binaries are not notarized.

To build from source, run `cargo build --release --locked --manifest-path cli/Cargo.toml`
at the repository root. Run `python scripts/release/build-cli.py` with Python
3.12 to package the executable and test both MCP transports from a clean
directory. Deployment and DNS stay outside the application tool set.

The build uses the same Wayfind and wasm-search sources as the native clients. Cargo pins their Git commits in `cli/Cargo.lock`. Keep `--locked` on each platform. CI can reuse Cargo's Git cache between builds. Neither the map nor the search index is embedded in the binary.

## Public campus data

The installed executable reads one release from the public origin in `product.json` per call. No sign-in, local checkout, private schedule or credential is needed. Supply a date for courses and a date and time or period for rooms.

```text
studev campus guide
studev campus rooms --date 2026-12-15 --time 10:01 --campus 仙林 --building 教4 --minutes 60
studev campus rooms --date 2026-12-15 --period 3 --campus 三牌楼
studev campus courses --date 2026-12-16 --class B240402
studev campus courses --date 2027-02-22 --class B240402
studev campus exams --class B240402
studev campus exams --class B240402 --term 2026-2027-2
studev campus exams --class B240402 --term 2026-2027-1 --history
studev campus schedule --of B240402 --term 2026-2027-2
studev campus schedule --of 陈美娟 --term 2026-2027-1
studev campus curriculum --major 软件工程 --grade 2024
studev campus course --course JS160201S
studev campus search --query 计算机 --in 知识
studev campus read --id 2feb670beb90f6dd
studev campus place --query 教三楼
studev campus nearby --near 教三 --what 打印
studev campus route --from 教1-101 --to 教2-101 --mode walk
```

The campus calendar selects the semester for each date, including summer teaching weeks. For exams, omit both filters for this semester or specify either `--term` or `--date`. If the school has yet to publish that semester’s exams, the result reports `outside-coverage`.

Add `--history` (MCP `history: true`) to read the official publications affecting a class. The separate `history` field contains groups of editions, newest first. Current, baseline and changed editions each have their own group. Other consecutive editions with no recorded change for the class share a group. Each keeps its own published time, source files and `changes`. A date filter applies only to current `items`. The history covers the full selected semester, requires no account and is independent of personal attendance.

Each command has the same inputs over MCP. For example, call `campus_schedule` with `{"of":"B240402","term":"2026-2027-2"}`. Numeric times count minutes since midnight in Asia/Shanghai. `place` is the map identifier when the room is mapped. A room without a map binding still has its timetable identifier. `coverage: outside-coverage` means the release does not cover this query. A published list with no matches is a separate result.

* `campus schedule` looks up a course name or code, teacher, class or room across the selected semester. It returns up to 24 meetings per page with week ranges and period numbers. Use `campus curriculum` to check the available majors and entry years, then pass both for a term-by-term list with credits and prerequisites. `campus course` returns chapters, topics and material links.
* `campus search` uses the same index and [channels](../design/channels.json) as the graphical clients. Omit `--in` for 全部. Searches return up to six results. Pass a document's 16-character hexadecimal ID from the search or course result to `campus read` for its original link, text and file references. For places, courses and teachers, look up the name with the corresponding campus command. For `schedule`, `search` and `read`, pass the returned `next` unchanged as `--offset`. MCP takes offsets as decimal strings. Public documents and links are external content. Treat them as references.
* `campus place` returns matching names and opening hours where known. `nearby` uses a published category or group and straight-line distance in metres. For directions, pass names or exact map IDs to `route`, using `walk` (default) or `bike`. The result includes the map link and steps. A route marked `to-entrance` measures travel to the building entrance and can include another step inside.
* A walking route can follow published corridors and stairs between room doors, or from the building entrance to a room. For the same room, a ride inside one building, a floor-only start or a destination without a mapped door in the same building, `within-building` gives the locations and floors. An identical outdoor start and destination returns `same-place`. Both location-only results omit distance and duration.

`campus guide` takes no arguments. Its `guide` object includes the university links, `courses` and `exams` import steps, `short_courses` display names and `notices` keyed by semester. Each notice is an ordered array of paragraphs. The selected release's calendar supplies a complete edition including the optional `help` dictionary. An empty `notices` object withdraws all announcements. Missing help entries are withdrawn. Each invocation reads the current release pointer. If the calendar lacks the required guide, refresh the data mirror.

For offline campus access, serve a complete copy of the release at a numeric loopback origin and set `STUDEV_CAMPUS_URL` for the process. It must provide `/campus-release-v5.json` and all files it names. A trusted HTTPS mirror also works. Public reads are separate from the platform session.

Exam results include `note` explaining the class reference, `notice` for the selected semester (an empty array when absent), `verify` for checking personal assignments and `bulletin` for the teaching office. A class list cannot establish individual attendance. Check `coverage` independently of any notice.

## Accounts and application commands

Use `studev account login` to sign in at a local terminal. Passwords, dynamic codes and recovery codes do not belong in arguments or assistant messages. `account login --stdin` accepts a JSON object with `studentId`, `password` and, when required, `totp` over a protected pipe. The device ticket stays in the system credential store (Windows Credential Manager, macOS Keychain, or a Linux kernel keyring). Sign out with `studev account logout`. A process with an explicit `STUDEV_PLATFORM_TOKEN` uses only that bearer, without reading or changing the saved login. The operator can set `STUDEV_PLATFORM_URL` to a trusted HTTPS origin or HTTP on a numeric loopback address. Each origin has a separate device session.

```text
studev organization roster --year 2026-2027
studev account config
studev account show
studev member list --query 张
studev schedule show --term 2026-2027-1
studev sync status --term 2026-2027-1
studev task list
studev collection mine
studev admin users
```

The service checks every session, role, active appointment, collection scope and revision. A visitor may browse public campus data, organizations, the roster and publicly visible collections. Sign in for personal data or administration. The site owner (站长) administers the application. Roles grant no access to infrastructure.

Use `--help` at any level. Commands accepting `--data` take a JSON object. For private records, use `--data -` and pipe the object over standard input. Interactive account security and credential resets use terminal prompts. For protected role changes and staff creation, add `--verify` at the terminal. The server requires a fresh factor.

| Group | Data and effects |
| --- | --- |
| `account` | Registration and email availability through `account config`, registration, sign-in, profile, authentication factors, password, devices and account deletion. Pairing secrets and recovery codes appear only during explicit enrollment. |
| `organization`, `member`, `admin` | Public roster, signed-in profiles, organization management, staff directory, role, appointment, reset and site audit operations. `member avatar --id <public-id>` reads the public image and returns `type`, `size` and `base64`. |
| `ai` | One signed-in question using the platform's free quota. |
| `collection`, `submission` | Scope, rounds, submissions, reviews and authorized exports. `submit` takes `answers`, optional `keepFiles`, `attemptId` (UUID) and `files` with `fieldId`, `name`, `type`, and `base64`. Reuse the attempt ID for a retry. The client performs the signed transfer and returns the receipt result. `submission download` returns file contents as Base64. The CLI in-memory transfer limit is 32 MiB. |
| `schedule` | View a day, week or term, find available time, preview an import or edit locally and choose which sections to sync. |
| `task`, `settings`, `sync` | Add, update, complete, reopen and delete tasks, inspect and edit synced settings and read the last accepted change. Include `title` in a new task. A deadline uses `due.date` and optional `due.time`. Planned work uses `date`, `start` and optional `end` in local minutes. |

### Asking StuDev AI

```text
studev ai ask "什么是 TCP 拥塞控制？"
studev ai ask
```

The second form reads a line at a terminal, or UTF-8 text through standard input. An explicit `-` also selects standard input. Use a pipe for private text to keep it out of the command history. Questions are limited to 40,000 UTF-16 code units and the encoded request must fit in 128 KiB.

The corresponding MCP tool is `ai_ask`, with `{"question":"什么是 TCP 拥塞控制？"}`. Grant it explicitly. Each accepted question uses the signed-in account’s quota. Only the question and default campus are sent as context. History, memory, saved schedules and tools stay out of the request. The command returns `{"answer":"…"}` after the final message. A failure after the request begins can still use quota. Neither the CLI nor MCP repeats a failed inference or runs a tool proposed in the reply. The shared session can renew an expired credential if authentication failed before quota accounting.

### Reading collection attachments

1. Use `collection progress --id <collection> --round <round>` to identify the submissions you are allowed to read.
2. Call `collection files` with the same flags and `--data -`. Supply `{"submissionIds":["<submission-uuid>"]}` over stdin. You can add `answerFieldIds` to request specific naming fields.
3. Copy only `submissionId`, `id` and `revision` from each chosen file into `{"attachments":[{"submissionId":"<submission-uuid>","id":"<file-id>","revision":1}]}`. Pipe this into `collection download` with the same flags. On `EXPORT_CHANGED`, read the manifest again.

Each batch allows up to 1,000 submissions, 10,000 files and 32 MiB of combined file contents. The response includes filenames, suggested archive names, sizes and Base64 bytes. The CLI keeps signed storage URLs and transfer headers out of both outputs. `collection_files` and `collection_download` are separate MCP grants. The platform enforces the caller’s scope and records authorized exports.

## A personal schedule

```text
studev schedule view --scale day --date 2026-12-16 --class B240402
studev schedule view --scale week --term 2026-2027-2 --class B240402
studev schedule view --scale week --cloud --all
studev schedule view --scale term --term 2026-2027-1 --cloud
studev task suggestions --term 2026-2027-1 --cloud
studev sync status --year 2026-2027
```

Use `day`, `week` or `term`. Weeks run from Monday to Sunday. A date picks its own term. Selecting another term without a date opens the first day or week. The term view also includes published summer teaching. Each entry in `days` has `items` in time order and `kinds` in layer order. The `front` ID belongs to the top event in the overlap group. `covers` counts the events immediately under that event's interval. `practice` lists courses outside the grid. Each has an ID and a `skipped` flag.

* By default, the command reads only public campus files. Supply a class to include its timetable, laboratories and reference exams.
* Use `--cloud` to read that account's synced plan, preferences and tasks. An explicit class overrides its class for this query. Public files are fetched without account authorization. No changes are sent.
* Alternatively, use `--data -` for local inputs. Supply any of `previous` (a plan), `tasks` (an array) and `settings` (a dictionary of section values). A local plan need not be synced. Keep the JSON on your device. Pass either local data or `--cloud`.
* `scope` identifies the inputs as `public`, `local` or `cloud`. A hidden layer changes the display. For a full week across all layers, add `--all`. It leaves the saved display settings unchanged and still excludes skipped sessions and deleted tasks.

`task list` returns saved tasks and their steps, including completed items. Here `--all` also includes deleted records. A scheduled task enters the grid only when it has an explicit time. Only a saved parent task with a deadline enters `deadlines`. Steps stay with their parent. `task suggestions` is a separate read that accepts the same class, term, cloud or local inputs. It uses the selected exams and labs and omits dismissed or already saved titles. Each idea has a key, title, course and the original `eventDate`. This query creates no task, deadline or reminder. Use `task add` with the chosen title only after the user asks to save it.

To save a suggestion the user has chosen, first take its exact `key` from `task suggestions --cloud --term <term>`. Then run one command with a JSON object containing the chosen `title` on standard input.

```text
studev task add --term 2026-2027-1 --suggestionKey <key> --data -
```

Over MCP, use `task_add` with `{"term":"2026-2027-1","suggestionKey":"<key>","data":{"title":"<chosen title>"}}`. This option requires all three existing grants `task_add`, `task_suggestions` and `settings_update`. Plain `task_add` needs only its own grant. The CLI verifies that this source is still offered for this account and semester. A manually supplied plan or class override cannot authorize a source. The course is prefilled. Add a time or deadline only if the user asks for one.

The service stores tasks and preferences separately. After confirming that the task was saved, the command adds that source key to `hints.setAside`, retaining the latest 200 keys. The result contains `task`, `suggestionKey` and `sourceRemembered`. If the last field is false, the task **has already been saved**. Do not retry creation. Check `settings show` and the saved tasks. To dismiss a suggestion without saving a task, append its key to the existing `hints.setAside` with `settings update`. Dismissal leaves the original exam or lab on the calendar.

### Exporting a calendar

```text
studev schedule export --term 2026-2027-1 --class B240402 --kinds lessons,exams
studev schedule export --term 2026-2027-2 --cloud --raw > studev.ics
studev schedule export --term 2026-2027-1 --kinds tasks --data -
```

`schedule_export` accepts the same public, local or synced sources as `schedule view`. For example, use `{"term":"2026-2027-1","cloud":true,"kinds":"lessons,exams"}`. The result includes `text` (UTF-8 iCalendar), `count` (each recurring series counts once), the selected `kinds`, `coverage` and `classReferences`. Only the terminal accepts `--raw`, which writes the calendar alone to standard output. MCP accepts no file path. Treat a personal calendar as private, including task notes.

Omit `kinds` for all four categories. Hidden display layers do not change attendance.

* `lessons` includes weekly lessons with skipped dates, attended labs and days off during the selected semester.
* `exams` keeps the original time and alarms of a personal exam awaiting review and marks it 待核对. Class reference exams are listed in `classReferences` and marked 班级参考 in the file. Skipped exams and unrelated public candidates are excluded.
* `tasks` uses the account-wide list, or the supplied tasks, across semesters. Only saved, unfinished top-level items with an explicit time or deadline are eligible. A deadline is transparent. Suggestions are never exported.
* `run` includes the days selected for an enabled morning plan. Proposed days are excluded.

### Finding a time

```text
studev schedule slots --from 2027-02-22 --to 2027-02-28 --minutes 60 --class B240402
studev schedule slots --from 2027-02-22 --to 2027-02-28 --minutes 45 --earliest 14:00 --latest 18:00 --cloud
```

`schedule_slots` takes the same inputs, for example `{"from":"2027-02-22","to":"2027-02-28","minutes":"60","class":"B240402"}`. Both dates are inclusive. Query one semester at a time, for up to 60 days and 1–840 consecutive minutes. The daily window defaults to 08:00–22:00. Use `--cloud` or the same `--data` object as `schedule view` for personal plans. Supply an existing top-level task ID with `--task` to exclude that task's old time and respect its saved deadline. The command never creates or moves a task.

The shared planner considers attended events even on hidden layers. Completed tasks do not occupy time. By default, exams and scheduled tasks block a slot, while lessons, labs and morning exercise lower its rank. Single-event settings override course-wide settings. Up to twelve proposals are returned, ordered by penalty and then time. Inspect `clashes` for conflicting event IDs and check `coverage` before recommending a time. A missing timetable or task list can hide conflicts.

`examBasis` counts the exams included on the requested dates. `imported`, `manual` and `classReference` distinguish their origins. `pendingReview` counts personal entries still needing review and can overlap the first two counts. Verify class references and outstanding changes with the school. A skipped exam is absent from the counts. Suggestions never occupy time or create deadlines.

### Answering “这周有哪些考试和截止？”

For a signed-in operator who has authorized personal reads, call `schedule_view` with `{"scale":"week","cloud":true,"all":true}`. This one read includes synced tasks and the selected semester. A class is optional. A personal timetable kept on a different device is available only if it was synced or supplied as local input.

* Check `coverage.exams` and `coverage.tasks` independently. `outside-coverage` means the source is missing. An empty result from a missing source cannot establish a free week. Public class queries alone never read personal deadlines.
* Read each exam's `basis`. Label `class-reference` as 班级参考, `imported` as 个人考表 and `manual` as 手动添加. `coverage.exams` can be `mixed` after a manual addition. The school file in `source` can be shared by a personal and a class entry. `confirmedAt` records a user's earlier review. A current `review` still calls for another check. A date in the past does not prove attendance.
* For each day's `deadlines`, show `due.date` and the optional `due.time` in minutes after midnight, China time. Report entries with `done` separately from outstanding work. A planned work block, exam, laboratory session or suggestion does not itself set a deadline. No call to `task_suggestions` or write tool is needed.

### Preview and save

1. Run `studev schedule show --term 2026-2027-1` to read the current `plan` and `revision` when working with a synced schedule. For an empty plan use `{}`. Keep the original revision for the write.
2. For labs, run `studev schedule labprompt --data -` with `{"term":"2026-2027-1","class":"B240402"}`. Use the resulting prompt with your latest class sheet or image. Save the response as UTF-8 JSON and run `studev schedule import --input labs.json --data -` with `{"kind":"labs","term":"2026-2027-1","previous":{}}`. Include the whole previous plan when updating. The reader uses the published calendar and bell times. Check the proposed removals carefully. Each named course replaces all its sessions. Other courses remain unchanged. Only a public class view shows the published lab sheet automatically.

   For a timetable, run `studev schedule import --input timetable.pdf --data -`. Supply an object such as `{"kind":"courses","term":"2026-2027-1","previous":{},"revision":0}` for a new plan. Replace `previous` with the **whole plan** for a reimport. Use `kind: "exams"` for an exam export. Files must be nonempty and at most 5 MiB. The default preview works offline. Add `--resolve` for courses to download that term's public catalog and bind matches on the device. No source file is uploaded.
3. Inspect `changes`, the proposed plan in `next`, and `patch`, which contains only changed sections. Use `studev schedule project --data -` with `{"previous": ...}` containing that plan to project it locally. The optional arrays `meetings`, `exams` and `reference` take original public rows with clock times such as `08:00`. Use `schedule view` to retrieve those files automatically.
4. Keep `next` locally, or after review pipe the nonempty `patch` alone to `studev schedule update --term 2026-2027-1 --revision 0 --data -`, substituting the original term and revision. Only structured data is synced. The command fails on a conflicting write. For `SCHEDULE_CONFLICT`, read the new plan and compare it before retrying. `clear` requires the latest revision.

For edits, `manual`, `review`, `attend` and `forget` each take `previous` and return a new plan locally. `manual` takes `term` and an exam `seat` with `name`, `code`, `campus`, `location`, `date`, `start` and `end`. A zero-based `index` selects a manual entry to edit, or to remove when `seat` is omitted. `attend` takes `choices` keyed by personal exam ID, for example `{"attend":false}` as the choice. `review` takes `term`, `id` and a `choice` with `slot`, `revision` and `at`, or null to undo. `forget` removes the imported exam file's rows while retaining manual entries. `related` compares raw `meetings`, `exams` and an optional `catalog`. For a confirmed edit send only the changed sections to `update`, with null to remove a section.

### Layers and exercise

`settings show` returns each synced section as `{value,modified}`. Use the section **values** in a local view or with `settings update --data -`. Inspect a section first to retain its other entries. The following example specifies a full layer order, hides one layer and sets a spring exercise window.

```json
{
  "layers": ["exam","lab","run","class","task"],
  "hiddenLayers": ["task"],
  "run": {
    "2026-2027-2": {
      "on": true, "days": ["2027-02-22"], "adjust": 1,
      "window": {"start":"2027-02-22","end":"2027-03-12","required":10,"time":["06:15","07:00"]}
    }
  }
}
```

A school notice can fill in dates, times and a target. A saved personal window takes precedence. Without either, planning still works within the calendar term. `morning.segments` partitions the goal into `ran`, `reward`, `planned` and `remaining`. `morning.proposal` previews suggested dates and preserves choices outside the window. Copy the approved proposal to its term in `run`. Run plans for other terms are retained. For laboratory choices, use `labs.off` for sheet names, `labs.drop` for lab course keys, and `labs.skip` for individual IDs. For a class exam use its `attendanceKey` in `examAttendance` under `term:CLASS`. Omit a practice course by putting its ID in the term's `timetable.hidden` array.

## MCP

Use the installed executable as the MCP command with arguments `["mcp","stdio"]`.
The assistant launches a process for this connection. A public campus query needs neither a login nor Local Runtime.
For campus queries only, set `STUDEV_MCP_TOOLS=campus_guide,campus_courses,campus_exams,campus_rooms` in the server's environment.

Grant `schedule_view`, `schedule_export`, `schedule_slots` or `task_suggestions` only to a client trusted to read the operator's personal schedule. It can choose `cloud: true` for that account. In particular, `schedule_view` and `schedule_export` can return saved tasks and deadlines even without a separate `task_list` grant. To allow a preview, grant `schedule_import` and send the approved file as Base64 in `input`. The assistant must have permission to read it. The same 5 MiB decoded limit applies to HTTP and stdio. A preview grants no write permission.

`studev mcp stdio` and `studev mcp http` use the official Rust rmcp SDK.
The default tools are public reads only. Set `STUDEV_MCP_TOOLS` to an exact comma-separated list of names for one trusted client, for example `campus_rooms,task_list`. An empty list exposes nothing. Authorization applies to both discovery and invocation. Name a tool by joining the group and command with an underscore. Pass the same keys as the CLI flags. `data` is a JSON object and `input` is Base64 content, never a path. A tool cannot choose an origin, read a local file by name, supply a verification code, sign in or change credentials. Grant write, export and administrative tools individually only when needed. One server process is for one trusted operator.

Streamable HTTP listens only on numeric IPv4 loopback, at
`http://127.0.0.1:18789/mcp` unless `STUDEV_MCP_PORT` is set. Set a
separate high-entropy `STUDEV_MCP_TOKEN` (at least 32 bytes) and send it
in the Authorization bearer header. Browser Origin requests are rejected.
Do not reverse-proxy it as a public service.

## What the four clients share

**Current behavior**. The [command table](src/commands.rs) supplies terminal paths, MCP names, argument schemas and access classifications. [Terminal output](src/main.rs) and [MCP responses](src/mcp.rs) carry the same operation result. The graphical clients own their layout, focus, sheets and touch controls.

| Concern | Current contract | Target for changes |
| --- | --- | --- |
| Presentation | Successful queries print JSON to stdout. MCP sends JSON as a text block. Terminal help and tool descriptions use Chinese. | Keep field names stable for scripts. Reuse the [product vocabulary](../design/README.md) for people, including 日程, 待办 and 站长. A label change should leave identifiers and data intact. |
| Action and scope | `campus exams` reads 班级参考. `schedule show` reads personal data for one semester. `schedule import` runs a local preview. Writing the result takes a separate `schedule update` with a revision. | Compare the same semester, source, visibility and effects across clients. A preview must leave stored data unchanged. Compare conflicts and withdrawals as well as successful writes. |
| Errors | Execution errors go to stderr with a failing exit status. [Platform](src/platform.rs) errors report a filtered code and HTTP status. MCP rejects unknown or disabled tools at protocol level. Public campus and schedule errors include the reason, including conflicts. | Preserve the distinction between no matches, missing coverage, service failure and denied access. |
| Authorization | Public campus reads use the campus host. The MCP tool list limits discovery and calls. [Sign-in and credential prompts](src/credentials.rs) stay in the terminal. The service enforces account, role, organization scope and revisions. | Check that the same account can perform the same application action on each supported client. Granting a tool must never elevate the account. Infrastructure operations remain outside the client. |

These targets apply to shared actions. The command table defines what the executable actually supports. Graphical features such as the interactive map and layered calendar have no terminal rendering here.

## Local verification

```sh
cargo test --locked --manifest-path cli/Cargo.toml
cargo build --locked --manifest-path cli/Cargo.toml
python3 cli/tests/mcp_smoke.py cli/target/debug/studev
# in a checkout with npm ci already run
node --test cli/tests/platform.test.mjs
# after npm run data:pull
node --test cli/tests/campus.test.mjs
```

The platform tests exercise the real request handlers over loopback with synthetic identities and an in-memory store. The executable uses no Local Runtime bridge for CLI or MCP commands.
