//! One platform session per origin. Public reads never consult the credential store.
use crate::http;
use anyhow::{Context, Result, bail, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use reqwest::{Method, StatusCode};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::{
    env,
    fs::{self, File},
};
use url::Url;

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Ticket {
    access_token: String,
    refresh_token: String,
    device_session_id: String,
    device_id: String,
}

impl Ticket {
    fn issued(mut value: Value, device: &str) -> Result<Self> {
        value["deviceId"] = device.into();
        let result: Self = serde_json::from_value(value).context("invalid device credentials")?;
        ensure!(
            !result.access_token.is_empty()
                && !result.refresh_token.is_empty()
                && !result.device_session_id.is_empty(),
            "incomplete device credentials"
        );
        Ok(result)
    }
}

// Serialize rotation across both CLI processes and long-lived MCP sessions.
// Only the OS vault holds credentials. The file used for the lock is empty.
struct Vault {
    _lock: File,
    entry: keyring::Entry,
}
impl Vault {
    async fn open(base: &Url) -> Result<Self> {
        let origin = base.origin().ascii_serialization();
        tokio::task::spawn_blocking(move || -> Result<Self> {
            let dir = env::home_dir().context("no user home")?.join(".studev");
            fs::create_dir_all(&dir)?;
            let lock = File::options()
                .read(true)
                .write(true)
                .create(true)
                .truncate(false)
                .open(dir.join("session.lock"))?;
            lock.lock()?;
            Ok(Self {
                _lock: lock,
                entry: keyring::Entry::new("cn.studev.cli", &origin)?,
            })
        })
        .await?
    }
    fn read(&self) -> Result<Option<Ticket>> {
        match self.entry.get_password() {
            Ok(raw) => Ok(Some(
                serde_json::from_str(&raw).context("invalid StuDev session, sign in again")?,
            )),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(_) => bail!("cannot read system credential store"),
        }
    }
    fn required(&self) -> Result<Ticket> {
        self.read()?.context("请先运行 studev account login")
    }
    fn save(&self, t: &Ticket) -> Result<()> {
        self.entry
            .set_password(&serde_json::to_string(t)?)
            .map_err(|_| anyhow::anyhow!("cannot save to system credential store"))
    }
    fn clear(&self) -> Result<()> {
        match self.entry.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(_) => bail!("cannot remove the saved session"),
        }
    }
}

struct Reply {
    status: StatusCode,
    value: Value,
}
impl Reply {
    fn code(&self) -> &str {
        self.value
            .pointer("/error/code")
            .and_then(Value::as_str)
            .filter(|v| {
                v.len() <= 64
                    && v.bytes()
                        .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit() || c == b'_')
            })
            .unwrap_or("PLATFORM_ERROR")
    }
    fn expired(&self) -> bool {
        self.status == StatusCode::UNAUTHORIZED
            && matches!(self.code(), "AUTH_REQUIRED" | "TOKEN_INVALID")
    }
    fn result(self) -> Result<Value> {
        ensure!(
            self.status.is_success(),
            "{} (HTTP {})",
            self.code(),
            self.status.as_u16()
        );
        Ok(self.value)
    }
}

