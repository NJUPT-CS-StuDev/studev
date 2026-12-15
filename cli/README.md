# studev

Rust CLI and single-operator MCP client. Download the `studev-<version>-cli-*`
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

The installed executable reads one release from the public origin in `product.json` per call. No sign-in, local checkout, private schedule or credential is needed. Supply a campus date and time explicitly.

```text
studev campus rooms --date 2026-12-15 --time 10:01 --campus 仙林 --building 教4 --minutes 60
studev campus rooms --date 2026-12-15 --period 3 --campus 三牌楼
studev campus courses --date 2026-12-16 --class B240402
studev campus exams --class B240402
```

The same inputs go to `campus_rooms`, `campus_courses` and `campus_exams` over MCP. Times in the results are minutes since local midnight in Asia/Shanghai. `place` is the map identifier when the room is mapped. A room without a map binding still has its timetable identifier. `coverage: outside-coverage` means the release does not cover this query. A published list with no matches is a separate result. Exam results include sources and a link for checking personal assignments. A class list cannot establish individual attendance.

## Command and credential boundaries

`src/commands.rs::TABLE` generates the command tree, argument checks and
MCP JSON schemas. Neither surface accepts a URL override, arbitrary HTTP
method, local credential path or credentials as arguments. The service
decides roles and data visibility; a CLI/MCP command is not an authorization
grant.

| CLI | Credential and effect |
|---|---|
| account show; organization list; collection list; collection mine | Normal session bearer; authenticated application reads. Session credentials are not returned by account show. |
| state snapshot | Dedicated state:export bearer plus age **public** recipient and backup-bucket credentials. Writes encrypted records and prunes completed backups. |
| state snapshot list; state snapshot verify --id ID | Read-only R2 listing/checksum; no private identity or export token required. |
| state restore --id ID --check | Trusted local operator and MFA-verified owner session, read-only R2, local age identity. Decrypts and validates every record, writes no plaintext. |
| state restore --id ID --into-new ABSOLUTE_FILE | Same restrictions; after full validation creates a **new confidential local development** Blob file, never overwrites or contacts a production importer. Use an owner-only directory; never upload or commit. |
| state mirror | Live attachment manifest, read-only credentials for current attachment source and separate attachment-target credentials. Copies without deleting source or replacing existing objects. |
| state move --from ID --to ID | Reads and verifies all referenced attachments; returns an environment-bound plan digest. |
| state move --from ID --to ID --confirm DIGEST | Also requires local owner session and `STUDEV_MOVE_PREPARE=FROM:TO`. Repeat census, copy missing attachments, rescan and verify again. Emits proposed product configuration patch; does not change primary, delete, deploy or bypass owner review. |

**Storage:** `STUDEV_PLATFORM_URL` is the operator-trusted bare HTTPS origin
(or numeric loopback HTTP); `STUDEV_PLATFORM_TOKEN` is a never-logged human
session bearer. `STUDEV_STATE_EXPORT_TOKEN` is independent.
For snapshots: `STUDEV_AGE_RECIPIENT` (one X25519 public recipient),
`STUDEV_SNAPSHOT_KEEP` (1–3650, default 30). The destinations use
`STUDEV_R2_ENDPOINT`, `STUDEV_R2_BUCKET`, `STUDEV_R2_ACCESS_KEY_ID`,
`STUDEV_R2_SECRET_ACCESS_KEY`. A dedicated snapshot bucket per platform and
environment is required; retention owns its `snapshots/v1/` namespace.
Serialize snapshot jobs. Mirror uses separate attachment-bucket credentials
and `STUDEV_SOURCE_S3_{ENDPOINT,BUCKET,REGION,ACCESS_KEY_ID,SECRET_ACCESS_KEY}`;
source must match the active store compiled from product.json. Limit access
on both storage providers. A move uses the active source and named target in
`product.json` with `STORAGE_<ID>_ACCESS_KEY_ID` and `STORAGE_<ID>_SECRET_ACCESS_KEY`
for each store (uppercase ID). Both operations request only the platform's live
attachment manifest from `/api/platform/state/attachments`. The snapshot endpoint
excludes private student schedules. Never grant an export credential cloud control-plane
access. Do not give CI the private age identity or human session.

**Recovery:** Set `STUDEV_AGE_IDENTITY_FILE` to an absolute local X25519
identity file. Owner role, successful MFA and all four setup flags are
verified via the platform's session endpoint. Restore and move are not
MCP tools. `tools/recovered-store.mjs::recoveredStore(path)` reads the new
file into the real development `memoryBlob()` adapter used by platform tests.
Live Blob import or automatic primary cutover is not implemented. Do not
use a rolling export to overwrite a running service.

**Format:** Authenticated pages are validated for version, cursor presence,
uniqueness, bounded size, base64, per-record SHA-256 and record key. Each
record is immediately written inside an age stream. Only ciphertext is
spooled before upload. After completion the ciphertext is read back and hashed;
publishing a small create-only JSON manifest commits it. A partial export
doesn't publish or prune. Crash after uploading ciphertext can leave an
unreferenced encrypted object. Verification detects corruption, not forgery
by a trusted backup writer. This is a **rolling** scan, not a transactional
point-in-time image; records and mirrored objects have separate lifecycles.
For disaster recovery quiesce writers, run and verify both jobs, reconstruct
attachments from the immutable object keys, and rehearse before cutover.
Unknown multipart ETags/layouts or existing divergent target bytes abort
rather than switch to a weaker comparison.

## MCP

`studev mcp stdio` and `studev mcp http` use the official Rust rmcp SDK.
The three public queries and four authenticated reads are enabled by default. Set
`STUDEV_MCP_TOOLS` to an explicit comma-separated allowlist of table
names, e.g. `account_show,state_snapshot_list`. Enabled mutating tools
can perform the same actions as their CLI counterparts; never enable them
for principals not entitled to those actions. No caller-supplied upstream
headers are forwarded. Each server process represents **one trusted
operator and credential set**; do not share it across users.

Streamable HTTP listens only on numeric IPv4 loopback, at
`http://127.0.0.1:18789/mcp` unless `STUDEV_MCP_PORT` is set. Set a
separate high-entropy `STUDEV_MCP_TOKEN` (at least 32 bytes) and send it
in the Authorization bearer header. Browser Origin requests are rejected.
Do not reverse-proxy it as a public service.

## Local verification

```sh
cargo test --locked --manifest-path cli/Cargo.toml
cargo build --locked --manifest-path cli/Cargo.toml
python3 cli/tests/mcp_smoke.py cli/target/debug/studev
# in a checkout with npm ci already run:
node --test cli/tools/recovered-store.test.mjs
```

Tests use synthetic credentials, an ephemeral owner identity, loopback HTTP,
signed S3 protocol fixtures and a temporary object store. For a developer
fixture only, use an existing absolute `STUDEV_DEV_BACKUP_DIR` instead
of R2; it is rejected in CI or with a configured R2 endpoint. Use a private
temporary directory and the local platform handler, not online data.
