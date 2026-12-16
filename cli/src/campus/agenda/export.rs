//! Choose calendar entries from the attended agenda before display-layer filters.
//! A deadline marks a time but never blocks it. Morning proposals and suggested
//! tasks are not part of the agenda and cannot become calendar entries.
use super::*;
use studev_core::ical::{self, Entry};

const KINDS: [&str; 4] = ["lessons", "exams", "tasks", "run"];

pub(super) fn kinds(args: &Args) -> Result<Vec<&'static str>> {
    let Some(raw) = args.get("kinds") else {
        return Ok(KINDS.to_vec());
    };
    let requested = raw
        .as_str()
        .context("kinds 请用英文逗号分隔")?
        .split(',')
        .collect::<Vec<_>>();
    let result = KINDS
        .into_iter()
        .filter(|kind| requested.contains(kind))
        .collect::<Vec<_>>();
    ensure!(
        result.len() == requested.len(),
        "kinds 请用英文逗号分隔 lessons、exams、tasks 或 run，不要重复"
    );
    Ok(result)
}

fn text(v: &Value) -> &str {
    v.as_str().unwrap_or_default()
}
fn join(v: &Value, separator: &str) -> String {
    rows(v)
        .iter()
        .filter_map(Value::as_str)
        .collect::<Vec<_>>()
        .join(separator)
}
fn details<const N: usize>(items: [&str; N]) -> String {
    items
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join(" · ")
}
fn timed(row: &Value) -> Result<Entry> {
    let room = row["room"]
        .as_str()
        .unwrap_or_else(|| text(&row["location"]));
    Ok(Entry {
        uid: text(&row["id"]).into(),
        summary: text(&row["name"]).into(),
        date: text(&row["date"]).into(),
        start: Some(row["start"].as_i64().context(INVALID)? as i32),
        end: Some(row["end"].as_i64().context(INVALID)? as i32),
        location: room
            .split_once(['/', ':'])
            .map_or(room, |(_, label)| label)
            .replace('/', " "),
        ..Entry::default()
    })
}

fn lessons(agenda: &Agenda, info: &Value, entries: &mut Vec<Entry>) -> Result<()> {
    // The projection is already sorted and excludes holidays, withdrawn courses
    // and weeks after a personal early finish. Group by meeting, never by title.
    let mut series = BTreeMap::<&str, Vec<(i32, &Value)>>::new();
    for (&d, items) in &agenda.events {
        for row in items {
            match text(&row["kind"]) {
                "class" => series
                    .entry(row["meetingId"].as_str().context(INVALID)?)
                    .or_default()
                    .push((d, row)),
                "lab" => entries.push(Entry {
                    summary: format!("实验 · {}", text(&row["name"])),
                    description: details([text(&row["project"]), &join(&row["teachers"], "、")]),
                    reminders: Some(vec![15]),
                    ..timed(row)?
                }),
                _ => {}
            }
        }
    }
    for (id, dates) in series {
        let first = dates[0].1;
        let last = dates[dates.len() - 1].1;
        let skip = dates
            .windows(2)
            .flat_map(|pair| (pair[0].0 + 7..pair[1].0).step_by(7).map(date))
            .collect();
        entries.push(Entry {
            uid: id.into(),
            description: details([
                &format!("第 {}–{} 周", first["week"], last["week"]),
                &join(&first["teachers"], "、"),
            ]),
            until: Some(text(&last["date"]).into()),
            skip: Some(skip),
            reminders: Some(vec![15]),
            ..timed(first)?
        });
    }
    for item in rows(&info["holidays"]).iter().chain(rows(&info["events"])) {
        let on = text(&item["start"]);
        if (text(&info["start"])..=text(&info["end"])).contains(&on) {
            let name = text(&item["name"]);
            entries.push(Entry {
                uid: format!("off-{on}-{name}"),
                summary: format!("{name} · 不上课"),
                date: on.into(),
                last: Some(text(&item["end"]).into()),
                ..Entry::default()
            });
        }
    }
    Ok(())
}

