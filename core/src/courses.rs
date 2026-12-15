use crate::{consensus, key, normalize};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
pub struct Lesson {
    pub weekday: u8,
    pub periods: [u8; 2],
    pub name: String,
    pub campus: String,
    pub location: String,
    pub weeks: Vec<u8>,
    pub teacher: String,
}

fn slot(
    name: &str,
    campus: &str,
    location: &str,
    weekday: u8,
    periods: [u8; 2],
) -> (String, String, String, u8, [u8; 2]) {
    (
        normalize(name),
        normalize(campus),
        normalize(location),
        weekday,
        periods,
    )
}

impl Lesson {
    fn teachers(&self) -> impl Iterator<Item = &str> {
        self.teacher
            .split(['、', ',', '，'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    fn meeting(&self) -> Value {
        // With no verified teaching group, a cutoff must not hide another
        // occurrence of a similarly named course in a different slot.
        let identity = serde_json::to_string(self).unwrap();
        let group = key("group", &[&identity]);
        let id = key("lesson", &[&identity]);
        let teachers: Vec<_> = self.teachers().map(|name| {
            json!({"id": key("teacher", &[name]), "name":name, "title":null, "role":null, "weeks":self.weeks})
        }).collect();
        json!({
            "id":id, "kind":"event", "subtype":"teaching",
            "course":{"code":null, "name":self.name, "category":null, "nature":null, "credits":null,
                "hours":null, "hours_composition":null, "assessment":null, "exam":null},
            "teaching_class":{"id":group,"size":null}, "teachers":teachers, "campus":self.campus,
            "location":self.location, "weekday":self.weekday, "weeks":self.weeks, "periods":self.periods,
            "method":null, "classes":[], "room":null
        })
    }
}

fn candidates<'a>(rows: &[&Lesson], catalog: &[&'a Value]) -> Vec<&'a Value> {
    let weeks = json!(rows
        .iter()
        .flat_map(|r| r.weeks.iter())
        .collect::<BTreeSet<_>>());
    catalog
        .iter()
        .copied()
        .filter(|entry| {
            entry["weeks"] == weeks
                && rows.iter().all(|row| {
                    row.teachers().all(|name| {
                        entry["teachers"].as_array().is_some_and(|teachers| {
                            teachers.iter().any(|teacher| {
                                teacher["name"] == name
                                    && (rows.len() == 1 || teacher["weeks"] == json!(row.weeks))
                            })
                        })
                    })
                })
        })
        .collect()
}

/// A co-taught meeting can have a separate printed row for each teacher.
/// Combine different week ranges only with evidence of that exact meeting.
pub fn project(rows: &[Lesson], catalog: &[Value]) -> Value {
    if rows.is_empty() {
        return json!({"meetings":[], "local":0});
    }
    let mut slots = BTreeMap::new();
    for entry in catalog {
        let s = |k: &str| entry[k].as_str().unwrap_or_default();
        let index = slot(
            entry["course"]["name"].as_str().unwrap_or_default(),
            s("campus"),
            s("location"),
            entry["weekday"].as_u64().unwrap_or_default() as u8,
            [
                entry["periods"][0].as_u64().unwrap_or_default() as u8,
                entry["periods"][1].as_u64().unwrap_or_default() as u8,
            ],
        );
        slots.entry(index).or_insert_with(Vec::new).push(entry);
    }
    let mut groups = BTreeMap::new();
    for row in rows {
        groups
            .entry(slot(
                &row.name,
                &row.campus,
                &row.location,
                row.weekday,
                row.periods,
            ))
            .or_insert_with(Vec::new)
            .push(row);
    }
    let mut local = 0;
    let mut meetings = Vec::new();
    for (index, group) in groups {
        let entries = slots.get(&index).map(Vec::as_slice).unwrap_or_default();
        if group.iter().any(|row| row.weeks != group[0].weeks) {
            if let [one] = candidates(&group, entries).as_slice() {
                meetings.push((*one).clone());
                continue;
            }
        }
        let mut by_weeks = BTreeMap::new();
        for row in group {
            by_weeks
                .entry(&row.weeks)
                .or_insert_with(Vec::new)
                .push(row);
        }
        for rows in by_weeks.values() {
            let hits = candidates(rows, entries);
            if let [one] = hits.as_slice() {
                meetings.push((*one).clone());
            } else {
                let mut lesson = rows[0].clone();
                lesson.teacher = rows
                    .iter()
                    .flat_map(|r| r.teachers())
                    .collect::<BTreeSet<_>>()
                    .into_iter()
                    .collect::<Vec<_>>()
                    .join("、");
                // An identical timetable can belong to different teaching groups.
                // Keep the student's own identity and only use a unanimous subject.
                let mut row = lesson.meeting();
                if let Some(code) = consensus(hits.iter().map(|e| {
                    e["course"]["code"]
                        .as_str()
                        .filter(|c| !c.trim().is_empty())
                })) {
                    row["course"]["code"] = json!(code);
                }
                meetings.push(row);
                local += 1;
            }
        }
    }
    json!({"meetings":meetings,"local":local})
}

#[cfg(test)]
mod tests {
    use super::*;

    fn lesson(teacher: &str, weeks: Vec<u8>) -> Lesson {
        Lesson {
            weekday: 1,
            periods: [3, 4],
            name: "课程".into(),
            campus: "仙林".into(),
            location: "教1-101".into(),
            teacher: teacher.into(),
            weeks,
        }
    }

    #[test]
    fn a_shared_subject_is_not_a_shared_teaching_group() {
        let lesson = lesson("甲", vec![1, 2]);
        let mut a = lesson.meeting();
        a["course"]["code"] = json!("0012");
        a["teaching_class"]["id"] = json!("a");
        a["room"] = json!("not-a-personal-room");
        let mut b = a.clone();
        b["teaching_class"]["id"] = json!("b");
        let rows = &[lesson];
        let local = project(rows, &[]);
        for catalog in [[a.clone(), b.clone()], [b.clone(), a.clone()]] {
            let projected = project(rows, &catalog);
            let mut expected = local.clone();
            expected["meetings"][0]["course"]["code"] = json!("0012");
            assert_eq!(projected, expected);
        }
        for other in [json!("12"), json!(""), Value::Null] {
            b["course"]["code"] = other;
            assert_eq!(project(rows, &[a.clone(), b.clone()]), local);
        }
    }

    #[test]
    fn disjoint_courses_require_evidence_to_combine() {
        let first = lesson("甲", vec![1, 2]);
        let last = lesson("乙", vec![3, 4]);
        let mut a = first.meeting();
        let b = last.meeting();
        let pair = vec![first, last];
        let local = project(&pair, &[]);
        assert_eq!(local["local"], 2);
        assert_ne!(
            local["meetings"][0]["teaching_class"],
            local["meetings"][1]["teaching_class"]
        );
        let separate = project(&pair, &[a.clone(), b.clone()]);
        assert_eq!(separate["local"], 0);
        assert_eq!(separate["meetings"].as_array().unwrap().len(), 2);
        a["teachers"]
            .as_array_mut()
            .unwrap()
            .push(b["teachers"][0].clone());
        a["weeks"] = json!([1, 2, 3, 4]);
        let joined = project(&pair, &[a.clone()]);
        assert_eq!(joined["local"], 0);
        assert_eq!(joined["meetings"].as_array().unwrap().len(), 1);
        let ambiguous = project(&pair, &[a.clone(), a]);
        assert_eq!(ambiguous["local"], 2);
    }
}
