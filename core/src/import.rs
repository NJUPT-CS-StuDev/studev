//! Preview an import against a complete local plan. No store is mutated until
//! the person accepts this exact result. Row indices address the original and
//! proposed documents respectively, with manual sittings after the file rows.
use crate::{courses::Lesson, exams::Seat, normalize, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Serialize, Debug)]
struct Change {
    kind: &'static str,
    before: Option<usize>,
    after: Option<usize>,
    hidden: bool,
    recheck: bool,
}
impl Change {
    fn new(kind: &'static str, before: Option<usize>, after: Option<usize>) -> Self {
        Self {
            kind,
            before,
            after,
            hidden: false,
            recheck: false,
        }
    }
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct Previous {
    rows: Vec<Seat>,
    added: Vec<Seat>,
    skip: Vec<String>,
}

/// First cancel identical rows. Only a one-to-one remainder is evidence
/// for a changed row. This pairing explains a difference, never attendance.
fn compare<T>(
    old: &[T],
    new: &[T],
    file_rows: usize,
    identity: impl Fn(&T) -> String,
    subject: impl Fn(&T) -> String,
) -> Vec<Change> {
    let mut old_keys = BTreeMap::<String, Vec<usize>>::new();
    for (i, row) in old.iter().enumerate() {
        old_keys.entry(identity(row)).or_default().push(i);
    }
    let mut used = vec![false; old.len()];
    let mut changes: Vec<_> = new
        .iter()
        .enumerate()
        .map(|(i, row)| {
            let found = old_keys.get_mut(&identity(row)).and_then(Vec::pop);
            if let Some(at) = found {
                used[at] = true;
            }
            Change::new(
                if found.is_some() { "kept" } else { "added" },
                found,
                Some(i),
            )
        })
        .collect();
    let mut old_left = BTreeMap::<String, Vec<usize>>::new();
    let mut new_left = BTreeMap::<String, Vec<usize>>::new();
    for (i, item) in old
        .iter()
        .take(file_rows)
        .enumerate()
        .filter(|(i, _)| !used[*i])
    {
        old_left.entry(subject(item)).or_default().push(i);
    }
    for (i, item) in new
        .iter()
        .enumerate()
        .filter(|(i, _)| changes[*i].before.is_none())
    {
        new_left.entry(subject(item)).or_default().push(i);
    }
    for (key, indices) in old_left {
        if let ([i], Some([j])) = (indices.as_slice(), new_left.get(&key).map(Vec::as_slice)) {
            used[*i] = true;
            changes[*j] = Change::new("changed", Some(*i), Some(*j));
        }
    }
    for (i, _) in old.iter().enumerate().filter(|(i, _)| !used[*i]) {
        changes.push(Change::new("removed", Some(i), None));
    }
    changes
}
fn preview(next: Value, mut changes: Vec<Change>) -> Value {
    // Put changes requiring a decision first, even if the course is weeks away.
    changes.sort_by_key(|change| match (change.recheck, change.kind) {
        (true, _) => 0,
        (_, "removed" | "changed") => 1,
        (_, "added" | "merged" | "manual") => 2,
        _ => 3,
    });
    json!({"next":next,"changes":changes})
}

pub fn exams(mut previous: Value, at: String, rows: Vec<Seat>) -> Result<Value> {
    let prior: Previous = if previous["exams"].is_null() {
        Previous::default()
    } else {
        serde_json::from_value(previous["exams"].clone())
            .map_err(|_| "无法核对原考表，请先检查本机记录。")?
    };
    let hidden: BTreeSet<_> = prior.skip.into_iter().collect();
    let file_rows = prior.rows.len();
    let all: Vec<_> = prior.rows.into_iter().chain(prior.added).collect();
    let mut changes = compare(&all, &rows, file_rows, Seat::id, |s| s.code.clone());
    let mut skip = BTreeSet::new();
    let mut added = Vec::new();
    for change in &mut changes {
        let Some(i) = change.before else { continue };
        let prior = &all[i];
        if i >= file_rows {
            if change.after.is_some() {
                change.kind = "merged";
            } else {
                change.kind = "manual";
                change.after = Some(rows.len() + added.len());
                change.recheck = rows.iter().any(|row| row.code == prior.code);
                added.push(prior);
            }
        }
        let id = prior.id();
        if hidden.contains(&id) {
            if change.kind == "changed" {
                change.recheck = true;
            } else if change.after.is_some() {
                change.hidden = true;
                skip.insert(id);
            }
        }
    }
    previous["exams"] = json!({"at":at,"rows":rows,"added":added,"skip":skip});
    Ok(preview(previous, changes))
}

pub fn courses(mut previous: Value, at: String, rows: Vec<Lesson>) -> Result<Value> {
    let old: Vec<Lesson> = if previous["courses"].is_null() {
        vec![]
    } else {
        serde_json::from_value(previous["courses"]["rows"].clone())
            .map_err(|_| "无法核对原课表，请先检查本机记录。")?
    };
    let changes = compare(
        &old,
        &rows,
        old.len(),
        |row| json!(row).to_string(),
        |row| normalize(&row.name),
    );
    previous["courses"] = json!({"at":at,"rows":rows});
    Ok(preview(previous, changes))
}

#[cfg(test)]
mod tests {
    use super::*;
    fn seat(code: &str, room: &str) -> Seat {
        Seat {
            code: code.into(),
            name: code.into(),
            campus: "仙林".into(),
            location: room.into(),
            date: "2027-01-04".into(),
            start: "08:00".into(),
            end: "09:50".into(),
        }
    }
    #[test]
    fn reimport_keeps_only_sitting_specific_choices() {
        let a = seat("A", "教4－312");
        let b = seat("B", "教4-313");
        let c = seat("C", "教4-314");
        let d = seat("D", "教4-315");
        let before = json!({"exams":{"rows":[a,b],"added":[c,d],"skip":[a.id(),b.id(),c.id(),"gone"]},"last":{"group":{"period":5}}});
        let result = exams(
            before.clone(),
            "today".into(),
            vec![seat("A", "教4-312"), seat("B", "教4-316"), c.clone()],
        )
        .unwrap();
        assert_eq!(result["next"]["exams"]["added"], json!([d]));
        let skip: BTreeSet<String> =
            serde_json::from_value(result["next"]["exams"]["skip"].clone()).unwrap();
        assert_eq!(skip, BTreeSet::from([a.id(), c.id()]));
        assert_eq!(result["next"]["last"], before["last"]);
        assert_eq!(result["changes"][0]["kind"], "changed");
        assert_eq!(result["changes"][0]["recheck"], true);
        assert_eq!(result["changes"][0]["hidden"], false);
        assert_eq!(
            result["changes"]
                .as_array()
                .unwrap()
                .iter()
                .filter(|x| x["kind"] == "merged")
                .count(),
            1
        );
        assert_eq!(before["exams"]["skip"].as_array().unwrap().len(), 4);
    }
    #[test]
    fn matching_manual_sitting_does_not_mask_a_removal() {
        let first = seat("A", "101");
        let second = seat("A", "102");
        let prior = json!({"exams":{"rows":[first],"added":[second]}});
        let result = exams(prior, "today".into(), vec![second]).unwrap();
        let changes = result["changes"].as_array().unwrap();
        assert_eq!(changes.len(), 2);
        assert_eq!(changes[0]["kind"], "removed");
        assert_eq!(changes[1]["kind"], "merged");
    }
    #[test]
    fn same_code_is_not_a_sitting() {
        let old = seat("A", "101");
        let prior = json!({"exams":{"rows":[old],"added":[seat("B","101")],"skip":[old.id()]}});
        let result = exams(
            prior,
            "today".into(),
            vec![seat("A", "102"), seat("A", "103"), seat("B", "102")],
        )
        .unwrap();
        assert_eq!(result["next"]["exams"]["skip"], json!([]));
        assert_eq!(result["next"]["exams"]["added"], json!([seat("B", "101")]));
        assert_eq!(result["changes"][0]["kind"], "manual");
        assert!(result["changes"]
            .as_array()
            .unwrap()
            .iter()
            .all(|c| c["kind"] != "changed"));
    }
}
