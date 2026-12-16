//! Decode one public semester and the chosen person's overrides, then use the
//! same teaching calendar, import, attendance, morning and layout kernels as the UI.
mod export;
mod layers;
mod runs;
mod slots;
mod suggestions;

use super::{CampusCalendar, INVALID, Snapshot, UNKNOWN, segment};
use crate::{commands::Args, schedule, sync};
use anyhow::{Context, Result, ensure};
use chrono::{NaiveDate, Timelike, Utc};
use serde_json::{Value, json};
use std::collections::{BTreeMap, HashSet};
use studev_core::public::{self, Calendar, Courses, Period, Schedule, Semester};
use unicode_normalization::UnicodeNormalization;

type Events = BTreeMap<i32, Vec<Value>>;
fn day(s: &Value) -> Result<i32> {
    s.as_str()
        .and_then(public::day)
        .context("日期无效，请用 YYYY-MM-DD")
}
fn date(day: i32) -> String {
    (NaiveDate::from_ymd_opt(1970, 1, 1).unwrap() + chrono::Duration::days(day as i64)).to_string()
}
fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn includes(v: &Value, key: &Value) -> bool {
    rows(v).contains(key)
}
fn period(scale: &str, selected: i32, first: i32, end: i32) -> Result<(i32, i32)> {
    ensure!((0..366).contains(&(end - first)), "无效的学期范围");
    match scale {
        "term" => Ok((first, end)),
        "day" => Ok((selected, selected)),
        "week" => {
            let start = selected - (selected + 3).rem_euclid(7);
            Ok((start, start + 6))
        }
        _ => anyhow::bail!("scale 请选择 day、week 或 term"),
    }
}

struct Personal {
    plan: Value,
    settings: Value,
    tasks: Value,
    revision: Option<u64>,
}
impl Personal {
    async fn load(a: &Args, term: &str, snapshot: Option<Value>) -> Result<Self> {
        let cloud = a.get("cloud") == Some(&Value::Bool(true));
        let local = a.get("data");
        ensure!(
            !cloud || local.is_none(),
            "请分别查看已同步或本地日程，不要同时指定 cloud 和 data"
        );
        let current = if cloud {
            let mut reply = match snapshot {
                Some(value) => value,
                None => sync::snapshot(term).await?,
            };
            ensure!(reply["tasks"].is_array(), "未能读取已同步待办，请重试");
            let revision = reply["schedules"][term]["revision"]
                .as_u64()
                .context("日程版本未返回")?;
            let mut settings = json!({});
            for (key, entry) in reply["settings"]
                .as_object()
                .context("未能读取已同步设置")?
            {
                if !entry["value"].is_null() {
                    settings[key] = entry["value"].clone();
                }
            }
            Self {
                plan: reply["schedules"][term]["plan"].take(),
                settings,
                tasks: reply["tasks"].take(),
                revision: Some(revision),
            }
        } else {
            let data = local.unwrap_or(&Value::Null);
            if local.is_some() {
                schedule::validate("schedule_view", data)?;
                let mut ids = HashSet::new();
                for task in rows(&data["tasks"]) {
                    sync::validate_task(task)?;
                    let id = task["id"].as_str().unwrap_or_default().trim();
                    ensure!(
                        !id.is_empty() && ids.insert(id),
                        "请检查待办 id 是否为空或重复"
                    );
                }
            }
            Self {
                plan: data["previous"].clone(),
                settings: data["settings"].clone(),
                tasks: data["tasks"].clone(),
                revision: None,
            }
        };
        schedule::settings(&current.settings)?;
        Ok(current)
    }
}

impl Snapshot {
    async fn optional(&self, path: &str) -> Result<Value> {
        if self.has(path) {
            self.read(path).await
        } else {
            Ok(Value::Null)
        }
    }
    async fn class_file(&self, group: &str, id: &str, class: Option<&str>) -> Result<Value> {
        match class {
            Some(c) => self.optional(&format!("{group}/{id}/classes/{c}")).await,
            None => Ok(Value::Null),
        }
    }
}

