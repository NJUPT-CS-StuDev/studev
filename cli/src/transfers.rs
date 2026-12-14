//! Attachment backup is additive. Only live records from the authenticated rolling
//! export name objects; neither listing a bucket nor a guessed prefix is authoritative.
use anyhow::{Result, anyhow, bail, ensure};
use bytes::{Bytes, BytesMut};
use futures_util::StreamExt;
use md5::Md5;
use object_store::{
    Attribute, Error, GetOptions, ObjectStore, PutMode, PutOptions, aws::AmazonS3Builder,
    path::Path,
};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, btree_map::Entry};
use std::env;

const SUBMISSIONS: &str = "platform-v1/collection/submissions/";
const FILE_LIMIT: u64 = 50 * 1024 * 1024;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct FileRef {
    id: String,
    object_key: String,
    size: u64,
    etag: String,
    #[serde(rename = "type")]
    mime: String,
}

fn uuid(s: &str) -> bool {
    uuid::Uuid::parse_str(s).is_ok_and(|u| u.hyphenated().to_string() == s)
}
fn collection(s: &str) -> bool {
    (4..=80).contains(&s.len())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_'))
}
fn etag_parts(e: &str) -> Result<(&str, Option<usize>)> {
    let d = e
        .strip_prefix('"')
        .and_then(|s| s.strip_suffix('"'))
        .ok_or_else(|| anyhow!("unquoted attachment ETag"))?;
    let (hash, n) = match d.split_once('-') {
        Some((h, p)) => {
            let n: usize = p
                .parse()
                .map_err(|_| anyhow!("invalid multipart ETag count"))?;
            ensure!(
                (1..=10000).contains(&n) && n.to_string() == p,
                "invalid multipart ETag count"
            );
            (h, Some(n))
        }
        None => (d, None),
    };
    ensure!(
        hash.len() == 32
            && hash
                .bytes()
                .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f')),
        "unsupported attachment ETag"
    );
    Ok((hash, n))
}
impl FileRef {
    fn validate(&self, item: &str, round: &str) -> Result<()> {
        let prefix = format!("studev-submissions/collection/{item}/{round}/final/");
        let tail = self
            .object_key
            .strip_prefix(&prefix)
            .ok_or_else(|| anyhow!("noncanonical attachment prefix"))?;
        let parts: Vec<_> = tail.split('/').collect();
        ensure!(
            parts.len() == 3 && parts.iter().all(|v| uuid(v)) && parts[1] == self.id,
            "noncanonical attachment path"
        );
        ensure!(
            (1..=FILE_LIMIT).contains(&self.size),
            "attachment out of size bounds"
        );
        let mut tokens = self.mime.split('/');
        let token = |s: &str| {
            !s.is_empty()
                && s.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"!#$&^_.+-".contains(&b))
        };
        ensure!(
            self.mime.len() <= 120
                && tokens.next().is_some_and(token)
                && tokens.next().is_some_and(token)
                && tokens.next().is_none(),
            "invalid attachment content type"
        );
        etag_parts(&self.etag)?;
        Ok(())
    }
}

