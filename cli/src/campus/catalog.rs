//! Released teaching, curriculum and knowledge records, with the same references
//! and page boundaries used by the graphical assistants.
use super::{INVALID, Snapshot, escape};
use anyhow::{Context, Result, ensure};
use serde::Deserialize;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet, HashMap};

pub(super) fn text_key(id: &str) -> String {
    if valid_key(id) {
        return id.to_string();
    }
    format!("{:x}", Sha256::digest(id.as_bytes()))[..16].to_owned()
}
fn valid_key(id: &str) -> bool {
    id.len() == 16
        && id
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}
pub(super) async fn read(s: &Snapshot, id: &str, offset: usize) -> Result<Value> {
    let unknown = "未知资料引用。请使用搜索或课程返回的 16 位原文 id。";
    ensure!(valid_key(id), "{unknown}");
    let shard: Value = s.published(&s.release.texts_base, &id[..2]).await?;
    let doc = shard.get(id).context(unknown)?;
    let raw = doc["text"].as_str().context(INVALID)?;
    // UI clients count offsets in UTF-16. Return the next complete character.
    let units: Vec<_> = raw.encode_utf16().collect();
    ensure!(offset <= units.len(), "正文位置超出范围");
    let mut end = units.len().min(offset + 8000);
    if end < units.len() && (0xdc00..=0xdfff).contains(&units[end]) {
        end -= 1
    }
    let text = String::from_utf16(&units[offset..end]).context("请使用上一页返回的 next")?;
    let files = doc["files"].as_array().context(INVALID)?;
    let mut result = json!({"id":id,"title":doc["title"],"source":doc["source"],"url":doc["url"],
        "text":text,"files":&files[..files.len().min(10)]});
    if !doc["path"].is_null() {
        result["path"] = doc["path"].clone()
    }
    if let Some(date) = doc["published"].as_str().and_then(|v| v.get(..10)) {
        result["date"] = date.into()
    }
    if end < units.len() {
        result["next"] = end.into()
    }
    if units.is_empty() {
        result["note"] = "未收录正文，请查看原文链接或附件。".into()
    }
    Ok(result)
}

