//! Public data decoded by consumers of the Rust crate. The resource version is pinned by the caller.
use crate::rooms::{Bell, FROM_OCCUPANTS, TIERS};
use crate::teaching::Term;
use chrono::{NaiveDate, NaiveTime, Timelike};
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::HashMap;

pub fn day(s: &str) -> Option<i32> {
    let d = NaiveDate::parse_from_str(s, "%Y-%m-%d").ok()?;
    if d.to_string() != s || s.len() != 10 {
        return None;
    }
    Some(
        d.signed_duration_since(NaiveDate::from_ymd_opt(1970, 1, 1)?)
            .num_days() as i32,
    )
}

pub fn minute(s: &str) -> Option<i32> {
    let t = NaiveTime::parse_from_str(s, "%H:%M").ok()?;
    if t.format("%H:%M").to_string() != s {
        return None;
    }
    Some((t.hour() * 60 + t.minute()) as i32)
}
pub fn place(id: &str) -> Option<&str> {
    (crate::rooms::address(id) == 2).then_some(id)
}

#[derive(Deserialize)]
pub struct Period {
    period: i32,
    start: String,
    end: String,
}

pub fn bell(periods: &[Period]) -> Option<Bell> {
    if periods.is_empty() {
        return None;
    }
    let mut bell = Bell::default();
    for p in periods {
        bell.insert(p.period, minute(&p.start)?, minute(&p.end)?)?;
    }
    Some(bell)
}

#[derive(Deserialize)]
struct Room {
    id: String,
    building: String,
    campus: String,
    kinds: Vec<String>,
    #[serde(default)]
    listed: bool,
}
#[derive(Deserialize)]
pub struct Rooms {
    pub term: String,
    rooms: Vec<Room>,
    pub periods: Vec<Period>,
}
#[derive(Deserialize)]
struct Occupant {
    periods: [i32; 2],
}
#[derive(Deserialize)]
pub struct Day {
    pub date: String,
    pub observed_at: Option<String>,
    free: Option<HashMap<i32, Vec<String>>>,
    occupied: HashMap<String, Vec<Occupant>>,
}
pub struct Selection<'a> {
    pub at: i32,
    pub minimum: i32,
    pub campus: Option<&'a str>,
    pub building: Option<&'a str>,
}
impl Rooms {
    pub fn available(&self, d: &Day, bell: &Bell, selection: Selection<'_>) -> Option<Vec<Value>> {
        let mut free = HashMap::<&str, i32>::new();
        if let Some(table) = &d.free {
            for (&p, ids) in table {
                bell.interval(p, p)?;
                for id in ids {
                    *free.entry(id).or_default() |= 1 << p;
                }
            }
        }
        let mut rows = vec![];
        for r in &self.rooms {
            if selection.campus.is_some_and(|v| v != r.campus)
                || selection.building.is_some_and(|v| v != r.building)
                || !r
                    .kinds
                    .iter()
                    .any(|kind| crate::rooms::classroom(r.listed, kind))
            {
                continue;
            }
            let mut spans: Vec<_> = d
                .occupied
                .get(&r.id)
                .into_iter()
                .flatten()
                .map(|v| v.periods)
                .collect();
            spans.sort_by_key(|p| p[0]);
            let mask = if d.free.is_some() {
                free.get(r.id.as_str()).copied().unwrap_or(0)
            } else {
                FROM_OCCUPANTS
            };
            let [tier, until, minutes, _] =
                bell.state(selection.at, mask, spans.as_flattened_mut())?;
            if !matches!(tier, 1..=3) || minutes < selection.minimum {
                continue;
            }
            rows.push(
                json!({"id":r.id,"campus":r.campus,"building":r.building,"place":place(&r.id),
                "tier":TIERS[tier as usize],"until":until,"minutes":minutes}),
            );
        }
        Some(rows)
    }
}

#[derive(Deserialize)]
struct Week {
    week: i32,
    start: String,
    end: String,
}
#[derive(Deserialize)]
pub struct Semester {
    pub term: String,
    pub observed_at: Option<String>,
    weeks: Vec<Week>,
}
#[derive(Deserialize)]
struct Range {
    start: String,
    end: String,
}
#[derive(Deserialize)]
pub struct Schedule {
    pub teaching: String,
    pub labs: bool,
    pub exams: bool,
}
#[derive(Deserialize)]
struct CalendarTerm {
    start: String,
    schedule: Option<Schedule>,
    holidays: Vec<Range>,
    events: Vec<Range>,
}
#[derive(Deserialize)]
pub struct Calendar {
    terms: Vec<CalendarTerm>,
}
impl Calendar {
    /// Breaks stay with the preceding term, including summer courses after the formal end.
    /// A missing set of teaching, lab or exam facts is never borrowed from a different term.
    pub fn schedule(&self, date: &str) -> Option<&Schedule> {
        let available = self.terms.iter().filter(|t| t.schedule.is_some());
        available
            .clone()
            .filter(|t| t.start.as_str() <= date)
            .max_by_key(|t| &t.start)
            .or_else(|| available.min_by_key(|t| &t.start))?
            .schedule
            .as_ref()
    }

