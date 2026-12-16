//! Public editorial content follows the campus release, including explicit withdrawals.
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::BTreeMap;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct SchoolLink {
    label: String,
    url: String,
}

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Guide {
    registrar: SchoolLink,
    bulletin: SchoolLink,
    #[serde(deserialize_with = "dictionary")]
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
    #[serde(deserialize_with = "dictionary")]
    short_courses: BTreeMap<String, String>,
}

fn text(s: &str) -> bool {
    s.chars().any(|c| !c.is_whitespace() && c != '\u{feff}')
        && !s
            .chars()
            .any(|c| c.is_control() || matches!(c, '\u{2028}' | '\u{2029}'))
}

/// One edition replaces the entire dictionary. Unknown short keys are inert text.
pub(super) fn help<'de, D: serde::Deserializer<'de>>(
    d: D,
) -> Result<BTreeMap<String, String>, D::Error> {
    let words = dictionary::<_, String>(d)?;
    for (key, value) in &words {
        if !key.as_bytes().first().is_some_and(u8::is_ascii_lowercase)
            || !key.bytes().all(|c| c.is_ascii_alphanumeric())
            || !text(value)
        {
            return Err(serde::de::Error::custom("校园帮助文字无效"));
        }
    }
    Ok(words)
}

fn dictionary<'de, D: serde::Deserializer<'de>, T: Deserialize<'de>>(
    d: D,
) -> Result<BTreeMap<String, T>, D::Error> {
    use serde::de::{Error, MapAccess, Visitor};
    struct Dictionary<T>(std::marker::PhantomData<T>);
    impl<'de, T: Deserialize<'de>> Visitor<'de> for Dictionary<T> {
        type Value = BTreeMap<String, T>;
        fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
            f.write_str("校园指引字典")
        }
        fn visit_map<A: MapAccess<'de>>(self, mut entries: A) -> Result<Self::Value, A::Error> {
            let mut values = BTreeMap::new();
            while let Some((key, value)) = entries.next_entry()? {
                if values.insert(key, value).is_some() {
                    return Err(A::Error::custom("校园指引键重复"));
                }
            }
            Ok(values)
        }
    }
    d.deserialize_map(Dictionary(std::marker::PhantomData))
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
            && text(&self.url)
            && !path.contains('\\')
            && !path.contains(char::is_whitespace)
            && !path.contains('\u{feff}')
            && (host == "njupt.edu.cn" || host.ends_with(".njupt.edu.cn"))
            && host.split('.').all(|part| {
                !part.is_empty()
                    && part
                        .bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            })
    }
}

pub(crate) fn term(id: &str) -> bool {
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
    pub(super) fn short<'a>(&'a self, name: &'a str) -> &'a str {
        self.short_courses.get(name).map_or(name, String::as_str)
    }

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
        let mut link = SchoolLink {
            label: "学校".to_owned(),
            url: String::new(),
        };
        for url in [
            "https://njupt.edu.cn.invalid/",
            "https://notnjupt.edu.cn/",
            "https://evil.invalid@jwc.njupt.edu.cn/",
            "https://evil.invalid\\@jwc.njupt.edu.cn/",
            "https://jwc.njupt.edu.cn:444/",
            "https://jwc.njupt.edu.cn/unescaped path",
            "file:///tmp/index.html",
        ] {
            link.url = url.into();
            assert!(!link.valid(), "{url}");
        }
        assert!(term("2026-2027-2"));
        for id in ["2026-2028-1", "2026-2027-3", "2026-27-1", "2026-2027-1-x"] {
            assert!(!term(id), "{id}");
        }
    }
}