#[derive(Default)]
struct Heads(BTreeMap<(String, String, String), (u32, [u8; 32], Vec<FileRef>)>);
impl Heads {
    fn ingest(&mut self, key: &str, data: &[u8]) -> Result<()> {
        let Some(rest) = key.strip_prefix(SUBMISSIONS) else {
            return Ok(());
        };
        let p: Vec<_> = rest.split('/').collect();
        // Match repo.heads: non-revision entries cannot elect a submission.
        let revstr = p.last().and_then(|v| v.strip_suffix(".json"));
        let Some(r) = revstr.filter(|v| v.len() == 8 && v.bytes().all(|b| b.is_ascii_digit()))
        else {
            return Ok(());
        };
        ensure!(
            p.len() == 4 && collection(p[0]) && collection(p[1]) && uuid(p[2]),
            "unknown submission revision key"
        );
        let rev: u32 = r.parse()?;
        ensure!(rev > 0, "invalid zero submission revision");
        let group = (p[0].to_owned(), p[1].to_owned(), p[2].to_owned());
        let digest: [u8; 32] = Sha256::digest(data).into();
        if let Some((old, sha, _)) = self.0.get(&group) {
            if *old > rev {
                return Ok(());
            }
            if *old == rev {
                ensure!(sha == &digest, "conflicting bytes for immutable revision");
                return Ok(());
            }
        }
        let v: Value =
            serde_json::from_slice(data).map_err(|_| anyhow!("unreadable submission revision"))?;
        ensure!(
            v.get("revision").and_then(Value::as_u64) == Some(rev.into()),
            "mismatched submission revision"
        );
        let deleted = match v.get("deleted") {
            None => false,
            Some(Value::Bool(x)) => *x,
            _ => bail!("invalid tombstone"),
        };
        let files = if deleted {
            Vec::new()
        } else {
            ensure!(
                v["itemId"] == p[0] && v["roundId"] == p[1] && v["id"] == p[2],
                "submission identity differs from revision key"
            );
            let fs: Vec<FileRef> = serde_json::from_value(v["files"].clone())
                .map_err(|_| anyhow!("missing or malformed submission files"))?;
            ensure!(fs.len() <= 10, "submission attachment limit exceeded");
            fs
        };
        // Validate objects after electing all winners; replaced legacy refs do not
        // prevent a later canonical revision from winning.
        self.0.insert(group, (rev, digest, files));
        Ok(())
    }
    fn manifest(self) -> Result<BTreeMap<String, FileRef>> {
        let mut result = BTreeMap::new();
        for ((item, round, _), (_, _, fs)) in self.0 {
            for f in fs {
                f.validate(&item, &round)?;
                match result.entry(f.object_key.clone()) {
                    Entry::Vacant(v) => {
                        v.insert(f);
                    }
                    Entry::Occupied(o) => ensure!(o.get() == &f, "conflicting attachment metadata"),
                }
            }
        }
        Ok(result)
    }
}

fn required(k: &str) -> Result<String> {
    env::var(k)
        .ok()
        .filter(|s| !s.is_empty())
        .ok_or_else(|| anyhow!("missing {k}"))
}

#[derive(Deserialize)]
struct Product {
    storage: Storage,
}
#[derive(Deserialize)]
struct Storage {
    store: String,
    stores: BTreeMap<String, StoreDef>,
}
#[derive(Deserialize)]
struct StoreDef {
    endpoint: String,
    bucket: String,
    region: String,
}

fn storage() -> Result<Storage> {
    Ok(serde_json::from_str::<Product>(include_str!("../../product.json"))?.storage)
}
pub(crate) fn r2_origin(s: &str) -> Result<reqwest::Url> {
    let u = reqwest::Url::parse(s)?;
    let account = u
        .host_str()
        .and_then(|h| h.strip_suffix(".r2.cloudflarestorage.com"))
        .unwrap_or("");
    let a = account
        .strip_suffix(".eu")
        .or_else(|| account.strip_suffix(".fedramp"))
        .unwrap_or(account);
    ensure!(
        a.len() == 32
            && a.bytes().all(|c| c.is_ascii_hexdigit())
            && u.scheme() == "https"
            && u.port().is_none()
            && u.username().is_empty()
            && u.password().is_none()
            && u.query().is_none()
            && u.fragment().is_none()
            && u.path() == "/",
        "invalid R2 origin"
    );
    Ok(u)
}
fn stores(s: &Storage) -> Result<(AmazonS3Builder, String, String)> {
    let active = s
        .stores
        .get(&s.store)
        .ok_or_else(|| anyhow!("unknown configured source store"))?;
    let endpoint = required("STUDEV_SOURCE_S3_ENDPOINT")?;
    let region = required("STUDEV_SOURCE_S3_REGION")?;
    let bucket = required("STUDEV_SOURCE_S3_BUCKET")?;
    ensure!(
        endpoint == active.endpoint && region == active.region && bucket == active.bucket,
        "source must match the active store in product.json"
    );
    let dest = required("STUDEV_R2_ENDPOINT")?;
    let dest_bucket = required("STUDEV_R2_BUCKET")?;
    let dest_origin = r2_origin(&dest)?;
    ensure!(
        dest_origin.origin() != reqwest::Url::parse(&endpoint)?.origin() || dest_bucket != bucket,
        "source and destination must differ"
    );
    let b = AmazonS3Builder::new()
        .with_endpoint(endpoint)
        .with_bucket_name(bucket)
        .with_region(region)
        .with_access_key_id(required("STUDEV_SOURCE_S3_ACCESS_KEY_ID")?)
        .with_secret_access_key(required("STUDEV_SOURCE_S3_SECRET_ACCESS_KEY")?);
    Ok((b, dest, dest_bucket))
}