fn lab_keys(lab: &Value) -> (String, String) {
    let file = lab["source"].as_str().unwrap_or_default();
    let base = file
        .rsplit_once('.')
        .filter(|(_, ext)| ext.bytes().all(|c| c.is_ascii_alphabetic()))
        .map_or(file, |(stem, _)| stem);
    let mut sheet = base.strip_suffix("-学生用表").unwrap_or(base).to_owned();
    if sheet
        .get(..11)
        .is_some_and(|s| s.ends_with('-') && public::day(&s[..10]).is_some())
    {
        sheet.drain(..11);
    }
    for (index, _) in sheet.match_indices("学年第") {
        if let Some(year) = sheet.get(index.saturating_sub(9)..index)
            && index >= 9
            && year.bytes().enumerate().all(|(i, c)| {
                if i == 4 {
                    c == b'-'
                } else {
                    c.is_ascii_digit()
                }
            })
            && matches!(
                sheet.get(index..index + 18),
                Some("学年第一学期" | "学年第二学期")
            )
        {
            sheet.replace_range(index - 9..index + 18, "");
            break;
        }
    }
    let name = lab["course"]["name"]
        .as_str()
        .unwrap_or_default()
        .nfkc()
        .collect::<String>()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let key = format!("{sheet}:{name}");
    (sheet, key)
}
fn attendance_key(exam: &Value) -> Result<String> {
    let fields = [
        "/id",
        "/course/code",
        "/course/name",
        "/campus",
        "/location",
        "/date",
        "/start",
        "/end",
    ];
    let text = fields
        .map(|k| exam.pointer(k).and_then(Value::as_str).unwrap_or_default())
        .join("\0");
    let mut data = vec![0; 48];
    data.extend(text.encode_utf16().map(i32::from));
    studev_core::class_key(&mut data).context(INVALID)?;
    Ok(data[1..1 + data[0] as usize]
        .iter()
        .map(|&c| c as u8 as char)
        .collect())
}
fn lessons(base: &Value, catalog: &Value, edits: &Value) -> Result<(Courses, Vec<Value>)> {
    let mut unique = HashSet::new();
    let added = rows(catalog)
        .iter()
        .filter(|m| includes(&edits["added"], &m["teaching_class"]["id"]));
    let mut meetings = rows(base)
        .iter()
        .chain(added)
        .filter(|m| {
            !includes(&edits["hidden"], &m["teaching_class"]["id"]) && unique.insert(&m["id"])
        })
        .cloned()
        .collect::<Vec<_>>();
    for c in rows(&edits["custom"]) {
        let id = c["id"].as_str().context("自定义课程缺少 id")?;
        for weekday in rows(&c["days"]) {
            meetings.push(json!({"id":format!("custom:{id}:{weekday}"),"course":{"name":c["name"],"code":null},
                "teaching_class":{"id":format!("custom:{id}")},"weekday":weekday,"periods":c["periods"],"weeks":c["weeks"],
                "location":c["room"],"room":c["room"],"teachers":[{"name":c["teacher"]}]}));
        }
    }
    let teaching = serde_json::from_value(json!({"class":{"id":"personal"},"meetings":meetings}))
        .context("课程安排的周次或节次无效")?;
    Ok((teaching, meetings))
}
fn insert_dated(events: &mut Events, raw: Vec<Value>, kind: &str) -> Result<()> {
    for item in public::dated(raw, kind, None).context(INVALID)? {
        events.entry(day(&item["date"])?).or_default().push(item);
    }
    Ok(())
}
fn tasks(items: &Value, events: &mut Events) -> Result<Events> {
    let mut deadlines = Events::new();
    for task in rows(items) {
        if task["deleted"] == true
            || task["parent"]
                .as_str()
                .is_some_and(|s| !s.trim().is_empty())
        {
            continue;
        }
        if let Some(due) = task.get("due").filter(|v| !v.is_null()) {
            deadlines
                .entry(day(&due["date"])?)
                .or_default()
                .push(task.clone());
        }
        if !task["start"].is_number() {
            continue;
        }
        let start = task["start"].as_u64().context("待办起始时间无效")?;
        ensure!(start < 1440, "待办起始时间无效");
        let end = task["end"].as_u64().unwrap_or((start + 30).min(1440));
        ensure!(end > start && end <= 1440, "待办结束时间无效");
        events.entry(day(&task["date"])?).or_default().push(json!({"kind":"task","id":task["id"],"date":task["date"],"name":task["title"],"done":task["done"],"start":start,"end":end}));
    }
    Ok(deadlines)
}