#[derive(Clone, Copy, PartialEq)]
pub enum Audience {
    Public,
    Visitor,
    Signed,
}
pub struct Endpoint {
    base: Url,
    client: reqwest::Client,
}
impl Endpoint {
    pub fn new() -> Result<Self> {
        let base = if env::var_os("STUDEV_PLATFORM_URL").is_some() {
            http::origin(&http::setting("STUDEV_PLATFORM_URL")?)?
        } else {
            http::origin(&crate::PRODUCT.origin)?
        };
        Ok(Self {
            base,
            client: http::client()?,
        })
    }
    async fn request(
        &self,
        url: &Url,
        verb: &str,
        payload: Option<&Value>,
        token: Option<&str>,
    ) -> Result<Reply> {
        let mut request = self
            .client
            .request(Method::from_bytes(verb.as_bytes())?, url.clone());
        let ai = url.path() == "/api/platform/ai";
        let avatar =
            url.path().starts_with("/api/platform/members/") && url.path().ends_with("/avatar");
        if ai {
            request = request.header("Accept", "text/event-stream");
        }
        if let Some(v) = payload {
            request = request.json(v);
        }
        if let Some(t) = token {
            request = request.bearer_auth(t);
        }
        let resp = request
            .send()
            .await
            .map_err(|_| anyhow::anyhow!("platform unavailable"))?;
        let status = resp.status();
        let mime = resp
            .headers()
            .get("content-type")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.split(';').next())
            .unwrap_or_default()
            .trim()
            .to_ascii_lowercase();
        let bytes = http::read_bytes(
            resp,
            if !status.is_success() {
                65536
            } else if ai || avatar {
                2 * 1024 * 1024
            } else {
                32 * 1024 * 1024
            },
        )
        .await?;
        let value = if ai && status.is_success() {
            ensure!(
                mime == "text/event-stream",
                "StuDev AI 响应格式错误，可能已消耗额度。"
            );
            crate::ai::answer(&bytes)?
        } else if avatar && status.is_success() {
            ensure!(
                !bytes.is_empty()
                    && matches!(
                        mime.as_str(),
                        "image/jpeg" | "image/png" | "image/gif" | "image/webp"
                    ),
                "invalid avatar"
            );
            json!({"type":mime,"size":bytes.len(),"base64":STANDARD.encode(&bytes)})
        } else if mime == "text/csv" && status.is_success() {
            json!({"csv":String::from_utf8(bytes)?})
        } else {
            serde_json::from_slice(&bytes)
                .map_err(|_| anyhow::anyhow!("invalid platform reply (HTTP {})", status.as_u16()))?
        };
        Ok(Reply { status, value })
    }
    pub async fn login(&self, mut body: Value, prompt: bool) -> Result<Value> {
        ensure!(
            env::var_os("STUDEV_PLATFORM_TOKEN").is_none(),
            "remove STUDEV_PLATFORM_TOKEN before signing in"
        );
        let vault = Vault::open(&self.base).await?;
        let previous = vault.read()?;
        let device = previous
            .as_ref()
            .map(|s| s.device_id.clone())
            .unwrap_or_else(|| uuid::Uuid::new_v4().simple().to_string());
        let url = self.base.join("/api/platform/auth/login")?;
        body["deviceId"] = json!(device);
        body["deviceName"] = json!("StuDev CLI");
        let mut reply = self.request(&url, "POST", Some(&body), None).await?;
        if prompt && !reply.status.is_success() && reply.code() == "MFA_REQUIRED" {
            body["totp"] = rpassword::prompt_password("动态验证码或恢复码 ")
                .context("no terminal")?
                .into();
            reply = self.request(&url, "POST", Some(&body), None).await?;
        }
        let response = reply.result()?;
        let ticket = Ticket::issued(response.clone(), &device)?;
        if let Err(err) = vault.save(&ticket) {
            let _ = self
                .request(
                    &self.base.join("/api/platform/auth/logout")?,
                    "POST",
                    None,
                    Some(&ticket.access_token),
                )
                .await;
            return Err(err);
        }
        Ok(summary(&response))
    }
    async fn renew(&self, expired: &Ticket) -> Result<Ticket> {
        let vault = Vault::open(&self.base).await?;
        let current = vault.required()?;
        ensure!(
            current.device_session_id == expired.device_session_id,
            "账号已切换，请重试"
        );
        if current.refresh_token != expired.refresh_token {
            return Ok(current);
        }
        let reply=self.request(&self.base.join("/api/platform/auth/refresh")?,"POST",
            Some(&json!({"deviceId":current.device_id,"refreshToken":current.refresh_token,"foreground":true})),None).await?;
        if reply.status == StatusCode::UNAUTHORIZED
            && matches!(
                reply.code(),
                "TOKEN_INVALID" | "REFRESH_INVALID" | "AUTH_REQUIRED"
            )
        {
            vault.clear()?;
        }
        let next = Ticket::issued(reply.result()?, &current.device_id)?;
        ensure!(
            next.device_session_id == current.device_session_id,
            "session changed"
        );
        vault.save(&next)?;
        Ok(next)
    }
    pub async fn call(
        &self,
        verb: &str,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
        signed: bool,
    ) -> Result<Value> {
        self.send(
            verb,
            path,
            query,
            body,
            if signed {
                Audience::Signed
            } else {
                Audience::Public
            },
        )
        .await
    }
    pub async fn send(
        &self,
        verb: &str,
        path: &str,
        query: &[(&str, &str)],
        body: Option<&Value>,
        mode: Audience,
    ) -> Result<Value> {
        let mut url = self.base.join(&format!("/api/platform/{path}"))?;
        if !query.is_empty() {
            url.query_pairs_mut().extend_pairs(query);
        }
        if mode == Audience::Public {
            return self.request(&url, verb, body, None).await?.result();
        }
        if env::var_os("STUDEV_PLATFORM_TOKEN").is_some() {
            return self
                .request(
                    &url,
                    verb,
                    body,
                    Some(&http::setting("STUDEV_PLATFORM_TOKEN")?),
                )
                .await?
                .result();
        }
        let saved = Vault::open(&self.base).await?.read()?;
        if saved.is_none() && mode == Audience::Visitor {
            return self.request(&url, verb, body, None).await?.result();
        }
        let mut ticket = saved.context("请先运行 studev account login")?;
        let mut reply = self
            .request(&url, verb, body, Some(&ticket.access_token))
            .await?;
        if reply.expired() {
            ticket = self.renew(&ticket).await?;
            reply = self
                .request(&url, verb, body, Some(&ticket.access_token))
                .await?;
        }
        let value = reply.result()?;
        if matches!(path, "auth/logout" | "auth/password" | "auth/totp/disable")
            || path == format!("auth/devices/{}/revoke", ticket.device_session_id)
        {
            let vault = Vault::open(&self.base).await?;
            if vault
                .read()?
                .is_some_and(|s| s.device_session_id == ticket.device_session_id)
            {
                vault.clear()?;
            }
        }
        Ok(value)
    }
}

pub fn summary(reply: &Value) -> Value {
    let mut result = json!({});
    for k in [
        "user",
        "mfaVerified",
        "mfaRequired",
        "enrollmentRequired",
        "profileRequired",
        "passwordChangeRequired",
    ] {
        if let Some(v) = reply.get(k) {
            result[k] = v.clone();
        }
    }
    result
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn refresh_is_limited_to_expired_access() {
        for code in [
            "MFA_REQUIRED",
            "PASSWORD_INVALID",
            "REVISION_CONFLICT",
            "AUTH_REQUIRED",
            "TOKEN_INVALID",
        ] {
            let r = Reply {
                status: StatusCode::UNAUTHORIZED,
                value: json!({"error":{"code":code}}),
            };
            assert_eq!(
                r.expired(),
                matches!(code, "AUTH_REQUIRED" | "TOKEN_INVALID")
            );
        }
    }
    #[test]
    fn credentials_do_not_leave_session() {
        assert_eq!(
            summary(
                &json!({"user":{"id":"mine"},"csrfToken":"s","accessToken":"a","refreshToken":"r","other":"x"})
            ),
            json!({"user":{"id":"mine"}})
        );
    }
}
