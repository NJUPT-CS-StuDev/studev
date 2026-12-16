use anyhow::{Result, ensure};
use serde_json::{Value, json};

pub fn object(fields: Value, required: &[&str]) -> Value {
    json!({"type":"object","properties":fields,"required":required,"additionalProperties":false})
}

// The command boundary checks the envelope shared by the terminal and MCP.
// The domain kernel checks the records, identities, timestamps and choices.
pub fn checked(value: &Value, spec: &Value, field: &str) -> Result<()> {
    let kind = match value {
        Value::Null => "null",
        Value::Bool(_) => "boolean",
        Value::String(_) => "string",
        Value::Number(n) if n.is_i64() || n.is_u64() => "integer",
        Value::Number(_) => "number",
        Value::Array(_) => "array",
        Value::Object(_) => "object",
    };
    if let Some(t) = spec.get("type") {
        ensure!(
            t == kind
                || (kind == "integer" && t == "number")
                || t.as_array().is_some_and(|a| a
                    .iter()
                    .any(|v| v == kind || (kind == "integer" && v == "number"))),
            "{field} 的类型应为 {t}"
        );
    }
    if value.is_null() {
        return Ok(());
    }
    if let Some(options) = spec["enum"].as_array() {
        ensure!(
            options.contains(value),
            "{field} 请从 {} 中选择",
            spec["enum"]
        );
    }
    if let Some(min) = spec["minimum"].as_i64() {
        ensure!(
            value.as_i64().is_some_and(
                |v| v >= min && v <= spec["maximum"].as_i64().unwrap_or(9_007_199_254_740_991)
            ),
            "{field} 超出有效范围"
        );
    }
    if let Some(items) = value.as_array()
        && let Some(item) = spec.get("items")
    {
        if let Some(min) = spec["minItems"].as_u64() {
            ensure!(items.len() >= min as usize, "{field} 至少需要 {min} 项");
        }
        if let Some(max) = spec["maxItems"].as_u64() {
            ensure!(items.len() <= max as usize, "{field} 最多允许 {max} 项");
        }
        for row in items {
            checked(row, item, field)?;
        }
    }
    if let Some(data) = value.as_object() {
        for key in spec["required"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(Value::as_str)
        {
            ensure!(
                data.contains_key(key),
                "缺少 {field}.{key}。{}",
                if key == "previous" {
                    "请传原计划，首次使用请传 {}。"
                } else {
                    ""
                }
            );
        }
        if spec["minProperties"] == 1 {
            ensure!(!data.is_empty(), "{field} 需要至少一个改动");
        }
        for (key, item) in data {
            if let Some(descriptor) = spec["properties"].get(key) {
                checked(item, descriptor, &format!("{field}.{key}"))?;
            } else if spec["additionalProperties"] == false {
                anyhow::bail!(
                    "{field} 含未知字段，支持的字段为 {}",
                    spec["properties"]
                        .as_object()
                        .unwrap()
                        .keys()
                        .cloned()
                        .collect::<Vec<_>>()
                        .join("、")
                );
            } else if spec["additionalProperties"].is_object() {
                checked(item, &spec["additionalProperties"], field)?;
            }
        }
    }
    Ok(())
}
