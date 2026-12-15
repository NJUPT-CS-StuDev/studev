//! Personal schedule projection runs locally. Synchronization uses the same scoped
//! changes, task timestamps and schedule revisions as the graphical clients.
use crate::{
    commands::{Args, revision},
    platform::Endpoint,
};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use chrono::{NaiveDate, SecondsFormat, Utc};
use serde_json::{Value, json};

fn now() -> String {
    Utc::now().to_rfc3339_opts(SecondsFormat::Millis, true)
}

pub fn local(name: &str, a: &Args) -> Result<Value> {
    let mut body = a["data"].clone();
    let mut file = vec![];
    if name == "schedule_import" {
        ensure!(
            matches!(body["kind"].as_str(), Some("courses" | "exams")),
            "kind must be courses or exams"
        );
        file = STANDARD
            .decode(a["input"].as_str().unwrap())
            .context("invalid Base64 input")?;
        body["at"] = now().into();
        if body.get("previous").is_none() {
            body["previous"] = json!({});
        }
    } else {
        body["kind"] = name.strip_prefix("schedule_").unwrap().into();
    }
    studev_core::run(&serde_json::to_vec(&body)?, &file).map_err(anyhow::Error::msg)
}

fn day(v: &Value) -> bool {
    v.as_str()
        .is_some_and(|s| s.len() == 10 && s.parse::<NaiveDate>().is_ok())
}
fn validate_task(task: &Value) -> Result<()> {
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
            for (field, value) in a["data"].as_object().unwrap() {
                ensure!(
                    matches!(
                        field.as_str(),
                        "title"
                            | "note"
                            | "date"
                            | "start"
                            | "end"
                            | "due"
                            | "remind"
                            | "priority"
                            | "parent"
                            | "course"
                            | "order"
                    ),
                    "invalid task field: {field}"
                );
                if value.is_null() {
                    task.as_object_mut().unwrap().remove(field);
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
pub async fn query(name: &str, a: &Args) -> Result<Value> {
    let endpoint = Endpoint::new()?;
    let session = endpoint
        .call("GET", "auth/session", &[], None, true)
        .await?;
    let account = session["user"]["id"].as_str().context("account missing")?;
    let mut body = json!({"client":"cli","account":account,"tasks":[]});
    if let Some(term) = a.get("term") {
        body["schedules"] = json!([{"term":term}]);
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
            ensure!(
                !matches!(key.as_str(), "appearance" | "memory"),
                "device-only setting"
            );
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
            Ok(data.to_owned())
        }
        "settings_show" | "settings_update" => Ok(first["settings"].take()),
        "sync_status" => Ok(
            json!({"activity":first["activity"],"known":first["known"],"scheduleRevision":first["schedules"][term]["revision"]}),
        ),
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
            let task = change_task(name, old, a, &now())?;
            if old == Some(&task) {
                return Ok(task);
            }
            body["tasks"] = json!([task]);
            let after = exchange(&endpoint, &body).await?;
            let saved = after["tasks"]
                .as_array()
                .and_then(|items| items.iter().find(|v| v["id"] == task["id"]));
            ensure!(saved == Some(&task), "其他设备已更新这项待办，请重新查看");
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
