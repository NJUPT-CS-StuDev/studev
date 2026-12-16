//! One paid-in-quota turn. No history, tools or second inference request on a partial answer.
use crate::platform::{Audience, Endpoint};
use anyhow::{Context, Result, bail, ensure};
use serde_json::{Value, json};
use std::io::{IsTerminal, Read};

pub const MAX_QUESTION: usize = 40_000;
const MAX_REQUEST: usize = 131_072;

pub fn read_question() -> Result<String> {
    let mut question = String::new();
    let stdin = std::io::stdin();
    if stdin.is_terminal() {
        eprint!("问题 ");
        stdin.read_line(&mut question)?;
    } else {
        stdin
            .take(MAX_REQUEST as u64 + 1)
            .read_to_string(&mut question)
            .context("请从标准输入提供 UTF-8 文本")?;
    }
    ensure!(question.len() <= MAX_REQUEST, "请缩短问题");
    Ok(question)
}

fn request(question: &str) -> Result<Value> {
    let question = question.trim_start_matches('\u{feff}').trim();
    ensure!(!question.is_empty(), "请输入问题");
    ensure!(
        question.encode_utf16().count() <= MAX_QUESTION,
        "请将问题缩短到 {MAX_QUESTION} 个字符以内"
    );
    let body = json!({
        "messages":[{"role":"user","content":question}],
        "situation":{"campus":crate::PRODUCT.campus,"week":null,"class":null,"memory":null},
        "last":true,"toolNames":[]
    });
    ensure!(
        serde_json::to_vec(&body)?.len() <= MAX_REQUEST,
        "编码后请求过大，请缩短问题"
    );
    Ok(body)
}

pub async fn ask(question: &str) -> Result<Value> {
    let body = request(question)?;
    Endpoint::new()?
        .send("POST", "ai", &[], Some(&body), Audience::Signed)
        .await
}

// The platform emits a complete assistant message after its deltas. A partial
// transcript cannot stand in for that message, and a tool call is never executed.
pub fn answer(bytes: &[u8]) -> Result<Value> {
    let invalid = "StuDev AI 未返回完整回答，可能已消耗额度。";
    let stream = std::str::from_utf8(bytes)
        .context(invalid)?
        .replace("\r\n", "\n");
    ensure!(stream.ends_with("\n\n"), "{invalid}");
    let mut answer = None;
    for event in stream.split_terminator("\n\n") {
        let (kind, raw) = event.split_once("\ndata: ").context(invalid)?;
        let data: Value = serde_json::from_str(raw).context(invalid)?;
        ensure!(answer.is_none(), "{invalid}");
        match kind {
            "event: delta" if data["content"].is_string() => (),
            "event: message" => {
                let message = &data["message"];
                ensure!(
                    message["role"] == "assistant"
                        && message.get("tool_calls").is_none()
                        && message.get("function_call").is_none(),
                    "{invalid}"
                );
                let text = message["content"]
                    .as_str()
                    .filter(|t| !t.trim().is_empty())
                    .context(invalid)?;
                answer = Some(json!({"answer":text}));
            }
            _ => bail!("{invalid}"),
        }
    }
    answer.context(invalid)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn limit_question_before_contacting_platform() {
        assert!(request(" \n\t").is_err());
        assert!(request(&"a".repeat(MAX_QUESTION)).is_ok());
        assert!(request(&"🌻".repeat(MAX_QUESTION / 2 + 1)).is_err());
        assert!(request(&"\u{1}".repeat(MAX_QUESTION)).is_err());
    }
    #[test]
    fn reject_partial_answers_and_tool_requests() {
        let delta = "event: delta\ndata: {\"content\":\"部分\"}\n\n";
        let final_turn =
            "event: message\ndata: {\"message\":{\"role\":\"assistant\",\"content\":\"完整\"}}\n\n";
        assert_eq!(
            answer(
                format!("{delta}{final_turn}")
                    .replace('\n', "\r\n")
                    .as_bytes()
            )
            .unwrap(),
            json!({"answer":"完整"})
        );
        for invalid in [
            delta.to_string(),
            final_turn.trim().to_string(),
            format!("{final_turn}{final_turn}"),
            format!("{delta}event: error\ndata: {{\"message\":\"failed\"}}\n\n"),
            final_turn.replace("\"完整\"", "\"完整\",\"tool_calls\":[{}]"),
            final_turn.replace("assistant", "tool"),
        ] {
            assert!(answer(invalid.as_bytes()).is_err());
        }
    }
}