pub async fn view(name: &str, a: &Args) -> Result<Value> {
    project(name, a, None).await
}

// Re-evaluate the source against the same account and semester read by task add.
// Never accept caller-supplied event data as proof that a suggestion exists.
pub(crate) async fn suggested(term: &str, key: &str, snapshot: Value) -> Result<Value> {
    let args = json!({"term":term,"cloud":true});
    let mut ideas = project(
        "task_suggestions",
        args.as_object().unwrap(),
        Some(snapshot),
    )
    .await?;
    ideas
        .as_array_mut()
        .context(INVALID)?
        .iter_mut()
        .find(|row| row["key"] == key)
        .map(Value::take)
        .context("这条建议当前不可用，请重新查看该学期已同步的待办建议。")
}

async fn project(name: &str, a: &Args, snapshot: Option<Value>) -> Result<Value> {
    let selected_kinds = (name == "schedule_export")
        .then(|| export::kinds(a))
        .transpose()?;
    let scale = a.get("scale").and_then(Value::as_str).unwrap_or("term");
    ensure!(
        matches!(scale, "day" | "week" | "term"),
        "scale 请选择 day、week 或 term"
    );
    let now = Utc::now() + chrono::Duration::hours(8);
    let today = now.date_naive().to_string();
    let pointer = Snapshot::open().await?;
    let (year, calendar) = pointer.calendar().await?;
    let planning = name == "schedule_slots";
    let date_arg = a
        .get(if planning { "from" } else { "date" })
        .and_then(Value::as_str);
    if let Some(d) = date_arg {
        ensure!(public::day(d).is_some(), "日期请用 YYYY-MM-DD");
    }
    let offered = calendar
        .schedule(date_arg.unwrap_or(&today))
        .context(INVALID)?;
    let selection = if let Some(id) = a.get("term").and_then(Value::as_str) {
        ensure!(
            date_arg.is_none() || offered.teaching == id,
            "所选日期和学期不一致"
        );
        calendar.named(id).context("指定学期尚未收录")?
    } else {
        offered
    };
    let id = &selection.teaching;
    ensure!(super::guide::term(id), "{INVALID}");
    let info = year
        .terms
        .iter()
        .find(|v| v["schedule"]["teaching"] == *id)
        .context(INVALID)?;
    let first = day(&info["start"])?;
    let last = day(&info["end"])?;
    let selected = if date_arg.is_some() || id == &offered.teaching {
        public::day(date_arg.unwrap_or(&today)).context(INVALID)?
    } else {
        first
    };
    let (from, through) = period(scale, selected, first, last)?;
    let window = if planning {
        let end = day(a.get("to").context("请指定结束日期 to")?)?;
        ensure!(
            calendar
                .schedule(&date(end))
                .is_some_and(|s| s.teaching == *id),
            "请按学期分别查询可用时段"
        );
        Some(slots::request(a, selected, end)?)
    } else {
        None
    };
    let mut who = Personal::load(a, id, snapshot).await?;
    if a.get("all") == Some(&Value::Bool(true))
        && let Some(hidden) = who.settings.get_mut("hiddenLayers")
    {
        *hidden = json!([]);
    }
    let class = a
        .get("class")
        .and_then(Value::as_str)
        .or_else(|| who.settings["class"].as_str());
    ensure!(class.is_none_or(segment), "班号无效");
    let clock = Clock {
        first,
        last,
        today: public::day(&today).context(INVALID)?,
        minute: (now.hour() * 60 + now.minute()) as i32,
    };
    let src = Sources::read(&pointer, selection, class, &who).await?;
    let mut result = src.agenda(&year, &calendar, selection, class, &who, &clock)?;
    if name == "task_suggestions" {
        return suggestions::read(&result, &today, &who, &year.guide);
    }
    let mut response = json!({"term":id,"class":class,"timeZone":"Asia/Shanghai",
        "release":{"version":pointer.release.version,"builtAt":pointer.release.built_at,"source":format!("{}{}",pointer.origin,super::POINTER)},
        "revision":who.revision,"scope":if who.revision.is_some(){"cloud"}else if a.contains_key("data"){"local"}else{"public"},
        "coverage":result.coverage});
    if let Some(kinds) = selected_kinds {
        export::write(&mut response, &result, &who, info, &src.notice, &kinds)?;
        return Ok(response);
    }
    if let Some(window) = window {
        let output = slots::read(
            window,
            selected,
            id,
            &result.events,
            &who,
            &clock,
            a.get("task").and_then(Value::as_str),
        )?;
        response["from"] = date(selected).into();
        response["to"] = a["to"].clone();
        response["minutes"] = window.minutes.into();
        response["slots"] = output;
        response["examBasis"] = slots::exam_basis(&result.events, selected, window.days);
        if selected < first || selected + window.days - 1 > result.teaching_through {
            for kind in ["courses", "labs", "exams"] {
                if matches!(
                    response["coverage"][kind].as_str(),
                    Some("published" | "class-reference")
                ) {
                    response["coverage"][kind] = UNKNOWN.into();
                }
            }
        }
        let mut note = String::new();
        if response["coverage"]
            .as_object()
            .is_some_and(|m| m.values().any(|v| v == UNKNOWN))
        {
            note.push_str("仅按已知日程推荐。未收录的课程、考试、实验或待办仍可能占用这些时段。");
        }
        let exams = &response["examBasis"];
        if exams["classReference"] != 0 || exams["pendingReview"] != 0 {
            note.push_str("所选日期内有班级参考或待核对考试，请先在教务系统确认。");
        }
        if !note.is_empty() {
            response["note"] = note.into();
        }
        return Ok(response);
    }
    let through = if scale == "term" {
        result.teaching_through
    } else {
        through
    };
    let mut days = Vec::new();
    let layout = layers::Layout::new(id, &who.settings)?;
    for d in from..=through {
        let items = result.events.remove(&d).unwrap_or_default();
        let mut row = layout.arrange(items)?;
        row["date"] = date(d).into();
        row["holiday"] = json!(result.off.get(&d));
        if !includes(&who.settings["hiddenLayers"], &json!("task")) {
            row["deadlines"] = json!(result.deadlines.remove(&d).unwrap_or_default());
        }
        days.push(row);
    }
    response["scale"] = scale.into();
    response["from"] = date(from).into();
    response["through"] = date(through).into();
    response["days"] = days.into();
    response["morning"] = result.morning;
    response["practice"] = practice(&src.class, &who.settings["timetable"][id]).into();
    response["layers"] = who
        .settings
        .get("layers")
        .filter(|v| !v.is_null())
        .cloned()
        .unwrap_or_else(|| json!(schedule::KINDS));
    response["hiddenLayers"] = json!(rows(&who.settings["hiddenLayers"]));
    Ok(response)
}

