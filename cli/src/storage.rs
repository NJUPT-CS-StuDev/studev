use crate::platform::setting;
use anyhow::{Result, ensure};
use object_store::{ObjectStore, aws::AmazonS3Builder, local::LocalFileSystem};
use std::{env, sync::Arc};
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
    let endpoint = crate::transfers::r2_origin(&setting("STUDEV_R2_ENDPOINT")?)?;
    ensure!(endpoint.scheme() == "https", "R2 requires HTTPS");
    let s = AmazonS3Builder::new()
        .with_endpoint(endpoint.as_str().trim_end_matches('/'))
        .with_region("auto")
        .with_bucket_name(setting("STUDEV_R2_BUCKET")?)
        .with_access_key_id(setting("STUDEV_R2_ACCESS_KEY_ID")?)
        .with_secret_access_key(setting("STUDEV_R2_SECRET_ACCESS_KEY")?)
        .with_virtual_hosted_style_request(false)
        .build()?;
    Ok(Arc::new(s))
}
