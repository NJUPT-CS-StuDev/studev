//! Preview an import against a complete local plan. No store is mutated until
//! the person accepts this exact result. Row indices address the original and
//! proposed documents respectively, with manual sittings after the file rows.
pub(crate) mod labs;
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

#[derive(Default, Deserialize, Serialize)]
#[serde(default, deny_unknown_fields)]
pub struct ExamPlan {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub at: Option<String>,
    pub rows: Vec<Seat>,
    pub added: Vec<Seat>,
    pub skip: BTreeSet<String>,
    // Only the discrepancy seen when declining this sitting, never an attendance decision.
    #[serde(skip_serializing_if = "BTreeMap::is_empty")]
    pub dismissed: BTreeMap<String, String>,
}

#[derive(Deserialize)]
pub struct Attendance {
    attend: bool,
    revision: Option<String>,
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

impl ExamPlan {
    fn read(plan: &Value) -> Result<Self> {
        if plan["exams"].is_null() {
            return Ok(Self::default());
        }
        serde_json::from_value(plan["exams"].clone()).map_err(|_| "本机考表无法读取。".into())
    }

    fn apply(mut self, mut previous: Value) -> Result<Value> {
        if self.rows.is_empty() && self.added.is_empty() {
            previous
                .as_object_mut()
                .ok_or("本机考表无法读取。")?
                .remove("exams");
        } else {
            self.dismissed.retain(|id, _| self.skip.contains(id));
            previous["exams"] = json!(self);
        }
        Ok(previous)
    }

