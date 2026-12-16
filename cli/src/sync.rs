//! Personal schedule projection runs locally. Synchronization uses the same scoped
//! changes, task timestamps and schedule revisions as the graphical clients.
use crate::{
    commands::{Args, revision},
    platform::Endpoint,
};
use anyhow::{Context, Result, ensure};
use chrono::{NaiveDate, SecondsFormat, Utc};
use serde_json::{Value, json};

pub(super) fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

fn day(v: &Value) -> bool {
    v.as_str()
        .is_some_and(|s| s.len() == 10 && s.parse::<NaiveDate>().is_ok())
}
pub(crate) fn validate_task(task: &Value) -> Result<()> {
    ensure!(
        task["title"]
            .as_str()
            .is_some_and(|s| !s.trim().is_empty() && s.chars().count() <= 200),
        "待办标题须为 1–200 字"
    );
    for (key, limit) in [("note", 4000), ("course", 200), ("parent", 80)] {
        if let Some(v) = task.get(key) {
            ensure!(
                v.as_str().is_some_and(|s| s.chars().count() <= limit),
                "invalid {key}"
            );
        }
    }
    if let Some(v) = task.get("priority") {
        ensure!(v.as_u64().is_some_and(|n| n <= 3), "invalid priority");
    }
    if let Some(v) = task.get("order") {
        ensure!(v.is_number(), "invalid order");
    }
    if let Some(v) = task.get("due") {
        ensure!(
            day(&v["date"])
                && v.get("time")
                    .is_none_or(|x| x.as_u64().is_some_and(|n| n < 1440)),
            "invalid due"
        );
    }
    if task.get("date").is_some() || task.get("start").is_some() || task.get("end").is_some() {
        let start = task["start"].as_u64().context("missing start")?;
        ensure!(
            day(&task["date"])
                && start < 1440
                && task
                    .get("end")
                    .is_none_or(|v| v.as_u64().is_some_and(|n| n > start && n <= 1440)),
            "invalid planned time"
        );
    }
    for container in [task, &task["due"]] {
        if let Some(r) = container.get("remind") {
            ensure!(
                r.as_array().is_some_and(|items| items
                    .iter()
                    .all(|v| v.as_u64().is_some_and(|n| n <= 10080))),
                "invalid reminder"
            );
        }
    }
    Ok(())
}

fn change_task(name: &str, old: Option<&Value>, a: &Args, stamp: &str) -> Result<Value> {
    let mut task = old
        .cloned()
        .unwrap_or_else(|| json!({"id":uuid::Uuid::new_v4().to_string()}));
    match name {
        "task_finish" => {
            if task.get("done").is_none() {
                task["done"] = stamp.into();
            }
        }
        "task_reopen" => {
            task.as_object_mut().unwrap().remove("done");
        }
        "task_delete" => task["deleted"] = true.into(),
        "task_add" | "task_update" => {
            // The command's schema already rejected unknown and server-owned keys.
            for (field, value) in a["data"].as_object().unwrap() {
                if value.is_null() {
                    task.as_object_mut().unwrap().remove(field);
                } else if let Some(text) = value.as_str() {
                    let text = text.trim();
                    if text.is_empty() && matches!(field.as_str(), "parent" | "note" | "course") {
                        task.as_object_mut().unwrap().remove(field);
                    } else {
                        task[field] = text.into();
                    }
                } else {
                    task[field] = value.clone();
                }
            }
            validate_task(&task)?;
        }
        _ => unreachable!(),
    }
    if old == Some(&task) {
        return Ok(task);
    }
    ensure!(
        old.and_then(|t| t["modified"].as_str())
            .is_none_or(|time| time < stamp),
        "待办已有较新的修改，请刷新后重试"
    );
    task["modified"] = stamp.into();
    Ok(task)
}
async fn exchange(endpoint: &Endpoint, body: &Value) -> Result<Value> {
    endpoint.call("POST", "sync", &[], Some(body), true).await
}
async fn account() -> Result<(Endpoint, Value)> {
    let endpoint = Endpoint::new()?;
    let session = endpoint
        .call("GET", "auth/session", &[], None, true)
        .await?;
    let account = session["user"]["id"].as_str().context("account missing")?;
    Ok((
        endpoint,
        json!({"client":"cli","account":account,"tasks":[]}),
    ))
}
pub async fn snapshot(term: &str) -> Result<Value> {
    let (endpoint, mut body) = account().await?;
    body["schedules"] = json!([{"term":term}]);
    exchange(&endpoint, &body).await
}

