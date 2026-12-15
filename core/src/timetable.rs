//! NJUPT exports only PDF for a student's timetable. The two iText layouts
//! contain the same UCS-2 text. Read the printed labels, never the student header.
use crate::courses::Lesson;
use crate::{
    workbook::{self, MAX_FILE},
    Result,
};
use flate2::read::ZlibDecoder;
use regex::{bytes, Regex};
use std::{collections::BTreeSet, io::Read};

const BAD: &str =
    "无法完整识别课表。请在本科教务系统的个人课表查询选择本学期，切换到列表，点击「输出PDF」。";
const DAYS: [&str; 7] = [
    "星期一",
    "星期二",
    "星期三",
    "星期四",
    "星期五",
    "星期六",
    "星期日",
];

struct Text {
    x: f32,
    value: String,
}

fn string(input: &[u8]) -> Result<String> {
    let mut bytes = Vec::new();
    let mut input = input.iter().copied();
    while let Some(byte) = input.next() {
        bytes.push(if byte == b'\\' {
            match input.next().ok_or(BAD)? {
                b'n' => 10,
                b'r' => 13,
                b'b' => 8,
                b'f' => 12,
                b't' => 9,
                c @ (b'(' | b')' | b'\\') => c,
                _ => return Err(BAD.into()),
            }
        } else {
            byte
        });
    }
    if bytes.len() % 2 != 0 || bytes.len() > 4096 {
        return Err(BAD.into());
    }
    String::from_utf16(
        &bytes
            .chunks_exact(2)
            .map(|c| u16::from_be_bytes([c[0], c[1]]))
            .collect::<Vec<_>>(),
    )
    .map_err(|_| BAD.into())
}

fn text(bytes: &[u8]) -> Result<Vec<Text>> {
    if bytes.len() > MAX_FILE
        || !bytes.starts_with(b"%PDF-")
        || !bytes.windows(12).any(|w| w == b"UniGB-UCS2-H")
    {
        return Err(BAD.into());
    }
    let stream = bytes::Regex::new(r"(?-u:\bstream\r?\n)").unwrap();
    let token=bytes::Regex::new(r"(?-u:1 0 0 1 ([0-9.]+) [0-9.]+ Tm\r?\n(?:/F[0-9]+ [0-9.]+ Tf\r?\n)?(?:2 Tr\r?\n[0-9.]+ w\r?\n)?\(((?:\\[\s\S]|[^\\()])*)\)Tj)").unwrap();
    let mut lines = Vec::new();
    let mut budget = 2 * 1024 * 1024u64;
    for (n, part) in stream.find_iter(bytes).enumerate() {
        if n > 20 {
            return Err(BAD.into());
        }
        let mut commands = Vec::new();
        ZlibDecoder::new(&bytes[part.end()..])
            .take(budget + 1)
            .read_to_end(&mut commands)
            .map_err(|_| BAD)?;
        budget = budget.checked_sub(commands.len() as u64).ok_or(BAD)?;
        let before = lines.len();
        for cap in token.captures_iter(&commands) {
            let x = std::str::from_utf8(&cap[1])
                .map_err(|_| BAD)?
                .parse()
                .map_err(|_| BAD)?;
            lines.push(Text {
                x,
                value: string(&cap[2])?,
            });
        }
        if lines.len() - before != commands.windows(3).filter(|w| *w == b")Tj").count()
            || lines.len() > 3500
        {
            return Err(BAD.into());
        }
    }
    Ok(lines)
}

fn number(value: &str) -> Result<u8> {
    value
        .parse::<u8>()
        .ok()
        .filter(|n| (1..=30).contains(n))
        .ok_or_else(|| BAD.into())
}
fn range(value: &str) -> Result<[u8; 2]> {
    let (a, b) = value.split_once('-').unwrap_or((value, value));
    let (a, b) = (number(a)?, number(b)?);
    if a > b {
        return Err(BAD.into());
    }
    Ok([a, b])
}
fn weeks(raw: &str) -> Result<Vec<u8>> {
    let mut weeks = BTreeSet::new();
    for part in raw.split([',', '，', '、']) {
        let (span, filter) = part.split_once('周').ok_or(BAD)?;
        let [first, last] = range(span.trim_start_matches('第'))?;
        match filter {
            "" => weeks.extend(first..=last),
            "(单)" | "（单）" => weeks.extend((first..=last).filter(|n| n % 2 == 1)),
            "(双)" | "（双）" => weeks.extend((first..=last).filter(|n| n % 2 == 0)),
            _ => return Err(BAD.into()),
        }
    }
    if weeks.is_empty() {
        return Err(BAD.into());
    }
    Ok(weeks.into_iter().collect())
}

fn lesson(name: &str, day: usize, periods: &str, details: &str) -> Result<Lesson> {
    let details = details.replace(' ', "");
    let (span, fields) = details.split_once('/').ok_or(BAD)?;
    let label = |key: &str| {
        fields
            .split('/')
            .find_map(|s| s.strip_prefix(key))
            .map(str::to_string)
            .ok_or_else(|| BAD.to_string())
    };
    let periods = range(periods)?;
    let name = name.trim().to_string();
    if name.is_empty() || name.len() > 360 || periods[1] > 20 || day >= 7 {
        return Err(BAD.into());
    }
    Ok(Lesson {
        name,
        weekday: day as u8 + 1,
        periods,
        weeks: weeks(span)?,
        campus: label("校区:")?,
        location: label("场地:")?,
        teacher: label("教师:")?,
    })
}

