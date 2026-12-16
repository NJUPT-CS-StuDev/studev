use super::*;
use crate::schedule::KINDS;
use studev_core::layers;

fn index(value: &Value) -> Result<i32> {
    KINDS
        .iter()
        .position(|s| value == *s)
        .map(|n| n as i32)
        .context("图层名称无效")
}

pub(super) fn event_key(term: &str, kind: &str, id: &str) -> String {
    if kind == "task" {
        format!("task:{id}")
    } else {
        format!("{term}:{kind}:{id}")
    }
}

/// All days share the same table of the 32 possible layer combinations.
pub(super) struct Layout<'a> {
    header: Vec<i32>,
    cells: Vec<i32>,
    term: &'a str,
    pins: &'a Value,
}

impl<'a> Layout<'a> {
    pub fn new(term: &'a str, prefs: &'a Value) -> Result<Self> {
        let default = json!(KINDS);
        let order = prefs
            .get("layers")
            .filter(|v| !v.is_null())
            .unwrap_or(&default);
        let mut active = vec![];
        let mut cells = vec![-1];
        for kind in rows(order) {
            let key = index(kind)?;
            cells.push(key);
            if !includes(&prefs["hiddenLayers"], kind) {
                active.push(key);
            }
        }
        let mut header = vec![active.len() as i32, -1];
        header.extend(active);
        cells.resize(cells.len() + (1 << layers::KINDS) * layers::KINDS, -1);
        layers::calendar(&mut cells).context("无法计算学期图层")?;
        Ok(Self {
            header,
            cells,
            term,
            pins: &prefs["events"],
        })
    }
    pub fn arrange(&self, mut items: Vec<Value>) -> Result<Value> {
        let mut words = self.header.clone();
        let offset = words.len();
        let mut ids = items
            .iter()
            .filter_map(|v| v["id"].as_str())
            .collect::<Vec<_>>();
        ids.sort_unstable();
        for row in &items {
            let kind = row["kind"].as_str().context(INVALID)?;
            let id = row["id"].as_str().context("待办或日程缺少 id")?;
            let key = event_key(self.term, kind, id);
            let pin = self.pins[&key]["layer"].as_i64().unwrap_or(0);
            let ordinal = ids.binary_search(&id).unwrap();
            words.extend([
                index(&row["kind"])?,
                row["start"].as_i64().context(INVALID)? as i32,
                row["end"].as_i64().context(INVALID)? as i32,
                (pin >> 32) as i32,
                pin as i32,
                ordinal as i32,
                0,
                0,
                0,
                0,
            ]);
        }
        layers::arrange(&mut words).context("无法计算日程重叠")?;
        let n = words[0] as usize;
        let output = &words[offset..offset + n * 10];
        let mut mask = 0;
        for group in output.chunks_exact(10) {
            let front = items[group[4] as usize]["id"].clone();
            items[group[3] as usize]["front"] = front;
            let layer = &mut items[group[1] as usize];
            layer["covers"] = group[2].into();
            mask |= 1usize << index(&layer["kind"])?;
        }
        let visible = output
            .chunks_exact(10)
            .map(|p| items[p[0] as usize].take())
            .collect::<Vec<_>>();
        let width = layers::KINDS;
        let start = 1 + width + mask * width;
        let order = self.cells[start..start + width]
            .iter()
            .filter_map(|&k| KINDS.get(k as usize))
            .collect::<Vec<_>>();
        Ok(json!({"items":visible,"kinds":order}))
    }
}
