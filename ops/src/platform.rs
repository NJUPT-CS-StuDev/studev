pub use crate::http::setting;
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use std::collections::HashSet;
use url::Url;

pub const PAGE_LIMIT: usize = 6 * 1024 * 1024;
#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Page<Row> {
    version: u8,
    records: Vec<Row>,
    next_cursor: Option<String>,
}

pub struct Endpoint {
    origin: Url,
    client: reqwest::Client,
}

impl Endpoint {
    pub fn from_env() -> Result<Self> {
        Ok(Self {
            origin: crate::http::origin(&setting("STUDEV_PLATFORM_URL")?)?,
            client: crate::http::client()?,
        })
    }
    /// Both state reads use bounded pages and opaque, purpose-bound cursors.
    pub async fn export<Row: DeserializeOwned>(
        &self,
        path: &str,
        mut visit: impl FnMut(Row) -> Result<()>,
    ) -> Result<u64> {
        let mut cursors = HashSet::new();
        let mut cursor: Option<String> = None;
        for page in 1..=100_000 {
            let query = cursor
                .as_deref()
                .map(|value| vec![("cursor", value)])
                .unwrap_or_default();
            let value = self.get(path, &query).await?;
            ensure!(value.get("nextCursor").is_some(), "missing terminal cursor");
            let output: Page<Row> = serde_json::from_value(value).context("invalid export page")?;
            ensure!(output.version == 1, "unsupported export format");
            for row in output.records {
                visit(row)?;
            }
            let Some(next) = output.next_cursor else {
                return Ok(page);
            };
            ensure!(
                !next.is_empty() && next.len() <= 4096 && cursors.insert(next.clone()),
                "cyclic or invalid export cursor"
            );
            cursor = Some(next);
        }
        bail!("pagination limit exceeded")
    }

    async fn get(&self, path: &str, query: &[(&str, &str)]) -> Result<Value> {
        ensure!(
            matches!(
                path,
                "/api/platform/state/export" | "/api/platform/state/attachments"
            ),
            "invalid export path"
        );
        let mut url = self.origin.clone();
        url.set_path(path);
        let resp = self
            .client
            .get(url)
            .query(query)
            .bearer_auth(setting("STUDEV_STATE_EXPORT_TOKEN")?)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("platform request failed"))?;
        crate::http::read_json(resp, PAGE_LIMIT).await
    }
}
