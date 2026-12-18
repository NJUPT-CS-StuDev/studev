//! Public campus files use one immutable release per command, without account credentials.
mod agenda;
mod catalog;
pub(super) mod guide;
mod search;
mod space;
pub(crate) use agenda::suggested;
pub use agenda::view;
pub(super) use search::channels;

use crate::http;
use anyhow::{Context, Result, ensure};
use serde::{Deserialize, de::DeserializeOwned};
use serde_json::{Map, Value, json};
use std::collections::HashSet;
use studev_core::public::{
    self, Calendar, Courses, Day, Exams, Labs, Period, Rooms, Schedule, Selection, Semester,
};

const POINTER: &str = "/campus-release-v5.json";
const INVALID: &str = "invalid campus resource";
const UNAVAILABLE: &str = "campus resource unavailable";
const ARGUMENT: &str = "invalid campus query";
const UNKNOWN: &str = "outside-coverage";

#[derive(Deserialize)]
struct Release {
    version: String,
    base: String,
    knowledge_base: String,
    texts_base: String,
    search_base: String,
    search_stable_base: Option<String>,
    map_base: String,
    built_at: String,
    teaching: String,
    rooms: String,
    labs: Option<String>,
    exams: Option<String>,
    formats: Value,
    all: HashSet<String>,
}

#[derive(Deserialize)]
struct CampusCalendar {
    terms: Vec<Value>,
    guide: guide::Guide,
    #[serde(default, deserialize_with = "guide::help")]
    help: std::collections::BTreeMap<String, String>,
}

fn segment(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 96
        && s.chars()
            .all(|ch| ch.is_alphanumeric() || "-_()（）".contains(ch))
}
fn component(path: &str, kind: &str) -> bool {
    path.strip_prefix(&format!("/{kind}/v5-"))
        .is_some_and(|id| {
            !id.is_empty()
                && id
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
        })
}