fn list(lines: &[Text]) -> Result<Vec<Lesson>> {
    let mut day = 7;
    let mut periods = "";
    let mut name = String::new();
    let mut rows = Vec::new();
    let slot = Regex::new("^[0-9]{1,2}(-[0-9]{1,2})?$").unwrap();
    for line in lines {
        let value = line.value.trim();
        if let Some(d) = DAYS.iter().position(|v| *v == value) {
            day = d;
            periods = "";
            continue;
        }
        if day == 7 {
            continue;
        }
        if slot.is_match(value) && name.is_empty() {
            periods = value;
            continue;
        }
        if let Some(details) = value.strip_prefix("周数:") {
            rows.push(lesson(&name, day, periods, details)?);
            name.clear();
        } else {
            name.push_str(value)
        }
    }
    Ok(rows)
}

fn grid(lines: &[Text], first: usize) -> Result<Vec<Lesson>> {
    let header = lines.get(first..first + 7).ok_or(BAD)?;
    if !header.iter().map(|t| &t.value).eq(DAYS) {
        return Err(BAD.into());
    }
    let width = (header[6].x - header[0].x) / 6.0;
    if width < 20.0 {
        return Err(BAD.into());
    }
    let mut cells: Vec<(usize, String)> = Vec::new();
    let mut begin = true;
    for line in &lines[first + 7..] {
        let col = ((line.x - header[0].x) / width).round();
        if !(0.0..=6.0).contains(&col) || line.value.trim().is_empty() {
            begin = true;
            continue;
        }
        let day = col as usize;
        if begin || cells.last().is_none_or(|c| c.0 != day) {
            cells.push((day, String::new()));
            begin = false
        }
        cells.last_mut().unwrap().1.push_str(&line.value);
    }
    let cell = Regex::new(r"^(.+)\(([0-9]+(?:-[0-9]+)?)节\)(.+)$").unwrap();
    let mut rows = Vec::new();
    for (day, value) in cells {
        let c = cell.captures(&value).ok_or(BAD)?;
        rows.push(lesson(&c[1], day, &c[2], &c[3])?);
    }
    Ok(rows)
}

fn pdf(bytes: &[u8], term: &str) -> Result<Vec<Lesson>> {
    let lines = text(bytes)?;
    let title = lines.first().ok_or(BAD)?;
    let (year, semester) = term.rsplit_once('-').ok_or(BAD)?;
    if title.value != format!("{year}学年第{semester}学期") {
        return Err(format!(
            "文件与当前学期 {term} 不符。请在教务页面重新选择学期，点击查询后再导出。"
        ));
    }
    let end = lines
        .iter()
        .position(|t| t.value.starts_with("其他课程"))
        .unwrap_or(lines.len());
    let body = &lines[..end];
    let rows = if let Some(i) = body.iter().position(|t| t.value == "节次") {
        grid(body, i + 1)?
    } else {
        list(body)?
    };
    let detail_count = body
        .iter()
        .map(|t| t.value.as_str())
        .collect::<String>()
        .matches("/校区:")
        .count();
    if rows.is_empty() || rows.len() > 240 || rows.len() != detail_count {
        return Err(BAD.into());
    }
    Ok(rows)
}

// A row in a personal spreadsheet represents a single recurrent lesson.
// Never interpret an Excel date serial as a weekday or a range of periods.
fn spreadsheet(bytes: &[u8], term: &str) -> Result<Vec<Lesson>> {
    let columns = [
        "学年",
        "学期",
        "课程名称",
        "星期",
        "节次",
        "周次",
        "校区",
        "上课地点",
        "教师",
    ];
    let rows = workbook::read(bytes, &columns, 240)?;
    let mut lessons = Vec::with_capacity(rows.len());
    for (index, row) in rows.into_iter().enumerate() {
        let n = index + 2;
        let invalid = || format!("请核对第 {n} 行的课程、星期、节次和周次，节次和周次请设为文本。");
        if format!("{}-{}", row[0], row[1]) != term {
            return Err(format!("第 {n} 行与当前学期 {term} 不符，未导入。"));
        }
        let weekday = number(&row[3]).map_err(|_| invalid())?;
        let periods = range(&row[4]).map_err(|_| invalid())?;
        let weeks = weeks(&row[5]).map_err(|_| invalid())?;
        if weekday > 7 || periods[1] > 20 || row[2].is_empty() {
            return Err(invalid());
        }
        lessons.push(Lesson {
            name: row[2].clone(),
            weekday,
            periods,
            weeks,
            campus: row[6].clone(),
            location: row[7].clone(),
            teacher: row[8].clone(),
        });
    }
    Ok(lessons)
}

pub fn parse(bytes: &[u8], term: &str) -> Result<Vec<Lesson>> {
    let mut rows = if bytes.starts_with(b"PK") {
        spreadsheet(bytes, term)?
    } else {
        pdf(bytes, term)?
    };
    for row in &rows {
        for (field, limit) in [
            (&row.name, 120),
            (&row.campus, 40),
            (&row.location, 120),
            (&row.teacher, 180),
        ] {
            if field.encode_utf16().count() > limit || field.chars().any(char::is_control) {
                return Err("课表文字过长或包含无效字符，请核对原表。".into());
            }
        }
    }
    rows.sort();
    if rows.windows(2).any(|p| p[0] == p[1]) {
        return Err("课表中有重复行，请先核对原文件。".into());
    }
    Ok(rows)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn intervals() {
        assert_eq!(
            weeks("1-5周(单),第8周,10-12周(双)").unwrap(),
            vec![1, 3, 5, 8, 10, 12]
        );
        assert!(weeks("3-1周").is_err());
        assert!(weeks("5周(双)").is_err());
    }
}
