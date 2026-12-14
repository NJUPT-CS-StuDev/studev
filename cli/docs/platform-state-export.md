# Platform state and authorization, version 1

A CLI subcommand or MCP tool is a description, not a permission. Authorization belongs to
the server or storage provider receiving the request. Never import a cloud credential into
a web view, hand a platform session to a DNS provider, or infer a grant from CLI flags.

| Plane / operation | Principal and server-enforced boundary |
| --- | --- |
| Application: account/session | Existing platform session and account; sensitive owner operations additionally require MFA. Do not use the export token. |
| Application: organizations, collections and submissions | The existing platform handlers own membership and organization checks. The owner operates platform-wide; an administrator manages collections only where authorized; an ordinary member can act only on their own permitted submissions. CLI/MCP must not add a role override. |
| Application: state export | An independently provisioned machine principal has exactly `state:export` on the two routes below. A normal member, admin or owner web/native login does not imply this machine capability. |
| Application: restore | Not a machine capability. Require a verified owner on a local console, private age identity held locally, validated complete archive and an empty/quiesced destination. Never add a generic remote put/delete endpoint for arbitrary record keys. A dry run is not a restore. |
| Object storage: mirror | Read current authoritative attachment references, use separate source-read and destination-prefix permissions; never delete or change the source. A state export credential alone cannot read either provider's file bytes. |
| Object storage: move | This changes the physical primary, not merely a backup prefix. Owner/CI infrastructure authorization and a verified copy/cutover/rollback plan are separate from snapshot. |
| Infrastructure: deployment, environment, domain, certificate, DNS | Dedicated provider credentials only for the owner or explicitly authorized CI. Scope each to the intended project, zone and operation. An account/organization role or machine export token grants no provider permissions. |

## Machine grant

Configure the Node function's `PLATFORM_STATE_EXPORT_TOKEN_SHA256` with the lower-case hex
SHA-256 of the **text** of an independently generated, 32-random-byte unpadded base64url token
(43 characters). The consuming environment's secret is `STUDEV_STATE_EXPORT_TOKEN`; do not put
either value in a URL, shell history, command argument, example, repo or application log.
Rotate/revoke the machine grant by replacing/removing its digest. No digest means the route is
closed. The existing server `PLATFORM_SESSION_SECRET` is used with a separate cryptographic
domain to protect cursors, not as the client token. No new credential is created by this change.

## Public contract

`GET /api/platform/state/export[?cursor=<opaque>]` with `Authorization: Bearer <machine token>`.
HTTPS outside loopback. No cookies, Origin or Sec-Fetch-Site headers. The public edge forwards
to the Node function as before; direct unsigned requests to the internal Node route are denied.
The token is not a native device/session bearer and cannot be used on other platform routes.
Success and failure are non-cacheable. Do not log or expose response bodies to an MCP caller.

```json
{"version":1,"records":[{"key":"platform-v1/example.json","data":"e30=","sha256":"44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a"}],"nextCursor":null}
```

The export covers durable `platform-v1/` records in the strongly consistent
`studev-collections` store except `platform-v1/personal/`. Personal schedules remain outside
the backup retention window. The export includes private
identity/authentication records and superseded revisions; treat all output as sensitive. It
does not contain configuration/environment secrets, function code, other Blob namespaces or
object-storage attachment bytes. File metadata can be reconciled with a **separate** mirror.
Protect export recipients, ciphertext and retention independently.

`GET /api/platform/state/attachments[?cursor=<opaque>]` uses the same grant and
pagination envelope. Each page selects up to 32 current submission heads using the
board's own revision rules. A change in the ordered heads invalidates the cursor.
Records contain only `{id, objectKey, size, type, etag}` for active files. The CLI
checks storage paths, byte counts, actual content and multipart layout before a
copy. Names and answers stay out of this endpoint. Cursors are endpoint-specific.

* The snapshot route returns exact stored bytes in standard base64 and a lowercase SHA-256 over the
  original bytes. A consumer must verify every digest and unique key, follow the exact returned
  cursor, and require an explicit final null before publishing a complete archive.
* The locked JS SDK (`@edgeone/pages-blob@0.0.17`) lists at most 32 keys per call. Preflight
  length and ETag before reading, read raw bytes strongly, then compare length/ETag again.
  Wire body ≤3 MiB (including UTF-8 keys, base64 and opaque cursor), raw record ≤2 MiB.
  Oversize fails the export, never silently omits an item. A future segmented wire version
  is required if larger durable records are introduced. Although the SDK internally buffers
  one GET, the handler does not issue the GET when HEAD already exceeds the limit.
* A per-request 90 s cumulative budget covers SDK work; the function yields a cursor where it
  can, or returns 504 without returning a partial body. A timed-out SDK operation cannot be
  cancelled by 0.0.17 but no further operation is scheduled and no write is performed.
* Cursors are authenticated and encrypted, not queryable raw keys. If a provider page must
  be split, the server confirms the previously emitted page prefix by digest before resuming.
  400: invalid selector/cursor; 401/403: no export grant; 405: wrong method;
  409: observed concurrent change; 413: oversize record; 503: disabled/unavailable;
  504: deadline. On an observed change discard the partial archive and restart; do not publish it.
* This is a bounded **rolling export**. Strong reads and per-record version checks do not make
  multi-request enumeration a point-in-time transaction. A mutation behind an already-completed
  page may be invisible. Require quiesced writes for a point-in-time backup/restore; do not use
  an ordinary rolling scan as proof of completeness at a single instant.

Local, synthetic acceptance (no production credentials/data):
`node --test src/platform/tests/state-export.test.mjs src/platform/tests/state-export-sdk.test.mjs`.
The latter runs the real public edge, signed Node handler and locked Blob SDK against a fully
intercepted STS/COS wire fixture, in a process with no inherited provider credentials.
