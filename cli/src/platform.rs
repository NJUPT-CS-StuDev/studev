use anyhow::{Context, Result, bail, ensure};
use futures_util::StreamExt;
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::Value;
use std::collections::HashSet;
use std::{env, time::Duration};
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

pub fn setting(key: &str) -> Result<String> {
    let s = env::var(key).with_context(|| format!("missing setting {key}"))?;
    ensure!(!s.is_empty(), "empty setting {key}");
    Ok(s)
}

pub fn origin(s: &str) -> Result<Url> {
    let u = Url::parse(s).map_err(|_| anyhow::anyhow!("invalid service origin"))?;
    let loopback = match u.host() {
        Some(url::Host::Ipv4(ip)) => ip.is_loopback(),
        Some(url::Host::Ipv6(ip)) => ip.is_loopback(),
        _ => false,
    };
    ensure!(
        (u.scheme() == "https" || u.scheme() == "http" && loopback)
            && u.host().is_some()
            && u.username().is_empty()
            && u.password().is_none()
            && u.query().is_none()
            && u.fragment().is_none()
            && u.path() == "/",
        "expected HTTPS origin or HTTP on a numeric loopback address"
    );
    Ok(u)
}
impl Endpoint {
    pub fn from_env() -> Result<Self> {
        Ok(Self {
            origin: origin(&setting("STUDEV_PLATFORM_URL")?)?,
            client: reqwest::Client::builder()
                .no_proxy()
                .redirect(reqwest::redirect::Policy::none())
                .connect_timeout(Duration::from_secs(10))
                .timeout(Duration::from_secs(120))
                .build()?,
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
            let value = self.get(path, &query, "STUDEV_STATE_EXPORT_TOKEN").await?;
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

    pub async fn get(&self, path: &str, query: &[(&str, &str)], token_env: &str) -> Result<Value> {
        ensure!(
            path.starts_with("/api/platform/")
                && !path.contains("..")
                && path
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"/-_".contains(&b)),
            "invalid API path"
        );
        let mut url = self.origin.clone();
        url.set_path(path);
        let resp = self
            .client
            .get(url)
            .query(query)
            .bearer_auth(setting(token_env)?)
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("platform request failed"))?;
        if !resp.status().is_success() {
            bail!("platform returned HTTP {}", resp.status().as_u16())
        }
        ensure!(
            resp.content_length().unwrap_or(0) <= PAGE_LIMIT as u64,
            "platform response too large"
        );
        let mut raw = Vec::new();
        let mut stream = resp.bytes_stream();
        while let Some(c) = stream.next().await {
            let c = c.map_err(|_| anyhow::anyhow!("platform response truncated"))?;
            ensure!(
                c.len() <= PAGE_LIMIT - raw.len(),
                "platform response too large"
            );
            raw.extend_from_slice(&c);
        }
        serde_json::from_slice(&raw).map_err(|_| anyhow::anyhow!("invalid platform JSON response"))
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn origins() {
        for s in [
            "http://studev.cn",
            "https://a@studev.cn",
            "https://studev.cn/path",
            "https://a/?x=1",
            "file:///tmp",
            "http://0.0.0.0",
        ] {
            assert!(origin(s).is_err(), "{s}")
        }
        for s in [
            "http://127.0.0.1:19998",
            "https://studev.cn",
            "http://[::1]:3456",
        ] {
            assert!(origin(s).is_ok(), "{s}")
        }
    }
}
