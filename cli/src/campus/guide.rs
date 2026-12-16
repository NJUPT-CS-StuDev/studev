//! Public editorial content follows the campus release, including explicit withdrawals.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Deserialize, Serialize)]
struct SchoolLink {
    label: String,
    url: String,
}

#[derive(Deserialize, Serialize)]
pub(super) struct Guide {
    registrar: SchoolLink,
    bulletin: SchoolLink,
    notices: BTreeMap<String, Vec<String>>,
    title: String,
    check: String,
    personal: String,
    official: String,
    assistant: String,
    missing: String,
    review: String,
    related: String,
    exams: Vec<String>,
    courses: Vec<String>,
    short_courses: BTreeMap<String, String>,
}

pub(super) fn bundled() -> Guide {
    serde_json::from_str(include_str!("../../../campus/guide.json")).expect("invalid campus guide")
}

fn text(s: &str) -> bool {
    !s.trim().is_empty() && !s.contains(['\r', '\n'])
}

impl SchoolLink {
    fn valid(&self) -> bool {
        let Some((host, path)) = self
            .url
            .strip_prefix("https://")
            .or_else(|| self.url.strip_prefix("http://"))
            .and_then(|s| s.split_once('/'))
        else {
            return false;
        };
        text(&self.label)
            && !path.contains('\\')
            && !path.contains(char::is_whitespace)
            && (host == "njupt.edu.cn" || host.ends_with(".njupt.edu.cn"))
            && host.split('.').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            })
    }
}

fn term(id: &str) -> bool {
    let mut parts = id.split('-');
    let mut year = || {
        parts
            .next()
            .filter(|s| s.len() == 4 && s.bytes().all(|c| c.is_ascii_digit()))
            .and_then(|s| s.parse::<u16>().ok())
    };
    matches!((year(), year()), (Some(a), Some(b)) if a + 1 == b)
        && matches!(parts.next(), Some("1" | "2"))
        && parts.next().is_none()
}

impl Guide {
    pub fn reference(&self, term: &str, class: &str) -> Value {
        let notice = self
            .notices
            .get(term)
            .map(Vec::as_slice)
            .unwrap_or_default();
        json!({"class":class,"term":term,"coverage":super::UNKNOWN,"items":[],
            "scope":"class-reference","verify":self.registrar.url,"bulletin":self.bulletin,
            "note":self.assistant,"notice":notice})
    }

    pub fn valid(&self) -> bool {
        let lines = |v: &[String]| !v.is_empty() && v.iter().all(|s| text(s));
        self.registrar.valid()
            && self.bulletin.valid()
            && [
                &self.title,
                &self.check,
                &self.personal,
                &self.official,
                &self.assistant,
                &self.missing,
                &self.review,
                &self.related,
            ]
            .into_iter()
            .all(|s| text(s))
            && lines(&self.exams)
            && lines(&self.courses)
            && self
                .notices
                .iter()
                .all(|(key, body)| term(key) && lines(body))
            && self
                .short_courses
                .iter()
                .all(|(name, label)| text(name) && text(label))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn school_links_and_term_ids_are_scoped() {
        let mut guide = bundled();
        for url in [
            "https://njupt.edu.cn.invalid/",
            "https://notnjupt.edu.cn/",
            "https://evil.invalid@jwc.njupt.edu.cn/",
            "https://evil.invalid\\@jwc.njupt.edu.cn/",
            "https://jwc.njupt.edu.cn:444/",
            "https://jwc.njupt.edu.cn/unescaped path",
            "file:///tmp/index.html",
        ] {
            guide.bulletin.url = url.into();
            assert!(!guide.valid(), "{url}");
        }
        assert!(term("2026-2027-2"));
        for id in ["2026-2028-1", "2026-2027-3", "2026-27-1", "2026-2027-1-x"] {
            assert!(!term(id), "{id}");
        }
    }
}
