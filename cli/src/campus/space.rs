//! Resolve the names used on campus against one map snapshot. Routing and
//! opening hours belong to Wayfind and StuDev Core respectively.
use super::{INVALID, Snapshot, argument, escape};
use anyhow::{Context, Result, bail, ensure};
use chrono::{Datelike, Timelike, Utc};
use serde::Deserialize;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use wayfind_core::{Endpoint, Graph, ManeuverType, Mode, RouteRequest, Router, haversine};

#[derive(Deserialize)]
struct Place {
    id: String,
    kind: String,
    parent: Option<String>,
    names: Vec<String>,
    centre: Option<[f64; 2]>,
    routing: Endpoint,
    category: Option<String>,
    group: Option<String>,
    tier: Option<i32>,
    floor: Option<String>,
}
type Places<'a> = HashMap<&'a str, &'a Place>;
fn plain(input: &str) -> String {
    let mut chars = input
        .chars()
        .filter(|c| !" \t\n\r　()（）·-—_".contains(*c))
        .peekable();
    let mut word = String::new();
    while let Some(c) = chars.next() {
        if matches!(chars.peek(), None | Some('楼' | '号' | '栋' | '幢'))
            && let Some(i) = "一二三四五六七八九".chars().position(|v| v == c)
        {
            word.push((b'1' + i as u8) as char);
        } else {
            word.extend(c.to_lowercase())
        }
    }
    if word
        .strip_prefix('教')
        .and_then(|s| s.strip_suffix('楼'))
        .is_some_and(|s| s.len() == 1 && matches!(s.as_bytes()[0], b'1'..=b'9'))
    {
        word.pop();
    }
    word
}
impl Place {
    fn tail(&self) -> &str {
        self.id.split_once('/').map_or(&self.id, |x| x.1)
    }
    fn name(&self) -> &str {
        if self.kind == "room" {
            self.tail()
        } else {
            self.names.first().unwrap_or(&self.id)
        }
    }
    fn score(&self, said: &str) -> i32 {
        if said.is_empty() || !matches!(self.kind.as_str(), "building" | "place" | "room") {
            return 0;
        }
        let tail = plain(self.tail());
        let room = self.kind == "room";
        let mut best = if tail == said { 95 } else { 0 };
        let n = said.encode_utf16().count();
        for name in self
            .names
            .iter()
            .map(|s| plain(s))
            .chain((!room).then_some(tail))
        {
            if name.is_empty() {
                continue;
            }
            let len = name.encode_utf16().count();
            let penalty = len.abs_diff(n).min(20) as i32;
            let score = if name == said {
                100
            } else if room {
                0
            } else if name.starts_with(said) {
                80 - penalty
            } else if said.starts_with(&name) && len >= 2 {
                70 - penalty
            } else if n >= 2 && name.contains(said) {
                60 - penalty
            } else {
                0
            };
            best = best.max(score)
        }
        if best == 0 {
            0
        } else {
            best + if self.id.starts_with("周边/") { 0 } else { 5 } + 4 - self.tier.unwrap_or(3)
        }
    }
    fn floor(&self) -> Option<&str> {
        self.floor.as_deref().or_else(|| {
            (self.kind == "floor")
                .then(|| self.id.rsplit('/').next())
                .flatten()
        })
    }
    fn parent<'a>(&self, by: &Places<'a>) -> Option<&'a Place> {
        by.get(self.parent.as_deref()?).copied()
    }
    fn access<'a>(&self, by: &Places<'a>) -> Result<&'a Place> {
        let Endpoint::Target { id } = &self.routing else {
            bail!("{INVALID}")
        };
        by.get(id.as_str()).copied().context(INVALID)
    }
    fn building<'a>(&'a self, by: &Places<'a>) -> Result<&'a Place> {
        let mut p = self;
        for _ in 0..by.len() {
            if p.kind == "building" {
                return Ok(p);
            }
            let Some(next) = p.parent(by) else {
                return self.access(by);
            };
            p = next;
        }
        bail!("{INVALID}")
    }
    fn location(&self, by: &Places<'_>) -> Result<String> {
        Ok(match self.floor() {
            Some(floor) if self.kind == "floor" => {
                format!("{} {floor} 层", self.access(by)?.name())
            }
            Some(floor) => format!("{floor} 层 · {}", self.name()),
            None => self.name().to_owned(),
        })
    }
}
fn ranked<'a>(by: &Places<'a>, query: &str) -> Vec<(i32, &'a Place)> {
    let said = plain(query);
    let mut hits = by
        .values()
        .map(|&p| (p.score(&said), p))
        .filter(|(score, _)| *score > 0)
        .collect::<Vec<_>>();
    hits.sort_by(|a, b| b.0.cmp(&a.0).then(a.1.id.cmp(&b.1.id)));
    hits
}
fn resolve<'a>(by: &Places<'a>, query: &str) -> Result<&'a Place> {
    if let Some(&p) = by.get(query) {
        return Ok(p);
    }
    let hits = ranked(by, query);
    let &(best, place) = hits
        .first()
        .with_context(|| format!("地图里找不到“{query}”"))?;
    if best < 70
        && hits
            .iter()
            .any(|(score, p)| *score == best && p.name() != place.name())
    {
        let choices = hits
            .iter()
            .take_while(|(score, _)| *score == best)
            .take(4)
            .map(|(_, p)| p.name())
            .collect::<Vec<_>>();
        bail!(
            "“{query}”可能是{}，请用具体名称或地点 id",
            choices.join("、")
        )
    }
    Ok(place)
}