fn key(name: &str) -> String {
    name.replace('（', "(")
        .replace('）', ")")
        .replace([' ', '\t', '　'], "")
        .to_lowercase()
}
fn plain(name: &str) -> String {
    let mut result = key(name);
    while let Some(i) = result.find('(') {
        let Some(n) = result[i..].find(')') else {
            break;
        };
        result.replace_range(i..=i + n, "");
    }
    if result.is_empty() { key(name) } else { result }
}
fn weeks_text(weeks: &[u32]) -> String {
    let sorted: BTreeSet<_> = weeks.iter().copied().collect();
    let mut ranges = Vec::<(u32, u32)>::new();
    for n in sorted {
        if let Some(last) = ranges.last_mut()
            && last.1.checked_add(1) == Some(n)
        {
            last.1 = n
        } else {
            ranges.push((n, n))
        }
    }
    if ranges.is_empty() {
        return String::new();
    }
    let chunks = ranges
        .into_iter()
        .map(|(a, b)| {
            if a == b {
                a.to_string()
            } else {
                format!("{a}–{b}")
            }
        })
        .collect::<Vec<_>>();
    format!("{} 周", chunks.join("、"))
}
#[derive(Deserialize)]
struct Meeting {
    course: Subject,
    teachers: Vec<Teacher>,
    classes: Vec<String>,
    room: Option<String>,
    location: Option<String>,
    campus: String,
    weekday: u8,
    periods: [u32; 2],
    weeks: Vec<u32>,
}
#[derive(Deserialize)]
struct Subject {
    code: Option<String>,
    name: String,
}
#[derive(Deserialize)]
struct Teacher {
    name: String,
}
impl Meeting {
    fn room(&self) -> &str {
        self.room
            .as_deref()
            .map(|room| room.split_once(['/', ':']).map_or(room, |pair| pair.1))
            .filter(|v| !v.is_empty())
            .or(self.location.as_deref())
            .unwrap_or_default()
    }
}
pub(super) async fn schedule(
    s: &Snapshot,
    term: &str,
    asked: &str,
    offset: usize,
) -> Result<Value> {
    const PAGE: usize = 24;
    let words = key(asked);
    ensure!(!words.is_empty(), "请输入课程、教师、班级或教室");
    let stem = plain(asked);
    let is_room = words.encode_utf16().count() >= 3;
    let code = asked.to_uppercase();
    let mut rows: Vec<Meeting> = s.read(&format!("teaching/{term}/meetings")).await?;
    rows.retain(|m| {
        m.course.code.as_deref() == Some(&code)
            || plain(&m.course.name) == stem
            || key(&m.course.name) == words
            || m.teachers.iter().any(|t| t.name == asked)
            || m.classes.iter().any(|c| c.to_uppercase() == code)
            || (is_room && key(m.room()) == words)
    });
    rows.sort_by(|a, b| {
        (a.weekday, a.periods[0], &a.course.name).cmp(&(b.weekday, b.periods[0], &b.course.name))
    });
    let mut entries = Vec::new();
    for m in rows.iter().skip(offset).take(PAGE) {
        ensure!((1..=7).contains(&m.weekday), "{INVALID}");
        let d = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"][m.weekday as usize];
        entries.push(json!({"course":m.course.name,"teachers":m.teachers.iter().map(|t|&t.name).collect::<Vec<_>>(),
            "when":format!("{d} {}–{} 节",m.periods[0],m.periods[1]),"weeks":weeks_text(&m.weeks),"where":m.room(),"campus":m.campus,"classes":m.classes.len()}))
    }
    let mut out = json!({"asked":asked,"term":term,"count":rows.len(),"meetings":entries});
    if rows.len().saturating_sub(offset) > PAGE {
        out["next"] = (offset + PAGE).into();
        out["cut"] = true.into()
    }
    Ok(out)
}
#[derive(Deserialize)]
struct Course {
    code: String,
    name: String,
    plans: Vec<Plan>,
    requires: Vec<String>,
}
#[derive(Deserialize)]
struct Plan {
    major: String,
    grade: String,
    term: Option<u32>,
    credits: Option<f64>,
    nature: Option<String>,
    category: Option<String>,
}
fn credits(sum: Option<f64>) -> Value {
    match sum {
        Some(n) if n.fract() == 0.0 => json!(n as i64),
        _ => json!(sum),
    }
}
pub(super) async fn curriculum(s: &Snapshot, major: &str, grade: Option<&str>) -> Result<Value> {
    let data: Vec<Course> = s.read("curriculum/courses").await?;
    let mut names = HashMap::new();
    let mut majors = Vec::new();
    for course in &data {
        names.insert(&course.code, &course.name);
        for plan in &course.plans {
            if !majors.contains(&&plan.major) {
                majors.push(&plan.major)
            }
        }
    }
    if !majors.iter().any(|v| v.as_str() == major) {
        let matching = majors
            .iter()
            .copied()
            .filter(|m| m.contains(major))
            .collect::<Vec<_>>();
        if matching.len() != 1 {
            let choices = if matching.is_empty() {
                majors
            } else {
                matching
            };
            return Ok(json!({"found":false,"majors":&choices[..choices.len().min(20)]}));
        }
        return choose_grade(&data, &names, matching[0], grade);
    }
    choose_grade(&data, &names, major, grade)
}
fn choose_grade(
    data: &[Course],
    names: &HashMap<&String, &String>,
    major: &str,
    grade: Option<&str>,
) -> Result<Value> {
    let selected = data
        .iter()
        .flat_map(|c| c.plans.iter().map(move |plan| (c, plan)))
        .filter(|(_, p)| p.major == major);
    let grades: BTreeSet<_> = selected.clone().map(|(_, p)| p.grade.as_str()).collect();
    let one = grade.or_else(|| {
        if grades.len() == 1 {
            grades.first().copied()
        } else {
            None
        }
    });
    let Some(grade) = one.filter(|g| grades.contains(g)) else {
        return Ok(json!({"found":false,"major":major,"grades":grades}));
    };
    let mut terms = BTreeMap::new();
    for (c, p) in selected.filter(|(_, p)| p.grade == grade) {
        terms
            .entry(p.term.unwrap_or(u32::MAX))
            .or_insert_with(Vec::new)
            .push((c, p));
    }
    let mut groups = Vec::new();
    for list in terms.into_values() {
        let total = credits(list.iter().map(|(_, p)| p.credits).sum());
        let mut entries = Vec::new();
        for &(c, p) in &list {
            let mut item = json!({"code":c.code,"name":c.name,"credits":credits(p.credits),"nature":p.nature,"category":p.category});
            if !c.requires.is_empty() {
                item["requires"] = json!(
                    c.requires
                        .iter()
                        .map(|code| names.get(code).copied().unwrap_or(code))
                        .collect::<Vec<_>>()
                )
            }
            entries.push(item);
        }
        groups.push(json!({"term":list[0].1.term,"credits":total,"courses":entries}));
    }
    Ok(json!({"found":true,"major":major,"grade":grade,"terms":groups}))
}
#[derive(Deserialize)]
struct Knowledge {
    courses: Vec<Outline>,
    topics: Vec<Topic>,
    materials: Vec<Material>,
}
#[derive(Deserialize)]
struct Outline {
    id: String,
    name: String,
    codes: Vec<String>,
    former: Vec<String>,
    chapters: Vec<Chapter>,
}
#[derive(Deserialize)]
struct Chapter {
    title: String,
    topics: Vec<String>,
}
#[derive(Deserialize)]
struct Topic {
    id: String,
    title: String,
    path: String,
}
#[derive(Deserialize)]
struct Material {
    course: String,
    kind: String,
    path: String,
    title: String,
}
fn shared(all: &[Value], name: &str) -> Option<Value> {
    let word = key(name);
    let material = all
        .iter()
        .find(|i| i["course"].as_str().is_some_and(|s| key(s) == word))?;
    let mut kinds = BTreeMap::<&str, Vec<Value>>::new();
    for entry in material["items"].as_array()? {
        let list = kinds.entry(entry["kind"].as_str()?).or_default();
        if list.len() < 12 {
            let mut item = json!({"title":entry["title"],"url":entry["url"]});
            if !entry["term"].is_null() {
                item["term"] = entry["term"].clone()
            }
            list.push(item)
        }
    }
    Some(json!(kinds))
}
pub(super) async fn course(s: &Snapshot, asked: &str) -> Result<Value> {
    let (index, links): (Knowledge, Vec<Value>) = tokio::try_join!(
        s.published(&s.release.knowledge_base, "knowledge"),
        s.read("materials")
    )?;
    let word = key(asked);
    ensure!(!word.is_empty(), "请提供课程名称或代码");
    let code = asked.to_uppercase();
    let exact = index
        .courses
        .iter()
        .find(|c| key(&c.name) == word || c.codes.contains(&code) || c.former.contains(&code));
    let mut candidates = index
        .courses
        .iter()
        .filter(|c| key(&c.name).contains(&word));
    let Some(course) = exact.or_else(|| {
        let first = candidates.next()?;
        candidates.next().is_none().then_some(first)
    }) else {
        let names = index
            .courses
            .iter()
            .filter(|c| key(&c.name).contains(&word) || word.contains(&plain(&c.name)))
            .take(8)
            .map(|c| &c.name)
            .collect::<Vec<_>>();
        let mut reply = json!({"found":false,"courses":names});
        if let Some(kinds) = shared(&links, asked) {
            reply["shared"] = json!({"course":asked,"kinds":kinds})
        }
        return Ok(reply);
    };
    let topics: HashMap<_, _> = index.topics.iter().map(|t| (&t.id, t)).collect();
    let mut chapters = Vec::new();
    for chapter in &course.chapters {
        let mut entries = Vec::new();
        for id in &chapter.topics {
            let t = topics.get(id).context(INVALID)?;
            entries.push(json!({"id":text_key(&format!("topics/{id}")),"title":t.title,"path":t.path,"url":format!("/knowledge/?topic={}",escape(id))}))
        }
        chapters.push(json!({"title":chapter.title,"topics":entries}));
    }
    let mut groups = BTreeMap::<&str, Vec<Value>>::new();
    for row in index.materials.iter().filter(|v| v.course == course.id) {
        let group = groups.entry(&row.kind).or_default();
        if group.len() < 12 {
            group.push(json!({"id":text_key(&format!("sections/{}",row.path)),"path":row.path,"title":row.title,"url":format!("/knowledge/?material={}",escape(&row.path))}));
        }
    }
    let mut result = json!({"found":true,"course":course.name,"codes":course.codes,"url":format!("/knowledge/?course={}",escape(&course.id)),
        "chapters":chapters,"materials":groups});
    if let Some(kinds) = shared(&links, &course.name) {
        result["shared"] = kinds
    }
    Ok(result)
}
