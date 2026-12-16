use super::*;
use studev_core::mornings;

fn fields(rule: &Value) -> Result<[i32; 5]> {
    if rule.is_null() {
        return Ok([0; 5]);
    }
    let min = |i: usize| {
        rule["time"][i]
            .as_str()
            .and_then(public::minute)
            .context("早锻炼时间无效")
    };
    Ok([
        day(&rule["start"])?,
        day(&rule["end"])?,
        rule["required"]
            .as_i64()
            .and_then(|n| i32::try_from(n).ok())
            .context("早锻炼目标无效")?,
        min(0)?,
        min(1)?,
    ])
}
pub(super) fn hm(min: i32) -> String {
    format!("{:02}:{:02}", min / 60, min % 60)
}

pub(super) fn plan(
    saved: &Value,
    notice: &Value,
    clock: &Clock,
    grade: Option<i32>,
    off: &BTreeMap<i32, String>,
    events: &mut Events,
) -> Result<Value> {
    let mut window = vec![clock.first, clock.last];
    window.extend(fields(notice)?);
    let personal = fields(&saved["window"])?;
    window.extend(personal);
    mornings::window(&mut window).context("早锻炼日期范围无效")?;
    let (first, last, required, start, end) =
        (window[0], window[1], window[2], window[3], window[4]);
    let official = window[5] == 1;
    let chosen = rows(&saved["days"])
        .iter()
        .map(day)
        .collect::<Result<HashSet<_>>>()?;
    let adjust = saved["adjust"].as_i64().unwrap_or_default() as i32;
    let enabled = saved["on"]
        .as_bool()
        .unwrap_or(!chosen.is_empty() || (official && matches!(grade, Some(1 | 2))));
    let mut words = vec![
        first,
        start,
        end,
        clock.today,
        clock.minute,
        required,
        adjust,
    ];
    for d in first..=last {
        let early = events.get(&d).is_some_and(|items| {
            items.iter().any(|e| {
                matches!(e["kind"].as_str(), Some("class" | "lab"))
                    && e["start"].as_i64().is_some_and(|m| m <= 480)
            })
        });
        words.push(
            i32::from(chosen.contains(&d))
                | (i32::from(off.contains_key(&d)) << 1)
                | (i32::from(early) << 2),
        );
        if enabled && chosen.contains(&d) {
            let on = date(d);
            events.entry(d).or_default().push(json!({"id":format!("run@{on}"),"kind":"run","name":"早锻炼","date":on,"start":start,"end":end}));
        }
    }
    mornings::evaluate(&mut words).context("无法计算早锻炼计划")?;
    let outside = chosen.into_iter().filter(|d| !(first..=last).contains(d));
    let mut proposal = outside
        .chain((first..=last).filter(|&d| words[7 + (d - first) as usize] & 32 != 0))
        .map(date)
        .collect::<Vec<_>>();
    proposal.sort();
    let rule = json!({"start":date(first),"end":date(last),"required":required,"time":[hm(start),hm(end)]});
    let notice_link = if grade.is_some_and(|g| g >= 3) {
        notice.pointer("/makeup/source")
    } else {
        None
    }
    .unwrap_or(&notice["source"]);
    Ok(
        json!({"enabled":enabled,"window":rule,"schoolWindow":official,"notice":notice_link,
        "done":words[0],"planned":words[1],"count":words[2],"remaining":words[3],
        "segments":{"ran":words[4],"reward":words[5],"planned":words[6],"remaining":words[3]},
        "proposal":{"on":true,"window":rule,"days":proposal,"adjust":adjust}}),
    )
}
