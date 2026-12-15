use crate::{key, normalize, table, Result};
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
}

impl Seat {
    pub(crate) fn id(&self) -> String {
        key(
            "exam",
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
            code: get(2)?,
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

/// Code identifies a subject, never a sitting or a student. A new time or
/// another room is evidence for review, not evidence of personal attendance.
pub fn project(
    seats: &[Seat],
    manual: &[Seat],
    catalog: Option<&[Value]>,
    reference: &[Value],
) -> Result<Value> {
    let mut by_code: BTreeMap<&str, Vec<&Value>> = BTreeMap::new();
    for e in catalog.unwrap_or_default() {
        if let Some(code) = e["course"]["code"].as_str() {
            by_code.entry(code).or_default().push(e)
        }
    }
    let mut unique = BTreeSet::new();
    let mut exams = Vec::new();
    let mut matched = Vec::new();
    let mut covered = BTreeSet::new();
    for (index, seat) in seats.iter().chain(manual).enumerate() {
        let added = index >= seats.len();
        if !unique.insert(seat.id()) {
            return Err("这场考试已在个人考表中，请勿重复添加。".into());
        }
        let candidates = by_code
            .get(seat.code.as_str())
            .map(Vec::as_slice)
            .unwrap_or_default();
        let same: Vec<_> = candidates
            .iter()
            .copied()
            .filter(|e| seat.matches(e))
            .collect();
        if added && !seat.code.is_empty() {
            for row in reference
                .iter()
                .filter(|e| e["course"]["code"] == seat.code && seat.matches(e))
            {
                if let Some(id) = row["id"].as_str() {
                    covered.insert(id);
                }
            }
        }
        let mut row = seat.exam();
        if added {
            row["source"] = json!("手动添加");
        }
        if let [one] = same.as_slice() {
            matched.push(&one["id"]);
            // Attendance choices are scoped to the printed sitting, even when
            // a release renumbers it or temporarily omits its public row.
            row = (*one).clone();
            row["id"] = json!(seat.id());
        } else if catalog.is_some() && (!added || !candidates.is_empty()) {
            let reason = if candidates.is_empty() {
                "unlisted"
            } else if same.is_empty() {
                "different"
            } else {
                "ambiguous"
            };
            let mut options: Vec<_> = candidates
                .iter()
                .map(|e| {
                    format!(
                        "{} {}–{} {} {}",
                        e["date"].as_str().unwrap_or_default(),
                        e["start"].as_str().unwrap_or_default(),
                        e["end"].as_str().unwrap_or_default(),
                        e["campus"].as_str().unwrap_or_default(),
                        e["location"].as_str().unwrap_or_default()
                    )
                })
                .collect();
            options.sort();
            options.dedup();
            row["review"] = json!({"reason":reason,"options":options});
        }
        exams.push(row);
    }
    Ok(json!({"exams":exams,"matched":matched,"covered":covered,
        "unavailable":(!seats.is_empty() || !manual.is_empty()) && catalog.is_none()}))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn project(seats: &[Seat], catalog: Option<&[Value]>) -> Result<Value> {
        super::project(seats, &[], catalog, &[])
    }
    fn record() -> Seat {
        Seat {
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
    fn manual_addition_replaces_only_its_exact_class_copy_even_without_the_full_sheet() {
        let own = record();
        let mut entry = own.exam();
        entry["id"] = json!("same");
        let mut other = own.exam();
        other["location"] = json!("另一间");
        other["id"] = json!("different");
        let result =
            super::project(&[], std::slice::from_ref(&own), None, &[entry, other]).unwrap();
        assert_eq!(result["covered"], json!(["same"]));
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
        let ambiguous = project(seats, Some(&[entry, second.clone()])).unwrap();
        assert_eq!(ambiguous["exams"][0]["review"]["reason"], "ambiguous");
        assert_eq!(
            ambiguous["exams"][0]["review"]["options"]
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
