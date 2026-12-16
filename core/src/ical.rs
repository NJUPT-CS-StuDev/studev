//! Serialize a selected calendar. The caller supplies the timestamp and the
//! attended entries. This module never consults the clock, a device or a file.
use crate::Result;
use chrono::{DateTime, Datelike, NaiveDate, TimeDelta, Utc};

#[derive(serde::Deserialize, Default)]
pub struct Entry {
    pub uid: String,
    pub summary: String,
    pub date: String,
    pub start: Option<i32>,
    pub end: Option<i32>,
    /// Last included day of an all-day entry.
    pub last: Option<String>,
    /// Last local occurrence of a weekly series, and any skipped dates.
    pub until: Option<String>,
    pub skip: Option<Vec<String>>,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub description: String,
    /// Minutes before the start. Negative numbers mean minutes afterwards.
    pub reminders: Option<Vec<i32>>,
    #[serde(default)]
    pub transparent: bool,
}

const ZONE: &str = "X-WR-TIMEZONE:Asia/Shanghai\r\nBEGIN:VTIMEZONE\r\nTZID:Asia/Shanghai\r\nBEGIN:STANDARD\r\nDTSTART:19700101T000000\r\nTZOFFSETFROM:+0800\r\nTZOFFSETTO:+0800\r\nTZNAME:CST\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n";
const INVALID: &str = "请检查日历中的日期和时间。";

fn day(raw: &str) -> Result<NaiveDate> {
    let date = NaiveDate::parse_from_str(raw, "%Y-%m-%d").map_err(|_| INVALID)?;
    if date.year() < 1 || date.year() > 9999 || raw != date.to_string() {
        return Err(INVALID.into());
    }
    Ok(date)
}

fn local(date: NaiveDate, minutes: i32) -> Result<String> {
    let time = date
        .and_hms_opt(0, 0, 0)
        .unwrap()
        .checked_add_signed(TimeDelta::minutes(minutes.into()))
        .ok_or(INVALID)?;
    if !(1..=9999).contains(&time.year()) {
        return Err(INVALID.into());
    }
    Ok(time.format("%Y%m%dT%H%M%S").to_string())
}

fn text(raw: &str) -> Result<String> {
    let mut out = String::with_capacity(raw.len());
    let mut chars = raw.chars().peekable();
    while let Some(c) = chars.next() {
        match c {
            '\r' => {
                chars.next_if_eq(&'\n');
                out.push_str("\\n");
            }
            '\n' | '\u{85}' | '\u{2028}' | '\u{2029}' => out.push_str("\\n"),
            '\\' | ';' | ',' => {
                out.push('\\');
                out.push(c);
            }
            _ if c.is_control() && c != '\t' => return Err("日历文字包含无效字符。".into()),
            _ => out.push(c),
        }
    }
    Ok(out)
}

/// The leading space on continuation lines counts toward the 75-byte limit.
fn line(out: &mut String, mut value: &str) {
    let mut limit = 75;
    while value.len() > limit {
        let mut end = limit;
        while !value.is_char_boundary(end) {
            end -= 1;
        }
        out.push_str(&value[..end]);
        out.push_str("\r\n ");
        value = &value[end..];
        limit = 74;
    }
    out.push_str(value);
    out.push_str("\r\n");
}

fn timing(out: &mut String, e: &Entry) -> Result<()> {
    let first = day(&e.date)?;
    let skip = e.skip.as_deref().unwrap_or_default();
    match (e.start, e.end) {
        (None, None) if e.until.is_none() && skip.is_empty() => {
            let last = e.last.as_deref().map(day).transpose()?.unwrap_or(first);
            let after = last.succ_opt().ok_or(INVALID)?;
            if last < first || after.year() > 9999 {
                return Err(INVALID.into());
            }
            line(
                out,
                &format!("DTSTART;VALUE=DATE:{}", first.format("%Y%m%d")),
            );
            line(out, &format!("DTEND;VALUE=DATE:{}", after.format("%Y%m%d")));
        }
        (Some(start), Some(end))
            if e.last.is_none() && start >= 0 && start < end && end <= 1440 =>
        {
            line(
                out,
                &format!("DTSTART;TZID=Asia/Shanghai:{}", local(first, start)?),
            );
            line(
                out,
                &format!("DTEND;TZID=Asia/Shanghai:{}", local(first, end)?),
            );
            if let Some(date) = e.until.as_deref() {
                let last = day(date)?;
                if last < first {
                    return Err(INVALID.into());
                }
                line(
                    out,
                    &format!("RRULE:FREQ=WEEKLY;UNTIL={}Z", local(last, end - 480)?),
                );
                if !skip.is_empty() {
                    let dates = skip
                        .iter()
                        .map(|d| local(day(d)?, start))
                        .collect::<Result<Vec<_>>>()?;
                    line(
                        out,
                        &format!("EXDATE;TZID=Asia/Shanghai:{}", dates.join(",")),
                    );
                }
            } else if !skip.is_empty() {
                return Err(INVALID.into());
            }
        }
        _ => return Err(INVALID.into()),
    }
    Ok(())
}

