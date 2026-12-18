//! Local academic records. The ABI transports UTF-8 JSON and optional file
//! bytes separately. No file path, credentials, network or filesystem access.
pub mod changes;
mod courses;
mod exams;
pub mod hours;
pub mod ical;
mod import;
pub mod layers;
pub mod mornings;
pub mod planning;
pub mod places;
pub mod public;
mod related;
mod review;
pub mod rooms;
mod suggestions;
mod table;
pub mod teaching;
pub mod term;
mod timetable;
pub mod tones;
pub mod week;
mod wire;
pub use exams::class_key;
use serde_json::Value;
use sha2::{Digest, Sha256};
pub use table::MAX_FILE;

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
        "{kind}/{:x}",
        u128::from_le_bytes(digest[..16].try_into().unwrap())
    )
}

#[derive(serde::Deserialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Request {
    Rooms {
        index: public::Rooms,
        day: Option<public::Day>,
        query: public::Selection,
        usual: Option<String>,
    },
    Ical {
        name: String,
        entries: Vec<ical::Entry>,
        stamp: String,
    },
    LabPrompt {
        term: String,
        class: Option<String>,
    },
    Labs {
        term: String,
        at: String,
        previous: Value,
        semester: public::Semester,
        periods: Vec<public::Period>,
    },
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
    Suggestions {
        today: String,
        events: Vec<suggestions::Event>,
        titles: std::collections::HashSet<String>,
        #[serde(rename = "setAside")]
        set_aside: std::collections::HashSet<String>,
    },
    Related {
        meetings: Vec<Value>,
        exams: Vec<Value>,
        catalog: Option<Vec<Value>>,
    },
    Attend {
        previous: Value,
        choices: std::collections::BTreeMap<String, import::Attendance>,
    },
    ForgetExams {
        previous: Value,
    },
    Review {
        term: String,
        previous: Value,
        id: String,
        choice: Option<review::Confirmation>,
    },
    Manual {
        term: String,
        previous: Value,
        index: Option<usize>,
        seat: Option<exams::Seat>,
    },
    Project {
        #[serde(default)]
        personal: import::ExamPlan,
        #[serde(default)]
        reference: Vec<Value>,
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
        Request::Rooms { index, day, query, usual } => {
            index.suggestions(day.as_ref(), &query, usual.as_deref())
        }
        Request::Ical {
            name,
            entries,
            stamp,
        } => Ok(serde_json::json!({"text":ical::file(&name, &entries, &stamp)?})),
        Request::LabPrompt { term, class } => {
            Ok(serde_json::json!({"text":import::labs::prompt(&term,class.as_deref())}))
        }
        Request::Labs {
            term,
            at,
            previous,
            semester,
            periods,
        } => import::labs::parse(&term, at, previous, &semester, &periods, file),
        Request::Exams { term, at, previous } => {
            import::exams(previous, at, exams::parse(file, &term)?)
        }
        Request::Courses { term, at, previous } => {
            import::courses(previous, at, timetable::parse(file, &term)?)
        }
        Request::Suggestions {
            today,
            events,
            titles,
            set_aside,
        } => suggestions::suggestions(today, events, titles, set_aside),
        Request::Related {
            meetings,
            exams,
            catalog,
        } => Ok(related::related(&meetings, &exams, catalog.as_deref())),
        Request::Attend { previous, choices } => import::attend(previous, choices),
        Request::ForgetExams { previous } => import::forget(previous),
        Request::Review {
            term,
            previous,
            id,
            choice,
        } => import::review(previous, &term, &id, choice),
        Request::Manual {
            term,
            previous,
            index,
            seat,
        } => import::manual(previous, &term, index, seat),
        Request::Project {
            personal,
            reference,
            exams,
            lessons,
            meetings,
        } => {
            let mut out = exams::project(&personal, exams.as_deref(), &reference)?;
            let courses = courses::project(&lessons, &meetings);
            out.as_object_mut()
                .unwrap()
                .extend(courses.as_object().unwrap().clone());
            Ok(out)
        }
    }
}