// Settings and tasks have independent storage revisions. Append only to the
// most recent hints returned after verifying that this exact task was saved.
async fn remember(endpoint: &Endpoint, account: &Value, after: &Value, key: &str) -> Result<()> {
    let settings = after["settings"].as_object().context("missing settings")?;
    let mut hints = settings
        .get("hints")
        .map(|e| e["value"].clone())
        .unwrap_or_default();
    if hints.is_null() {
        hints = json!({"setAside":[]});
    }
    let ignored = hints["setAside"].as_array_mut().context("invalid hints")?;
    if ignored.iter().any(|v| v == key) {
        return Ok(());
    }
    ignored.push(key.into());
    ignored.drain(..ignored.len().saturating_sub(200));
    let changes = json!({"hints":hints});
    crate::schedule::validate("settings_update", &changes)?;
    let update = json!({"client":"cli","account":account,"tasks":[],"settings":{"hints":{"value":hints,"modified":now()}}});
    let stored = exchange(endpoint, &update).await?;
    ensure!(
        stored["settings"]["hints"]["value"]["setAside"]
            .as_array()
            .is_some_and(|items| items.iter().any(|v| v == key)),
        "SETTINGS_CONFLICT"
    );
    Ok(())
}
fn terms(a: &Args) -> Result<Vec<String>> {
    if let Some(year) = a.get("year").and_then(Value::as_str) {
        ensure!(!a.contains_key("term"), "请只指定 year 或 term 之一");
        ensure!(
            crate::campus::guide::term(&format!("{year}-1")),
            "请输入学年，如 2026-2027"
        );
        return Ok(vec![format!("{year}-1"), format!("{year}-2")]);
    }
    if let Some(term) = a.get("term").and_then(Value::as_str) {
        ensure!(
            crate::campus::guide::term(term),
            "请输入学期，如 2026-2027-1"
        );
        return Ok(vec![term.to_owned()]);
    }
    Ok(vec![])
}
pub async fn query(name: &str, a: &Args) -> Result<Value> {
    let requested = terms(a)?;
    let source = a.get("suggestionKey").and_then(Value::as_str);
    if name == "task_add" {
        ensure!(
            source.is_some() == a.contains_key("term"),
            "请同时指定 suggestionKey 和 term"
        );
        if let Some(key) = source {
            ensure!(
                key.split_once(':')
                    .is_some_and(|(kind, id)| matches!(kind, "lab" | "exam") && !id.is_empty()),
                "请使用待办建议中的完整 key"
            );
        }
    }
    if let Some(data) = a.get("data") {
        crate::schedule::validate(name, data)?;
        if name == "settings_update" {
            crate::schedule::settings(data)?;
        }
    }
    let (endpoint, mut body) = account().await?;
    if !requested.is_empty() {
        body["schedules"] = Value::Array(requested.iter().map(|t| json!({"term":t})).collect());
    }
    if matches!(name, "schedule_update" | "schedule_clear") {
        body["schedules"][0]["revision"] = revision(a)?.into();
        body["schedules"][0]["changes"] = if name == "schedule_clear" {
            Value::Null
        } else {
            a["data"].clone()
        };
    }
    if name == "settings_update" {
        let stamp = now();
        let changes = a["data"].as_object().unwrap();
        ensure!(!changes.is_empty(), "empty settings");
        for (key, value) in changes {
            let mut value = value.clone();
            if key == "run"
                && let Some(runs) = value.as_object_mut()
            {
                for plan in runs.values_mut() {
                    plan["modified"] = stamp.clone().into();
                }
            }
            body["settings"][key] = json!({"value":value,"modified":stamp});
        }
    }
    let mut first = exchange(&endpoint, &body).await?;
    let term = a.get("term").and_then(Value::as_str).unwrap_or_default();
    match name {
        "schedule_show" | "schedule_update" | "schedule_clear" => {
            let data = first["schedules"]
                .get(term)
                .context("missing schedule reply")?;
            if let Some(conflicts) = data["conflicts"].as_array().filter(|c| !c.is_empty()) {
                let fields = conflicts
                    .iter()
                    .filter_map(Value::as_str)
                    .filter(|s| matches!(*s, "courses" | "exams" | "labs" | "last"))
                    .collect::<Vec<_>>();
                anyhow::bail!(
                    "SCHEDULE_CONFLICT 未写入 {}，当前版本 {}。请运行 studev schedule show --term {term} 并重新核对。",
                    fields.join("、"),
                    data["revision"].as_u64().context("invalid revision")?
                );
            }
            let mut reply = data.to_owned();
            reply["term"] = term.into();
            Ok(reply)
        }
        "settings_show" | "settings_update" => {
            if let Some(fields) = body["settings"].as_object() {
                for (key, update) in fields {
                    let saved = &first["settings"][key]["value"];
                    let kept = if key == "run" && update["value"].is_object() {
                        update["value"]
                            .as_object()
                            .unwrap()
                            .iter()
                            .all(|(k, v)| &saved[k] == v)
                    } else {
                        saved == &update["value"]
                    };
                    ensure!(
                        kept,
                        "SETTINGS_CONFLICT 其他设备刚修改了 {key}，请先运行 studev settings show 核对。"
                    );
                }
            }
            Ok(first["settings"].take())
        }
        "sync_status" => {
            let mut revisions = json!({});
            for t in requested {
                revisions[&t] = first["schedules"][&t]["revision"]
                    .as_u64()
                    .context("missing schedule reply")?
                    .into();
            }
            Ok(
                json!({"activity":first["activity"],"known":first["known"],"scheduleRevisions":revisions,
                "scheduleRevision":first["schedules"][term]["revision"]}),
            )
        }
        _ => {
            let tasks = first["tasks"].as_array_mut().context("invalid tasks")?;
            if name == "task_list" {
                if a.get("all") != Some(&Value::Bool(true)) {
                    tasks.retain(|v| v["deleted"] != true);
                }
                return Ok(first["tasks"].take());
            }
            let old = if name == "task_add" {
                None
            } else {
                Some(
                    tasks
                        .iter()
                        .find(|v| v["id"] == a["id"] && v["deleted"] != true)
                        .context("待办不存在")?,
                )
            };
            let mut task = change_task(name, old, a, &now())?;
            if old == Some(&task) {
                return Ok(task);
            }
            if let Some(key) = source {
                let choice = crate::campus::suggested(term, key, first).await?;
                if task.get("course").is_none() {
                    task["course"] = choice["course"].clone();
                    validate_task(&task)?;
                }
            }
            body["tasks"] = json!([task]);
            let after = exchange(&endpoint, &body).await?;
            let saved = after["tasks"]
                .as_array()
                .and_then(|items| items.iter().find(|v| v["id"] == task["id"]));
            ensure!(saved == Some(&task), "其他设备已更新这项待办，请重新查看");
            if let Some(key) = source {
                let remembered = remember(&endpoint, &body["account"], &after, key)
                    .await
                    .is_ok();
                let mut result =
                    json!({"task":task,"suggestionKey":key,"sourceRemembered":remembered});
                if !remembered {
                    result["warning"] =
                        "待办已保存，尚未确认建议是否已移除。请勿重复创建待办。".into();
                }
                return Ok(result);
            }
            Ok(task)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn deadline_and_planned_time_are_independent() {
        let mut t = json!({"title":"交报告","due":{"date":"2026-12-15","time":900}});
        validate_task(&t).unwrap();
        t["date"] = "2026-12-14".into();
        assert!(validate_task(&t).is_err());
        t["start"] = 780.into();
        t["end"] = 830.into();
        validate_task(&t).unwrap();
        t["end"] = 740.into();
        assert!(validate_task(&t).is_err());
    }
    #[test]
    fn task_changes_preserve_prior_fields_and_protect_newer_writes() {
        let old = json!({"title":"交报告","id":"test","modified":"2026-12-14T00:00:00.000Z"});
        let data = Args::new();
        let finished =
            change_task("task_finish", Some(&old), &data, "2026-12-15T00:00:00.000Z").unwrap();
        assert_eq!(finished["title"], old["title"]);
        assert_eq!(finished["done"], finished["modified"]);
        assert!(
            change_task(
                "task_delete",
                Some(&finished),
                &data,
                "2026-12-14T00:01:00.000Z"
            )
            .is_err()
        );
    }
}
