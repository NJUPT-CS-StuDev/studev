//! Signed URLs and upload receipts stay on this device. Blob requests never carry a platform session.
use crate::{PRODUCT, http, platform::Endpoint};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use md5::{Digest, Md5};
use serde_json::{Value, json};
use std::io::Read;
use url::Url;

const MAX_FILE: usize = 32 * 1024 * 1024;

pub fn encode_file(path: &str) -> Result<String> {
    let file = std::fs::File::open(path)?;
    let mut data = vec![];
    file.take(MAX_FILE as u64 + 1).read_to_end(&mut data)?;
    ensure!(data.len() <= MAX_FILE, "file too large");
    Ok(STANDARD.encode(data))
}

fn transfer(info: &Value, upload: bool) -> Result<reqwest::RequestBuilder> {
    let url = Url::parse(info["url"].as_str().context("missing transfer address")?)
        .context("invalid transfer address")?;
    ensure!(
        url.scheme() == "https"
            && url.username().is_empty()
            && url.password().is_none()
            && url.fragment().is_none()
            && PRODUCT
                .attachment_origins
                .contains(&url.origin().ascii_serialization()),
        "unexpected attachment origin"
    );
    let client = http::client()?;
    let (mut req, headers) = if upload {
        (client.put(url), &["Content-Type", "Content-MD5"][..])
    } else {
        (client.get(url), &["If-Match"][..])
    };
    for &h in headers {
        req = req.header(
            h,
            info["headers"][h]
                .as_str()
                .context("missing transfer condition")?,
        );
    }
    Ok(req)
}

pub async fn download(info: &Value) -> Result<Value> {
    let reply = transfer(info, false)?
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("download failed"))?;
    ensure!(
        reply.status().is_success(),
        "download failed (HTTP {})",
        reply.status().as_u16()
    );
    let raw = http::read_bytes(reply, MAX_FILE).await?;
    Ok(json!({"fileName":info["fileName"],"size":raw.len(),"base64":STANDARD.encode(raw)}))
}

fn attachments(payload: &mut Value) -> Result<Vec<Vec<u8>>> {
    let mut bodies = vec![];
    let mut bytes = 0;
    if let Some(files) = payload.get_mut("files") {
        for file in files.as_array_mut().context("expected files array")? {
            let data = file
                .as_object_mut()
                .and_then(|v| v.remove("base64"))
                .context("expected base64 in file")?;
            let data = STANDARD.decode(data.as_str().context("invalid file")?)?;
            bytes += data.len();
            ensure!(bytes <= MAX_FILE, "attachments too large");
            file["size"] = data.len().into();
            file["md5"] = STANDARD.encode(Md5::digest(&data)).into();
            if file.get("type").is_none() {
                file["type"] = "application/octet-stream".into();
            }
            bodies.push(data);
        }
    }
    Ok(bodies)
}

pub async fn submit(endpoint: &Endpoint, path: &str, mut data: Value) -> Result<Value> {
    let bodies = attachments(&mut data)?;
    let attempt = match data.get("attemptId") {
        Some(id) => uuid::Uuid::parse_str(id.as_str().context("invalid attempt id")?)?,
        None => uuid::Uuid::new_v4(),
    }
    .to_string();
    data["attemptId"] = json!(attempt);
    let receipt = endpoint
        .call("POST", path, &[], Some(&data), true)
        .await
        .map_err(|e| anyhow::anyhow!("{e} (attemptId {attempt})"))?;
    let uploads = receipt["uploads"]
        .as_array()
        .context("invalid upload reply")?;
    if uploads.is_empty() {
        return Ok(json!({"submission":receipt["submission"],"attemptId":attempt}));
    }
    ensure!(uploads.len() == bodies.len(), "unexpected upload count");
    let id = uuid::Uuid::parse_str(receipt["receiptId"].as_str().context("missing receipt")?)?;
    let token = receipt["receiptToken"]
        .as_str()
        .context("missing receipt token")?;
    let proof = json!({"receiptToken":token});
    // Retry the same attempt on a lost reply. Cancelling a potentially committed attempt would be incorrect.
    for (info, bytes) in uploads.iter().zip(bodies) {
        let request = transfer(info, true)?;
        let reply = request.body(bytes).send().await;
        ensure!(
            reply.is_ok_and(|r| r.status().is_success()),
            "附件上传失败。请使用同一 attemptId {attempt} 重试"
        );
    }
    let result = endpoint
        .call(
            "POST",
            &format!("collections/submissions/{id}/complete"),
            &[],
            Some(&proof),
            true,
        )
        .await
        .map_err(|e| anyhow::anyhow!("{e} (attemptId {attempt})"))?;
    Ok(json!({"submission":result["submission"],"attemptId":attempt}))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn restricts_addresses_and_does_not_send_content_to_the_platform() {
        let mut data =
            json!({"files":[{"name":"hello.txt","fieldId":"report","base64":"aGVsbG8="}]});
        assert_eq!(attachments(&mut data).unwrap(), vec![b"hello"]);
        assert_eq!(data["files"][0]["md5"], "XUFAKrxLKna5cZ2REBfFkg==");
        assert!(data["files"][0].get("base64").is_none());
        let mut info = json!({"url":"https://other.invalid","headers":{"If-Match":"abc"}});
        assert!(transfer(&info, false).is_err());
        info["url"] = PRODUCT.attachment_origins[0].clone().into();
        let req = transfer(&info, false).unwrap().build().unwrap();
        assert!(!req.headers().contains_key("authorization"));
    }
}
