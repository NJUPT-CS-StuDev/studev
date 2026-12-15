use crate::{import::ExamPlan, key, normalize, table, Result};
use chrono::{NaiveDate, NaiveTime};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

/// A single sitting, imported or confirmed by the student. Never retain a
/// filename, student identity, seat number, teaching group roster or notes.
#[derive(Clone, Serialize, Deserialize, Debug, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Seat {
    pub code: String,
    pub name: String,
    pub campus: String,
    pub location: String,
    pub date: String,
    pub start: String,
    pub end: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub confirmation: Option<crate::review::Confirmation>,
}

impl Seat {
    pub(crate) fn id(&self) -> String {
        self.key("personal/exam")
    }
    fn key(&self, kind: &str) -> String {
        key(
            kind,
            &[
                &self.subject(),
                &self.date,
                &self.start,
                &self.end,
                &normalize(&self.campus),
                &normalize(&self.location),
            ],
        )
    }
    // Raw and effective keys both have to remain available for a lossless undo.
    pub(crate) fn reserve(&self, active: &str, used: &mut BTreeSet<String>) -> Result<()> {
        let raw = self.id();
        if (raw != active && !used.insert(raw)) || !used.insert(active.to_owned()) {
            return Err("这场考试已在你的考表里。请先核对是否有重复添加的场次。".into());
        }
        Ok(())
    }
    pub(crate) fn subject(&self) -> String {
        if self.code.is_empty() {
            format!("name/{}", normalize(&self.name))
        } else {
            self.code.to_ascii_uppercase()
        }
    }

    pub(crate) fn valid_time(&self) -> bool {
        NaiveDate::parse_from_str(&self.date, "%Y-%m-%d").is_ok()
            && matches!((NaiveTime::parse_from_str(&self.start,"%H:%M"),NaiveTime::parse_from_str(&self.end,"%H:%M")), (Ok(a), Ok(b)) if a < b)
    }
    pub(crate) fn manual(mut self, term: &str) -> Result<Self> {
        self.name = self.name.trim().to_owned();
        self.code = self.code.trim().to_ascii_uppercase();
        self.location = self.location.trim().to_owned();
        self.campus = self.campus.trim().to_owned();
        if self.name.is_empty() {
            return Err("请填写考试科目。".into());
        }
        for (field, limit) in [
            (&self.name, 120),
            (&self.code, 40),
            (&self.campus, 40),
            (&self.location, 120),
        ] {
            if field.encode_utf16().count() > limit || field.chars().any(char::is_control) {
                return Err("请检查科目、课程代码、校区和考场的长度与格式。".into());
            }
        }
        let day = NaiveDate::parse_from_str(&self.date, "%Y-%m-%d")
            .map_err(|_| "请输入有效的考试日期，例如 2027-01-06。")?;
        if !term
            .split('-')
            .take(2)
            .any(|s| s == day.format("%Y").to_string())
        {
            return Err("考试日期和当前学年不符，请核对年份。".into());
        }
        let time = |s: &str| {
            NaiveTime::parse_from_str(s, "%H:%M").map_err(|_| "请输入有效的考试时间，例如 09:00。")
        };
        let (from, to) = (time(&self.start)?, time(&self.end)?);
        if from >= to {
            return Err("结束时间需要晚于开始时间。".into());
        }
        self.date = day.to_string();
        self.start = from.format("%H:%M").to_string();
        self.end = to.format("%H:%M").to_string();
        Ok(self)
    }
    fn matches(&self, row: &Value) -> bool {
        row["date"] == self.date
            && row["start"] == self.start
            && row["end"] == self.end
            && row["location"]
                .as_str()
                .is_some_and(|s| normalize(s) == normalize(&self.location))
            && row["campus"]
                .as_str()
                .is_some_and(|s| normalize(s) == normalize(&self.campus))
    }
    fn exam(&self) -> Value {
        json!({"id":self.id(),"classes":[],"course":{"code":(!self.code.is_empty()).then_some(&self.code),"name":self.name},
        "teacher":null,"campus":self.campus,"location":self.location,"room":null,
        "date":self.date,"start":self.start,"end":self.end,"students":null,"note":null,
        "source":"个人考表","kind":"event","subtype":"exam"})
    }
}

