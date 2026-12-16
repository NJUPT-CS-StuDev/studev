//! Build the shared planner's input from the attended agenda, before layout.
//! Hiding a layer never frees its time. Deadlines are not scheduled blocks.
use super::*;
use studev_core::planning::{self, Avoid, Block, Request};

pub(super) fn exam_basis(events: &Events, from: i32, days: i32) -> Value {
    let (mut imported, mut manual, mut reference, mut pending) = (0, 0, 0, 0);
    for row in events.range(from..from + days).flat_map(|(_, items)| items) {
        match row["basis"].as_str() {
            Some("imported") => imported += 1,
            Some("manual") => manual += 1,
            Some("class-reference") => reference += 1,
            _ => continue,
        }
        if !row["review"].is_null() {
            pending += 1;
        }
    }
    json!({"imported":imported,"manual":manual,"classReference":reference,"pendingReview":pending})
}

pub(super) fn request(args: &Args, from: i32, to: i32) -> Result<Request> {
    let days = to - from + 1;
    ensure!((1..=60).contains(&days), "请按起止顺序选择 1 至 60 天");
    let minutes = args
        .get("minutes")
        .and_then(Value::as_str)
        .and_then(|m| m.parse().ok())
        .filter(|n| (1..=840).contains(n))
        .context("时长请填 1 至 840 分钟")?;
    let minute = |name: &str, fallback| {
        args.get(name).map_or(Ok(fallback), |v| {
            v.as_str()
                .and_then(public::minute)
                .context("每日时间请用 HH:mm")
        })
    };
    let earliest = minute("earliest", 480)?;
    let latest = minute("latest", 1320)?;
    ensure!(earliest < latest, "每日最晚时间须晚于最早时间");
    Ok(Request {
        days,
        minutes,
        earliest,
        latest,
        now: 0,
        deadline: i32::MAX,
        limit: 12,
    })
}
fn preference(term: &str, prefs: &Value, row: &Value, kind: &str, id: &str) -> Result<Avoid> {
    let one = layers::event_key(term, kind, id);
    let avoid = prefs[&one]["avoid"].as_str().or_else(|| {
        if kind == "task" {
            return None;
        }
        let code = row["course"]["code"]
            .as_str()
            .unwrap_or_default()
            .trim()
            .to_uppercase();
        let course = if kind == "lab" {
            row["labCourseKey"].as_str()?
        } else if !code.is_empty() {
            code.as_str()
        } else {
            row["teachingClass"]
                .as_str()
                .or_else(|| row["course"]["name"].as_str().map(str::trim))
                .filter(|s| !s.is_empty())
                .unwrap_or(kind)
        };
        prefs[format!("{term}:{kind}:course:{course}")]["avoid"].as_str()
    });
    match avoid {
        Some("must") => Ok(Avoid::Must),
        Some("allow") => Ok(Avoid::Allow),
        Some("prefer") => Ok(Avoid::Prefer),
        None if matches!(kind, "task" | "exam") => Ok(Avoid::Must),
        None => Ok(Avoid::Prefer),
        _ => anyhow::bail!("日程避让方式请选择 must、prefer 或 allow"),
    }
}

pub(super) fn read(
    mut request: Request,
    from: i32,
    term: &str,
    events: &Events,
    who: &Personal,
    clock: &Clock,
    moving: Option<&str>,
) -> Result<Value> {
    let midnight = |day: i32| (day - from).clamp(-1, request.days) * 1440;
    request.now = midnight(clock.today) + clock.minute;
    if let Some(id) = moving {
        let task = rows(&who.tasks)
            .iter()
            .find(|t| t["id"] == id && t["deleted"] != true)
            .context("没有找到待办。请检查 task id，并用 cloud 或 data 读取已有待办。")?;
        ensure!(
            task["done"].is_null() && task["parent"].as_str().is_none_or(|p| p.is_empty()),
            "请选择一项尚未完成的主待办"
        );
        if let Some(due) = task.get("due").filter(|v| !v.is_null()) {
            request.deadline =
                midnight(day(&due["date"])?) + due["time"].as_i64().unwrap_or(1440) as i32;
        }
    }
    let mut ids = Vec::new();
    let mut blocks = Vec::new();
    for (&d, items) in events.range(from..from + request.days) {
        for e in items {
            let id = e["id"].as_str().context(INVALID)?;
            let kind = e["kind"].as_str().context(INVALID)?;
            if kind == "task" && (Some(id) == moving || !e["done"].is_null()) {
                continue;
            }
            let avoid = preference(term, &who.settings["events"], e, kind, id)?;
            ids.push(id);
            blocks.push(Block {
                day: d - from,
                start: e["start"].as_i64().context(INVALID)? as i32,
                end: e["end"].as_i64().context(INVALID)? as i32,
                avoid,
            });
        }
    }
    let slots=planning::suggest(request,&blocks).into_iter().map(|s|{
        let conflicts=s.clashes.into_iter().map(|i|ids[i]).collect::<Vec<_>>();
        json!({"date":date(from+s.day),"start":s.start,"end":s.end,"clashes":conflicts,"penalty":s.penalty})
    }).collect::<Vec<_>>();
    Ok(Value::Array(slots))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn occupied_times_and_deadlines_use_attendance_even_when_hidden() {
        let d = public::day("2026-12-16").unwrap();
        let mut who = Personal {
            revision: None,
            plan: Value::Null,
            settings: json!({"hiddenLayers":["task","lab"]}),
            tasks: json!([{"id":"move","title":"阅读","date":"2026-12-16","start":480,"due":{"date":"2026-12-16","time":540}},
            {"id":"old","title":"背单词","date":"2026-12-16","start":480,"done":"2026-12-15T07:00:00Z"}]),
        };
        let mut events = Events::new();
        tasks(&who.tasks, &mut events).unwrap();
        events.entry(d).or_default().push(
            json!({"id":"lab","kind":"lab","labCourseKey":"文件:实验","start":480,"end":525}),
        );
        let clock = Clock {
            today: d - 1,
            minute: 1320,
            first: d,
            last: d,
        };
        let window = Request {
            days: 1,
            minutes: 60,
            earliest: 480,
            latest: 600,
            now: 0,
            deadline: i32::MAX,
            limit: 12,
        };
        let options =
            |who: &Personal, moving| read(window, d, "term", &events, who, &clock, moving).unwrap();
        let busy = options(&who, None);
        assert!(
            rows(&busy)
                .iter()
                .all(|slot| slot["start"].as_i64().unwrap() >= 510)
        );
        let choices = options(&who, Some("move"));
        assert_eq!(rows(&choices).len(), 1);
        assert_eq!(choices[0]["clashes"], json!(["lab"]));
        assert_eq!(choices[0]["end"], 540);
        who.settings["events"] = json!({"term:lab:course:文件:实验":{"avoid":"must"}});
        assert_eq!(options(&who, Some("move")), json!([]));
        who.settings["events"]["term:lab:lab"] = json!({"avoid":"allow"});
        assert_eq!(options(&who, Some("move"))[0]["penalty"], 0);
        who.tasks[0]["due"] = json!({"date":"2026-12-15"});
        assert_eq!(options(&who, Some("move")), json!([]));
        who.tasks[0]["due"] = json!({"date":"2026-12-16"});
        assert!(rows(&options(&who, Some("move"))).len() > 1);
        assert!(read(window, d, "term", &events, &who, &clock, Some("old")).is_err());
    }
}
