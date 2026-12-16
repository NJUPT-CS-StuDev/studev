//! Different files exported by the same query. Keep the requested columns only.
//! The first data row fixes the schema. No matching by position or by a similar title.
mod dbf;
mod xlsx;
use crate::Result;

pub const MAX_FILE: usize = 5 * 1024 * 1024;
const LARGE: &str = "表格过大，请只导出本人本学期的记录。";
const BAD: &str = "请选择教务系统导出的个人考表（Excel、TXT 或 DBF）。";

const MAX_EXAMS: usize = 100;

struct Rows<'a> {
    columns: &'a [&'a str],
    positions: Vec<usize>,
    values: Vec<Vec<String>>,
}

impl<'a> Rows<'a> {
    fn new(columns: &'a [&'a str]) -> Self {
        Self {
            columns,
            positions: Vec::new(),
            values: Vec::new(),
        }
    }
    fn push(&mut self, fields: Vec<String>) -> Result<()> {
        if fields.iter().all(String::is_empty) {
            return Ok(());
        }
        if self.positions.is_empty() {
            for name in self.columns {
                let mut hits = fields.iter().enumerate().filter(|(_, v)| v == name);
                let (index, _) = hits.next().ok_or_else(|| {
                    format!(
                        "缺少「{name}」列。请在「考试信息查询」里保留默认列，重新导出个人考表。"
                    )
                })?;
                if hits.next().is_some() {
                    return Err(format!("「{name}」列重复，请核对文件。"));
                }
                self.positions.push(index);
            }
        } else {
            if self.values.len() == MAX_EXAMS {
                return Err(LARGE.into());
            }
            self.values.push(
                self.positions
                    .iter()
                    .map(|i| fields.get(*i).cloned().unwrap_or_default())
                    .collect(),
            );
        }
        Ok(())
    }
    fn finish(self) -> Result<Vec<Vec<String>>> {
        if self.values.is_empty() {
            return Err("文件中没有日程，未更改原记录。".into());
        }
        Ok(self.values)
    }
}

pub fn exam_export(bytes: &[u8], columns: &[&str]) -> Result<Vec<Vec<String>>> {
    if bytes.len() > MAX_FILE {
        return Err(LARGE.into());
    }
    let mut rows = Rows::new(columns);
    if bytes.starts_with(b"PK") {
        xlsx::read(bytes, &mut rows)?;
    } else if bytes.starts_with(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1") {
        // Legacy XLS and encrypted Office workbooks both use a compound file.
        return Err("无法读取旧版或加密的 Excel 文件。请另存为未加密的 .xlsx，或从教务系统重新导出 TXT 考表。".into());
    } else if bytes.first() == Some(&3) {
        dbf::read(bytes, &mut rows)?;
    } else {
        let text = std::str::from_utf8(bytes)
            .map_err(|_| BAD)?
            .trim_start_matches('\u{feff}');
        if text.contains('\0') || !text.lines().next().is_some_and(|s| s.contains('\t')) {
            return Err(BAD.into());
        }
        let mut width = None;
        for line in text.lines().filter(|s| !s.trim().is_empty()) {
            let line = line.strip_suffix('\t').unwrap_or(line);
            let fields = line
                .split('\t')
                .take(121)
                .map(|s| s.trim().to_string())
                .collect::<Vec<_>>();
            if fields.len() > 120 || fields.len() != *width.get_or_insert(fields.len()) {
                return Err("文本考表有缺列或多余的换行，请重新导出。".into());
            }
            rows.push(fields)?;
        }
    }
    rows.finish()
}

#[cfg(test)]
mod tests {
    use crate::exams;
    const TERM: &str = "2026-2027-1";

    #[test]
    fn compound_workbooks_offer_a_supported_export() {
        let error = exams::parse(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1", TERM).unwrap_err();
        assert!(error.contains(".xlsx") && error.contains("TXT"));
    }

    #[test]
    fn reordered_columns_match_without_retaining_other_fields() {
        let input = "\u{feff}学年\t学期\t课程名称\t考试时间\t考试地点\t考试校区\t课程代码\t座位号\t\r\n2026-2027\t1\t课程甲\t2027-01-06(09:00-11:00)\t教室甲\t校区甲\t0007\t32\t\r\n";
        let seats = exams::parse(input.as_bytes(), TERM).unwrap();
        assert_eq!(seats[0].code, "0007");
        assert_eq!(seats[0].start, "09:00");
        assert_eq!(
            serde_json::to_value(&seats[0])
                .unwrap()
                .as_object()
                .unwrap()
                .len(),
            7
        );
        let missing = input.replace("考试地点", "其他");
        let message = exams::parse(missing.as_bytes(), TERM).unwrap_err();
        assert!(message.contains("考试地点") && message.contains("默认列"));
        for wrong in [
            input.replace("座位号", "课程代码"),
            input.replace("教室甲", ""),
            input.replace("课程甲", "课程\t甲"),
            input.replace("2026-2027", "2025-2026"),
        ] {
            assert!(exams::parse(wrong.as_bytes(), TERM).is_err());
        }
    }
}