#[derive(Deserialize)]
struct Opening {
    hours: Hours,
}
#[derive(Deserialize)]
struct Hours {
    week: HashMap<i32, Vec<[String; 2]>>,
}
fn describe(
    p: &Place,
    by: &Places<'_>,
    hours: &HashMap<String, Opening>,
    time: [i32; 2],
) -> Result<Value> {
    let location = match p.parent(by) {
        None => "校外".to_owned(),
        Some(parent) if parent.kind == "campus" => "校内".to_owned(),
        Some(parent) => format!("{}里", parent.name()),
    };
    let mut item = json!({"id":p.id,"name":p.name(),"where":location});
    if let Some(category) = &p.category {
        item["category"] = json!(category)
    }
    if let Some(row) = hours.get(&p.id) {
        let mut words = time.to_vec();
        let mut today = Vec::new();
        for (&day, periods) in &row.hours.week {
            for [a, b] in periods {
                let start = studev_core::public::minute(a).context(INVALID)?;
                let end = if b == "24:00" {
                    1440
                } else {
                    studev_core::public::minute(b).context(INVALID)?
                };
                words.extend([day, start, end]);
                if day == time[0] {
                    today.push(format!("{a}–{b}"))
                }
            }
        }
        studev_core::hours::evaluate(&mut words).context(INVALID)?;
        let until = format!("{:02}:{:02}", words[1] / 60, words[1] % 60);
        let span = if today.is_empty() {
            "今日不开放".to_owned()
        } else {
            today.join(" · ")
        };
        let state = match words[0] {
            _ if span == "00:00–24:00" => "24 小时开放".into(),
            1 => "已关闭".into(),
            2 => format!("快关门了，{until} 关"),
            _ => format!("开着，{until} 关"),
        };
        item["today"] = span.into();
        item["now"] = state.into();
    }
    Ok(item)
}

pub(super) async fn query(s: &Snapshot, name: &str, args: &Map<String, Value>) -> Result<Value> {
    let dir = &crate::PRODUCT.campus;
    let places: Vec<Place> = s
        .published(&s.release.map_base, &format!("{dir}/entities"))
        .await?;
    let by: Places = places.iter().map(|p| (p.id.as_str(), p)).collect();
    ensure!(by.len() == places.len(), "{INVALID}");
    if name == "campus_route" {
        let from = resolve(&by, argument(args, "from")?)?;
        let to = resolve(&by, argument(args, "to")?)?;
        let mode = match args.get("mode").and_then(Value::as_str) {
            Some("bike") => Mode::Bike,
            Some("walk") | None => Mode::Walk,
            _ => bail!("mode 请选择 walk（步行）或 bike（骑行）"),
        };
        return route(s, &by, from, to, mode).await;
    }
    let hours = s.read("hours").await?;
    let now = Utc::now() + chrono::Duration::hours(8);
    let time = [
        now.weekday().number_from_monday() as i32,
        (now.hour() * 60 + now.minute()) as i32,
    ];
    if name == "campus_place" {
        let query = argument(args, "query")?;
        let hits = if let Some(&p) = by.get(query) {
            vec![(100, p)]
        } else {
            ranked(&by, query)
        };
        let items = hits
            .into_iter()
            .take(8)
            .map(|(_, p)| describe(p, &by, &hours, time))
            .collect::<Result<Vec<_>>>()?;
        return Ok(json!({"items":items}));
    }
    let near = resolve(&by, argument(args, "near")?)?;
    let what = argument(args, "what")?;
    let origin = near
        .centre
        .or_else(|| near.parent(&by)?.centre)
        .context("地图中缺少起点位置")?;
    let mut hits = places
        .iter()
        .filter(|p| {
            p.id != near.id
                && matches!(p.kind.as_str(), "building" | "place")
                && (p.category.as_deref() == Some(what) || p.group.as_deref() == Some(what))
        })
        .filter_map(|p| Some((haversine(origin, p.centre?).round() as i64, p)))
        .collect::<Vec<_>>();
    hits.sort_by(|a, b| a.0.cmp(&b.0).then(a.1.id.cmp(&b.1.id)));
    let mut items = Vec::new();
    for (metres, p) in hits.into_iter().take(8) {
        let mut item = describe(p, &by, &hours, time)?;
        item["metres"] = metres.into();
        items.push(item)
    }
    Ok(json!({"near":near.name(),"places":items}))
}

