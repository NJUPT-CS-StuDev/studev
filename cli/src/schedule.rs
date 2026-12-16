//! Preview on the device. Lab dates and teaching-class resolution use public resources.
use crate::{
    campus::guide::term,
    commands::Args,
    schema::{checked, object},
    sync,
};
use anyhow::{Context, Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::{Value, json};

pub const KINDS: [&str; 5] = ["exam", "lab", "run", "class", "task"];
pub const EXAM_REMINDERS: [&str; 5] = ["week", "days", "eve", "early", "hour"];
const SECTIONS: [&str; 4] = ["courses", "exams", "labs", "last"];

fn plan(deleting: bool) -> Value {
    let mut fields = json!({});
    for key in SECTIONS {
        fields[key] = if deleting {
            json!({"type":["object","null"]})
        } else {
            json!({"type":"object"})
        };
    }
    let mut out = object(fields, &[]);
    if deleting {
        out["minProperties"] = json!(1)
    } else {
        out["description"] = json!("schedule show 的 plan。尚无记录时显式传 {}。")
    };
    out
}
fn preferences() -> Value {
    let strings = json!({"type":"array","items":{"type":"string"}});
    let mut fields = json!({
        "class":{"type":["string","null"]},"campus":{"type":["string","null"]},
        "timetable":{"type":["object","null"],"description":"按学期设置 hidden、added、custom、names。"},
        "examAttendance":{"type":["object","null"],"additionalProperties":{"type":"object","additionalProperties":{"type":"boolean"}},"description":"学期:班号 对应 attendanceKey 和参加状态的字典。"},
        "examReminders":{"type":["array","null"],"items":{"type":"string","enum":EXAM_REMINDERS}},
        "events":{"type":["object","null"],"additionalProperties":object(json!({
            "layer":{"type":"integer","minimum":-999999999999999i64,"maximum":999999999999999i64},
            "avoid":{"type":"string","enum":["must","prefer","allow"]}
        }),&[]),"description":"按日程键设置 layer 和 avoid。"},
        "labs":object(json!({"classes":strings,"drop":strings,"off":strings,"skip":strings}),&[]),
        "hints":object(json!({"setAside":{"type":"array","items":{"type":"string"},"maxItems":200,"description":"用建议原有的 key，保留最近 200 项。仅忽略建议，不影响考试、实验或待办。"},"dragTold":{"type":"boolean"}}),&["setAside"])
    });
    for k in ["labs", "hints"] {
        fields[k]["type"] = json!(["object", "null"]);
    }
    for k in ["layers", "hiddenLayers"] {
        fields[k] = json!({"type":["array","null"],"items":{"type":"string","enum":KINDS},"uniqueItems":true});
    }
    fields["layers"]["minItems"] = json!(KINDS.len());
    let window = object(
        json!({
            "start":{"type":"string","format":"date"},"end":{"type":"string","format":"date"},
            "time":{"type":"array","items":{"type":"string"},"minItems":2,"maxItems":2},
            "required":{"type":"integer","minimum":1,"maximum":366}
        }),
        &["start", "end", "time", "required"],
    );
    let run = object(
        json!({"on":{"type":"boolean"},"days":strings,"window":window,
        "adjust":{"type":"integer","minimum":-200,"maximum":200},"modified":{"type":"string"}}),
        &["days", "adjust"],
    );
    fields["run"] = json!({"type":["object","null"],"additionalProperties":run,"description":"按学期设置早锻炼。"});
    object(fields, &[])
}

fn task_fields() -> Value {
    let date = json!({"type":"string","format":"date"});
    let start = json!({"type":"integer","minimum":0,"maximum":1439});
    let reminders = json!({"type":"array","items":{"type":"integer","minimum":0,"maximum":10080}});
    let due = object(
        json!({"date":date,"time":start,"remind":reminders}),
        &["date"],
    );
    json!({
        "title":{"type":"string","minLength":1,"maxLength":200},"note":{"type":"string","maxLength":4000},
        "course":{"type":"string","maxLength":200},"parent":{"type":"string","maxLength":80},
        "date":date,"start":start,"end":{"type":"integer","minimum":1,"maximum":1440},
        "due":due,"remind":reminders,"priority":{"type":"integer","minimum":0,"maximum":3},
        "order":{"type":"number"}
    })
}

pub fn schema(name: &str) -> Option<Value> {
    let term = json!({"type":"string","pattern":"^[0-9]{4}-[0-9]{4}-[12]$","description":"如 2026-2027-1"});
    let rows = json!({"type":"array","items":{"type":"object"}});
    let previous = plan(false);
    let catalog = json!({"type":["array","null"],"items":{"type":"object"},"description":"公开考表原始记录，尚未发布时传 null。"});
    let slot = json!({"date":{"type":"string","format":"date"},"start":{"type":"string","description":"HH:mm"},"end":{"type":"string","description":"HH:mm"},"campus":{"type":"string"},"location":{"type":"string"}});
    Some(match name {
        "schedule_labprompt" => object(
            json!({"term":term,"class":{"type":"string","maxLength":40}}),
            &["term"],
        ),
        "schedule_import" => object(
            json!({"term":term,"previous":previous,"kind":{"type":"string","enum":["courses","exams","labs"]},"revision":{"type":"integer","minimum":0,"description":"原计划版本，用于预览后更新。"}}),
            &["term", "previous", "kind"],
        ),
        "schedule_project" => object(
            json!({"previous":previous,"meetings":rows,"exams":catalog,"reference":rows}),
            &["previous"],
        ),
        "schedule_manual" => {
            let mut fields = slot;
            fields["name"] = json!({"type":"string"});
            fields["code"] = json!({"type":"string"});
            let seat = object(
                fields,
                &["name", "code", "campus", "location", "date", "start", "end"],
            );
            object(
                json!({"previous":previous,"term":term,"index":{"type":"integer","minimum":0,"description":"手动场次序号，从 0 起。只传序号时预览删除。"},"seat":seat}),
                &["previous", "term"],
            )
        }
        "schedule_attend" => {
            let attendance = object(
                json!({"attend":{"type":"boolean"},"revision":{"type":"string"}}),
                &["attend"],
            );
            object(
                json!({"previous":previous,"choices":{"type":"object","additionalProperties":attendance,"description":"以个人考试 id 为键。"}}),
                &["previous", "choices"],
            )
        }
        "schedule_forget" => object(json!({"previous":previous}), &["previous"]),
        "schedule_review" => {
            let slot = object(slot, &["campus", "location", "date", "start", "end"]);
            let mut choice = object(
                json!({"slot":slot,"revision":{"type":"string"},"at":{"type":"string","format":"date-time"}}),
                &["slot", "revision", "at"],
            );
            choice["type"] = json!(["object", "null"]);
            choice["description"] = json!("传 null 撤销核对。");
            object(
                json!({"previous":previous,"term":term,"id":{"type":"string"},"choice":choice}),
                &["term", "previous", "id", "choice"],
            )
        }
        "schedule_related" => object(
            json!({"meetings":rows,"exams":rows,"catalog":catalog}),
            &["meetings", "exams"],
        ),
        "schedule_update" => plan(true),
        "task_add" | "task_update" => {
            let mut fields = task_fields();
            if name == "task_update" {
                for (key, field) in fields.as_object_mut().unwrap() {
                    if key != "title" {
                        field["type"] = json!([field["type"], "null"]);
                    }
                }
            }
            let mut fields = object(fields, if name == "task_add" { &["title"] } else { &[] });
            fields["minProperties"] = json!(1);
            fields
        }
        "schedule_view" | "task_suggestions" | "schedule_slots" | "schedule_export" => {
            let mut fields = task_fields();
            fields["id"] = json!({"type":"string","minLength":1,"maxLength":80});
            fields["deleted"] = json!({"type":"boolean"});
            for name in ["done", "modified"] {
                fields[name] = json!({"type":"string","minLength":1,"maxLength":40});
            }
            let saved = object(fields, &["id", "title"]);
            let tasks = json!({"type":"array","items":saved,"description":"本人已保存的待办和子项，含 id 和 title。没有待办传 []，未读取可省略。"});
            object(
                json!({"previous":previous,"settings":preferences(),"tasks":tasks}),
                &[],
            )
        }
        "settings_update" => {
            let mut settings = preferences();
            settings["minProperties"] = json!(1);
            settings
        }
        _ => return None,
    })
}

pub fn validate(name: &str, data: &Value) -> Result<()> {
    if let Some(spec) = schema(name) {
        checked(data, &spec, "data")?;
    }
    if let Some(t) = data.get("term") {
        ensure!(
            t.as_str().is_some_and(term),
            "请使用学期编号，如 2026-2027-1"
        );
    }
    if let Some(plan) = data.get("previous") {
        for section in ["courses", "exams", "labs"] {
            if let Some(part) = plan.get(section) {
                ensure!(part["rows"].is_array(), "previous.{section} 需要 rows 数组");
            }
        }
    }
    Ok(())
}

pub fn settings(data: &Value) -> Result<()> {
    use studev_core::public::{day, minute};
    if let Some(events) = data["events"].as_object() {
        ensure!(
            events
                .keys()
                .all(|k| !k.is_empty() && k.encode_utf16().count() <= 300),
            "日程键应为 1 到 300 个字符"
        );
    }
    for key in ["layers", "hiddenLayers"] {
        if data[key].is_null() {
            continue;
        }
        let kinds = data[key].as_array().context("图层应为数组")?;
        let mut seen = std::collections::HashSet::new();
        for name in kinds {
            let kind = name.as_str().context("图层名无效")?;
            ensure!(
                KINDS.contains(&kind) && seen.insert(kind),
                "图层仅允许 exam、lab、run、class、task 且不可重复"
            );
        }
        ensure!(
            key != "layers" || seen.len() == KINDS.len(),
            "layers 请给出全部五种图层的顺序。隐藏图层请用 hiddenLayers"
        );
    }
    if !data["run"].is_null() {
        for (id, entry) in data["run"]
            .as_object()
            .context("请按学期设置早锻炼，例 2026-2027-1")?
        {
            ensure!(term(id), "早锻炼计划的学期无效");
            let days = entry["days"]
                .as_array()
                .context("请传入完整的早锻炼 days 日期数组")?;
            let mut unique = std::collections::HashSet::new();
            ensure!(
                days.iter()
                    .all(|d| d.as_str().and_then(day).is_some_and(|v| unique.insert(v))),
                "早锻炼日期须有效且不重复"
            );
            ensure!(
                entry["adjust"]
                    .as_i64()
                    .is_some_and(|n| (-200..=200).contains(&n))
                    && entry.get("on").is_none_or(Value::is_boolean),
                "早锻炼 adjust 需在 -200 至 200 之间，on 请传布尔值"
            );
            if let Some(w) = entry.get("window") {
                let valid = (|| {
                    let first = day(w["start"].as_str()?)?;
                    let last = day(w["end"].as_str()?)?;
                    let times = w["time"].as_array()?;
                    Some(
                        (0..366).contains(&(last - first))
                            && (1..=366).contains(&w["required"].as_i64()?)
                            && times.len() == 2
                            && minute(times[0].as_str()?)? < minute(times[1].as_str()?)?,
                    )
                })();
                ensure!(
                    valid == Some(true),
                    "window 需要有效的 start、end、required 和 time（起止 HH:mm）"
                );
            }
        }
    }
    Ok(())
}

pub fn project(plan: &Value, meetings: &Value, exams: &Value, reference: &Value) -> Result<Value> {
    let mut request = json!({"kind":"project","exams":exams});
    if let Some(v) = plan.get("exams") {
        request["personal"] = v.clone();
    }
    if let Some(v) = plan.pointer("/courses/rows") {
        request["lessons"] = v.clone();
    }
    if !meetings.is_null() {
        request["meetings"] = meetings.clone();
    }
    if !reference.is_null() {
        request["reference"] = reference.clone();
    }
    core(&request, &[])
}
fn core(body: &Value, file: &[u8]) -> Result<Value> {
    studev_core::run(&serde_json::to_vec(body)?, file).map_err(anyhow::Error::msg)
}
pub async fn preview(name: &str, args: &Args) -> Result<Value> {
    let data = &args["data"];
    validate(name, data)?;
    let previous = &data["previous"];
    if name == "schedule_project" {
        return project(
            previous,
            &data["meetings"],
            &data["exams"],
            &data["reference"],
        );
    }
    let mut body = data.clone();
    if name == "schedule_import" {
        let resolve = args.get("resolve") == Some(&Value::Bool(true));
        ensure!(
            !resolve || data["kind"] == "courses",
            "resolve 仅适用于课表导入"
        );
        let encoded = args["input"].as_str().context("请传入文件内容")?;
        ensure!(
            encoded.len() <= studev_core::MAX_FILE.div_ceil(3) * 4,
            "文件不能超过 5 MiB"
        );
        let bytes = STANDARD
            .decode(encoded)
            .context("input 必须是文件的 Base64 内容")?;
        ensure!(
            !bytes.is_empty() && bytes.len() <= studev_core::MAX_FILE,
            "请选择非空且不超过 5 MiB 的文件"
        );
        let revision = body.as_object_mut().unwrap().remove("revision");
        if data["kind"] == "labs" {
            let (semester, periods) =
                crate::campus::lab_calendar(data["term"].as_str().context("请选择学期")?).await?;
            body["semester"] = semester;
            body["periods"] = periods;
        }
        body["at"] = sync::now().into();
        let mut draft = core(&body, &bytes)?;
        if resolve {
            let meetings = crate::campus::meetings(data["term"].as_str().unwrap()).await?;
            let mut projection = project(&draft["next"], &meetings, &Value::Null, &Value::Null)?;
            draft["next"]["courses"]["rows"] = projection["resolved"].take();
            draft["unmatched"] = projection["local"].take();
        }
        let mut patch = json!({});
        for k in SECTIONS {
            if draft["next"][k] != previous[k] {
                patch[k] = draft["next"][k].clone();
            }
        }
        draft["patch"] = patch;
        draft["term"] = data["term"].clone();
        if let Some(v) = revision {
            draft["revision"] = v;
        }
        return Ok(draft);
    }
    let kind = if name == "schedule_forget" {
        "forgetexams"
    } else {
        name.strip_prefix("schedule_").unwrap()
    };
    body["kind"] = kind.into();
    core(&body, &[])
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn projection_requires_the_whole_plan_and_explicit_choices() {
        let valid = |data: Value| validate("schedule_project", &data).is_ok();
        assert!(valid(json!({"previous":{}})));
        assert!(valid(
            json!({"previous":{"courses":{"rows":[]}},"exams":null})
        ));
        for input in [
            json!({}),
            json!({"personal":{}}),
            json!({"plan":{}}),
            json!({"previous":null}),
            json!({"previous":{"course":{}}}),
            json!({"previous":{"exams":{"added":[]}}}),
            json!({"previous":{},"lessons":[]}),
        ] {
            assert!(!valid(input));
        }
        let mut choice = json!({"previous":{},"id":"x","term":"2026-2027-1"});
        assert!(validate("schedule_review", &choice).is_err());
        choice["choice"] = Value::Null;
        assert!(validate("schedule_review", &choice).is_ok());
    }
    #[test]
    fn settings_keep_layer_order_and_a_complete_term_window() {
        let valid = |data: Value| {
            validate("settings_update", &data)
                .and_then(|_| settings(&data))
                .is_ok()
        };
        assert!(valid(json!({"layers":KINDS,"hiddenLayers":["lab","run"]})));
        assert!(valid(
            json!({"labs":{"skip":["e"],"drop":["s:n"]},"run":{"2026-2027-2":{"days":[],"adjust":-1,"on":true}}})
        ));
        for input in [
            json!({}),
            json!({"layers":["lab"]}),
            json!({"hiddenLayers":["exam","exam"]}),
            json!({"layers":["lab","exam","run","class","unknown"]}),
            json!({"labs":{"id":["1"]}}),
            json!({"run":{"2026-2027-1":{"days":["2026-02-30"],"adjust":0}}}),
            json!({"run":{"2026-2027-2":{"days":[],"adjust":0,"window":{"start":"2027-02-24","end":"2027-02-23","required":1,"time":["06:00","07:00"]}}}}),
        ] {
            assert!(!valid(input));
        }
    }
}
