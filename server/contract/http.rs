use anyhow::{Context, Result, bail, ensure};
use futures_util::StreamExt;
use serde::de::DeserializeOwned;
use std::env;
use std::time::Duration;
use url::Url;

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
    let raw = read_bytes(resp, limit).await?;
    serde_json::from_slice(&raw).map_err(|_| anyhow::anyhow!("invalid JSON response"))
}

pub async fn read_bytes(resp: reqwest::Response, limit: usize) -> Result<Vec<u8>> {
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
    Ok(raw)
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
