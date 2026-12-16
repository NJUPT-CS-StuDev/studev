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
```

The campus calendar selects the semester for each date, including summer teaching weeks. For exams, omit both filters for this semester or specify either `--term` or `--date`. If the school has yet to publish that semester’s exams, the result reports `outside-coverage`.

The same inputs go to `campus_guide`, `campus_rooms`, `campus_courses` and `campus_exams` over MCP. Times in the results are minutes since local midnight in Asia/Shanghai. `place` is the map identifier when the room is mapped. A room without a map binding still has its timetable identifier. `coverage: outside-coverage` means the release does not cover this query. A published list with no matches is a separate result.

`campus guide` takes no arguments. Its `guide` object includes the university links, `courses` and `exams` import steps, `short_courses` display names and `notices` keyed by semester. Each notice is an ordered array of paragraphs. The calendar in the selected release supplies a complete edition. Only a calendar with no `guide` field uses the [bundled edition](../campus/guide.json). An empty `notices` object withdraws all announcements. The CLI still requires a connection to select the release.

Exam results include `note` explaining the class reference, `notice` for the selected semester (an empty array when absent), `verify` for checking personal assignments and `bulletin` for the teaching office. A class list cannot establish individual attendance. Check `coverage` independently of any notice.

## Accounts and application commands

Use `studev account login` to sign in at a local terminal. Passwords, dynamic codes and recovery codes do not belong in arguments or assistant messages. `account login --stdin` accepts a JSON object with `studentId`, `password` and, when required, `totp` over a protected pipe. The device ticket stays in the system credential store (Windows Credential Manager, macOS Keychain, or a Linux kernel keyring). Sign out with `studev account logout`. A process with an explicit `STUDEV_PLATFORM_TOKEN` uses only that bearer, without reading or changing the saved login. The operator can set `STUDEV_PLATFORM_URL` to a trusted HTTPS origin or HTTP on a numeric loopback address. Each origin has a separate device session.

```text
studev organization roster --year 2026-2027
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
| `account` | Registration, sign-in, profile, authentication factors, password, devices and account deletion. Pairing secrets and recovery codes appear only during explicit enrollment. |
| `organization`, `member`, `admin` | Public roster, signed-in profiles, organization management, staff directory, role, appointment, reset and site audit operations. |
| `collection`, `submission` | Scope, rounds, submissions, reviews and authorized exports. `submit` takes `answers`, optional `keepFiles`, `attemptId` (UUID) and `files` with `fieldId`, `name`, `type`, and `base64`. Reuse the attempt ID for a retry. The client performs the signed transfer and returns the receipt result. `submission download` returns file contents as Base64. The CLI in-memory transfer limit is 32 MiB. |
| `schedule` | `import` previews an exported file locally. Pass `--input PATH` and a data object with `kind` (`courses` or `exams`), `term`, and the previous plan. `manual`, `review`, `attend`, `related` and `project` run the shared local kernel. No preview modifies the account. `update` takes `--term`, `--revision` and one or more changed sections (`courses`, `last`, `exams`). Inspect `conflicts` and the server plan before retrying. `clear` requires the latest revision. |
| `task`, `settings`, `sync` | Add, update, complete, reopen and delete tasks, inspect and edit synced settings and read the last accepted change. Include `title` in a new task. A deadline uses `due.date` and optional `due.time`. Planned work uses `date`, `start` and optional `end` in local minutes. |

## MCP

Use the installed executable as the MCP command with arguments `["mcp","stdio"]`.
The assistant launches a process for this connection. A public campus query needs neither a login nor Local Runtime.
For campus queries only, set `STUDEV_MCP_TOOLS=campus_guide,campus_courses,campus_exams,campus_rooms` in the server's environment.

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
| Errors | Execution errors go to stderr with a failing exit status. [Platform](src/platform.rs) errors report a filtered code and HTTP status. MCP rejects unknown or disabled tools at protocol level, reports public campus failures as tool errors and hides details of other failures. | Preserve the distinction between no matches, missing coverage, service failure and denied access. Future error fields should give scripts a stable reason and people a recovery action without exposing credentials. |
| Authorization | Public campus reads use the campus host. The MCP tool list limits discovery and calls. [Sign-in and credential prompts](src/credentials.rs) stay in the terminal. The service enforces account, role, organization scope and revisions. | Check that the same account can perform the same application action on each supported client. Granting a tool must never elevate the account. Infrastructure operations remain outside the client. |

These targets apply to shared actions. The command table defines what the executable actually supports. Graphical features such as the interactive map and layered calendar have no terminal rendering here.

## Local verification

```sh
cargo test --locked --manifest-path cli/Cargo.toml
cargo build --locked --manifest-path cli/Cargo.toml
python3 cli/tests/mcp_smoke.py cli/target/debug/studev
# in a checkout with npm ci already run
node --test cli/tests/platform.test.mjs
```

The platform tests exercise the real request handlers over loopback with synthetic identities and an in-memory store. The executable uses no Local Runtime bridge for CLI or MCP commands.