fn practice(class: &Value, edits: &Value) -> Vec<Value> {
    let Some(id) = class["class"]["id"].as_str() else {
        return vec![];
    };
    let mut seen = HashSet::new();
    let mut result = Vec::new();
    for item in rows(&class["class"]["practice"]) {
        let Some(name) = item["name"].as_str() else {
            continue;
        };
        let weeks = rows(&item["weeks"])
            .iter()
            .map(Value::to_string)
            .collect::<Vec<_>>()
            .join(",");
        let key = format!("practice:{id}:{name}|{weeks}");
        if !weeks.is_empty() && seen.insert(key.clone()) {
            let mut row = item.clone();
            row["id"] = key.into();
            row["skipped"] = includes(&edits["hidden"], &row["id"]).into();
            result.push(row);
        }
    }
    result.sort_by_key(|row| row["weeks"][0].as_u64());
    result
}

struct Clock {
    first: i32,
    last: i32,
    today: i32,
    minute: i32,
}
struct Agenda {
    teaching_through: i32,
    events: Events,
    deadlines: Events,
    off: BTreeMap<i32, String>,
    morning: Value,
    coverage: Value,
    courses: Vec<Value>,
}
struct Sources {
    term: Semester,
    periods: Vec<Period>,
    class: Value,
    labs: Vec<Value>,
    exams: Value,
    meetings: Value,
    catalog: Value,
    notice: Value,
}
impl Sources {
    async fn read(
        s: &Snapshot,
        selection: &Schedule,
        class: Option<&str>,
        who: &Personal,
    ) -> Result<Self> {
        let id = &selection.teaching;
        let extra = &who.settings["labs"]["classes"];
        let edits = &who.settings["timetable"][id];
        let base = format!("teaching/{id}");
        let teaching = format!("{base}/term");
        let periods = format!("{base}/periods");
        let (term, periods, class_rows, notice, labs, exams): (
            Semester,
            Vec<Period>,
            Value,
            Value,
            Value,
            Value,
        ) = tokio::try_join!(
            s.read(&teaching),
            s.read(&periods),
            s.class_file("teaching", id, class),
            s.optional("morning-run"),
            s.class_file("labs", id, class.filter(|_| selection.labs)),
            s.class_file("exams", id, class.filter(|_| selection.exams))
        )?;
        ensure!(
            &term.term == id
                && (class_rows.is_null() || class_rows["class"]["id"].as_str() == class),
            "{INVALID}"
        );
        let mut sessions = rows(&labs["labs"]).to_vec();
        if selection.labs {
            for group in rows(extra).iter().filter_map(Value::as_str) {
                ensure!(segment(group), "实验来源班号无效");
                let added = s.class_file("labs", id, Some(group)).await?;
                sessions.extend_from_slice(rows(&added["labs"]));
            }
        }
        let meetings = if who.plan["courses"].is_object() || !rows(&edits["added"]).is_empty() {
            s.optional(&format!("{base}/meetings")).await?
        } else {
            Value::Null
        };
        let catalog = if who.plan["exams"].is_object() && selection.exams {
            s.optional(&format!("exams/{id}/exams")).await?
        } else {
            Value::Null
        };
        Ok(Self {
            term,
            periods,
            class: class_rows,
            labs: sessions,
            exams,
            meetings,
            catalog,
            notice: notice[id].clone(),
        })
    }