async fn route(
    snapshot: &Snapshot,
    by: &Places<'_>,
    from: &Place,
    to: &Place,
    mode: Mode,
) -> Result<Value> {
    let origin = from.building(by)?;
    let home = to.building(by)?;
    let target = to.access(by)?;
    let suffix = if mode == Mode::Bike { "&mode=bike" } else { "" };
    let mut out = json!({"from":from.name(),"to":to.name(),"mode":mode,"url":format!("/map/?from={}&nav={}{suffix}",escape(&from.id),escape(&to.id))});
    let same = from.id == to.id;
    let together = home.kind == "building" && origin.id == home.id;
    // A floor or a room without a published door only routes to its building.
    // Starting there does not mean the person is at the building entrance.
    let precise_start =
        from.kind == "building" || (from.kind != "floor" && from.access(by)?.kind != "building");
    if together && (same || mode == Mode::Bike || target.kind == "building" || !precise_start) {
        out["scope"] = "within-building".into();
        out["building"] = home.name().into();
        if let Some(f) = from.floor() {
            out["from_floor"] = f.into()
        }
        if let Some(f) = to.floor() {
            out["to_floor"] = f.into()
        }
        out["steps"] = json!([
            format!("起点：{}", from.location(by)?),
            format!("目的地：{}", to.location(by)?)
        ]);
        return Ok(out);
    }
    if same {
        out["scope"] = "same-place".into();
        out["steps"] = json!(["起点和终点相同"]);
        return Ok(out);
    }
    let endpoint = |p: &Place, building: &Place| {
        if mode == Mode::Bike && building.kind == "building" {
            building.routing.clone()
        } else {
            p.routing.clone()
        }
    };
    let request = RouteRequest {
        origin: endpoint(from, origin),
        destination: endpoint(to, home),
        mode,
        avoid_steps: false,
        max_snap_distance_m: 100.0,
        alternatives: 1,
    };
    let network = snapshot
        .published(
            &snapshot.release.map_base,
            &format!("{}/network", crate::PRODUCT.campus),
        )
        .await?;
    let router = Router {
        graph: Graph::from_data(network).context(INVALID)?,
    };
    let result = router
        .route(&request)
        .with_context(|| format!("地图里没有从{}到{}的路", from.name(), to.name()))?;
    let path = result.routes.first().context("地图里没有这条路线")?;
    let entry = home.kind == "building"
        && home.id != to.id
        && !path.maneuvers.last().is_some_and(|m| m.room);
    let entrance = entry || target.kind == "building";
    let arrival = format!("{}入口", if entry { home } else { target }.name());
    if entrance {
        out["scope"] = "to-entrance".into();
        out["arrival"] = json!(arrival);
        if let Some(f) = to.floor() {
            out["floor"] = f.into()
        }
    }
    let mut steps = path
        .maneuvers
        .iter()
        .map(|m| {
            if entrance && m.kind == ManeuverType::Arrive {
                format!("到达{arrival}")
            } else {
                m.instruction.clone()
            }
        })
        .collect::<Vec<_>>();
    if entry {
        steps.push(format!("进入{}后，前往{}", home.name(), to.location(by)?))
    }
    out["distance_m"] = (path.distance_m.round() as i64).into();
    out["duration_s"] = (path.duration_s.round() as i64).into();
    out["steps"] = json!(steps);
    Ok(out)
}
