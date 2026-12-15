//! Local academic records. The ABI transports UTF-8 JSON and optional file
//! bytes separately. No file path, credentials, network or filesystem access.
pub mod changes;
mod courses;
mod exams;
pub mod hours;
mod import;
pub mod layers;
pub mod mornings;
pub mod public;
pub mod rooms;
mod table;
pub mod teaching;
mod timetable;
pub mod tones;
pub mod week;
mod wire;
use serde_json::Value;
use sha2::{Digest, Sha256};

type Result<T> = std::result::Result<T, String>;
/// A missing observation invalidates agreement just as a disagreement does.
fn consensus<T: PartialEq>(values: impl IntoIterator<Item = Option<T>>) -> Option<T> {
    let mut values = values.into_iter();
    let first = values.next()??;
    values.all(|v| v.as_ref() == Some(&first)).then_some(first)
}
fn normalize(s: &str) -> String {
    s.chars()
        .filter(|c| !c.is_whitespace())
        .map(|c| match c {
            '－' | '–' | '—' => '-',
            '（' => '(',
            '）' => ')',
            '：' => ':',
            other => other,
        })
        .collect()
}
fn key(kind: &str, parts: &[&str]) -> String {
    let digest = Sha256::digest(parts.join("\0").as_bytes());
    format!(
        "personal/{kind}/{:x}",
        u128::from_le_bytes(digest[..16].try_into().unwrap())
    )
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Request {
    Exams {
        term: String,
        at: String,
        previous: Value,
    },
    Courses {
        term: String,
        at: String,
        previous: Value,
    },
    Project {
        #[serde(default)]
        seats: Vec<exams::Seat>,
        #[serde(default)]
        exams: Option<Vec<Value>>,
        #[serde(default)]
        lessons: Vec<courses::Lesson>,
        #[serde(default)]
        meetings: Vec<Value>,
    },
}
pub fn run(request: &[u8], file: &[u8]) -> Result<Value> {
    let req: Request =
        serde_json::from_slice(request).map_err(|_| "个人日程格式有误，请重新导入。")?;
    match req {
        Request::Exams { term, at, previous } => {
            import::exams(previous, at, exams::parse(file, &term)?)
        }
        Request::Courses { term, at, previous } => {
            import::courses(previous, at, timetable::parse(file, &term)?)
        }
        Request::Project {
            seats,
            exams,
            lessons,
            meetings,
        } => {
            let mut out = exams::project(&seats, exams.as_deref())?;
            let courses = courses::project(&lessons, &meetings);
            out.as_object_mut()
                .unwrap()
                .extend(courses.as_object().unwrap().clone());
            Ok(out)
        }
    }
}