fn argument<'a>(args: &'a Map<String, Value>, key: &str) -> Result<&'a str> {
    args.get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .with_context(|| format!("请填写 {key}"))
}
fn offset(args: &Map<String, Value>) -> Result<usize> {
    args.get("offset").map_or(Ok(0), |v| {
        v.as_str()
            .and_then(|s| s.parse().ok())
            .context("offset 须为非负整数")
    })
}
fn escape(s: &str) -> String {
    url::form_urlencoded::byte_serialize(s.as_bytes())
        .collect::<String>()
        .replace('+', "%20")
}
impl Release {
    fn valid(&self) -> bool {
        self.version.starts_with("v5-")
            && segment(&self.version)
            && self.base == format!("/data/{}", self.version)
            && component(&self.knowledge_base, "knowledge")
            && component(&self.map_base, "space")
            && component(&self.texts_base, "texts")
            && component(&self.search_base, "search")
            && self
                .search_stable_base
                .as_ref()
                .is_none_or(|s| s != &self.search_base && component(s, "search"))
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

// A long-running MCP session can read many classes. Share the public connection
// pool, but always read the current release pointer at the start of each command.
fn campus_client() -> Result<reqwest::Client> {
    static CLIENT: std::sync::OnceLock<reqwest::Client> = std::sync::OnceLock::new();
    if let Some(client) = CLIENT.get() {
        return Ok(client.clone());
    }
    let client = http::client()?;
    Ok(CLIENT.get_or_init(|| client).clone())
}

struct Snapshot {
    origin: String,
    client: reqwest::Client,
    release: Release,
}
async fn fetch<T: DeserializeOwned>(client: &reqwest::Client, url: &str) -> Result<T> {
    let response = client.get(url).send().await.context(UNAVAILABLE)?;
    ensure!(response.status().is_success(), "{UNAVAILABLE}");
    http::read_json(response, 24 * 1024 * 1024)
        .await
        .context(INVALID)
}
impl Snapshot {
    async fn open() -> Result<Self> {
        // A locally served mirror can supply the same snapshot without Internet access.
        // Public transport never attaches a platform session or accepts a tool-supplied URL.
        let origin = match std::env::var_os("STUDEV_CAMPUS_URL") {
            Some(_) => http::origin(&http::setting("STUDEV_CAMPUS_URL")?)?
                .origin()
                .ascii_serialization(),
            None => crate::PRODUCT.campus_origin.clone(),
        };
        let client = campus_client()?;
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
        self.published(&self.release.base, path).await
    }
    async fn published<T: DeserializeOwned>(&self, base: &str, path: &str) -> Result<T> {
        let file = format!("{base}/{path}.json");
        ensure!(self.release.all.contains(&file), "{INVALID}");
        fetch(&self.client, &format!("{}{file}", self.origin)).await
    }
    async fn calendar(&self) -> Result<(CampusCalendar, Calendar)> {
        let year: CampusCalendar = self
            .read("calendar")
            .await
            .context("校园校历或指引不可用，请刷新校园快照后重试")?;
        ensure!(year.guide.valid(), "校园指引无效，请更新校园快照后重试");
        let calendar = serde_json::from_value(json!({"terms":year.terms})).context(INVALID)?;
        Ok((year, calendar))
    }
    async fn lookup(&self, name: &str, q: &Input<'_>, args: &Map<String, Value>) -> Result<Value> {
        match name {
            "campus_place" | "campus_nearby" | "campus_route" => {
                return space::query(self, name, args).await;
            }
            "campus_search" => return search::query(self, args).await,
            "campus_course" => return catalog::course(self, argument(args, "course")?).await,
            "campus_curriculum" => {
                return catalog::curriculum(
                    self,
                    argument(args, "major")?,
                    args.get("grade").and_then(Value::as_str),
                )
                .await;
            }
            "campus_read" => {
                return catalog::read(self, argument(args, "id")?, offset(args)?).await;
            }
            _ => {}
        }
        let (CampusCalendar { guide, help, .. }, calendar) = self.calendar().await?;
        if name == "campus_guide" {
            return Ok(json!({"guide":guide, "help":help}));
        }
        let today = (chrono::Utc::now() + chrono::Duration::hours(8))
            .date_naive()
            .to_string();
        let r = &self.release;
        let primary = Schedule {
            teaching: r.teaching.clone(),
            labs: r.labs.as_ref() == Some(&r.teaching),
            exams: r.exams.as_ref() == Some(&r.teaching),
        };
        let schedule = if let Some(id) = q.term {
            calendar
                .named(id)
                .or_else(|| (id == r.teaching).then_some(&primary))
                .context("term outside this release")?
        } else {
            calendar
                .schedule(q.date.unwrap_or(&today))
                .unwrap_or(&primary)
        };
        ensure!(segment(&schedule.teaching), "{INVALID}");
        match name {
            "campus_schedule" => {
                catalog::schedule(
                    self,
                    &schedule.teaching,
                    argument(args, "of")?,
                    offset(args)?,
                )
                .await
            }
            "campus_rooms" => self.rooms(q, &schedule.teaching).await,
            "campus_courses" => self.courses(q, schedule, &calendar).await,
            "campus_exams" => self.exams(q, schedule, &guide).await,
            _ => anyhow::bail!("{ARGUMENT}"),
        }
    }
    async fn rooms(&self, q: &Input<'_>, term: &str) -> Result<Value> {
        let date = q.date.context(ARGUMENT)?;
        let r = &self.release;
        let path = format!("rooms/{term}/{date}");
        let index: Rooms = self.read("rooms/index").await?;
        ensure!(index.term == r.rooms, "{INVALID}");
        let bell = public::bell(&index.periods).context(INVALID)?;
        let at = if let Some(at) = q.minute {
            at
        } else {
            let p = q.period.context(ARGUMENT)?;
            bell.interval(p, p).context("unknown teaching period")?.0
        };
        let query = Selection {
            date: date.to_owned(),
            minute: at,
            minutes: q.minimum,
            campus: q.campus.map(str::to_owned),
            building: q.building.map(str::to_owned),
        };
        let d: Option<Day> = if self.has(&path) {
            Some(self.read(&path).await?)
        } else {
            None
        };
        let available = index
            .available(d.as_ref(), &bell, &query, None)
            .map_err(anyhow::Error::msg)?;
        let mut result = json!({"term":term,"date":date,"minute":at,"campus":available.campus,"building":q.building,
            "minimum":q.minimum,"coverage":UNKNOWN,"items":available.rows});
        if let Some(d) = d {
            result["coverage"] = json!("published");
            result["observedAt"] = json!(d.observed_at);
        }
        Ok(result)
    }

    async fn courses(&self, q: &Input<'_>, schedule: &Schedule, cal: &Calendar) -> Result<Value> {
        let date = q.date.context(ARGUMENT)?;
        let day = public::day(date).context(ARGUMENT)?;
        let class = q.class.context(ARGUMENT)?;
        let term = &schedule.teaching;
        let base = format!("teaching/{term}");
        let path = format!("{base}/classes/{class}");
        let mut result = json!({"term":term,"class":class,"coverage":UNKNOWN,"items":[]});
        if !self.has(&path) {
            return Ok(result);
        }
        let term_path = format!("{base}/term");
        let periods_path = format!("{base}/periods");
        let (sem, periods, classes): (Semester, Vec<Period>, Courses) = tokio::try_join!(
            self.read(&term_path),
            self.read(&periods_path),
            self.read(&path)
        )?;
        ensure!(&sem.term == term && classes.class.id == class, "{INVALID}");
        let calendar = sem.calendar(cal).context(INVALID)?;
        if !calendar.covers(day) {
            return Ok(result);
        }
        let bell = public::bell(&periods).context(INVALID)?;
        let mut rows = classes.on(&calendar, &bell, day).context(INVALID)?;
        let labs = schedule
            .labs
            .then(|| format!("labs/{term}/classes/{class}"))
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

    async fn exams(
        &self,
        q: &Input<'_>,
        schedule: &Schedule,
        guide: &guide::Guide,
    ) -> Result<Value> {
        let class = q.class.context(ARGUMENT)?;
        let term = &schedule.teaching;
        let mut result = guide.reference(term, class);
        if !schedule.exams {
            return Ok(result);
        }
        let index: Value = self.read(&format!("exams/{term}/index")).await?;
        result["sources"] = json!(index["sources"].as_array().context(INVALID)?);
        result["checked"] = index["checked"].clone();
        let path = format!("exams/{term}/classes/{class}");
        if !self.has(&path) {
            return Ok(result);
        }
        #[derive(Deserialize)]
        struct Record {
            #[serde(flatten)]
            current: Exams,
            changes: Vec<Value>,
        }
        let record: Record = self.read(&path).await?;
        if q.history {
            result["history"] = exam_history(&index, record.changes, class)?;
        }
        result["coverage"] = json!("published");
        result["items"] =
            Value::Array(public::dated(record.current.exams, "exam", q.date).context(INVALID)?);
        Ok(result)
    }
}

// The index establishes publication order, including edits on the same day.
// Reuse the shared grouping rule and keep every edition in its original group.
fn exam_history(index: &Value, changes: Vec<Value>, class: &str) -> Result<Value> {
    let mut by_version = std::collections::HashMap::<String, Vec<Value>>::new();
    for change in changes {
        ensure!(change["class"] == class, "{INVALID}");
        let version = change["version"].as_str().context(INVALID)?;
        by_version
            .entry(version.to_owned())
            .or_default()
            .push(change);
    }
    let mut editions = Vec::new();
    let mut anchors = Vec::new();
    let mut seen = HashSet::new();
    for version in index["history"].as_array().context(INVALID)?.iter().rev() {
        let id = version["id"].as_str().context(INVALID)?;
        ensure!(seen.insert(id), "{INVALID}");
        let changes = by_version.remove(id).unwrap_or_default();
        anchors.push(i32::from(
            version["baseline"].as_bool().context(INVALID)? || !changes.is_empty(),
        ));
        let mut edition = version.clone();
        edition["changes"] = Value::Array(changes);
        editions.push(edition);
    }
    ensure!(by_version.is_empty(), "{INVALID}");
    studev_core::changes::history(&mut anchors).context(INVALID)?;
    let mut editions = editions.into_iter();
    Ok(Value::Array(
        anchors
            .into_iter()
            .filter(|&n| n > 0)
            .map(|n| Value::Array(editions.by_ref().take(n as usize).collect()))
            .collect(),
    ))
}

struct Input<'a> {
    history: bool,
    class: Option<&'a str>,
    term: Option<&'a str>,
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
        let term = get("term");
        ensure!(
            term.is_none_or(|t| matches!(name, "campus_exams" | "campus_schedule")
                && date.is_none()
                && guide::term(t)),
            "use either date or term"
        );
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
            history: args.get("history") == Some(&Value::Bool(true)),
            class,
            term,
            date,
            campus: get("campus"),
            building: get("building"),
            minute,
            period,
            minimum,
        })
    }
}
pub async fn lab_calendar(term: &str) -> Result<(Value, Value)> {
    let snapshot = Snapshot::open().await?;
    let dates = format!("teaching/{term}/term");
    let times = format!("teaching/{term}/periods");
    tokio::try_join!(snapshot.read(&dates), snapshot.read(&times))
}