    fn includes(&self, id: &str) -> bool {
        self.rows
            .iter()
            .chain(&self.added)
            .any(|s| s.id() == id || s.effective().id() == id)
    }
}

/// Only an explicit decision can change attendance. A skipped sitting can
/// surface new evidence, without restoring reminders or certifying the row.
pub fn attend(previous: Value, mut choices: BTreeMap<String, Attendance>) -> Result<Value> {
    let mut plan = ExamPlan::read(&previous)?;
    for seat in plan.rows.iter().chain(&plan.added) {
        let id = seat.effective().id();
        let Some(change) = choices.remove(&id) else {
            continue;
        };
        if change.attend {
            plan.skip.remove(&id);
        } else {
            plan.skip.insert(id.clone());
            if let Some(revision) = change.revision {
                if !crate::review::valid_revision(&revision) {
                    return Err("核对记录已变化，请重新打开这场考试。".into());
                }
                plan.dismissed.insert(id, revision);
            }
        }
    }
    if !choices.is_empty() {
        return Err("考试安排已变化，请重新打开这场考试。".into());
    }
    plan.apply(previous)
}

pub fn forget(previous: Value) -> Result<Value> {
    let mut plan = ExamPlan::read(&previous)?;
    plan.rows.clear();
    plan.at = None;
    let kept: BTreeSet<_> = plan.added.iter().map(|s| s.effective().id()).collect();
    plan.skip.retain(|id| kept.contains(id));
    plan.apply(previous)
}

/// Resolve only the sitting the user saw. The original row is preserved for undo,
/// reimport and the next comparison. A different appointment cannot inherit a skip.
pub fn review(
    previous: Value,
    term: &str,
    id: &str,
    choice: Option<crate::review::Confirmation>,
) -> Result<Value> {
    let mut plan = ExamPlan::read(&previous)?;
    let mut found = false;
    let mut changed = false;
    let mut reserved = BTreeSet::new();
    for row in plan.rows.iter_mut().chain(&mut plan.added) {
        if row.effective().id() == id {
            if found || (choice.is_none() && row.confirmation.is_none()) {
                return Err("核对记录已变化，请重新打开这场考试。".into());
            }
            row.select(choice.clone(), term)?;
            changed = row.effective().id() != id;
            found = true;
        }
        row.reserve(&row.effective().id(), &mut reserved)?;
    }
    if !found {
        return Err("考试安排已变化，请重新打开这场考试。".into());
    }
    if changed {
        plan.skip.remove(id);
    }
    plan.apply(previous)
}

/// Editing a sitting never mutates a row of the originating file. In
/// particular, an empty set of file rows does not pretend to be an import.
pub fn manual(
    previous: Value,
    term: &str,
    index: Option<usize>,
    seat: Option<Seat>,
) -> Result<Value> {
    let mut plan = ExamPlan::read(&previous)?;
    let row = seat
        .map(|mut seat| {
            seat.confirmation = None;
            seat.manual(term)
        })
        .transpose()?;
    if let Some(i) = index {
        if i >= plan.added.len() {
            return Err("这场考试已变化，请重新打开。".into());
        }
        let old = plan.added.remove(i).effective().id();
        if row.as_ref().map(Seat::id).as_ref() != Some(&old) {
            plan.skip.remove(&old);
        }
    } else if row.is_none() {
        return Err("请选择要删除的考试。".into());
    }
    if let Some(row) = row {
        if plan.added.len() >= 100 {
            return Err("本学期手动添加的考试已达 100 场。".into());
        }
        let key = row.id();
        if plan.includes(&key) {
            return Err("这场考试已经在你的考表里了。".into());
        }
        plan.added.insert(index.unwrap_or(plan.added.len()), row);
    }
    plan.apply(previous)
}

pub fn exams(previous: Value, at: String, mut rows: Vec<Seat>) -> Result<Value> {
    let prior = ExamPlan::read(&previous)?;
    let hidden = prior.skip;
    let file_rows = prior.rows.len();
    let incoming: BTreeSet<_> = rows.iter().map(Seat::id).collect();
    // When the registrar catches up to a correction, the new file is self-contained.
    let all: Vec<_> = prior
        .rows
        .into_iter()
        .chain(prior.added)
        .map(|row| {
            if row.confirmation.is_some()
                && !incoming.contains(&row.id())
                && incoming.contains(&row.effective().id())
            {
                row.effective()
            } else {
                row
            }
        })
        .collect();
    let mut changes = compare(&all, &rows, file_rows, Seat::id, Seat::subject);
    let incoming_subjects: BTreeSet<_> = changes
        .iter()
        .filter(|c| matches!(c.kind, "added" | "changed"))
        .filter_map(|c| c.after.map(|i| rows[i].subject()))
        .collect();
    let mut added = Vec::new();
    for change in &mut changes {
        let Some(i) = change.before else { continue };
        let prior = &all[i];
        if let (Some(after), Some(choice)) = (change.after, &prior.confirmation) {
            if change.kind == "kept"
                && (prior.id() == prior.effective().id()
                    || !incoming.contains(&prior.effective().id()))
            {
                rows[after].confirmation = Some(choice.clone());
            } else {
                change.recheck = true;
            }
        }
        if i >= file_rows {
            if change.after.is_some() {
                change.kind = "merged";
            } else {
                change.kind = "manual";
                change.after = Some(rows.len() + added.len());
                change.recheck = incoming_subjects.contains(&prior.subject());
                added.push(prior.clone());
            }
        }
        if change.kind == "changed" && hidden.contains(&prior.effective().id()) {
            change.recheck = true;
        }
    }
    // Preview pairings only describe the file diff. Decisions stay with the
    // same effective sitting, even if its source or its paired raw row changes.
    let mut skip = BTreeSet::new();
    let active: Vec<_> = rows
        .iter()
        .chain(&added)
        .map(|row| row.effective().id())
        .collect();
    for change in &mut changes {
        let Some(i) = change.after else { continue };
        if hidden.contains(&active[i]) {
            change.hidden = true;
            change.recheck = false;
            skip.insert(active[i].clone());
        }
    }
    let plan = ExamPlan {
        at: Some(at),
        rows,
        added,
        skip,
        dismissed: prior.dismissed,
    };
    Ok(preview(plan.apply(previous)?, changes))
}

pub fn courses(mut previous: Value, at: String, mut rows: Vec<Lesson>) -> Result<Value> {
    let old: Vec<Lesson> = if previous["courses"].is_null() {
        vec![]
    } else {
        serde_json::from_value(previous["courses"]["rows"].clone())
            .map_err(|_| "无法核对原课表，请先检查本机记录。")?
    };
    crate::courses::retain_bindings(&old, &mut rows);
    let changes = compare(
        &old,
        &rows,
        old.len(),
        |row| json!(row.evidence()).to_string(),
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
            confirmation: None,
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
    fn manual_sittings_are_independent_and_an_edit_resets_only_its_own_choice() {
        let term = "2026-2027-1";
        let standalone = |name: &str| Seat {
            name: name.into(),
            campus: "".into(),
            ..seat("", "")
        };
        let draft = manual(json!({}), term, None, Some(standalone("写作"))).unwrap();
        assert!(draft["exams"].get("at").is_none());
        assert_eq!(draft["exams"]["rows"], json!([]));
        assert!(manual(draft.clone(), term, None, Some(standalone("写作"))).is_err());
        let mut two = manual(draft, term, None, Some(standalone("课设"))).unwrap();
        let a = standalone("写作").id();
        let b = standalone("课设").id();
        assert_ne!(a, b);
        two["exams"]["skip"] = json!([a, b]);
        let next = manual(two, term, Some(0), Some(seat("A", "101"))).unwrap();
        assert_eq!(next["exams"]["skip"], json!([b]));
        let imported = exams(next, "t".into(), vec![seat("A", "101")]).unwrap();
        assert_eq!(
            imported["next"]["exams"]["added"],
            json!([standalone("课设")])
        );
        let one = manual(imported["next"].clone(), term, Some(0), None).unwrap();
        assert_eq!(one["exams"]["rows"], json!([seat("A", "101")]));
        assert_eq!(one["exams"]["at"], "t");
        let last = manual(
            json!({"exams":{"rows":[],"added":[standalone("课设")]}, "last":{"id":{}}}),
            term,
            Some(0),
            None,
        )
        .unwrap();
        assert_eq!(last, json!({"last":{"id":{}}}));
        for (day, end) in [
            ("2026-02-29", "09:30"),
            ("2025-12-01", "09:30"),
            ("2026-12-01", "08:00"),
        ] {
            assert!(manual(
                json!({}),
                term,
                None,
                Some(Seat {
                    date: day.into(),
                    end: end.into(),
                    ..seat("C", "101")
                })
            )
            .is_err());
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
    fn a_second_sitting_in_the_file_cannot_restore_a_declined_manual_one() {
        let first = seat("A", "101");
        let second = Seat {
            date: "2027-01-06".into(),
            ..seat("A", "101")
        };
        let id = second.id();
        let before = json!({"exams":{"rows":[],"added":[second],"skip":[id],
            "dismissed":{(id.clone()):"personal/review/123"}}});
        let once = exams(before.clone(), "t1".into(), vec![first.clone()]).unwrap();
        let twice = exams(once["next"].clone(), "t2".into(), vec![first.clone()]).unwrap();
        for draft in [&once, &twice] {
            let plan = &draft["next"]["exams"];
            assert_eq!(plan["skip"], before["exams"]["skip"]);
            assert_eq!(plan["dismissed"], before["exams"]["dismissed"]);
            assert_eq!(plan["rows"], json!([first]));
            let kept = draft["changes"]
                .as_array()
                .unwrap()
                .iter()
                .find(|c| c["kind"] == "manual")
                .unwrap();
            assert_eq!(kept["hidden"], true);
            assert_eq!(kept["recheck"], false);
        }
        let merged = exams(twice["next"].clone(), "t3".into(), vec![first, second]).unwrap();
        assert_eq!(merged["next"]["exams"]["added"], json!([]));
        assert_eq!(merged["next"]["exams"]["skip"], json!([id]));
    }

    #[test]
    fn reimport_separates_a_correction_into_two_sittings_without_moving_the_skip() {
        let original = seat("A", "101");
        let current = seat("A", "102");
        let id = current.id();
        let mut corrected = json!(original);
        corrected["confirmation"] = json!({"at":"2026-12-15T10:00:00Z","revision":"personal/review/123",
            "slot":{"date":current.date,"start":current.start,"end":current.end,
            "campus":current.campus,"location":current.location}});
        let prior = json!({"exams":{"rows":[corrected],"skip":[id]}});
        for rows in [
            vec![original.clone(), current.clone()],
            vec![current, original],
        ] {
            let draft = exams(prior.clone(), "t".into(), rows.clone()).unwrap();
            assert_eq!(draft["next"]["exams"]["skip"], json!([id]));
            assert_eq!(draft["next"]["exams"]["rows"], json!(rows));
            for change in draft["changes"].as_array().unwrap() {
                let i = change["after"].as_u64().unwrap() as usize;
                assert_eq!(change["hidden"], rows[i].id() == id);
                assert_eq!(change["recheck"], rows[i].id() != id);
            }
        }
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
