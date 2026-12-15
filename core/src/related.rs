//! Link the student's effective courses to sittings without inferring
//! attendance. Only explicit choices and imported rows reach the timeline.
use crate::{exams::Seat, normalize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

fn text<'a>(row: &'a Value, name: &str) -> &'a str {
    row[name].as_str().unwrap_or_default().trim()
}

#[derive(Ord, PartialOrd, Eq, PartialEq)]
struct Subject {
    code: String,
    name: String,
    campus: String,
}
impl Subject {
    fn of(row: &Value) -> Self {
        Self {
            code: text(&row["course"], "code").to_ascii_uppercase(),
            name: normalize(text(&row["course"], "name")),
            campus: normalize(text(row, "campus")),
        }
    }

    fn link(&self, other: &Self) -> Option<&'static str> {
        let same_campus =
            self.campus == other.campus || self.campus.is_empty() || other.campus.is_empty();
        if !self.code.is_empty() && !other.code.is_empty() {
            return (self.code == other.code).then_some(if same_campus {
                "code"
            } else {
                "campus"
            });
        }
        (same_campus && !self.name.is_empty() && self.name == other.name).then_some("name")
    }
}

/// All inputs belong to one semester. A link to a class shown as a
/// reference is still only a link. Never feed suggestions back into links.
pub fn related(meetings: &[Value], exams: &[Value], catalog: Option<&[Value]>) -> Value {
    let mut subjects = BTreeMap::<Subject, BTreeSet<&str>>::new();
    for meeting in meetings {
        let id = text(&meeting["teaching_class"], "id");
        if !id.is_empty() {
            subjects.entry(Subject::of(meeting)).or_default().insert(id);
        }
    }
    let mut links = BTreeSet::new();
    let mut known = BTreeSet::new();
    for exam in exams {
        let subject = Subject::of(exam);
        let id = text(exam, "id");
        for (candidate, groups) in &subjects {
            if let Some(basis) = candidate.link(&subject) {
                for group in groups {
                    links.insert((*group, id, basis));
                }
            }
        }
        known.insert(subject);
    }
    // Index complete tuples. Even unanimous time does not identify a room,
    // nor does a single published room prove the student will sit there.
    let mut options = BTreeMap::<(String, String), BTreeMap<String, Seat>>::new();
    for row in catalog.unwrap_or_default() {
        let subject = Subject::of(row);
        if subject.name.is_empty() || known.contains(&subject) {
            continue;
        }
        let seat = Seat {
            confirmation: None,
            code: subject.code.clone(),
            name: text(&row["course"], "name").into(),
            campus: text(row, "campus").into(),
            location: text(row, "location").into(),
            date: text(row, "date").into(),
            start: text(row, "start").into(),
            end: text(row, "end").into(),
        };
        if seat.location.is_empty() || seat.campus.is_empty() || !seat.valid_time() {
            continue;
        }
        options
            .entry((subject.campus, seat.subject()))
            .or_default()
            .entry(seat.id())
            .and_modify(|existing| {
                if seat.name < existing.name {
                    *existing = seat.clone();
                }
            })
            .or_insert(seat);
    }
    let mut suggestions = Vec::new();
    for ((campus, _), entries) in options {
        let subjects_in_sheet = entries
            .values()
            .map(|s| Subject {
                code: s.code.clone(),
                name: normalize(&s.name),
                campus: campus.clone(),
            })
            .collect::<BTreeSet<_>>();
        let Some(basis) = subjects
            .keys()
            .flat_map(|course| subjects_in_sheet.iter().filter_map(|s| course.link(s)))
            .min_by_key(|method| match *method {
                "code" => 0,
                "campus" => 1,
                _ => 2,
            })
        else {
            continue;
        };
        if known.iter().any(|held| {
            subjects_in_sheet
                .iter()
                .any(|s| held.link(s) == Some("code"))
        }) {
            continue;
        }
        let mut seats: Vec<_> = entries.into_values().collect();
        seats.sort_by(|a, b| {
            (&a.date, &a.start, &a.end, &a.location).cmp(&(&b.date, &b.start, &b.end, &b.location))
        });
        let sessions: BTreeSet<_> = seats.iter().map(|s| (&s.date, &s.start, &s.end)).collect();
        let Some(subject) = subjects_in_sheet.first() else {
            continue;
        };
        suggestions.push(json!({
            "basis":basis, "sessions":sessions.len(), "options":seats,
            "name":subject.name, "code":subject.code, "campus":subject.campus,
        }));
    }
    json!({
        "links":links.into_iter().map(|(group, exam, basis)| json!({"group":group, "exam":exam,"basis":basis})).collect::<Vec<_>>(),
        "suggestions":suggestions
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    fn subject(code: &str, group: &str) -> Value {
        json!({"course":{"name":"实验课","code":code},"teaching_class":{"id":group},"campus":"仙林"})
    }
    fn sitting(code: &str, id: &str, day: &str, room: &str) -> Value {
        json!({"id":id,"course":{"name":"实验课","code":code},"date":day,"start":"09:00","end":"10:00","campus":"仙林","location":room})
    }

    #[test]
    fn all_rooms_and_sessions_survive_without_claiming_a_personal_sitting() {
        let m = subject("A", "g");
        let a = sitting("A", "a", "2026-06-24", "教1");
        let b = sitting("A", "b", "2026-06-24", "教2");
        let mut c = sitting("A", "c", "2026-07-01", "教3");
        c["course"]["name"] = json!("实验课（机考）");
        let other = sitting("B", "d", "2026-06-24", "教4");
        let rows = std::slice::from_ref(&m);
        for (seats, count, sessions) in [
            (vec![a.clone()], 1, 1),
            (vec![a.clone(), b.clone()], 2, 1),
            (
                vec![a.clone(), b.clone(), a.clone(), c.clone(), other.clone()],
                3,
                2,
            ),
        ] {
            let result = related(rows, &[], Some(&seats));
            assert_eq!(result["links"], json!([]));
            assert_eq!(result["suggestions"].as_array().unwrap().len(), 1);
            let group = &result["suggestions"][0];
            assert_eq!(group["sessions"], sessions);
            assert_eq!(group["options"].as_array().unwrap().len(), count);
            let mut reversed = seats.clone();
            reversed.reverse();
            assert_eq!(result, related(rows, &[], Some(&reversed)));
        }
        let result = related(rows, &[a.clone(), c], Some(&[b, other]));
        assert_eq!(result["links"].as_array().unwrap().len(), 2);
        assert_eq!(result["suggestions"], json!([]));
    }

    #[test]
    fn weak_evidence_stays_visible_as_such_even_without_any_public_feed() {
        let a = sitting("A", "e", "2026-12-15", "教1");
        let mut remote = subject("A", "remote");
        remote["campus"] = json!("三牌楼");
        let m = [
            subject("", "name"),
            subject("B", "wrong"),
            remote,
            subject("A", "right"),
            subject("A", "right"),
        ];
        let result = related(&m, std::slice::from_ref(&a), None);
        assert_eq!(
            result["links"],
            json!([
                {"group":"name","exam":"e","basis":"name"},
                {"group":"remote","exam":"e","basis":"campus"},
                {"group":"right","exam":"e","basis":"code"}
            ])
        );
        assert_eq!(result["suggestions"], json!([]));
        assert_eq!(
            related(&m[..1], &[], Some(&[a]))["suggestions"][0]["basis"],
            "name"
        );
    }
}
