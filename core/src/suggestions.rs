//! Suggestions refer to a source event. A source date is never a deadline or an appointment.
//! Creating a personal task is a separate explicit operation on a client.
use crate::public::{day, minute};
use regex::Regex;
use serde::Deserialize;
use serde_json::{json, Value};
use std::{collections::HashSet, sync::LazyLock};

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Kind {
    Exam,
    Lab,
}

#[derive(Deserialize)]
pub(crate) struct Event {
    kind: Kind,
    id: String,
    date: String,
    start: String,
    course: String,
    name: String,
}

fn report_title(project: &str) -> String {
    static LABEL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"^实验[一二三四五六七八九十0-9]+[ \t　]*[：:][ \t　]*").unwrap()
    });
    let name = LABEL.replace(project.trim(), "");
    let name = if name.trim().is_empty() {
        project.trim()
    } else {
        name.trim()
    };
    if name.contains("实验") {
        format!("{name}报告")
    } else {
        format!("{name}实验报告")
    }
}

pub(crate) fn suggestions(
    today: String,
    mut events: Vec<Event>,
    mut titles: HashSet<String>,
    ignored: HashSet<String>,
) -> crate::Result<Value> {
    day(&today).ok_or("请提供有效的日期。")?;
    events.retain(|e| {
        !e.id.is_empty()
            && !e.name.trim().is_empty()
            && !e.course.is_empty()
            && day(&e.date).is_some()
            && minute(&e.start).is_some()
            && (e.date > today || e.kind == Kind::Lab && e.date == today)
    });
    // Earliest real events first. Only offer the next lab per course, even if
    // it was ignored. Dismissing one should not promote the same lab next week.
    events.sort_by(|a, b| (&a.date, &a.start, &a.id).cmp(&(&b.date, &b.start, &b.id)));
    let mut labs = HashSet::new();
    let mut ideas = Vec::new();
    for e in events {
        let (key, title) = match e.kind {
            Kind::Exam => (format!("exam:{}", e.id), format!("复习{}", e.name.trim())),
            Kind::Lab if labs.insert(e.course.clone()) => {
                (format!("lab:{}", e.id), report_title(&e.name))
            }
            Kind::Lab => continue,
        };
        if ignored.contains(&key) || !titles.insert(title.clone()) {
            continue;
        }
        ideas.push(json!({"key": key, "title": title, "course": e.course, "eventDate": e.date}));
        if ideas.len() == 3 {
            break;
        }
    }
    Ok(Value::Array(ideas))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn project_names() {
        for (name, title) in [
            ("实验二：组网与路由器配置", "组网与路由器配置实验报告"),
            ("Cachelab实验(上)", "Cachelab实验(上)报告"),
            ("数据库设计", "数据库设计实验报告"),
            ("实验3: 进程调度", "进程调度实验报告"),
        ] {
            assert_eq!(report_title(name), title);
        }
    }

    #[test]
    fn suggestions_carry_only_the_source_date_and_never_create_or_schedule_a_task() {
        let mut request = json!({
            "kind":"suggestions","today":"2026-12-16","events":[
                {"kind":"exam","id":"e","date":"2027-01-04","start":"08:00","course":"1","name":"计网"},
                {"kind":"exam","id":"past","date":"2026-12-16","start":"13:45","course":"2","name":"高数"},
                {"kind":"lab","id":"l","date":"2026-12-16","start":"12:30","course":"3","name":"进程调度"},
                {"kind":"lab","id":"later","date":"2026-12-19","start":"08:00","course":"3","name":"后续"},
                {"kind":"lab","id":"bad","date":"2026-12-35","start":"09:20","course":"4","name":"日期"}
            ],"titles":[],"setAside":[]
        });
        let ask = |input: &Value| crate::run(&serde_json::to_vec(input).unwrap(), &[]).unwrap();
        assert_eq!(
            ask(&request),
            json!([
                {"key":"lab:l","title":"进程调度实验报告","course":"3","eventDate":"2026-12-16"},
                {"key":"exam:e","title":"复习计网","course":"1","eventDate":"2027-01-04"}
            ])
        );
        request["titles"] = json!(["复习计网"]);
        request["setAside"] = json!(["lab:l"]);
        assert_eq!(ask(&request), json!([]));
    }
}