fn layout(bytes: &[u8], tag: &str) -> Result<Option<usize>> {
    let (want, n) = etag_parts(tag)?;
    let Some(n) = n else {
        ensure!(
            format!("{:x}", Md5::digest(bytes)) == want,
            "object bytes disagree with recorded attachment"
        );
        return Ok(None);
    };
    let matches = |part: usize| {
        let mut md = Md5::new();
        for chunk in bytes.chunks(part) {
            md.update(Md5::digest(chunk))
        }
        format!("{:x}", md.finalize()) == want
    };
    if n == 1 {
        ensure!(matches(bytes.len()), "multipart bytes do not match");
        return Ok(Some(bytes.len()));
    }
    // Mirror the whole MiB / whole MB layouts the platform's writtenAs accepts.
    let mut tried = std::collections::BTreeSet::new();
    for unit in [1 << 20, 1_000_000] {
        let mut part = bytes.len().div_ceil(n).div_ceil(unit) * unit;
        while part * (n - 1) < bytes.len() {
            if bytes.len().div_ceil(part) == n && tried.insert(part) && matches(part) {
                return Ok(Some(part));
            }
            part += unit;
        }
    }
    bail!("multipart checksum or historical part layout not reproducible")
}

struct MultiWriter {
    builder: AmazonS3Builder,
    options: object_store::ClientOptions,
}
impl MultiWriter {
    async fn create(&self, path: &Path, f: &FileRef, bytes: Bytes, part: usize) -> Result<()> {
        use object_store::multipart::MultipartStore;
        // R2 requires equal-length non-final parts of at least 5 MiB.
        ensure!(
            bytes.len() <= part || part >= 5 * 1024 * 1024,
            "recorded part size cannot be recreated on R2"
        );
        let plain = self
            .builder
            .clone()
            .with_client_options(self.options.clone().with_default_content_type(&f.mime))
            .build()
            .map_err(|_| anyhow!("multipart configuration invalid"))?;
        let mut headers = reqwest::header::HeaderMap::new();
        headers.insert(
            reqwest::header::IF_NONE_MATCH,
            reqwest::header::HeaderValue::from_static("*"),
        );
        // The precondition MUST be applied at commit, not just initiation. The
        // separate client never sends another type of request.
        let guarded = self
            .builder
            .clone()
            .with_client_options(self.options.clone().with_default_headers(headers))
            .build()
            .map_err(|_| anyhow!("conditional multipart configuration invalid"))?;
        let id = plain
            .create_multipart(path)
            .await
            .map_err(|_| anyhow!("multipart initiation failed"))?;
        let result: Result<()> = async {
            let mut parts = Vec::new();
            for start in (0..bytes.len()).step_by(part) {
                let chunk = bytes.slice(start..(start + part).min(bytes.len()));
                let expected = format!("\"{:x}\"", Md5::digest(&chunk));
                let r = plain
                    .put_part(path, &id, parts.len(), chunk.into())
                    .await
                    .map_err(|_| anyhow!("multipart part write failed"))?;
                ensure!(
                    r.content_id == expected,
                    "multipart uploaded part does not match source"
                );
                parts.push(r);
            }
            guarded
                .complete_multipart(path, &id, parts)
                .await
                .map_err(|_| {
                    anyhow!("conditional multipart completion failed; no overwrite fallback")
                })?;
            Ok(())
        }
        .await;
        if result.is_err() {
            let _ = plain.abort_multipart(path, &id).await;
        }
        result
    }
}