fn exam(row: &Value, prefs: &Value, references: &mut Vec<Value>) -> Result<Entry> {
    let mut event = timed(row)?;
    let pending = row["review"].is_object();
    let reference = row["basis"] == "class-reference";
    if reference {
        references.push(json!({"id":event.uid,"course":event.summary,"date":event.date}));
    }
    event.summary = format!(
        "{}考试 · {}",
        if pending { "待核对 · " } else { "" },
        event.summary
    );
    let teacher = text(&row["teacher"]);
    let count = row["students"].as_u64().unwrap_or_default();
    event.description = details([
        if reference { "班级参考" } else { "" },
        if pending { text(&row["note"]) } else { "" },
        &if teacher.is_empty() {
            String::new()
        } else {
            format!("任课老师 {teacher}")
        },
        &if count == 0 {
            String::new()
        } else {
            format!("本考场 {count} 人")
        },
    ]);
    let mut leads = [event.start.context(INVALID)?, 0, 0, 0, 0];
    studev_core::changes::reminders(&mut leads).context(INVALID)?;
    let defaults = json!(["eve", "hour"]);
    let keys = if prefs.is_null() { &defaults } else { prefs };
    event.reminders = Some(
        schedule::EXAM_REMINDERS
            .into_iter()
            .zip(leads)
            .filter_map(|(key, lead)| rows(keys).iter().any(|k| k == key).then_some(lead))
            .collect(),
    );
    Ok(event)
}

fn tasks(agenda: &Agenda, who: &Personal, entries: &mut Vec<Entry>) -> Result<()> {
    let saved = rows(&who.tasks)
        .iter()
        .map(|task| (text(&task["id"]), task))
        .collect::<BTreeMap<_, _>>();
    for row in agenda
        .events
        .values()
        .flatten()
        .filter(|r| r["kind"] == "task" && r["done"].is_null())
    {
        let task = saved.get(text(&row["id"])).context(INVALID)?;
        entries.push(Entry {
            uid: format!("task-{}-plan", text(&row["id"])),
            description: text(&task["note"]).into(),
            reminders: serde_json::from_value(task["remind"].clone())?,
            ..timed(row)?
        });
    }
    for task in agenda
        .deadlines
        .values()
        .flatten()
        .filter(|t| t["done"].is_null())
    {
        let due = &task["due"];
        let start: Option<i32> = serde_json::from_value(due["time"].clone())?;
        let mut reminders: Option<Vec<i32>> = serde_json::from_value(due["remind"].clone())?;
        if start.is_none()
            && let Some(minutes) = &mut reminders
        {
            for m in minutes {
                *m = m.checked_neg().context(INVALID)?;
            }
        }
        entries.push(Entry {
            uid: format!("task-{}-due", text(&task["id"])),
            summary: format!("截止 · {}", text(&task["title"])),
            date: text(&due["date"]).into(),
            description: text(&task["note"]).into(),
            start,
            end: start.map(|t| t.saturating_add(1)),
            reminders,
            transparent: true,
            ..Entry::default()
        });
    }
    Ok(())
}

pub(super) fn write(
    response: &mut Value,
    agenda: &Agenda,
    who: &Personal,
    info: &Value,
    notice: &Value,
    kinds: &[&str],
) -> Result<()> {
    let mut entries = Vec::new();
    let mut references = Vec::new();
    if kinds.contains(&"lessons") {
        lessons(agenda, info, &mut entries)?;
    }
    if kinds.contains(&"exams") {
        for row in agenda
            .events
            .values()
            .flatten()
            .filter(|r| r["kind"] == "exam")
        {
            entries.push(exam(row, &who.settings["examReminders"], &mut references)?);
        }
    }
    if kinds.contains(&"tasks") {
        tasks(agenda, who, &mut entries)?;
    }
    if kinds.contains(&"run") {
        for row in agenda
            .events
            .values()
            .flatten()
            .filter(|r| r["kind"] == "run")
        {
            entries.push(Entry {
                uid: format!("run-{}", text(&row["date"])),
                location: join(&notice["xianlin"]["route"], " ↔ "),
                reminders: Some(vec![30]),
                ..timed(row)?
            });
        }
    }
    let title = format!(
        "StuDev {}",
        response["class"]
            .as_str()
            .unwrap_or_else(|| text(&response["term"]))
    );
    response["text"] = ical::file(&title, &entries, &sync::now())
        .map_err(anyhow::Error::msg)?
        .into();
    response["count"] = entries.len().into();
    response["kinds"] = json!(kinds);
    response["classReferences"] = references.into();
    Ok(())
}