pub async fn meetings(term: &str) -> Result<Value> {
    let snapshot = Snapshot::open().await?;
    let (_, calendar) = snapshot.calendar().await?;
    calendar
        .named(term)
        .context("指定学期尚未收录，去掉 resolve 可以离线预览")?;
    snapshot.read(&format!("teaching/{term}/meetings")).await
}

pub async fn query(name: &str, args: &Map<String, Value>) -> Result<Value> {
    let q = Input::parse(name, args)?;
    let s = Snapshot::open().await?;
    let mut result = s.lookup(name, &q, args).await?;
    if result.get("date").is_none() {
        result["date"] = json!(q.date);
    }
    result["timeZone"] = json!("Asia/Shanghai");
    result["release"] = json!({"version":s.release.version,"builtAt":s.release.built_at,"source":format!("{}{}",s.origin,POINTER)});
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn campus_guide_and_exam_reference_use_one_complete_edition() {
        let mut calendar = json!({"terms":[]});
        assert!(serde_json::from_value::<CampusCalendar>(calendar.clone()).is_err());
        let mut edition = json!({
            "title":"考试","check":"核对","personal":"个人","official":"官方","assistant":"班级",
            "missing":"待发布","review":"核对","related":"关联","courses":["导出"],"exams":["查询"],
            "short_courses":{},"registrar":{"label":"教务","url":"https://jwglxt.njupt.edu.cn/"},
            "bulletin":{"label":"公告","url":"https://jwc.njupt.edu.cn/"}
        });
        edition["assistant"] = json!("请核对个人考场。");
        edition["registrar"]["url"] = json!("https://jwglxt.njupt.edu.cn/query");
        edition["courses"] = json!(["打开个人课表", "导出"]);
        edition["short_courses"] = json!({});
        for notices in [json!({"2026-2027-2":["调整时间","核对考场"]}), json!({})] {
            edition["notices"] = notices;
            calendar["guide"] = edition.clone();
            let next: CampusCalendar = serde_json::from_value(calendar.clone()).unwrap();
            assert!(next.help.is_empty());
            assert!(next.guide.valid());
            assert_eq!(json!(next.guide), edition);
            for id in ["2026-2027-1", "2026-2027-2"] {
                let reply = next.guide.reference(id, "B240402");
                assert_eq!(reply["coverage"], UNKNOWN);
                assert_eq!(reply["note"], edition["assistant"]);
                assert_eq!(reply["verify"], edition["registrar"]["url"]);
                assert_eq!(reply["bulletin"], edition["bulletin"]);
                assert_eq!(
                    reply["notice"],
                    edition["notices"].get(id).cloned().unwrap_or(json!([]))
                );
            }
        }
        for help in [
            json!({"graph":"先修顺序","labSource":"实验室"}),
            json!({"graph":"改稿"}),
            json!({}),
        ] {
            calendar["help"] = help.clone();
            let next: CampusCalendar = serde_json::from_value(calendar.clone()).unwrap();
            assert_eq!(json!(next.help), help);
        }
        for bad in [
            Value::Null,
            json!([]),
            json!({"graph":false}),
            json!({"graph":" "}),
            json!({"labHoliday":"x\u{85}y"}),
            json!({"Graph":"帮助"}),
            json!({"graph":"x\u{2029}y"}),
            json!({"graph":"x\u{2028}y"}),
        ] {
            calendar["help"] = bad;
            assert!(serde_json::from_value::<CampusCalendar>(calendar.clone()).is_err());
        }
        calendar.as_object_mut().unwrap().remove("help");
        let base = calendar.to_string();
        for duplicate in [
            base.replace(
                "\"notices\":{}",
                r#""notices":{"2026-2027-1":["A"],"2026-2027-1":["B"]}"#,
            ),
            base.replace(
                "\"short_courses\":{}",
                r#""short_courses":{"课":"A","课":"B"}"#,
            ),
            base.replace(
                "\"terms\":[]",
                r#""terms":[],"help":{"graph":"A","graph":"B"}"#,
            ),
        ] {
            assert!(serde_json::from_str::<CampusCalendar>(&duplicate).is_err());
        }
        for bad in [Value::Null, json!({"notices":{}})] {
            calendar["guide"] = bad;
            assert!(serde_json::from_value::<CampusCalendar>(calendar.clone()).is_err());
        }
    }

    #[test]
    fn public_input_is_scoped() {
        let accepts = |v: Value| Input::parse("campus_rooms", v.as_object().unwrap()).is_ok();
        assert!(accepts(json!({"date":"2026-12-15","period":"2"})));
        assert!(!accepts(json!({"date":"2026-12-15","time":"24:00"})));
        assert!(!accepts(
            json!({"date":"2026-12-15","time":"08:00","period":"1"})
        ));
        assert!(!accepts(json!({"date":"2026-02-29","time":"08:00"})));
        let exams = |v: Value| Input::parse("campus_exams", v.as_object().unwrap()).is_ok();
        assert!(exams(json!({"class":"B240402","term":"2026-2027-2"})));
        assert!(!exams(
            json!({"class":"B240402","term":"2026-2027-1","date":"2027-02-22"})
        ));
        assert!(segment("Q240102(JK)"));
        for s in ["../a", "https://test", "%2f", "a?b", "a#b", "a\\b", ""] {
            assert!(!segment(s));
        }
    }
}