    pub fn named(&self, term: &str) -> Option<&Schedule> {
        self.terms
            .iter()
            .filter_map(|t| t.schedule.as_ref())
            .find(|s| s.teaching == term)
    }
}
impl Semester {
    pub(crate) fn dates(&self) -> Option<Term> {
        let mut term = Term::default();
        for w in &self.weeks {
            term.week(w.week, day(&w.start)?, day(&w.end)?)?;
        }
        Some(term)
    }
    pub fn calendar(&self, calendar: &Calendar) -> Option<Term> {
        let mut term = self.dates()?;
        for item in calendar
            .terms
            .iter()
            .flat_map(|t| t.holidays.iter().chain(&t.events))
        {
            let (from, to) = (day(&item.start)?, day(&item.end)?);
            if !(0..=366).contains(&(to - from)) {
                return None;
            }
            for d in from..=to {
                term.holiday(d);
            }
        }
        Some(term)
    }
}

#[derive(Deserialize)]
pub struct Class {
    pub id: String,
}
#[derive(Deserialize)]
struct Meeting {
    id: String,
    course: Value,
    teaching_class: Class,
    weekday: i32,
    periods: [i32; 2],
    weeks: Vec<i32>,
    room: Option<String>,
    location: Option<String>,
    campus: Option<String>,
}
#[derive(Deserialize)]
pub struct Courses {
    pub class: Class,
    meetings: Vec<Meeting>,
}
impl Courses {
    pub fn on(&self, term: &Term, bell: &Bell, date: i32) -> Option<Vec<Value>> {
        let Some((week, weekday)) = term.teaching_day(date) else {
            return Some(vec![]);
        };
        self.meetings.iter().filter(|m|m.weekday==weekday && m.weeks.contains(&week)).map(|m|{
            let (start,end)=bell.interval(m.periods[0],m.periods[1])?;
            Some(json!({"id":m.id,"kind":"class","course":m.course,"teachingClass":m.teaching_class.id,
                "start":start,"end":end,"periods":m.periods,"campus":m.campus,"room":m.room,
                "place":m.room.as_deref().and_then(place),"location":m.location}))
        }).collect()
    }
}

#[derive(Deserialize)]
pub struct Labs {
    pub labs: Vec<Value>,
}
#[derive(Deserialize)]
pub struct Exams {
    pub exams: Vec<Value>,
}
/// Lab sessions and exam sittings are dated facts. Preserve their published identifiers and provenance.
pub fn dated(items: Vec<Value>, kind: &str, date: Option<&str>) -> Option<Vec<Value>> {
    let mut rows = vec![];
    for mut item in items {
        let on = item["date"].as_str()?;
        day(on)?;
        if date.is_some_and(|v| v != on) {
            continue;
        }
        item["id"].as_str()?;
        let start = minute(item["start"].as_str()?)?;
        let end = minute(item["end"].as_str()?)?;
        if end <= start {
            return None;
        }
        item["kind"] = json!(kind);
        item["place"] = json!(item["room"].as_str().and_then(place));
        item["start"] = json!(start);
        item["end"] = json!(end);
        rows.push(item);
    }
    Some(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn select_the_teaching_term_from_the_first_day_through_the_following_break() {
        let term = |start: &str, id: &str, exams| CalendarTerm {
            start: start.into(),
            schedule: Some(Schedule {
                teaching: id.into(),
                labs: exams,
                exams,
            }),
            holidays: Vec::new(),
            events: Vec::new(),
        };
        let calendar = Calendar {
            terms: vec![
                term("2027-02-22", "spring", false),
                term("2026-08-31", "fall", true),
            ],
        };
        for (date, name) in [
            ("2026-08-31", "fall"),
            ("2027-02-21", "fall"),
            ("2027-02-22", "spring"),
            ("2027-08-28", "spring"),
        ] {
            let schedule = calendar.schedule(date).unwrap();
            assert_eq!(schedule.teaching, name);
            assert!(std::ptr::eq(schedule, calendar.named(name).unwrap()));
            assert_eq!(schedule.exams, name == "fall");
        }
        assert!(calendar.named("other").is_none());
        assert!(Calendar { terms: vec![] }.schedule("2027-02-22").is_none());
    }

    #[test]
    fn campus_clock() {
        assert_eq!(day("1970-01-01"), Some(0));
        assert_eq!(day("2026-02-29"), None);
        assert_eq!(day("2026-1-10"), None);
        assert_eq!(minute("09:50"), Some(590));
        assert_eq!(minute("24:00"), None);
        assert_eq!(place("三牌楼:图408"), None);
        assert_eq!(place("仙林/教4-312"), Some("仙林/教4-312"));
    }
}