pub fn parse(bytes: &[u8], term: &str) -> Result<Vec<Seat>> {
    let columns = [
        "学年",
        "学期",
        "课程代码",
        "课程名称",
        "考试校区",
        "考试地点",
        "考试时间",
    ];
    let rows = table::exam_export(bytes, &columns)?;
    let mut seen = BTreeSet::new();
    let mut result = Vec::new();
    for (idx, row) in rows.iter().enumerate() {
        let n = idx + 2;
        let get = |i: usize| {
            row.get(i)
                .filter(|v| !v.is_empty() && v.len() <= 360 && !v.chars().any(char::is_control))
                .cloned()
                .ok_or_else(|| format!("第 {n} 行「{}」缺失或无效，未导入。", columns[i]))
        };
        let from = format!("{}-{}", get(0)?, get(1)?);
        if from != term {
            return Err(format!(
                "第 {n} 行学期与当前学期 {term} 不符，请核对教务查询条件。"
            ));
        }
        let raw = normalize(&get(6)?);
        let invalid = || format!("第 {n} 行考试时间不完整，请核对教务原表。");
        let (date, times) = raw
            .strip_suffix(')')
            .and_then(|s| s.split_once('('))
            .ok_or_else(invalid)?;
        let (start, end) = times.split_once('-').ok_or_else(invalid)?;
        let date = NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(|_| invalid())?;
        let start = NaiveTime::parse_from_str(start, "%H:%M").map_err(|_| invalid())?;
        let end = NaiveTime::parse_from_str(end, "%H:%M").map_err(|_| invalid())?;
        if start >= end
            || !term
                .split('-')
                .take(2)
                .any(|s| s == date.format("%Y").to_string())
        {
            return Err(invalid());
        }
        let seat = Seat {
            confirmation: None,
            code: get(2)?.to_ascii_uppercase(),
            name: get(3)?,
            campus: get(4)?,
            location: get(5)?,
            date: date.to_string(),
            start: start.format("%H:%M").to_string(),
            end: end.format("%H:%M").to_string(),
        };
        if !seen.insert(seat.id()) {
            return Err(format!("第 {n} 行与前面的考试重复，请核对后重新导出。"));
        }
        result.push(seat);
    }
    result.sort_by_key(|s| (s.date.clone(), s.start.clone(), s.code.clone()));
    Ok(result)
}

/// The public feed coalesces indistinguishable room rows. They remain separate
/// evidence for matching even though a room is shown only once.
pub(crate) fn copies(row: &Value) -> u64 {
    row.get("copies")
        .map_or(1, |count| count.as_u64().unwrap_or(0))
}

