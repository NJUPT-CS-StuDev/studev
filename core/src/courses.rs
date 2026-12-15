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
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub binding: Option<Binding>,
}

/// A meeting and its teaching group as established at import. This is not
/// a copy of the public timetable or a fresh claim about its availability.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq, PartialOrd, Ord)]
#[serde(deny_unknown_fields)]
pub struct Binding {
    id: String,
    group: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    code: Option<String>,
}

type Slot = (String, String, String, u8, [u8; 2]);

fn slot(name: &str, campus: &str, location: &str, weekday: u8, periods: [u8; 2]) -> Slot {
    (
        normalize(name),
        normalize(campus),
        normalize(location),
        weekday,
        periods,
    )
}

impl Lesson {
    fn slot(&self) -> Slot {
        slot(
            &self.name,
            &self.campus,
            &self.location,
            self.weekday,
            self.periods,
        )
    }

    pub fn evidence(&self) -> Self {
        Self {
            binding: None,
            ..self.clone()
        }
    }

    fn teachers(&self) -> impl Iterator<Item = &str> {
        self.teacher
            .split(['、', ',', '，'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
    }

    fn meeting(&self) -> Value {
        // With no verified teaching group, a cutoff must not hide another
        // occurrence of a similarly named course in a different slot.
        let identity = serde_json::to_string(&self.evidence()).unwrap();
        let group = key("personal/group", &[&identity]);
        let id = key("personal/lesson", &[&identity]);
        let teachers: Vec<_> = self.teachers().map(|name| {
            json!({"id": key("personal/teacher", &[name]), "name":name, "title":null, "role":null, "weeks":self.weeks})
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

/// Keep the original assignment only for a whole unchanged printed slot.
/// A changed teacher rotation must not inherit a previous merged meeting.
pub fn retain_bindings(previous: &[Lesson], next: &mut [Lesson]) {
    fn by_slot(rows: &[Lesson]) -> BTreeMap<Slot, Vec<usize>> {
        let mut slots = BTreeMap::new();
        for (i, row) in rows.iter().enumerate() {
            slots.entry(row.slot()).or_insert_with(Vec::new).push(i);
        }
        for group in slots.values_mut() {
            group.sort_by_cached_key(|&i| rows[i].evidence());
        }
        slots
    }
    let old = by_slot(previous);
    for (slot, group) in by_slot(next) {
        let Some(prior) = old.get(&slot) else {
            continue;
        };
        if group.len() == prior.len()
            && prior
                .iter()
                .zip(&group)
                .all(|(&i, &j)| previous[i].evidence() == next[j].evidence())
        {
            for (&i, j) in prior.iter().zip(group) {
                next[j].binding = previous[i].binding.clone();
            }
        }
    }
}

fn personal(rows: &[&Lesson]) -> Value {
    let mut weeks = BTreeMap::<&str, BTreeSet<u8>>::new();
    for row in rows {
        for teacher in row.teachers() {
            weeks.entry(teacher).or_default().extend(&row.weeks);
        }
    }
    let mut lesson = rows[0].evidence();
    lesson.teacher = weeks.keys().copied().collect::<Vec<_>>().join("、");
    lesson.weeks = rows
        .iter()
        .flat_map(|row| row.weeks.iter().copied())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect();
    let mut meeting = lesson.meeting();
    for teacher in meeting["teachers"].as_array_mut().unwrap() {
        teacher["weeks"] = json!(weeks[teacher["name"].as_str().unwrap()]);
    }
    meeting
}

/// A co-taught meeting can have a separate printed row for each teacher.
/// Combine different week ranges only with evidence of that exact meeting.
pub fn project(rows: &[Lesson], catalog: &[Value]) -> Value {
    if rows.is_empty() {
        return json!({"meetings":[], "local":0,"resolved":[]});
    }
    let mut slots = BTreeMap::new();
    for entry in catalog {
        if ![&entry["id"], &entry["teaching_class"]["id"]]
            .iter()
            .all(|id| id.as_str().is_some_and(|value| !value.is_empty()))
        {
            continue;
        }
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
    for (i, row) in rows.iter().enumerate() {
        groups
            .entry((row.slot(), row.binding.as_ref()))
            .or_insert_with(Vec::new)
            .push(i);
    }
    let mut local = 0;
    let mut meetings = Vec::new();
    let mut resolved = rows.to_vec();
    for ((index, saved), group) in groups {
        let entries = slots.get(&index).map(Vec::as_slice).unwrap_or_default();
        let group_rows = |indices: &[usize]| indices.iter().map(|&i| &rows[i]).collect::<Vec<_>>();
        let mut emit = |indices: &[usize], hits: &[&Value]| {
            let mut meeting = match hits {
                [one]
                    if saved.is_none_or(|held| {
                        one["id"] == held.id
                            && one["teaching_class"]["id"] == held.group
                            && held
                                .code
                                .as_ref()
                                .is_none_or(|code| one["course"]["code"] == *code)
                    }) =>
                {
                    (*one).clone()
                }
                _ => {
                    local += 1;
                    let mut m = personal(&group_rows(indices));
                    // Unanimous subject evidence is useful even when the group is unknown.
                    let code = saved.and_then(|held| held.code.as_deref()).or_else(|| {
                        consensus(hits.iter().map(|e| {
                            e["course"]["code"]
                                .as_str()
                                .filter(|c| !c.trim().is_empty())
                        }))
                    });
                    m["course"]["code"] = json!(code);
                    m
                }
            };
            if let Some(held) = saved {
                meeting["id"] = json!(held.id);
                meeting["teaching_class"]["id"] = json!(held.group);
            }
            let binding = Binding {
                id: meeting["id"].as_str().unwrap().to_owned(),
                group: meeting["teaching_class"]["id"].as_str().unwrap().to_owned(),
                code: meeting["course"]["code"].as_str().map(str::to_owned),
            };
            for &i in indices {
                resolved[i].binding = Some(binding.clone());
            }
            meetings.push(meeting);
        };
        let all = candidates(&group_rows(&group), entries);
        if saved.is_some()
            || all.len() == 1
            || group.iter().all(|&i| rows[i].weeks == rows[group[0]].weeks)
        {
            emit(&group, &all);
        } else {
            let mut by_weeks = BTreeMap::new();
            for i in group {
                by_weeks
                    .entry(&rows[i].weeks)
                    .or_insert_with(Vec::new)
                    .push(i);
            }
            for part in by_weeks.values() {
                emit(part, &candidates(&group_rows(part), entries));
            }
        }
    }
    json!({"meetings":meetings,"local":local,"resolved":resolved})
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
            binding: None,
            weeks,
        }
    }

    #[test]
    fn the_saved_teaching_group_survives_a_catalogue_outage_or_replacement() {
        let rows = vec![lesson("甲", vec![1, 2]), lesson("乙", vec![3, 4])];
        let mut taught = personal(&rows.iter().collect::<Vec<_>>());
        taught["id"] = json!("meeting");
        taught["teaching_class"]["id"] = json!("group");
        taught["course"]["code"] = json!("AB-1");
        let preview = project(&rows, std::slice::from_ref(&taught));
        let confirmed: Vec<Lesson> = serde_json::from_value(preview["resolved"].clone()).unwrap();
        assert_eq!(preview["meetings"], json!([taught]));
        assert_eq!(project(&confirmed, &[])["meetings"], preview["meetings"]);
        assert_eq!(project(&confirmed, std::slice::from_ref(&taught)), preview);
        let mut replacement = taught.clone();
        replacement["teaching_class"]["id"] = json!("replacement");
        replacement["course"]["code"] = json!("other");
        assert_eq!(
            project(&confirmed, &[replacement])["meetings"],
            preview["meetings"]
        );
        let mut again = rows.clone();
        again.reverse();
        retain_bindings(&confirmed, &mut again);
        assert_eq!(project(&again, &[])["meetings"], preview["meetings"]);
        let mut changed = rows;
        changed[0].weeks.push(5);
        retain_bindings(&confirmed, &mut changed);
        assert!(changed.iter().all(|r| r.binding.is_none()));
        assert_eq!(
            project(&changed, &[])["meetings"].as_array().unwrap().len(),
            2
        );
    }

    #[test]
    fn new_catalogue_evidence_does_not_reassign_a_personal_cutoff() {
        let item = lesson("甲", vec![1, 2, 3, 4]);
        let mut taught = item.meeting();
        taught["course"]["code"] = json!("AB-1");
        taught["id"] = json!("public-meeting");
        taught["teaching_class"]["id"] = json!("public-group");
        let first = project(&[item], &[]);
        let confirmed: Vec<Lesson> = serde_json::from_value(first["resolved"].clone()).unwrap();
        let seen = project(&confirmed, &[taught]);
        let after = &seen["meetings"][0];
        assert_eq!(after["id"], first["meetings"][0]["id"]);
        assert_eq!(
            after["teaching_class"],
            first["meetings"][0]["teaching_class"]
        );
        assert_eq!(after["course"]["code"], "AB-1");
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
            expected["resolved"][0]["binding"]["code"] = json!("0012");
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
