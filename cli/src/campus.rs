//! One immutable public release per command. No account, custom URL or local schedule is read.
use crate::http;
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use studev_core::public::{
    self, Calendar, Courses, Day, Exams, Labs, Period, Rooms, Selection, Semester,
};

const POINTER: &str = "/campus-release-v5.json";
const INVALID: &str = "invalid campus resource";
const UNAVAILABLE: &str = "campus resource unavailable";
const ARGUMENT: &str = "invalid campus query";
const UNKNOWN: &str = "outside-coverage";
const ORIGIN: &str = include_str!("../../product.json");

#[derive(Deserialize)]
struct Release {
    version: String,
    base: String,
    built_at: String,
    teaching: String,
    rooms: String,
    labs: Option<String>,
    exams: Option<String>,
    formats: Value,
    all: HashSet<String>,
}
fn segment(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 96
        && s.chars()
            .all(|ch| ch.is_alphanumeric() || "-_()（）".contains(ch))
}
impl Release {
    fn valid(&self) -> bool {
        self.version.starts_with("v5-")
            && segment(&self.version)
            && self.base == format!("/data/{}", self.version)
            && segment(&self.teaching)
            && segment(&self.rooms)
            && self.labs.as_deref().is_none_or(segment)
            && self.exams.as_deref().is_none_or(segment)
            && self.formats
                == json!({
                    "search":"wasm-search-bundle-v6","twin":"njupt-twin/2","wayfind":"wayfind-graph/2"
                })
    }
}
struct Snapshot {
    origin: String,
    client: reqwest::Client,
    release: Release,
}
async fn fetch<T: DeserializeOwned>(client: &reqwest::Client, url: &str) -> Result<T> {
    let response = client.get(url).send().await.context(UNAVAILABLE)?;
    ensure!(response.status().is_success(), "{UNAVAILABLE}");
    http::read_json(response, 12 * 1024 * 1024)
        .await
        .context(INVALID)
}
impl Snapshot {
    async fn open() -> Result<Self> {
        let product: Value = serde_json::from_str(ORIGIN)?;
        let origin = product["campusOrigin"]
            .as_str()
            .context(INVALID)?
            .to_owned();
        let client = http::client()?;
        let release: Release = fetch(&client, &format!("{origin}{POINTER}")).await?;
        ensure!(release.valid(), "unsupported campus release");
        Ok(Self {
            origin,
            client,
            release,
        })
    }
    fn has(&self, path: &str) -> bool {
        self.release
            .all
            .contains(&format!("{}/{}.json", self.release.base, path))
    }
    async fn read<T: DeserializeOwned>(&self, path: &str) -> Result<T> {
        ensure!(self.has(path), "{INVALID}");
        fetch(
            &self.client,
            &format!("{}{}/{}.json", self.origin, self.release.base, path),
        )
        .await
    }
    async fn rooms(&self, q: &Input<'_>) -> Result<Value> {
        let date = q.date.context(ARGUMENT)?;
        let r = &self.release;
        let path = format!("rooms/{}/{date}", r.rooms);
        let index: Rooms = self.read("rooms/index").await?;
        ensure!(index.term == r.rooms, "{INVALID}");
        let bell = public::bell(&index.periods).context(INVALID)?;
        let at = if let Some(at) = q.minute {
            at
        } else {
            let p = q.period.context(ARGUMENT)?;
            bell.interval(p, p).context("unknown teaching period")?.0
        };
        let mut result = json!({"term":r.rooms,"minute":at,"campus":q.campus,"building":q.building,
            "minimum":q.minimum,"coverage":UNKNOWN,"items":[]});
        if !self.has(&path) {
            return Ok(result);
        }
        let d: Day = self.read(&path).await?;
        ensure!(d.date == date, "{INVALID}");
        let rows = index
            .available(
                &d,
                &bell,
                Selection {
                    at,
                    minimum: q.minimum,
                    campus: q.campus,
                    building: q.building,
                },
            )
            .context(INVALID)?;
        result["items"] = Value::Array(rows);
        result["coverage"] = json!("published");
        result["observedAt"] = json!(d.observed_at);
        Ok(result)
    }

