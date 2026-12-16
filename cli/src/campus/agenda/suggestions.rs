//! Suggestions are derived from attended events only. No task or deadline is written here.
use super::{Agenda, Personal, rows, runs};
use crate::campus::guide::Guide;
use anyhow::Result;
use serde_json::{Value, json};

pub(super) fn course_name(course: &Value) -> String {
    let raw = course["name"].as_str().unwrap_or_default();
    let mut name = raw.to_string();
    while let Some(open) = name.find(['(', '（']) {
        let Some(close) = name[open..].find([')', '）']) else {
            break;
        };
        let end = open + close;
        name.replace_range(
            open..end + name[end..].chars().next().unwrap().len_utf8(),
            "",
        );
    }
    if name.trim().is_empty() {
        raw.trim().into()
    } else {
        name.trim().into()
    }
}
fn identity(course: &Value) -> String {
    let code = course["code"].as_str().unwrap_or_default().trim();
    if !code.is_empty() {
        return code.to_uppercase();
    }
    course["name"]
        .as_str()
        .unwrap_or_default()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub(super) fn linked(course: &Value, courses: &[Value]) -> String {
    let key = identity(course);
    let plain = course_name(course).to_lowercase();
    let choice = courses
        .iter()
        .find(|c| identity(c) == key || course_name(c).to_lowercase() == plain);
    choice.map_or(key, identity)
}
pub(super) fn read(agenda: &Agenda, today: &str, who: &Personal, guide: &Guide) -> Result<Value> {
    let mut events = Vec::new();
    for row in agenda
        .events
        .values()
        .flatten()
        .filter(|e| matches!(e["kind"].as_str(), Some("exam" | "lab")))
    {
        let course = &row["course"];
        let plain = course_name(course);
        let name = if row["kind"] == "exam" {
            guide.short(&plain)
        } else {
            row["project"].as_str().unwrap_or_default()
        };
        events.push(json!({"kind":row["kind"],"id":row["id"],"date":row["date"],
            "start":runs::hm(row["start"].as_i64().unwrap_or_default() as i32),"name":name,"course":linked(course,&agenda.courses)}));
    }
    let titles = rows(&who.tasks)
        .iter()
        .filter(|v| v["deleted"] != true)
        .filter_map(|v| v["title"].as_str())
        .map(str::trim)
        .collect::<Vec<_>>();
    let input = json!({"kind":"suggestions","events":events,"today":today,"titles":titles,"setAside":rows(&who.settings["hints"]["setAside"])});
    studev_core::run(&serde_json::to_vec(&input)?, &[]).map_err(anyhow::Error::msg)
}
