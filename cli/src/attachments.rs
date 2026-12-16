//! Signed URLs and upload receipts stay on this device. Blob requests never carry a platform session.
use crate::{
    PRODUCT, http,
    platform::Endpoint,
    schema::{checked, object},
};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use md5::{Digest, Md5};
use serde_json::{Value, json};
use std::io::Read;
use url::Url;

pub const MAX_FILE: usize = 32 * 1024 * 1024;

pub fn encode_file(path: &str, limit: usize) -> Result<String> {
    let file = std::fs::File::open(path)?;
    let mut data = vec![];
    file.take(limit as u64 + 1).read_to_end(&mut data)?;
    ensure!(
        data.len() <= limit,
        "请选择不超过 {} MiB 的文件",
        limit / 1024 / 1024
    );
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
    let bytes = fetch(transfer(info, false)?, MAX_FILE).await?;
    Ok(encoded(info, &bytes))
}
async fn fetch(request: reqwest::RequestBuilder, limit: usize) -> Result<Vec<u8>> {
    let reply = request
        .send()
        .await
        .map_err(|_| anyhow::anyhow!("download failed"))?;
    ensure!(
        reply.status().is_success(),
        "download failed (HTTP {})",
        reply.status().as_u16()
    );
    http::read_bytes(reply, limit).await
}
fn encoded(info: &Value, raw: &[u8]) -> Value {
    json!({"fileName":info["fileName"],"size":raw.len(),"base64":STANDARD.encode(raw)})
}

pub fn schema(name: &str) -> Option<Value> {
    let submission = json!({"type":"string","format":"uuid"});
    match name {
        "collection_files" => Some(object(
            json!({
                "submissionIds":{"type":"array","maxItems":1000,"items":submission},
                "answerFieldIds":{"type":"array","maxItems":30,"items":{"type":"string"}}
            }),
            &["submissionIds"],
        )),
        "collection_download" => {
            let entry = object(
                json!({
                    "id":{"type":"string","minLength":1,"maxLength":128},
                    "submissionId":submission,
                    "revision":{"type":"integer","minimum":1}
                }),
                &["id", "submissionId", "revision"],
            );
            Some(object(
                json!({"attachments":{"type":"array","minItems":1,"maxItems":10000,"items":entry}}),
                &["attachments"],
            ))
        }
        _ => None,
    }
}

pub fn validate_selection(name: &str, payload: &Value) -> Result<()> {
    checked(payload, &schema(name).context("unknown selection")?, "data")?;
    ensure!(
        serde_json::to_vec(payload)?.len() <= 2 * 1024 * 1024,
        "请缩小所选附件范围"
    );
    let check_id = |id: &str| -> Result<()> {
        ensure!(
            uuid::Uuid::parse_str(id).is_ok_and(|v| v.to_string() == id),
            "请使用提交记录中的 submissionId"
        );
        Ok(())
    };
    if let Some(ids) = payload["submissionIds"].as_array() {
        for id in ids {
            check_id(id.as_str().unwrap())?;
        }
    }
    if let Some(files) = payload["attachments"].as_array() {
        let mut submissions = std::collections::HashSet::new();
        let mut seen = std::collections::HashSet::new();
        for entry in files {
            let id = entry["id"].as_str().unwrap();
            let submission = entry["submissionId"].as_str().unwrap();
            check_id(submission)?;
            ensure!(
                !id.is_empty() && id.encode_utf16().count() <= 128,
                "请使用附件清单中的 id"
            );
            ensure!(seen.insert((submission, id)), "选择了重复附件");
            submissions.insert(submission);
        }
        ensure!(submissions.len() <= 1000, "每批最多选择 1000 条提交");
    }
    Ok(())
}

// Bind all signed transfers to the caller's exact selection before fetching the
// first byte. Only the file contents and their public manifest fields leave here.
pub async fn batch(selection: &Value, response: &Value) -> Result<Value> {
    download_selected(selection, response, fetch).await
}