    async fn courses(&self, q: &Input<'_>) -> Result<Value> {
        let date = q.date.context(ARGUMENT)?;
        let day = public::day(date).context(ARGUMENT)?;
        let class = q.class.context(ARGUMENT)?;
        let r = &self.release;
        let base = format!("teaching/{}", r.teaching);
        let path = format!("{base}/classes/{class}");
        let mut result = json!({"term":r.teaching,"class":class,"coverage":UNKNOWN,"items":[]});
        if !self.has(&path) {
            return Ok(result);
        }
        let term_path = format!("{base}/term");
        let periods_path = format!("{base}/periods");
        let (sem, cal, periods, classes): (Semester, Calendar, Vec<Period>, Courses) = tokio::try_join!(
            self.read(&term_path),
            self.read("calendar"),
            self.read(&periods_path),
            self.read(&path)
        )?;
        ensure!(
            sem.term == r.teaching && classes.class.id == class,
            "{INVALID}"
        );
        let calendar = sem.calendar(&cal).context(INVALID)?;
        if !calendar.covers(day) {
            return Ok(result);
        }
        let bell = public::bell(&periods).context(INVALID)?;
        let mut rows = classes.on(&calendar, &bell, day).context(INVALID)?;
        let labs = r
            .labs
            .as_ref()
            .filter(|t| **t == r.teaching)
            .map(|term| format!("labs/{term}/classes/{class}"))
            .filter(|p| self.has(p));
        result["labCoverage"] = json!(if labs.is_some() { "published" } else { UNKNOWN });
        if let Some(path) = labs {
            let labs: Labs = self.read(&path).await?;
            rows.extend(public::dated(labs.labs, "lab", Some(date)).context(INVALID)?);
        }
        rows.sort_by_key(|v| v["start"].as_i64());
        result["coverage"] = json!("published");
        result["observedAt"] = json!(sem.observed_at);
        result["items"] = Value::Array(rows);
        Ok(result)
    }

    async fn exams(&self, q: &Input<'_>) -> Result<Value> {
        let class = q.class.context(ARGUMENT)?;
        let r = &self.release;
        let mut result = json!({"class":class,"term":r.exams,"coverage":UNKNOWN,"items":[],
            "scope":"class-reference","verify":"http://jwglxt.njupt.edu.cn/"});
        let Some(term) = &r.exams else {
            return Ok(result);
        };
        let index: Value = self.read(&format!("exams/{term}/index")).await?;
        result["sources"] = json!(index["sources"].as_array().context(INVALID)?);
        result["checked"] = index["checked"].clone();
        let path = format!("exams/{term}/classes/{class}");
        if !self.has(&path) {
            return Ok(result);
        }
        let exams: Exams = self.read(&path).await?;
        result["coverage"] = json!("published");
        result["items"] =
            Value::Array(public::dated(exams.exams, "exam", q.date).context(INVALID)?);
        Ok(result)
    }
}

struct Input<'a> {
    class: Option<&'a str>,
    date: Option<&'a str>,
    campus: Option<&'a str>,
    building: Option<&'a str>,
    minute: Option<i32>,
    period: Option<i32>,
    minimum: i32,
}
impl<'a> Input<'a> {
    fn parse(name: &str, args: &'a Map<String, Value>) -> Result<Self> {
        let get = |key: &str| args.get(key).and_then(Value::as_str);
        let class = get("class");
        let date = get("date");
        ensure!(class.is_none_or(segment), "invalid class");
        ensure!(
            date.is_none_or(|s| public::day(s).is_some()),
            "invalid date (YYYY-MM-DD)"
        );
        let minute = get("time")
            .map(|t| public::minute(t).context("invalid time (HH:MM)"))
            .transpose()?;
        let period = get("period")
            .map(|s| s.parse::<i32>().context("invalid period"))
            .transpose()?;
        if name == "campus_rooms" {
            ensure!(
                minute.is_some() != period.is_some(),
                "give exactly one of time or period"
            );
            ensure!(
                period.is_none_or(|n| (1..=30).contains(&n)),
                "invalid period"
            );
        }
        let minimum = get("minutes")
            .unwrap_or("0")
            .parse::<i32>()
            .context("invalid minutes")?;
        ensure!((0..=1440).contains(&minimum), "invalid minutes");
        Ok(Self {
            class,
            date,
            campus: get("campus"),
            building: get("building"),
            minute,
            period,
            minimum,
        })
    }
}
pub async fn query(name: &str, args: &Map<String, Value>) -> Result<Value> {
    let q = Input::parse(name, args)?;
    let s = Snapshot::open().await?;
    let mut result = match name {
        "campus_rooms" => s.rooms(&q).await?,
        "campus_courses" => s.courses(&q).await?,
        "campus_exams" => s.exams(&q).await?,
        _ => anyhow::bail!("{ARGUMENT}"),
    };
    result["date"] = json!(q.date);
    result["timeZone"] = json!("Asia/Shanghai");
    result["release"] = json!({"version":s.release.version,"builtAt":s.release.built_at,"source":format!("{}{}",s.origin,POINTER)});
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn public_input_is_scoped() {
        let accepts = |v: Value| Input::parse("campus_rooms", v.as_object().unwrap()).is_ok();
        assert!(accepts(json!({"date":"2026-12-15","period":"2"})));
        assert!(!accepts(json!({"date":"2026-12-15","time":"24:00"})));
        assert!(!accepts(
            json!({"date":"2026-12-15","time":"08:00","period":"1"})
        ));
        assert!(!accepts(json!({"date":"2026-02-29","time":"08:00"})));
        assert!(segment("Q240102(JK)"));
        for s in ["../a", "https://test", "%2f", "a?b", "a#b", "a\\b", ""] {
            assert!(!segment(s));
        }
    }
}