/// Code identifies a subject, never a sitting or a student. A new time or
/// another room is evidence for review, not evidence of personal attendance.
pub fn project(plan: &ExamPlan, catalog: Option<&[Value]>, reference: &[Value]) -> Result<Value> {
    let mut by_code: BTreeMap<String, Vec<&Value>> = BTreeMap::new();
    for e in catalog.unwrap_or_default() {
        if let Some(code) = e["course"]["code"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
        {
            by_code
                .entry(code.trim().to_ascii_uppercase())
                .or_default()
                .push(e)
        }
    }
    let mut unique = BTreeSet::new();
    let mut exams = Vec::new();
    let mut matched = Vec::new();
    let mut covered = BTreeSet::new();
    let mut pending = 0_usize;
    for (index, original) in plan.rows.iter().chain(&plan.added).enumerate() {
        let seat = original.effective();
        let id = seat.id();
        original.reserve(&id, &mut unique)?;
        let skipped = plan.skip.contains(&id);
        let added = index >= plan.rows.len();
        let candidates = by_code
            .get(&seat.code.to_ascii_uppercase())
            .map(Vec::as_slice)
            .unwrap_or_default();
        let same: Vec<_> = candidates
            .iter()
            .copied()
            .filter(|e| seat.matches(e))
            .collect();
        if added && !seat.code.is_empty() {
            for row in reference.iter().filter(|e| {
                e["course"]["code"]
                    .as_str()
                    .is_some_and(|code| code.eq_ignore_ascii_case(&seat.code))
                    && seat.matches(e)
            }) {
                if let Some(id) = row["id"].as_str() {
                    covered.insert(id);
                }
            }
        }
        let mut row = seat.exam();
        if added {
            row["source"] = json!("手动添加");
        }
        let exact = match same.as_slice() {
            [one] if copies(one) == 1 => Some(*one),
            _ => None,
        };
        if let Some(one) = exact {
            matched.push(&one["id"]);
            // Attendance choices are scoped to the printed sitting, even when
            // a release renumbers it or temporarily omits its public row.
            row = one.clone();
            row["id"] = json!(id);
        } else if catalog.is_some()
            && (!added || !candidates.is_empty() || original.confirmation.is_some())
        {
            if let Some(review) =
                crate::review::compare(original, &seat, candidates, !same.is_empty())
            {
                if !skipped {
                    row["review"] = review;
                    pending += 1;
                } else if plan.dismissed.get(&id).map(String::as_str) != review["revision"].as_str()
                {
                    // Changed evidence is a separate notice. It cannot revive a
                    // skipped sitting, count as pending or enter the calendar.
                    row["revisit"] = review;
                }
            }
        }
        if skipped {
            row["skipped"] = json!(true);
        }
        exams.push(row);
    }
    // An imported exam file is its own roster. With only manual additions,
    // supplement it with class rows not already represented by the same sitting.
    let retained: Vec<_> = reference
        .iter()
        .filter(|e| {
            plan.rows.is_empty()
                && !e["id"].as_str().is_some_and(|id| covered.contains(id))
                && !matched.contains(&&e["id"])
        })
        .collect();
    Ok(
        json!({"exams":exams,"matched":matched,"retained":retained,"pending":pending,
        "unavailable":(!plan.rows.is_empty() || !plan.added.is_empty()) && catalog.is_none()}),
    )
}

/// Class choices live in a different scope from an import or manual entry.
/// Keep the publisher's row id for provenance only. A changed closing time is
/// a different sitting even if the source kept the same id, and vice versa.
/// In: 48 scratch words, then NUL-separated UTF-16 fields. Out: key length and ASCII.
pub fn class_key(words: &mut [i32]) -> Option<()> {
    let (out, text) = words.split_at_mut_checked(48)?;
    let text = char::decode_utf16(text.iter().map(|n| *n as u16))
        .collect::<std::result::Result<String, _>>()
        .ok()?;
    let mut fields = text.split('\0');
    let id = fields.next()?;
    if id.starts_with("personal/") {
        out[0] = 0;
        return Some(());
    }
    let seat = Seat {
        code: fields.next()?.trim().into(),
        name: fields.next()?.into(),
        campus: fields.next()?.into(),
        location: fields.next()?.into(),
        date: fields.next()?.into(),
        start: fields.next()?.into(),
        end: fields.next()?.into(),
        confirmation: None,
    };
    if fields.next().is_some() || !seat.valid_time() {
        return None;
    }
    let key = seat.key("class/exam");
    out[0] = key.len() as i32;
    for (word, byte) in out[1..].iter_mut().zip(key.bytes()) {
        *word = i32::from(byte);
    }
    Some(())
}

/// Partition the visible sittings at the end of each half-open time interval.
/// In: current minute, scratch, then (days from today, start, end) in campus time.
/// Out: active/upcoming count, next change today, then the two ordered lists of input indices.
/// A change of section never changes attendance, reminders, or the underlying evidence.
pub fn agenda(words: &mut [i32]) -> Option<()> {
    let [now, next, items @ ..] = words else {
        return None;
    };
    if !(0..1440).contains(&*now) || !items.len().is_multiple_of(3) {
        return None;
    }
    *next = 1440;
    let mut order = Vec::with_capacity(items.len() / 3);
    let mut count = 0;
    for (i, row) in items.chunks_exact(3).enumerate() {
        let [day, start, end] = *row.first_chunk::<3>()?;
        if !(0..end).contains(&start) || end > 1440 {
            return None;
        }
        let ended = day < 0 || (day == 0 && end <= *now);
        if !ended {
            count += 1;
            if day == 0 {
                *next = (*next).min(end);
            }
        }
        order.push((ended, (day, start, end), i as i32));
    }
    order.sort_by(|(past, a, _), (other, b, _)| {
        past.cmp(other)
            .then_with(|| if *past { b.cmp(a) } else { a.cmp(b) })
    });
    *now = count;
    for (slot, (_, _, i)) in items.iter_mut().zip(order) {
        *slot = i;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    #[test]
    fn agenda_moves_each_sitting_once_at_its_end_even_when_others_overlap() {
        let cases = [
            (599, [4, 600, 2, 1, 4, 3, 0]),
            (600, [3, 660, 1, 4, 3, 2, 0]),
            (660, [1, 1440, 3, 1, 4, 2, 0]),
        ];
        for (minute, expected) in cases {
            let mut input = [
                minute, 0, -1, 610, 700, 0, 540, 660, 0, 480, 600, 1, 530, 620, 0, 540, 660,
            ];
            super::agenda(&mut input).unwrap();
            assert_eq!(input[..expected.len()], expected);
        }
        let mut empty = [0, 0];
        super::agenda(&mut empty).unwrap();
        assert_eq!(empty, [0, 1440]);
        assert!(super::agenda(&mut [1, 0, 1, 2, 2]).is_none());
        assert!(super::agenda(&mut [1, 0, 1, 2]).is_none());
    }

    use super::*;

    fn project(seats: &[Seat], catalog: Option<&[Value]>) -> Result<Value> {
        super::project(
            &ExamPlan {
                rows: seats.to_vec(),
                ..Default::default()
            },
            catalog,
            &[],
        )
    }
    fn record() -> Seat {
        Seat {
            confirmation: None,
            code: "C01".into(),
            name: "课程".into(),
            campus: "仙林".into(),
            location: "教1-101".into(),
            date: "2027-01-06".into(),
            start: "09:00".into(),
            end: "11:00".into(),
        }
    }

    #[test]
    fn class_attendance_tracks_the_sitting_not_publication_ids_or_personal_rows() {
        fn key(row: &Seat, id: &str) -> String {
            let text = [
                id,
                &row.code,
                &row.name,
                &row.campus,
                &row.location,
                &row.date,
                &row.start,
                &row.end,
            ]
            .join("\0");
            let mut input = vec![0; 48];
            input.extend(text.encode_utf16().map(i32::from));
            super::class_key(&mut input).unwrap();
            input[1..1 + input[0] as usize]
                .iter()
                .map(|n| *n as u8 as char)
                .collect()
        }
        let row = record();
        let old = key(&row, "source");
        assert!(old.starts_with("class/exam/"));
        assert_eq!(key(&row, &row.id()), "");
        assert_eq!(
            old,
            key(
                &Seat {
                    code: "c01".into(),
                    location: "教1 －101".into(),
                    ..row.clone()
                },
                "new"
            )
        );
        for changed in [
            Seat {
                end: "11:10".into(),
                ..row.clone()
            },
            Seat {
                start: "09:10".into(),
                ..row.clone()
            },
            Seat {
                date: "2027-01-07".into(),
                ..row.clone()
            },
            Seat {
                campus: "三牌楼".into(),
                ..row.clone()
            },
            Seat {
                location: "教1-102".into(),
                ..row.clone()
            },
            Seat {
                code: "C02".into(),
                ..row.clone()
            },
        ] {
            assert_ne!(key(&changed, "source"), old);
        }
    }

    #[test]
    fn manual_addition_replaces_only_its_exact_class_copy_even_without_the_full_sheet() {
        let own = record();
        let mut entry = own.exam();
        entry["id"] = json!("same");
        let mut other = own.exam();
        other["location"] = json!("另一间");
        other["id"] = json!("different");
        let result = super::project(
            &ExamPlan {
                added: vec![own],
                ..Default::default()
            },
            None,
            &[entry, other.clone()],
        )
        .unwrap();
        assert_eq!(result["retained"], json!([other]));
        assert_eq!(result["exams"][0]["source"], "手动添加");
        assert!(result["exams"][0]["review"].is_null());
    }

    #[test]
    fn only_a_unique_exact_sitting_matches_public_details() {
        let seat = record();
        let mut entry = seat.exam();
        entry["id"] = json!("one");
        entry["room"] = json!("building/101");
        let seats = std::slice::from_ref(&seat);
        let actual = project(seats, Some(&[entry.clone()])).unwrap();
        assert_eq!(actual["matched"], json!(["one"]));
        assert_eq!(actual["exams"][0]["room"], "building/101");
        assert!(actual["exams"][0].get("review").is_none());
        let offline = project(seats, None).unwrap();
        assert_eq!(offline["unavailable"], true);
        assert!(offline["exams"][0]["review"].is_null());
        assert_eq!(offline["exams"][0]["date"], seat.date);
        assert_eq!(offline["exams"][0]["location"], seat.location);
        assert_eq!(actual["exams"][0]["id"], seat.id());
        assert_eq!(
            project(seats, Some(&[])).unwrap()["exams"][0]["review"]["reason"],
            "unlisted"
        );
        let mut second = entry.clone();
        second["id"] = json!("two");
        let mut repeated = entry.clone();
        repeated["copies"] = json!(2);
        let collapsed = project(seats, Some(&[repeated.clone()])).unwrap();
        let ambiguous = project(seats, Some(&[entry, second.clone()])).unwrap();
        assert_eq!(ambiguous, collapsed);
        repeated["copies"] = json!(3);
        assert_ne!(
            collapsed["exams"][0]["review"]["revision"],
            project(seats, Some(&[repeated])).unwrap()["exams"][0]["review"]["revision"]
        );
        assert_eq!(ambiguous["exams"][0]["review"]["reason"], "ambiguous");
        assert_eq!(
            ambiguous["exams"][0]["review"]["sessions"]
                .as_array()
                .unwrap()
                .len(),
            1
        );
        assert!(ambiguous["exams"][0]["room"].is_null());
        for k in ["start", "date", "end", "campus", "location"] {
            let mut changed = second.clone();
            changed[k] = json!("changed");
            let result = project(seats, Some(&[changed])).unwrap();
            assert_eq!(result["exams"][0]["review"]["reason"], "different");
            assert_eq!(result["exams"][0][k], seat.exam()[k]);
            assert_eq!(result["exams"][0]["id"], seat.id());
            assert_eq!(result["matched"], json!([]));
        }
        assert!(project(&[seat.clone(), seat], Some(&[])).is_err());
    }
}
