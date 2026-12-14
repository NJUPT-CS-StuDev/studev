//! Read the requested columns of one plain worksheet. No formula
//! evaluation, external relationships, or allocation by worksheet dimensions.
use crate::Result;
use roxmltree::{Document, Node, ParsingOptions};
use std::io::{Cursor, Read};
use zip::ZipArchive;

pub const MAX_FILE: usize = 5 * 1024 * 1024;
const BAD: &str = "请选用没有公式的单表 Excel 文件（.xlsx）。";
const LARGE: &str = "表格过大，请只导出本人本学期的记录。";

fn xml(text: &str) -> Result<Document<'_>> {
    Document::parse_with_options(
        text,
        ParsingOptions {
            nodes_limit: 60_000,
            ..Default::default()
        },
    )
    .map_err(|_| BAD.into())
}
fn value(node: Node) -> Result<String> {
    let s: String = node
        .descendants()
        .filter(|n| n.has_tag_name("t"))
        .filter_map(|c| c.text())
        .collect();
    if s.len() > 4096 {
        return Err(LARGE.into());
    }
    Ok(s)
}
fn column(address: &str) -> Result<usize> {
    let col = address
        .bytes()
        .take_while(u8::is_ascii_uppercase)
        .try_fold(0usize, |v, b| {
            let n = v * 26 + (b - b'A' + 1) as usize;
            if n > 120 {
                return Err(LARGE);
            }
            Ok(n)
        })?;
    col.checked_sub(1).ok_or_else(|| BAD.into())
}
pub fn read(bytes: &[u8], columns: &[&str], max_rows: usize) -> Result<Vec<Vec<String>>> {
    if bytes.len() > MAX_FILE {
        return Err(LARGE.into());
    }
    let mut archive = ZipArchive::new(Cursor::new(bytes)).map_err(|_| BAD)?;
    if archive.len() > 100 || archive.file_names().any(|n| n.ends_with("vbaProject.bin")) {
        return Err(BAD.into());
    }
    let sheet = "xl/worksheets/sheet1.xml";
    if archive
        .file_names()
        .filter(|s| s.starts_with("xl/worksheets/") && s.ends_with(".xml"))
        .count()
        != 1
    {
        return Err("请选择只包含一张表的个人日程文件。".into());
    }
    let shared = archive.file_names().any(|s| s == "xl/sharedStrings.xml");
    let mut entry = |name: &str| -> Result<String> {
        let file = archive.by_name(name).map_err(|_| BAD)?;
        if file.size() > 2_000_000 {
            return Err(LARGE.into());
        }
        let mut text = String::new();
        file.take(2_000_001)
            .read_to_string(&mut text)
            .map_err(|_| BAD)?;
        if text.len() > 2_000_000 {
            return Err(LARGE.into());
        }
        Ok(text)
    };
    let strings = if shared {
        xml(&entry("xl/sharedStrings.xml")?)?
            .descendants()
            .filter(|n| n.has_tag_name("si"))
            .map(value)
            .collect::<Result<Vec<_>>>()?
    } else {
        Vec::new()
    };
    let text = entry(sheet)?;
    let doc = xml(&text)?;
    let mut rows = Vec::new();
    let mut positions = Vec::new();
    let mut budget = 1024 * 1024usize;
    for row in doc.descendants().filter(|n| n.has_tag_name("row")) {
        let mut fields = Vec::new();
        for cell in row.children().filter(|n| n.has_tag_name("c")) {
            let index = column(cell.attribute("r").ok_or(BAD)?)?;
            if index < fields.len() || cell.children().any(|n| n.has_tag_name("f")) {
                return Err(BAD.into());
            }
            let raw = cell
                .children()
                .find(|n| n.has_tag_name("v"))
                .and_then(|n| n.text())
                .unwrap_or("");
            let val = match cell.attribute("t") {
                Some("s") => strings
                    .get(raw.parse::<usize>().map_err(|_| BAD)?)
                    .ok_or(BAD)?
                    .clone(),
                Some("inlineStr") => value(cell)?,
                Some("e") => return Err("单元格存在错误，请重新导出。".into()),
                _ => raw.to_string(),
            };
            budget = budget.checked_sub(val.len()).ok_or(LARGE)?;
            fields.resize(index, String::new());
            fields.push(val.trim().to_string());
        }
        if fields.iter().all(String::is_empty) {
            continue;
        }
        if positions.is_empty() {
            for name in columns {
                let mut hits = fields.iter().enumerate().filter(|(_, v)| v == name);
                let (index, _) = hits
                    .next()
                    .ok_or_else(|| format!("缺少「{name}」列，请核对文件类型和表头。"))?;
                if hits.next().is_some() {
                    return Err(format!("「{name}」列重复，请核对文件。"));
                }
                positions.push(index);
            }
            continue;
        }
        if rows.len() == max_rows {
            return Err(LARGE.into());
        }
        rows.push(
            positions
                .iter()
                .map(|i| fields.get(*i).cloned().unwrap_or_default())
                .collect(),
        );
    }
    if rows.is_empty() {
        return Err("文件中没有日程，未更改原记录。".into());
    }
    Ok(rows)
}
