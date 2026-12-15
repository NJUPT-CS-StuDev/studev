//! The registrar exports dBASE III character records with Chinese GBK field names.
use super::{Rows, LARGE};
use crate::Result;
use encoding_rs::GBK;

const BAD: &str = "DBF 考表不完整或格式有变，请从本科教务系统重新导出。";

fn text(bytes: &[u8]) -> Result<String> {
    let value = GBK
        .decode_without_bom_handling_and_without_replacement(bytes)
        .ok_or(BAD)?;
    Ok(value.trim_matches([' ', '\0']).to_owned())
}

pub(super) fn read(bytes: &[u8], rows: &mut Rows) -> Result<()> {
    let header = bytes.get(..32).ok_or(BAD)?;
    let count = u32::from_le_bytes(header[4..8].try_into().unwrap()) as usize;
    let start = u16::from_le_bytes([header[8], header[9]]) as usize;
    let width = u16::from_le_bytes([header[10], header[11]]) as usize;
    if count > super::MAX_EXAMS {
        return Err(LARGE.into());
    }
    if !(65..=33 + 120 * 32).contains(&start)
        || !(start - 33).is_multiple_of(32)
        || bytes.get(start - 1) != Some(&0x0d)
        || width <= 1
    {
        return Err(BAD.into());
    }
    let end = start + count * width;
    if !matches!(bytes.get(end..), Some([] | [0x1a])) {
        return Err(BAD.into());
    }
    let mut cursor = 1;
    let mut labels = Vec::new();
    let mut fields = Vec::new();
    for field in bytes[32..start - 1].chunks_exact(32) {
        if field[11] != b'C' || field[16] == 0 {
            return Err(BAD.into());
        }
        labels.push(text(field[..11].split(|&b| b == 0).next().ok_or(BAD)?)?);
        let next = cursor + field[16] as usize;
        fields.push(cursor..next);
        cursor = next;
    }
    if cursor != width || labels.iter().all(String::is_empty) {
        return Err(BAD.into());
    }
    rows.push(labels)?;
    for record in bytes[start..end].chunks_exact(width) {
        if record[0] != b' ' || record[1..].iter().all(|b| matches!(*b, 0 | b' ')) {
            return Err(BAD.into());
        }
        let mut values = vec![String::new(); fields.len()];
        for &i in &rows.positions {
            values[i] = text(&record[fields[i].clone()])?;
        }
        if values.iter().all(String::is_empty) {
            return Err(BAD.into());
        }
        rows.push(values)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::table::exam_export;
    #[test]
    fn header_and_record_boundaries_are_checked_before_reading() {
        let mut bytes = vec![0; 65 + 9 + 1];
        bytes[0] = 3;
        bytes[4] = 1;
        bytes[8] = 65;
        bytes[10] = 9;
        bytes[32..36].copy_from_slice(&GBK.encode("学年").0);
        bytes[43] = b'C';
        bytes[48] = 8;
        bytes[64] = 13;
        bytes[65..74].copy_from_slice(b" 2026    ");
        bytes[74] = 26;
        let read = |data: &[u8]| exam_export(data, &["学年"]);
        assert_eq!(read(&bytes).unwrap(), vec![vec!["2026"]]);
        for cut in 0..74 {
            assert!(read(&bytes[..cut]).is_err());
        }
        for (i, bad) in [
            (4, 255),
            (8, 0),
            (10, 0),
            (43, b'M'),
            (48, 9),
            (64, 0),
            (65, b'*'),
            (73, 0x81),
            (74, 0),
        ] {
            let mut corrupt = bytes.clone();
            corrupt[i] = bad;
            assert!(read(&corrupt).is_err(), "byte {i}");
        }
    }
}
