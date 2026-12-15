use anyhow::{Result, bail, ensure};
use futures_util::StreamExt;
use serde::de::DeserializeOwned;
use std::time::Duration;

pub fn client() -> Result<reqwest::Client> {
    Ok(reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(120))
        .build()?)
}

pub async fn read_json<T: DeserializeOwned>(resp: reqwest::Response, limit: usize) -> Result<T> {
    if !resp.status().is_success() {
        bail!("service returned HTTP {}", resp.status().as_u16())
    }
    ensure!(
        resp.content_length().unwrap_or(0) <= limit as u64,
        "response too large"
    );
    let mut raw = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(c) = stream.next().await {
        let c = c.map_err(|_| anyhow::anyhow!("response truncated"))?;
        ensure!(c.len() <= limit - raw.len(), "response too large");
        raw.extend_from_slice(&c);
    }
    serde_json::from_slice(&raw).map_err(|_| anyhow::anyhow!("invalid JSON response"))
}
