use crate::{
    platform::{Endpoint, PAGE_LIMIT, setting},
    storage::backup_store,
};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use futures_util::TryStreamExt;
use object_store::{ObjectStore, PutMode, buffered::BufWriter, path::Path};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::{
    collections::HashSet,
    env,
    fs::File,
    io::{BufRead, BufReader, Read, Seek, Write},
    sync::Arc,
    time::{SystemTime, UNIX_EPOCH},
};
use tokio::io::{AsyncReadExt, AsyncWriteExt};

const PREFIX: &str = "snapshots/v1";
#[derive(Deserialize, Serialize)]
pub struct Record {
    pub key: String,
    pub data: String,
    pub sha256: String,
}
#[derive(Debug, Default, Copy, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Stats {
    pub pages: u64,
    pub records: u64,
    pub bytes: u64,
}
#[derive(Deserialize)]
struct Page {
    version: u8,
    records: Vec<Record>,
    #[serde(rename = "nextCursor")]
    next: Option<String>,
}
#[derive(Serialize, Deserialize)]
struct Manifest {
    version: u8,
    id: String,
    consistency: String,
    summary: Stats,
    ciphertext_bytes: u64,
    ciphertext_sha256: String,
}
fn valid_id(id: &str) -> bool {
    id.len() == 53
        && id.as_bytes()[..20].iter().all(u8::is_ascii_digit)
        && id.as_bytes()[20] == b'-'
        && id.as_bytes()[21..]
            .iter()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
fn check_record(r: &Record, seen: &mut HashSet<String>) -> Result<Vec<u8>> {
    ensure!(
        r.key.len() <= 532
            && r.key.starts_with("platform-v1/")
            && r.key.len() > 12
            && !r.key.contains("..")
            && !r.key.contains('\\')
            && r.key.split('/').all(|s| !s.is_empty() && s != ".")
            && !r.key.bytes().any(|b| b < 32),
        "invalid record key"
    );
    ensure!(
        seen.len() < 2_000_000 && seen.insert(r.key.clone()),
        "duplicate key or record limit exceeded"
    );
    let data = STANDARD.decode(&r.data).context("invalid record base64")?;
    ensure!(
        data.len() <= 2 * 1024 * 1024 && r.sha256 == hex::encode(Sha256::digest(&data)),
        "invalid record size or SHA-256"
    );
    Ok(data)
}
pub async fn walk_export(
    ep: &Endpoint,
    mut visit: impl FnMut(&Record, &[u8]) -> Result<()>,
) -> Result<Stats> {
    let mut stats = Stats::default();
    let mut cursors = HashSet::new();
    let mut seen = HashSet::new();
    let mut cursor: Option<String> = None;
    loop {
        ensure!(stats.pages < 100000, "pagination limit exceeded");
        let query = cursor
            .as_deref()
            .map(|c| vec![("cursor", c)])
            .unwrap_or_default();
        let val = ep
            .get(
                "/api/platform/state/export",
                &query,
                "STUDEV_STATE_EXPORT_TOKEN",
            )
            .await?;
        ensure!(val.get("nextCursor").is_some(), "missing terminal cursor");
        let p: Page = serde_json::from_value(val).context("invalid export page")?;
        ensure!(p.version == 1, "unsupported export format");
        stats.pages += 1;
        for r in p.records {
            let b = check_record(&r, &mut seen)?;
            visit(&r, &b)?;
            stats.records += 1;
            stats.bytes += b.len() as u64;
        }
        match p.next {
            None => return Ok(stats),
            Some(n) => {
                ensure!(
                    !n.is_empty() && n.len() <= 8192 && cursors.insert(n.clone()),
                    "cyclic or invalid export cursor"
                );
                cursor = Some(n);
            }
        }
    }
}
fn path(id: &str, suffix: &str) -> Result<Path> {
    ensure!(valid_id(id), "invalid snapshot ID");
    Ok(Path::from(format!("{PREFIX}/{id}.{suffix}")))
}
fn line(mut w: impl Write, v: &impl Serialize) -> Result<()> {
    serde_json::to_writer(&mut w, v)?;
    w.write_all(b"\n")?;
    Ok(())
}
async fn manifest(store: &dyn ObjectStore, id: &str) -> Result<Manifest> {
    let v = store.get(&path(id, "json")?).await?;
    ensure!(v.meta.size <= 8192, "manifest too large");
    let m: Manifest = serde_json::from_slice(&v.bytes().await?)?;
    ensure!(
        m.id == id
            && m.version == 1
            && m.consistency == "rolling"
            && m.ciphertext_sha256.len() == 64,
        "invalid manifest"
    );
    Ok(m)
}
async fn ids(store: &dyn ObjectStore) -> Result<Vec<String>> {
    let mut it = store.list(Some(&Path::from(PREFIX)));
    let mut out = Vec::new();
    while let Some(f) = it.try_next().await? {
        if let Some(n) = f
            .location
            .as_ref()
            .strip_prefix("snapshots/v1/")
            .and_then(|k| k.strip_suffix(".json"))
            .filter(|k| valid_id(k))
        {
            ensure!(out.len() < 100000, "manifest listing limit exceeded");
            out.push(n.to_owned());
        }
    }
    out.sort_unstable_by(|a, b| b.cmp(a));
    Ok(out)
}
pub async fn list() -> Result<Value> {
    let s = backup_store()?;
    let mut out = Vec::new();
    for id in ids(s.as_ref()).await? {
        out.push(manifest(s.as_ref(), &id).await?)
    }
    Ok(json!({"snapshots":out}))
}
async fn hash_object(s: &dyn ObjectStore, m: &Manifest, mut tmp: Option<&mut File>) -> Result<()> {
    let obj = s.get(&path(&m.id, "age")?).await?;
    ensure!(
        obj.meta.size == m.ciphertext_bytes,
        "ciphertext length mismatch"
    );
    let mut stream = obj.into_stream();
    let mut hash = Sha256::new();
    let mut n = 0u64;
    while let Some(chunk) = stream.try_next().await? {
        n += chunk.len() as u64;
        ensure!(n <= m.ciphertext_bytes, "ciphertext overflow");
        hash.update(&chunk);
        if let Some(f) = tmp.as_mut() {
            f.write_all(&chunk)?;
        }
    }
    ensure!(
        hex::encode(hash.finalize()) == m.ciphertext_sha256 && n == m.ciphertext_bytes,
        "ciphertext digest mismatch"
    );
    Ok(())
}
pub async fn verify(id: &str) -> Result<Value> {
    let s = backup_store()?;
    let m = manifest(s.as_ref(), id).await?;
    hash_object(s.as_ref(), &m, None).await?;
    Ok(json!({"verified":"ciphertext-integrity","manifest":m}))
}
async fn publish(
    s: Arc<dyn ObjectStore>,
    mut tmp: File,
    id: String,
    stats: Stats,
) -> Result<Manifest> {
    tmp.rewind()?;
    let mut reader = tokio::fs::File::from_std(tmp);
    let mut w = BufWriter::new(s.clone(), path(&id, "age")?);
    let mut hash = Sha256::new();
    let mut n = 0u64;
    let mut buf = vec![0u8; 128 * 1024];
    loop {
        let count = reader.read(&mut buf).await?;
        if count == 0 {
            break;
        }
        hash.update(&buf[..count]);
        w.write_all(&buf[..count]).await?;
        n += count as u64;
    }
    w.shutdown().await?;
    let m = Manifest {
        version: 1,
        id,
        consistency: "rolling".into(),
        summary: stats,
        ciphertext_bytes: n,
        ciphertext_sha256: hex::encode(hash.finalize()),
    };
    hash_object(s.as_ref(), &m, None).await?;
    s.put_opts(
        &path(&m.id, "json")?,
        serde_json::to_vec(&m)?.into(),
        PutMode::Create.into(),
    )
    .await?;
    Ok(m)
}
pub async fn snapshot() -> Result<Value> {
    let keep: usize = env::var("STUDEV_SNAPSHOT_KEEP")
        .unwrap_or_else(|_| "30".into())
        .parse()?;
    ensure!((1..=3650).contains(&keep), "retention must be 1..3650");
    let rec: age::x25519::Recipient = setting("STUDEV_AGE_RECIPIENT")?
        .parse()
        .map_err(|_| anyhow::anyhow!("invalid age x25519 public recipient"))?;
    let s = backup_store()?;
    let ep = Endpoint::from_env()?;
    let mut tmp = tempfile::tempfile()?;
    let enc = age::Encryptor::with_recipients(std::iter::once(&rec as &dyn age::Recipient))?;
    let mut w = enc.wrap_output(&mut tmp)?;
    line(
        &mut w,
        &json!({"format":"studev-state","version":1,"consistency":"rolling"}),
    )?;
    let stats = walk_export(&ep, |r, _| line(&mut w, r)).await?;
    line(&mut w, &json!({"end":stats}))?;
    w.finish()?;
    let id = format!(
        "{:020}-{}",
        SystemTime::now().duration_since(UNIX_EPOCH)?.as_millis(),
        uuid::Uuid::new_v4().simple()
    );
    let m = publish(s.clone(), tmp, id, stats).await?;
    let mut pruned = 0;
    for old in ids(s.as_ref()).await?.into_iter().skip(keep) {
        if old >= m.id {
            continue;
        }
        let v = manifest(s.as_ref(), &old).await?;
        hash_object(s.as_ref(), &v, None).await?;
        s.delete(&path(&old, "json")?).await?;
        s.delete(&path(&old, "age")?).await?;
        pruned += 1;
    }
    Ok(json!({"snapshot":m,"pruned":pruned}))
}
fn valid_owner(v: &Value) -> bool {
    v.pointer("/user/role") == Some(&json!("owner"))
        && v["mfaVerified"] == true
        && [
            "mfaRequired",
            "enrollmentRequired",
            "profileRequired",
            "passwordChangeRequired",
        ]
        .iter()
        .all(|k| v[*k] == false)
}
fn validate_archive(
    src: impl Read,
    m: &Stats,
    mut visit: impl FnMut(&str, &[u8]) -> Result<()>,
) -> Result<()> {
    let mut rd = BufReader::new(src);
    let mut buf = Vec::new();
    let mut seen = HashSet::new();
    let mut begin = false;
    let mut end = false;
    let mut count = 0;
    let mut n = 0;
    loop {
        buf.clear();
        if rd
            .by_ref()
            .take(PAGE_LIMIT as u64 + 1)
            .read_until(b'\n', &mut buf)?
            == 0
        {
            break;
        }
        ensure!(
            !end && buf.len() <= PAGE_LIMIT && buf.last() == Some(&b'\n'),
            "invalid archive framing"
        );
        let v: Value = serde_json::from_slice(&buf).context("invalid archive JSON")?;
        if !begin {
            ensure!(
                v == json!({"format":"studev-state","version":1,"consistency":"rolling"}),
                "invalid archive header"
            );
            begin = true;
            continue;
        }
        if let Some(t) = v.get("end") {
            ensure!(
                serde_json::from_value::<Stats>(t.clone())? == *m
                    && m.records == count
                    && m.bytes == n,
                "archive totals mismatch"
            );
            end = true;
            continue;
        }
        let r: Record = serde_json::from_value(v)?;
        let bytes = check_record(&r, &mut seen)?;
        visit(&r.key, &bytes)?;
        count += 1;
        n += bytes.len() as u64;
    }
    ensure!(begin && end, "incomplete archive");
    Ok(())
}
pub async fn require_local_owner() -> Result<()> {
    ensure!(
        env::var_os("CI").is_none() && env::var_os("GITHUB_ACTIONS").is_none(),
        "owner operation is local-only"
    );
    let ep = Endpoint::from_env()?;
    let user = ep
        .get("/api/platform/auth/session", &[], "STUDEV_PLATFORM_TOKEN")
        .await?;
    ensure!(
        valid_owner(&user),
        "requires an MFA-verified fully enrolled owner"
    );
    Ok(())
}
fn read_identity() -> Result<age::x25519::Identity> {
    let p = std::path::PathBuf::from(setting("STUDEV_AGE_IDENTITY_FILE")?);
    ensure!(p.is_absolute(), "identity needs a local absolute path");
    let f = File::open(p).context("local identity unavailable")?;
    let mut text = String::new();
    f.take(4097).read_to_string(&mut text)?;
    let key = age::secrecy::SecretString::from(text);
    use age::secrecy::ExposeSecret;
    ensure!(key.expose_secret().len() <= 4096, "identity file too large");
    let mut keys = key
        .expose_secret()
        .lines()
        .map(str::trim)
        .filter(|s| !s.starts_with('#') && !s.is_empty());
    let value = keys.next().context("empty identity file")?;
    ensure!(
        keys.next().is_none(),
        "expected exactly one local age identity"
    );
    value
        .parse()
        .map_err(|_| anyhow::anyhow!("invalid local age identity"))
}
fn replay(
    file: &mut File,
    id: &age::x25519::Identity,
    m: &Stats,
    visit: impl FnMut(&str, &[u8]) -> Result<()>,
) -> Result<()> {
    file.rewind()?;
    let d = age::Decryptor::new_buffered(BufReader::new(file))?;
    let plaintext = d.decrypt(std::iter::once(id as &dyn age::Identity))?;
    validate_archive(plaintext, m, visit)
}
pub async fn restore(id: &str, check: bool, output: Option<&str>) -> Result<Value> {
    ensure!(
        check != output.is_some(),
        "select exactly one: --check or --into-new <new absolute local fixture file>"
    );
    require_local_owner().await?;
    let dest = output.map(std::path::Path::new);
    if let Some(p) = dest {
        ensure!(
            p.is_absolute() && p.file_name().is_some() && !p.exists(),
            "local destination must be a new absolute file"
        );
    }
    let s = backup_store()?;
    let m = manifest(s.as_ref(), id).await?;
    let mut tmp = tempfile::tempfile()?;
    hash_object(s.as_ref(), &m, Some(&mut tmp)).await?;
    let identity = read_identity()?;
    replay(&mut tmp, &identity, &m.summary, |_, v| {
        let _: Value = serde_json::from_slice(v).context("record is not platform JSON")?;
        Ok(())
    })?;
    if let Some(p) = dest {
        let mut out = tempfile::NamedTempFile::new_in(p.parent().context("invalid destination")?)?;
        line(
            &mut out,
            &json!({"format":"studev-local-blob","version":1,"records":m.summary.records}),
        )?;
        replay(&mut tmp, &identity, &m.summary, |k, b| {
            line(
                &mut out,
                &json!({"key":k,"json":serde_json::from_slice::<Value>(b)?}),
            )
        })?;
        out.as_file_mut().sync_all()?;
        out.persist_noclobber(p)
            .map_err(|_| anyhow::anyhow!("destination already exists or cannot be committed"))?;
    }
    Ok(
        json!({"verified":"owner-local-decryption","result":if check{"check-only"}else{"local-development-blob"},"remoteWrites":0,"summary":m.summary,"consistency":m.consistency}),
    )
}