pub fn file(name: &str, entries: &[Entry], stamp: &str) -> Result<String> {
    let stamp = DateTime::parse_from_rfc3339(stamp)
        .map_err(|_| INVALID)?
        .with_timezone(&Utc);
    if !(1..=9999).contains(&stamp.year()) {
        return Err(INVALID.into());
    }
    let dtstamp = format!("DTSTAMP:{}", stamp.format("%Y%m%dT%H%M%SZ"));
    let mut out = String::from(
        "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//studev//ZH-CN\r\nCALSCALE:GREGORIAN\r\n",
    );
    line(&mut out, &format!("X-WR-CALNAME:{}", text(name)?));
    out.push_str(ZONE);
    for e in entries {
        let summary = text(&e.summary)?;
        out.push_str("BEGIN:VEVENT\r\n");
        line(&mut out, &format!("UID:{}@studev", text(&e.uid)?));
        line(&mut out, &dtstamp);
        timing(&mut out, e)?;
        line(&mut out, &format!("SUMMARY:{summary}"));
        if e.transparent {
            out.push_str("TRANSP:TRANSPARENT\r\n");
        }
        if !e.location.is_empty() {
            line(&mut out, &format!("LOCATION:{}", text(&e.location)?));
        }
        if !e.description.is_empty() {
            line(&mut out, &format!("DESCRIPTION:{}", text(&e.description)?));
        }
        for &minutes in e.reminders.as_deref().unwrap_or_default() {
            out.push_str("BEGIN:VALARM\r\nACTION:DISPLAY\r\n");
            line(&mut out, &format!("DESCRIPTION:{summary}"));
            let sign = if minutes < 0 { "" } else { "-" };
            line(
                &mut out,
                &format!("TRIGGER:{sign}PT{}M", minutes.unsigned_abs()),
            );
            out.push_str("END:VALARM\r\n");
        }
        out.push_str("END:VEVENT\r\n");
    }
    out.push_str("END:VCALENDAR\r\n");
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn serialize(fields: serde_json::Value) -> Result<String> {
        let request = json!({"kind":"ical","name":"StuDev","stamp":"2026-11-08T08:00:00.123+08:00","entries":fields});
        let reply = crate::run(&serde_json::to_vec(&request).unwrap(), &[])?;
        Ok(reply["text"].as_str().unwrap().to_owned())
    }

    #[test]
    fn calendar_matches_the_existing_lesson_alarm_and_day_off_cases() {
        let value=serialize(json!([
            {"uid":"m","summary":"操作系统基础","date":"2026-09-01","location":"教4-309","start":480,"end":575,
             "until":"2026-09-22","skip":["2026-09-15"],"reminders":[15]},
            {"uid":"exam","summary":"待核对 · 考试 · 离散数学","date":"2026-11-11","description":"请核对教务系统",
             "start":810,"end":920,"reminders":[1050,60]},
            {"uid":"off","summary":"运动会 · 不上课","date":"2026-10-23","last":"2026-10-24"},
            {"uid":"due","summary":"截止","date":"2026-12-31","reminders":[0,-600],"transparent":true}
        ])).unwrap();
        for s in [
            "DTSTAMP:20261108T000000Z",
            "DTSTART;TZID=Asia/Shanghai:20260901T080000",
            "RRULE:FREQ=WEEKLY;UNTIL=20260922T013500Z",
            "EXDATE;TZID=Asia/Shanghai:20260915T080000",
            "LOCATION:教4-309",
            "SUMMARY:待核对 · 考试 · 离散数学",
            "DESCRIPTION:请核对教务系统",
            "TRIGGER:-PT1050M",
            "TRIGGER:-PT60M",
            "TRIGGER:-PT0M",
            "TRIGGER:PT600M",
            "DTSTART;VALUE=DATE:20261023\r\nDTEND;VALUE=DATE:20261025",
            "DTEND;VALUE=DATE:20270101",
            "TRANSP:TRANSPARENT",
        ] {
            assert!(value.contains(s), "{s}")
        }
        assert_eq!(
            value
                .matches("DESCRIPTION:待核对 · 考试 · 离散数学")
                .count(),
            2
        );
        assert!(value.ends_with("END:VCALENDAR\r\n"));
    }

    #[test]
    fn no_input_can_start_a_content_line_or_break_a_utf8_code_point() {
        let malicious = "a,b;c\\\r\nEND:VEVENT\rBEGIN:VEVENT\nX:恶意\u{2028}换行";
        let e = Entry {
            uid: malicious.into(),
            summary: "课程🌻".repeat(60),
            location: malicious.into(),
            description: malicious.into(),
            date: "2028-02-29".into(),
            start: Some(1439),
            end: Some(1440),
            reminders: Some(vec![0]),
            ..Entry::default()
        };
        let file = file(malicious, &[e], "2027-01-01T00:00:00Z").unwrap();
        assert!(file
            .split("\r\n")
            .all(|s| s.len() <= 75 && !s.contains(['\r', '\n'])));
        assert_eq!(file.matches("\r\nBEGIN:VEVENT\r\n").count(), 1);
        let unfolded = file.replace("\r\n ", "");
        assert_eq!(
            unfolded
                .matches(r"a\,b\;c\\\nEND:VEVENT\nBEGIN:VEVENT\nX:恶意\n换行")
                .count(),
            4
        );
        assert!(unfolded.contains(&format!("SUMMARY:{}", "课程🌻".repeat(60))));
        assert!(unfolded.contains("DTEND;TZID=Asia/Shanghai:20280301T000000"));
    }

    #[test]
    fn rejects_bad_dates_and_incomplete_intervals() {
        let base = json!({"uid":"a","summary":"b","date":"2027-01-01","start":300,"end":360,"until":"2027-01-08"});
        assert!(serialize(json!([base]))
            .unwrap()
            .contains("UNTIL=20270107T220000Z"));
        for (key, v) in [
            ("start", json!(360)),
            ("end", json!(null)),
            ("date", json!("2027-02-29")),
            ("skip", json!(["2027-01-02\r\nBEGIN:VEVENT"])),
            ("until", json!("2026-12-30")),
        ] {
            let mut entry = base.clone();
            entry[key] = v;
            assert!(serialize(json!([entry])).is_err());
        }
    }
}