async fn read_bound(
    store: &dyn ObjectStore,
    key: &Path,
    f: &FileRef,
) -> Result<(Bytes, Option<usize>)> {
    let result = store
        .get_opts(
            key,
            GetOptions {
                if_match: Some(f.etag.clone()),
                ..Default::default()
            },
        )
        .await
        .map_err(|_| anyhow!("conditional object read failed"))?;
    ensure!(
        result.meta.size == f.size && result.meta.e_tag.as_deref() == Some(f.etag.as_str()),
        "object HEAD disagrees with recorded attachment"
    );
    let mut buf = BytesMut::with_capacity(f.size as usize);
    let mut stream = result.into_stream();
    while let Some(chunk) = stream.next().await {
        let chunk = chunk.map_err(|_| anyhow!("object stream incomplete"))?;
        ensure!(
            chunk.len() <= f.size as usize - buf.len(),
            "object exceeded recorded size"
        );
        buf.extend_from_slice(&chunk);
    }
    ensure!(
        buf.len() == f.size as usize,
        "object bytes disagree with recorded attachment length"
    );
    let part = layout(&buf, &f.etag)?;
    Ok((buf.freeze(), part))
}
async fn copy_one(
    source: &dyn ObjectStore,
    dest: &dyn ObjectStore,
    f: &FileRef,
    plan: bool,
    multipart: Option<&MultiWriter>,
) -> Result<(&'static str, [u8; 32])> {
    let path = Path::parse(&f.object_key)?;
    let (source_bytes, part) = read_bound(source, &path, f).await?;
    let digest: [u8; 32] = Sha256::digest(&source_bytes).into();
    let state = match dest.head(&path).await {
        Ok(m) => {
            ensure!(
                m.size == f.size && m.e_tag.as_deref() == Some(f.etag.as_str()),
                "destination conflict; nothing overwritten"
            );
            "present"
        }
        Err(Error::NotFound { .. }) if plan => return Ok(("missing", digest)),
        Err(Error::NotFound { .. }) if part.is_some() => {
            multipart
                .ok_or_else(|| anyhow!("multipart writer unavailable"))?
                .create(&path, f, source_bytes, part.unwrap())
                .await?;
            "copied"
        }
        Err(Error::NotFound { .. }) => {
            let mut opts = PutOptions::from(PutMode::Create);
            opts.attributes
                .insert(Attribute::ContentType, f.mime.clone().into());
            match dest.put_opts(&path, source_bytes.into(), opts).await {
                Ok(_) => "copied",
                Err(Error::AlreadyExists { .. } | Error::Precondition { .. }) => "present",
                Err(_) => bail!("conditional destination write failed; no overwrite fallback"),
            }
        }
        Err(_) => bail!("destination metadata unavailable"),
    };
    let (check, _) = read_bound(dest, &path, f).await?;
    ensure!(
        <[u8; 32]>::from(Sha256::digest(&check)) == digest,
        "destination bytes differ from source"
    );
    Ok((state, digest))
}