    fn agenda(
        &self,
        year: &CampusCalendar,
        calendar: &Calendar,
        selection: &Schedule,
        class: Option<&str>,
        who: &Personal,
        clock: &Clock,
    ) -> Result<Agenda> {
        let id = &selection.teaching;
        let prefs = &who.settings;
        let plan = &who.plan;
        let reference = &self.exams["exams"];
        let projected = schedule::project(plan, &self.meetings, &self.catalog, reference)?;
        let edits = &prefs["timetable"][id];
        let meetings = if plan["courses"].is_object() {
            &projected["meetings"]
        } else {
            &self.class["meetings"]
        };
        let (teaching, selected) = lessons(meetings, &self.meetings, edits)?;
        let courses: Vec<Value> = selected.iter().map(|m| m["course"].clone()).collect();
        let teachers = selected
            .iter()
            .filter_map(|m| {
                Some((
                    m["id"].as_str()?,
                    json!(
                        rows(&m["teachers"])
                            .iter()
                            .filter_map(|v| v["name"].as_str())
                            .collect::<Vec<_>>()
                    ),
                ))
            })
            .collect::<BTreeMap<_, _>>();
        let mut events = Events::new();
        let dates = self.term.calendar(calendar).context(INVALID)?;
        let bell = public::bell(&self.periods).context(INVALID)?;
        // Summer teaching continues after the official end. Only morning exercise
        // uses the narrower school calendar boundaries.
        let teaching_through = (clock.last + 1..clock.first + 366)
            .rev()
            .find(|&d| dates.covers(d))
            .unwrap_or(clock.last);
        for d in clock.first..=teaching_through {
            for mut row in teaching.on(&dates, &bell, d).context(INVALID)? {
                let on = date(d);
                let group = row["teachingClass"].as_str().context(INVALID)?;
                if let Some(bound) = plan["last"].get(group) {
                    let date = bound["date"].as_str().context("提前结课日期无效")?;
                    if on.as_str() > date
                        || (on == date && row["periods"][1].as_i64() > bound["period"].as_i64())
                    {
                        continue;
                    }
                }
                row["date"] = on.clone().into();
                row["week"] = dates.teaching_day(d).context(INVALID)?.0.into();
                row["meetingId"] = row["id"].clone();
                let id = row["id"].as_str().context(INVALID)?;
                let names = teachers.get(id).context(INVALID)?;
                row["id"] = format!("{id}@{on}").into();
                row["teachers"] = names.clone();
                events.entry(d).or_default().push(row);
            }
        }
        let mut labs = Vec::new();
        let mut seen = HashSet::new();
        for item in &self.labs {
            if !seen.insert(&item["id"]) {
                continue;
            }
            let (file, key) = lab_keys(item);
            let filter = &prefs["labs"];
            if includes(&filter["off"], &json!(file))
                || includes(&filter["drop"], &json!(key))
                || includes(&filter["skip"], &item["id"])
            {
                continue;
            }
            let mut item = item.clone();
            if item["room"].is_null() {
                item["location"] = item["place"].clone();
            }
            item["sheet"] = file.into();
            item["labCourseKey"] = key.into();
            labs.push(item);
        }
        insert_dated(&mut events, labs, "lab")?;
        let scope = format!("{}:{}", id, class.unwrap_or_default().to_uppercase());
        let choices = &prefs["examAttendance"][&scope];
        // Core projects imported seats, then manual seats, then retains unrelated
        // class rows separately. An exact match can replace a personal row with
        // the published event, so its source file cannot establish attendance.
        let imported = rows(&plan["exams"]["rows"]);
        let manual = rows(&plan["exams"]["added"]);
        let personal = rows(&projected["exams"]);
        let reference = rows(&projected["retained"]);
        ensure!(personal.len() == imported.len() + manual.len(), "{INVALID}");
        let mut attending = Vec::new();
        for (pos, (item, seat)) in personal
            .iter()
            .zip(imported.iter().chain(manual))
            .enumerate()
        {
            if item["skipped"] == true {
                continue;
            }
            let mut item = item.clone();
            item["basis"] = if pos < imported.len() {
                "imported"
            } else {
                "manual"
            }
            .into();
            if let Some(at) = seat.pointer("/confirmation/at") {
                item["confirmedAt"] = at.clone();
            }
            attending.push(item);
        }
        for item in reference {
            let key = attendance_key(item)?;
            if item["skipped"] == true || choices[&key] == false {
                continue;
            }
            let mut item = item.clone();
            item["basis"] = "class-reference".into();
            item["attendanceKey"] = key.into();
            attending.push(item);
        }
        insert_dated(&mut events, attending, "exam")?;
        for item in events.values_mut().flatten() {
            let course = &item["course"];
            let plain = suggestions::course_name(course);
            let key = suggestions::linked(course, &courses);
            let label = if item["teachingClass"]
                .as_str()
                .is_some_and(|v| v.starts_with("custom:"))
            {
                course["name"].as_str()
            } else {
                edits["names"][&key].as_str()
            };
            let short = label.unwrap_or_else(|| year.guide.short(&plain)).to_owned();
            item["name"] = label.unwrap_or(&plain).to_owned().into();
            item["short"] = short.into();
        }
        let deadlines = tasks(&who.tasks, &mut events)?;
        let mut off = BTreeMap::<i32, String>::new();
        for entry in &year.terms {
            for item in rows(&entry["holidays"])
                .iter()
                .chain(rows(&entry["events"]))
            {
                let end = day(&item["end"])?;
                let start = day(&item["start"])?;
                ensure!((0..=366).contains(&(end - start)), "{INVALID}");
                for d in start..=end {
                    let name = item["name"].as_str().context(INVALID)?;
                    off.entry(d)
                        .and_modify(|v| {
                            v.push('、');
                            v.push_str(name)
                        })
                        .or_insert_with(|| name.to_owned());
                }
            }
        }
        let grade = self.class["class"]["grade"]
            .as_str()
            .and_then(|s| s.parse::<i32>().ok())
            .map(|v| id[..4].parse::<i32>().unwrap() - v + 1);
        let morning = runs::plan(
            &prefs["run"][id],
            &self.notice,
            clock,
            grade,
            &off,
            &mut events,
        )?;
        let exam_coverage = match (personal.is_empty(), reference.is_empty()) {
            (false, false) => "mixed",
            (false, true) => "personal",
            (true, _) if self.exams.is_object() => "class-reference",
            _ => UNKNOWN,
        };
        let coverage = json!({"courses":if plan["courses"].is_object() {"personal"}else if self.class.is_object(){"published"}else{UNKNOWN},
            "exams":exam_coverage, "tasks": if who.tasks.is_array(){"personal"}else{UNKNOWN},
            "labs":if !self.labs.is_empty(){"published"}else{UNKNOWN}});
        Ok(Agenda {
            teaching_through,
            events,
            off,
            deadlines,
            morning,
            coverage,
            courses,
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn layers_use_exclusive_ends_pin_overlaps_and_filter_hidden_kinds() {
        let entries = vec![
            json!({"kind":"class","id":"a","start":480,"end":540}),
            json!({"kind":"exam","id":"b","start":490,"end":540}),
            json!({"kind":"lab","id":"c","start":540,"end":600}),
        ];
        let arrange = |prefs: Value| {
            layers::Layout::new("year", &prefs)
                .unwrap()
                .arrange(entries.clone())
                .unwrap()
        };
        let visible = arrange(Value::Null);
        assert_eq!(visible["kinds"], json!(["exam", "lab", "class"]));
        assert_eq!(visible["items"][0]["front"], "b");
        assert_eq!(visible["items"][1]["covers"], 1);
        assert_eq!(visible["items"][2]["front"], "c");
        let pinned = arrange(json!({"events":{"year:class:a":{"layer":9_000_000_000i64}}}));
        assert_eq!(pinned["items"][1]["front"], "a");
        let muted = arrange(json!({"hiddenLayers":["exam"]}));
        assert_eq!(muted["kinds"], json!(["lab", "class"]));
        assert_eq!(muted["items"][0]["front"], "a");
        assert_eq!(
            arrange(json!({"hiddenLayers":schedule::KINDS}))["items"],
            json!([])
        );
    }

    #[test]
    fn personal_mornings_need_no_notice_and_preserve_out_of_window_dates() {
        let saved = json!({"on":true,"adjust":1,"days":["2027-02-22","2027-02-23","2027-03-02","2027-03-08"],
            "window":{"start":"2027-02-22","end":"2027-03-05","required":5,"time":["06:15","07:00"]}});
        let first = public::day("2027-02-22").unwrap();
        let clock = Clock {
            first,
            last: first + 90,
            today: first + 3,
            minute: 480,
        };
        let mut events = Events::new();
        let forecast = runs::plan(
            &saved,
            &Value::Null,
            &clock,
            None,
            &BTreeMap::new(),
            &mut events,
        )
        .unwrap();
        assert_eq!(
            forecast["segments"],
            json!({"ran":2,"planned":1,"reward":1,"remaining":1})
        );
        assert!(includes(
            &forecast["proposal"]["days"],
            &json!("2027-03-08")
        ));
        assert_eq!(events.len(), 3);
        assert_eq!(forecast["window"], saved["window"]);
    }

    #[test]
    fn suggestions_come_only_from_real_events_and_honor_hints_and_user_tasks() {
        let guide=serde_json::from_value(json!({
            "title":"考试","check":"核对","personal":"个人","official":"官方","assistant":"班级",
            "missing":"待发布","review":"核对","related":"关联","courses":["导出"],"exams":["查询"],
            "short_courses":{"计算机网络":"计网"},"registrar":{"label":"教务","url":"https://jwglxt.njupt.edu.cn/"},
            "bulletin":{"label":"公告","url":"https://jwc.njupt.edu.cn/"},"notices":{}
        })).unwrap();
        let mut who = Personal {
            plan: Value::Null,
            settings: json!({}),
            tasks: json!([]),
            revision: None,
        };
        let events = Events::from([(
            1,
            vec![
                json!({"kind":"lab","id":"a","date":"2026-12-16","start":480,"course":{"name":"计算机网络（实验）","code":"Lab"},"project":"交换机配置"}),
                json!({"kind":"exam","id":"b","date":"2026-12-17","start":480,"course":{"name":"计算机网络"}}),
                json!({"kind":"class","id":"c","date":"2026-12-17","start":800,"course":{"name":"云计算"}}),
            ],
        )]);
        let agenda = Agenda {
            events,
            teaching_through: 1,
            deadlines: Events::new(),
            off: BTreeMap::new(),
            morning: Value::Null,
            coverage: Value::Null,
            courses: vec![json!({"name":"计算机网络","code":"js10"})],
        };
        let read =
            |person: &Personal| suggestions::read(&agenda, "2026-12-16", person, &guide).unwrap();
        assert_eq!(
            read(&who),
            json!([
            {"course":"JS10","eventDate":"2026-12-16","title":"交换机配置实验报告","key":"lab:a"},
            {"course":"JS10","eventDate":"2026-12-17","title":"复习计网","key":"exam:b"}])
        );
        who.settings = json!({"hints":{"setAside":["lab:b","exam:a","exam:b"]}});
        assert_eq!(
            read(&who),
            json!([{"course":"JS10","eventDate":"2026-12-16","title":"交换机配置实验报告","key":"lab:a"}])
        );
        assert!(who.tasks.as_array().unwrap().is_empty());
        assert_eq!(agenda.events[&1].len(), 3);
        who.settings = json!({});
        who.tasks = json!([
            {"title":"复习计网","done":"2026-12-15T00:00:00Z"},
            {"title":"交换机配置实验报告","deleted":true}
        ]);
        assert_eq!(
            read(&who),
            json!([{"course":"JS10","eventDate":"2026-12-16","title":"交换机配置实验报告","key":"lab:a"}])
        );
        who.settings = json!({"hints":{"setAside":["lab:a"]}});
        assert_eq!(read(&who), json!([]));
        assert!(agenda.deadlines.is_empty());
    }
}
