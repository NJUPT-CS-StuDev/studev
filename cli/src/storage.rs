use crate::platform::setting;
use anyhow::{Result, anyhow, ensure};
use object_store::{ObjectStore, aws::AmazonS3Builder, local::LocalFileSystem};
use serde::Deserialize;
use std::collections::BTreeMap;
use std::{env, sync::Arc};
#[derive(Deserialize)]
struct Product {
    storage: Storage,
}
#[derive(Deserialize)]
pub struct Storage {
    pub store: String,
    pub stores: BTreeMap<String, StoreDef>,
}
#[derive(Deserialize)]
pub struct StoreDef {
    pub endpoint: String,
    pub bucket: String,
    pub region: String,
}

pub fn storage() -> Result<Storage> {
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

impl StoreDef {
    pub fn active(config: &Storage) -> Result<&StoreDef> {
        config
            .stores
            .get(&config.store)
            .ok_or_else(|| anyhow!("unknown active storage"))
    }

    pub fn r2() -> Result<Self> {
        let endpoint = setting("STUDEV_R2_ENDPOINT")?;
        r2_origin(&endpoint)?;
        Ok(Self {
            endpoint,
            bucket: setting("STUDEV_R2_BUCKET")?,
            region: "auto".into(),
        })
    }

    pub fn builder(&self, prefix: &str) -> Result<AmazonS3Builder> {
        let url = reqwest::Url::parse(&self.endpoint)?;
        ensure!(
            url.scheme() == "https"
                && url.host_str().is_some()
                && url.path() == "/"
                && url.query().is_none()
                && url.fragment().is_none()
                && url.username().is_empty()
                && url.password().is_none(),
            "invalid storage origin"
        );
        Ok(AmazonS3Builder::new()
            .with_endpoint(self.endpoint.trim_end_matches('/'))
            .with_region(&self.region)
            .with_bucket_name(&self.bucket)
            .with_access_key_id(setting(&format!("{prefix}_ACCESS_KEY_ID"))?)
            .with_secret_access_key(setting(&format!("{prefix}_SECRET_ACCESS_KEY"))?)
            .with_virtual_hosted_style_request(false))
    }
}

/// Credentials are explicit: no ambient AWS metadata, no writes outside the selected backend.
pub fn backup_store() -> Result<Arc<dyn ObjectStore>> {
    if let Ok(dir) = env::var("STUDEV_DEV_BACKUP_DIR") {
        ensure!(
            !dir.is_empty() && std::path::Path::new(&dir).is_absolute(),
            "local fixture store needs an absolute directory"
        );
        ensure!(
            env::var_os("CI").is_none() && env::var_os("STUDEV_R2_ENDPOINT").is_none(),
            "local fixture backend conflicts with CI or R2 settings"
        );
        return Ok(Arc::new(LocalFileSystem::new_with_prefix(dir)?));
    }
    Ok(Arc::new(StoreDef::r2()?.builder("STUDEV_R2")?.build()?))
}