#[derive(Default)]
struct Counts {
    copied: u64,
    present: u64,
    missing: u64,
    bytes: u64,
}
async fn census(
    source: &dyn ObjectStore,
    dest: &dyn ObjectStore,
    files: &BTreeMap<String, FileRef>,
    plan: bool,
    multipart: Option<&MultiWriter>,
) -> Result<(Counts, String)> {
    let mut n = Counts::default();
    let mut identity = Sha256::new();
    for f in files.values() {
        let (status, digest) = copy_one(source, dest, f, plan, multipart).await?;
        match status {
            "copied" => n.copied += 1,
            "present" => n.present += 1,
            "missing" => n.missing += 1,
            _ => unreachable!(),
        }
        n.bytes += f.size;
        let entry = serde_json::to_vec(f)?;
        identity.update((entry.len() as u64).to_be_bytes());
        identity.update(entry);
        identity.update(digest);
    }
    Ok((n, format!("{:x}", identity.finalize())))
}
async fn scan(endpoint: &crate::platform::Endpoint) -> Result<(u64, BTreeMap<String, FileRef>)> {
    let mut heads = Heads::default();
    let stats =
        crate::snapshot::walk_export(endpoint, |rec, bytes| heads.ingest(&rec.key, bytes)).await?;
    Ok((stats.pages, heads.manifest()?))
}
fn plan_token(context: &[&str], manifest: &str) -> String {
    let mut h = Sha256::new();
    h.update(b"studev-move-prepare-v1\0");
    for v in context.iter().copied().chain(std::iter::once(manifest)) {
        h.update((v.len() as u64).to_be_bytes());
        h.update(v.as_bytes());
    }
    format!("{:x}", h.finalize())
}
pub async fn dispatch(action: &str, args: &Map<String, Value>) -> Result<Value> {
    let moving = action == "state_move";
    ensure!(
        moving || action == "state_mirror",
        "unknown storage operation"
    );
    let config = storage()?;
    ensure!(
        env::var_os("STUDEV_DEV_BACKUP_DIR").is_none(),
        "object transfers require explicit object stores"
    );
    let (builder, target, target_bucket) = stores(&config)?;
    let conf = if let Some(v) = args.get("confirm") {
        Some(
            v.as_str()
                .filter(|s| s.len() == 64 && s.bytes().all(|c| c.is_ascii_hexdigit()))
                .ok_or_else(|| anyhow!("invalid plan commitment"))?,
        )
    } else {
        None
    };
    let (from, to) = if moving {
        let from = args
            .get("from")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow!("missing source store ID"))?;
        let to = args
            .get("to")
            .and_then(Value::as_str)
            .ok_or_else(|| anyhow!("missing destination store ID"))?;
        ensure!(
            args.len() == 2 + usize::from(conf.is_some()) && from == config.store && from != to,
            "move requires current and different known store IDs"
        );
        let def = config
            .stores
            .get(to)
            .ok_or_else(|| anyhow!("unknown destination store"))?;
        ensure!(
            r2_origin(&target)?.origin() == r2_origin(&def.endpoint)?.origin()
                && target_bucket == def.bucket
                && def.region == "auto",
            "move target differs from declared store"
        );
        // Never allow a scheduled machine or an accidentally exported flag to
        // prepare a migration. The operator must arm these exact store IDs.
        if conf.is_some() {
            ensure!(
                env::var_os("CI").is_none()
                    && env::var("STUDEV_MOVE_PREPARE").ok().as_deref()
                        == Some(format!("{from}:{to}").as_str()),
                "migration preparation is not locally armed"
            );
        }
        (from, to)
    } else {
        ensure!(args.is_empty(), "mirror takes no arguments");
        ("", "")
    };
    let endpoint = crate::platform::Endpoint::from_env()?;
    if moving {
        crate::snapshot::require_local_owner().await?;
    }
    let source = builder
        .build()
        .map_err(|_| anyhow!("invalid source storage configuration"))?;
    let dest = crate::storage::backup_store()?;
    let multi = MultiWriter {
        builder: AmazonS3Builder::new()
            .with_endpoint(&target)
            .with_bucket_name(&target_bucket)
            .with_region("auto")
            .with_access_key_id(required("STUDEV_R2_ACCESS_KEY_ID")?)
            .with_secret_access_key(required("STUDEV_R2_SECRET_ACCESS_KEY")?),
        options: object_store::ClientOptions::new(),
    };
    let (pages, files) = scan(&endpoint).await?;
    let (mut counts, manifest) =
        census(&source, dest.as_ref(), &files, moving, Some(&multi)).await?;
    let active = config
        .stores
        .get(&config.store)
        .ok_or_else(|| anyhow!("unknown source store"))?;
    let api = required("STUDEV_PLATFORM_URL")?;
    let token = plan_token(
        &[
            &api,
            from,
            &active.endpoint,
            &active.bucket,
            &active.region,
            to,
            &target,
            &target_bucket,
            "auto",
        ],
        &manifest,
    );
    if let Some(confirm) = conf {
        ensure!(
            confirm == token,
            "source manifest changed or confirmation targets different stores; request a new plan"
        );
        // Only conditional creates, never overwriting conflicting targets. A
        // stopped run may leave verified target copies, not an active cutover.
        let (written, prepared) =
            census(&source, dest.as_ref(), &files, false, Some(&multi)).await?;
        ensure!(
            prepared == manifest,
            "source changed during preparation; no cutover"
        );
        let (_, end) = scan(&endpoint).await?;
        let (audited, after) = census(&source, dest.as_ref(), &end, true, Some(&multi)).await?;
        ensure!(
            after == manifest && audited.missing == 0 && audited.present == end.len() as u64,
            "final reread did not certify the original plan; no cutover"
        );
        counts = written;
    }
    let mut out = json!({"operation":if !moving {"mirror"} else if conf.is_some() {"move-prepared"} else {"move-plan"},"consistency":"rolling",
        "pages":pages,"objects":files.len(),"bytes":counts.bytes,"copied":counts.copied,"alreadyVerified":counts.present,
        "missing":counts.missing,"manifestSha256":manifest});
    if moving {
        out["source"] = json!(from);
        out["target"] = json!(to);
        out["cutoverPerformed"] = json!(false);
        out["planSha256"] = json!(token);
        out["next"] = json!(
            "Maintain a platform write barrier through final verification and owner release; a rolling export is not a global snapshot. No live storage setting is changed."
        );
        if conf.is_some() {
            out["proposedProductPatch"] = json!([{"op":"test","path":"/storage/store","value":from},{"op":"replace","path":"/storage/store","value":to}]);
        }
    }
    Ok(out)
}
#[cfg(test)]
mod tests {
    use super::*;
    const U: &str = "d54ebadd-ce71-49cb-93a0-63ca2b882560";
    fn key(n: u32) -> String {
        format!("{SUBMISSIONS}form/term/{U}/{n:08}.json")
    }
    fn file() -> FileRef {
        FileRef {
            id: U.into(),
            object_key: format!("studev-submissions/collection/form/term/final/{U}/{U}/{U}"),
            size: 3,
            etag: "\"900150983cd24fb0d6963f7d28e17f72\"".into(),
            mime: "application/pdf".into(),
        }
    }
    fn rev(n: u32, files: &[FileRef]) -> Vec<u8> {
        serde_json::to_vec(
            &json!({"revision":n,"itemId":"form","roundId":"term","id":U,"files":files}),
        )
        .unwrap()
    }
    #[test]
    fn latest_immutable_revision_and_tombstone() {
        let mut h = Heads::default();
        let f = file();
        h.ingest(&key(2), &rev(2, &[])).unwrap();
        h.ingest(&key(1), &rev(1, &[f.clone()])).unwrap();
        assert!(h.manifest().unwrap().is_empty());
        let mut h = Heads::default();
        h.ingest(&key(1), &rev(1, &[f])).unwrap();
        h.ingest(&key(2), br#"{"revision":2,"deleted":true}"#)
            .unwrap();
        assert!(h.manifest().unwrap().is_empty());
    }
    #[test]
    fn conflicting_revision_and_foreign_object_are_rejected() {
        let f = file();
        let mut h = Heads::default();
        let b = rev(1, &[f.clone()]);
        h.ingest(&key(1), &b).unwrap();
        assert!(h.ingest(&key(1), &b).is_ok());
        assert!(h.ingest(&key(1), &rev(1, &[])).is_err());
        let mut wrong = f.clone();
        wrong.object_key = wrong.object_key.replace("/form/", "/evil/");
        assert!(wrong.validate("form", "term").is_err());
        assert!(f.validate("form", "term").is_ok());
        assert!(layout(b"abc", "\"c4ca4238a0b923820dcc509a6f75849b-2\"").is_err());
        let mut bad = f;
        bad.id = "file".into();
        assert!(bad.validate("form", "term").is_err());
    }
    #[test]
    fn plan_is_bound_to_migration_direction_and_source_content() {
        assert_ne!(plan_token(&["a", "b"], "c"), plan_token(&["b", "a"], "c"));
        assert_ne!(plan_token(&["a", "b"], "c"), plan_token(&["a", "b"], "d"));
        assert_ne!(
            plan_token(&["src", "bucket-a", "dest"], "same"),
            plan_token(&["src", "bucket-b", "dest"], "same")
        );
    }
    #[test]
    fn source_configuration_and_r2_origin_are_not_inferred() {
        let s = storage().unwrap();
        assert!(s.stores.contains_key(&s.store));
        for u in [
            "",
            "http://a.r2.cloudflarestorage.com",
            "https://r2.cloudflarestorage.com.evil",
            "https://example.com/?x",
        ] {
            assert!(r2_origin(u).is_err())
        }
        assert!(
            r2_origin("https://eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee.r2.cloudflarestorage.com").is_ok()
        );
    }

    #[tokio::test]
    async fn signed_loopback_s3_copy_retry_conflict_corruption_and_read_only_plan() {
        use axum::{
            Router,
            body::{Body, to_bytes},
            extract::{Request, State},
            http::{Response, StatusCode, header},
        };
        use std::sync::{Arc, Mutex};
        type Objects = Arc<Mutex<BTreeMap<String, (Bytes, String)>>>;
        async fn s3(State(objects): State<Objects>, req: Request) -> Response<Body> {
            let (parts, body) = req.into_parts();
            let path = parts.uri.path().to_string();
            let empty = |s| Response::builder().status(s).body(Body::empty()).unwrap();
            if !parts.headers.contains_key(header::AUTHORIZATION) {
                return empty(StatusCode::FORBIDDEN);
            }
            if parts.method == "PUT" {
                if parts
                    .headers
                    .get(header::IF_NONE_MATCH)
                    .and_then(|v| v.to_str().ok())
                    != Some("*")
                {
                    return empty(StatusCode::BAD_REQUEST);
                }
                let bytes = to_bytes(body, 1024).await.unwrap();
                let tag = format!("\"{:x}\"", Md5::digest(&bytes));
                let mut m = objects.lock().unwrap();
                if m.contains_key(&path) {
                    return empty(StatusCode::PRECONDITION_FAILED);
                }
                m.insert(path, (bytes, tag.clone()));
                return Response::builder()
                    .status(200)
                    .header(header::ETAG, tag)
                    .body(Body::empty())
                    .unwrap();
            }
            let obj = objects.lock().unwrap().get(&path).cloned();
            let Some((bytes, tag)) = obj else {
                return empty(StatusCode::NOT_FOUND);
            };
            if parts.method == "GET"
                && parts
                    .headers
                    .get(header::IF_MATCH)
                    .and_then(|v| v.to_str().ok())
                    != Some(tag.as_str())
            {
                return empty(StatusCode::PRECONDITION_FAILED);
            }
            Response::builder()
                .status(200)
                .header(header::ETAG, tag)
                .header(header::CONTENT_LENGTH, bytes.len())
                .header(header::LAST_MODIFIED, "Tue, 10 Dec 2024 00:00:00 GMT")
                .body(if parts.method == "HEAD" {
                    Body::empty()
                } else {
                    Body::from(bytes)
                })
                .unwrap()
        }
        let bind = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let endpoint = format!("http://{}", bind.local_addr().unwrap());
        let m = Objects::default();
        let app = Router::new().fallback(s3).with_state(m.clone());
        let handle = tokio::spawn(async move { axum::serve(bind, app).await.unwrap() });
        let store = |bucket: &str| {
            AmazonS3Builder::new()
                .with_endpoint(&endpoint)
                .with_bucket_name(bucket)
                .with_region("us-east-1")
                .with_access_key_id("fixture")
                .with_secret_access_key("fixture")
                .with_allow_http(true)
                .build()
                .unwrap()
        };
        let source = store("source");
        let dest = store("backup");
        let f = file();
        let sk = format!("/source/{}", f.object_key);
        let dk = format!("/backup/{}", f.object_key);
        m.lock()
            .unwrap()
            .insert(sk.clone(), (Bytes::from_static(b"abc"), f.etag.clone()));
        assert_eq!(
            copy_one(&source, &dest, &f, true, None).await.unwrap().0,
            "missing"
        );
        assert!(!m.lock().unwrap().contains_key(&dk));
        assert_eq!(
            copy_one(&source, &dest, &f, false, None).await.unwrap().0,
            "copied"
        );
        assert_eq!(
            copy_one(&source, &dest, &f, false, None).await.unwrap().0,
            "present"
        );
        assert_eq!(
            copy_one(&source, &dest, &f, true, None).await.unwrap().0,
            "present"
        );
        // Even a matching metadata ETag cannot hide corrupt destination/source bytes.
        m.lock()
            .unwrap()
            .insert(dk.clone(), (Bytes::from_static(b"bad"), f.etag.clone()));
        assert!(copy_one(&source, &dest, &f, false, None).await.is_err());
        assert_eq!(&m.lock().unwrap()[&dk].0[..], b"bad");
        m.lock().unwrap().remove(&dk);
        m.lock()
            .unwrap()
            .insert(sk.clone(), (Bytes::from_static(b"bad"), f.etag.clone()));
        assert!(copy_one(&source, &dest, &f, false, None).await.is_err());
        assert!(!m.lock().unwrap().contains_key(&dk));
        assert_eq!(&m.lock().unwrap()[&sk].0[..], b"bad");
        handle.abort();
        let _ = handle.await;
    }

    #[tokio::test]
    async fn multipart_wire_commits_conditionally_at_completion_and_preserves_old_bytes() {
        use axum::{
            Router,
            body::{Body, to_bytes},
            extract::{Request, State},
            http::{Response, StatusCode, header},
        };
        use std::sync::{Arc, Mutex};
        #[derive(Default)]
        struct Multipart {
            parts: BTreeMap<usize, Bytes>,
            object: Option<Bytes>,
            completions: u32,
            aborts: u32,
        }
        type Shared = Arc<Mutex<Multipart>>;
        async fn s3(State(m): State<Shared>, req: Request) -> Response<Body> {
            let (p, b) = req.into_parts();
            let rsp = |code: u16, b: String| {
                Response::builder()
                    .status(code)
                    .body(Body::from(b))
                    .unwrap()
            };
            if !p.headers.contains_key(header::AUTHORIZATION) {
                return rsp(403, String::new());
            }
            let q: Map<String, Value> =
                url::form_urlencoded::parse(p.uri.query().unwrap_or("").as_bytes())
                    .map(|(k, v)| (k.into_owned(), Value::String(v.into_owned())))
                    .collect();
            if p.method == "POST" && q.contains_key("uploads") {
                if p.headers
                    .get(header::CONTENT_TYPE)
                    .and_then(|x| x.to_str().ok())
                    != Some("application/pdf")
                {
                    return rsp(400, String::new());
                }
                m.lock().unwrap().parts.clear();
                return rsp(200,"<InitiateMultipartUploadResult><UploadId>test-id</UploadId></InitiateMultipartUploadResult>".into());
            }
            if q["uploadId"] != "test-id" {
                return rsp(400, String::new());
            }
            if p.method == "PUT" {
                let n = q["partNumber"].as_str().unwrap().parse::<usize>().unwrap();
                let data = to_bytes(b, 8 * 1024 * 1024).await.unwrap();
                let et = format!("\"{:x}\"", Md5::digest(&data));
                m.lock().unwrap().parts.insert(n, data);
                return Response::builder()
                    .status(StatusCode::OK)
                    .header(header::ETAG, et)
                    .body(Body::empty())
                    .unwrap();
            }
            if p.method == "DELETE" {
                m.lock().unwrap().aborts += 1;
                return rsp(204, String::new());
            }
            if p.method == "POST" {
                if p.headers
                    .get(header::IF_NONE_MATCH)
                    .and_then(|x| x.to_str().ok())
                    != Some("*")
                {
                    return rsp(400, "precondition required at completion".into());
                }
                let xml = to_bytes(b, 8192).await.unwrap();
                let mut st = m.lock().unwrap();
                st.completions += 1;
                if st.object.is_some() {
                    return rsp(412, "<Error><Code>PreconditionFailed</Code></Error>".into());
                }
                let mut hash = Md5::new();
                let mut data = BytesMut::new();
                for (i, part) in &st.parts {
                    assert!(
                        std::str::from_utf8(&xml)
                            .unwrap()
                            .contains(&format!("<PartNumber>{i}</PartNumber>"))
                    );
                    hash.update(Md5::digest(part));
                    data.extend_from_slice(part)
                }
                let tag = format!("\"{:x}-{}\"", hash.finalize(), st.parts.len());
                st.object = Some(data.freeze());
                return rsp(
                    200,
                    format!(
                        "<CompleteMultipartUploadResult><ETag>{tag}</ETag></CompleteMultipartUploadResult>"
                    ),
                );
            }
            rsp(400, String::new())
        }
        let bind = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let m = Shared::default();
        let builder = AmazonS3Builder::new()
            .with_endpoint(format!("http://{}", bind.local_addr().unwrap()))
            .with_bucket_name("scratch")
            .with_region("auto")
            .with_access_key_id("fixture")
            .with_secret_access_key("fixture");
        let writer = MultiWriter {
            builder,
            options: object_store::ClientOptions::new().with_allow_http(true),
        };
        let app = Router::new().fallback(s3).with_state(m.clone());
        let srv = tokio::spawn(async move { axum::serve(bind, app).await.unwrap() });
        let part = 5 * 1024 * 1024;
        let data = Bytes::from(vec![7; part + 13]);
        let mut hash = Md5::new();
        for p in data.chunks(part) {
            hash.update(Md5::digest(p))
        }
        let mut f = file();
        f.size = data.len() as u64;
        f.etag = format!("\"{:x}-2\"", hash.finalize());
        let size = layout(&data, &f.etag).unwrap().unwrap();
        assert_eq!(size, part);
        let path = Path::parse(&f.object_key).unwrap();
        writer.create(&path, &f, data.clone(), size).await.unwrap();
        assert_eq!(m.lock().unwrap().object.as_ref().unwrap(), &data);
        m.lock().unwrap().object = Some(Bytes::from_static(b"a different writer won"));
        assert!(writer.create(&path, &f, data, size).await.is_err());
        {
            let st = m.lock().unwrap();
            assert_eq!(st.completions, 2);
            assert_eq!(st.aborts, 1);
            assert_eq!(&st.object.as_ref().unwrap()[..], b"a different writer won");
        }
        srv.abort();
        let _ = srv.await;
    }
}