async fn download_selected(
    selection: &Value,
    response: &Value,
    read: impl AsyncFn(reqwest::RequestBuilder, usize) -> Result<Vec<u8>>,
) -> Result<Value> {
    let entries = selection["attachments"]
        .as_array()
        .context("missing attachments")?;
    let files = response["files"].as_array().context("missing files")?;
    ensure!(
        entries.len() == files.len()
            && entries
                .iter()
                .zip(files)
                .all(|(want, file)| ["submissionId", "id", "revision"]
                    .iter()
                    .all(|key| want[key] == file[key])),
        "附件清单已变化，请重新获取清单"
    );
    let mut remaining = MAX_FILE;
    let mut result = Vec::with_capacity(files.len());
    for (entry, file) in entries.iter().zip(files) {
        let info = &file["download"];
        let bytes = read(transfer(info, false)?, remaining)
            .await
            .context("无法下载整批附件，请检查权限并将每批控制在 32 MiB 以内")?;
        remaining = remaining
            .checked_sub(bytes.len())
            .context("每批附件最多 32 MiB")?;
        let mut out = encoded(info, &bytes);
        for key in ["id", "submissionId", "revision"] {
            out[key] = entry[key].clone();
        }
        out["archiveName"] = file["archiveName"].clone();
        result.push(out);
    }
    Ok(json!({"files":result}))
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
    #[tokio::test]
    async fn batch_uses_only_the_requested_files_with_one_size_budget() {
        let id = "e2992de0-4fea-49f4-9177-210036e5d9c6";
        let files =
            ["first", "second"].map(|file| json!({"id":file,"submissionId":id,"revision":2}));
        let selection = json!({"attachments":files});
        let mut signed = json!({"files":files});
        for (i, info) in signed["files"]
            .as_array_mut()
            .unwrap()
            .iter_mut()
            .enumerate()
        {
            info["download"] = json!({"url":format!("{}/part-{i}?sig=local",PRODUCT.attachment_origins[0]),"headers":{"If-Match":format!("etag-{i}")},"fileName":"报告.txt"});
            info["archiveName"] = json!(format!("报告-{i}.txt"));
        }
        let contents = download_selected(&selection, &signed, async |req, remaining| {
            let req = req.build()?;
            let index = (MAX_FILE - remaining) / 5;
            assert_eq!(req.url().path(), format!("/part-{index}"));
            assert_eq!(req.headers()["If-Match"], format!("etag-{index}"));
            assert!(!req.headers().contains_key("authorization"));
            Ok(b"hello".to_vec())
        })
        .await
        .unwrap();
        assert_eq!(contents["files"].as_array().unwrap().len(), 2);
        assert_eq!(
            contents["files"][1],
            json!({"id":"second","submissionId":id,"revision":2,"archiveName":"报告-1.txt","fileName":"报告.txt","base64":"aGVsbG8=","size":5})
        );
        assert!(!contents.to_string().contains("sig=local"));
    }
    #[tokio::test]
    async fn manifest_cannot_grant_download_or_change_revision() {
        let submit = "e2992de0-4fea-49f4-9177-210036e5d9c6";
        let item = json!({"submissionId":submit,"id":"first","revision":2});
        let selected = json!({"attachments":[item]});
        let manifest = json!({"submissionIds":[submit]});
        assert!(validate_selection("collection_files", &manifest).is_ok());
        assert!(validate_selection("collection_download", &selected).is_ok());
        assert!(validate_selection("collection_files", &selected).is_err());
        for invalid in [
            manifest,
            json!({"attachments":[]}),
            json!({"attachments":[item,item]}),
            json!({"attachments":[{"submissionId":submit,"id":"first","revision":0}]}),
        ] {
            assert!(validate_selection("collection_download", &invalid).is_err());
        }
        let mut reply = json!({"files":[item]});
        reply["files"][0]["revision"] = 3.into();
        assert!(
            batch(&selected, &reply)
                .await
                .unwrap_err()
                .to_string()
                .contains("清单已变化")
        );
    }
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
