//! A personal row is immutable evidence. A confirmation can change its effective
//! sitting without editing the import, creating another event or granting attendance.
use crate::{exams::Seat, key, normalize, Result};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Slot {
    pub date: String,
    pub start: String,
    pub end: String,
    pub campus: String,
    pub location: String,
}

impl Slot {
    fn of(row: &Value) -> Self {
        let field = |key: &str| row[key].as_str().unwrap_or_default().trim().to_string();
        Self {
            date: field("date"),
            start: field("start"),
            end: field("end"),
            campus: field("campus"),
            location: field("location"),
        }
    }
    fn identity(&self) -> Self {
        Self {
            campus: normalize(&self.campus),
            location: normalize(&self.location),
            ..self.clone()
        }
    }
}

#[derive(Clone, Debug, Eq, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Confirmation {
    pub at: String,
    pub revision: String,
    pub slot: Slot,
}

pub fn valid_revision(value: &str) -> bool {
    value
        .strip_prefix("personal/review/")
        .is_some_and(|s| !s.is_empty() && s.len() <= 32 && s.bytes().all(|b| b.is_ascii_hexdigit()))
}

impl Seat {
    fn with_slot(&self, slot: &Slot) -> Self {
        Self {
            code: self.code.clone(),
            name: self.name.clone(),
            date: slot.date.clone(),
            start: slot.start.clone(),
            end: slot.end.clone(),
            campus: slot.campus.clone(),
            location: slot.location.clone(),
            confirmation: None,
        }
    }
    pub fn effective(&self) -> Self {
        self.confirmation
            .as_ref()
            .map_or_else(|| self.clone(), |c| self.with_slot(&c.slot))
    }
    pub fn select(&mut self, mut choice: Option<Confirmation>, term: &str) -> Result<()> {
        if let Some(choice) = &mut choice {
            if !choice.at.ends_with('Z')
                || chrono::DateTime::parse_from_rfc3339(&choice.at).is_err()
                || !valid_revision(&choice.revision)
            {
                return Err("核对信息不完整，请重新打开这场考试。".into());
            }
            let seat = self.with_slot(&choice.slot).manual(term)?;
            choice.slot = Slot {
                date: seat.date,
                start: seat.start,
                end: seat.end,
                campus: seat.campus,
                location: seat.location,
            };
        }
        self.confirmation = choice;
        Ok(())
    }
}

/// Ignore file names, row order, unrelated courses, regenerated ids and typography.
/// Multiplicity matters: two indistinguishable official rows cannot prove one identity.
pub fn compare(
    original: &Seat,
    current: &Seat,
    candidates: &[&Value],
    duplicates: bool,
) -> Option<Value> {
    let mut slots = BTreeMap::<Slot, (Slot, u64)>::new();
    for row in candidates {
        let slot = Slot::of(row);
        let item = slots
            .entry(slot.identity())
            .or_insert_with(|| (slot.clone(), 0));
        item.1 = item.1.saturating_add(crate::exams::copies(row));
        if slot < item.0 {
            item.0 = slot;
        }
    }
    let state: Vec<_> = slots.iter().map(|(s, (_, count))| (s, count)).collect();
    let revision = key(
        "personal/review",
        &[&original.id(), &serde_json::to_string(&state).unwrap()],
    );
    if original
        .confirmation
        .as_ref()
        .is_some_and(|confirmation| confirmation.revision == revision)
    {
        return None;
    }
    let mut times = BTreeMap::<(&str, &str, &str), BTreeMap<&str, BTreeSet<&str>>>::new();
    let mut same_room = Vec::new();
    let mut count = 0;
    let (campus, room) = (normalize(&current.campus), normalize(&current.location));
    for (id, (slot, copies)) in &slots {
        if id.campus.is_empty() || id.location.is_empty() || !current.with_slot(slot).valid_time() {
            continue;
        }
        count += 1;
        times
            .entry((&slot.date, &slot.start, &slot.end))
            .or_default()
            .entry(&slot.campus)
            .or_default()
            .insert(&slot.location);
        if id.campus == campus && id.location == room && *copies == 1 {
            same_room.push(slot);
        }
    }
    let sessions: Vec<_> = times
        .into_iter()
        .map(|((date, start, end), sites)| {
            let mut sites: Vec<_> = sites.into_iter().collect();
            sites.sort_by_key(|(site, _)| normalize(site) != campus);
            let sites: Vec<_> = sites
                .into_iter()
                .map(|(campus, rooms)| json!({"campus":campus,"rooms":rooms}))
                .collect();
            json!({"date":date, "start":start, "end":end, "sites":sites})
        })
        .collect();
    let mut review = json!({
        "revision":revision, "sessions": sessions, "count":count,
        "reason": if candidates.is_empty() { "unlisted" } else if duplicates { "ambiguous" } else { "different" }
    });
    // A single time and the same room give a useful comparison, never an automatic correction.
    if !duplicates && count == slots.len() && sessions.len() == 1 {
        if let [one] = same_room.as_slice() {
            review["reason"] = json!("rescheduled");
            review["sameRoom"] = json!(one);
        }
    }
    Some(review)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::{exams, import};
    use std::slice::from_ref;

    const TERM: &str = "2026-2027-1";
    const NOW: &str = "2026-12-15T10:00:00Z";

    fn original() -> Seat {
        serde_json::from_value(
            json!({"code":"LX1048F4S","name":"物理实验（下）","date":"2026-12-16",
            "start":"13:30","end":"15:20","campus":"仙林","location":"教2 - 403"}),
        )
        .unwrap()
    }
    fn public(day: &str, room: &str) -> Value {
        json!({"id":format!("{day}/{room}"),"course":{"code":"LX1048F4S","name":"物理实验 （下）"},
            "date":day,"start":"10:25","end":"12:15","campus":"仙林","location":room})
    }
    fn plan() -> Value {
        json!({"exams":{"rows":[original()],"at":NOW},"last":{"unchanged":{"period":4}}})
    }
    fn effective(plan: &Value, catalog: Option<&[Value]>) -> Value {
        let personal = serde_json::from_value(plan["exams"].clone()).unwrap();
        let answer = exams::project(&personal, catalog, &[]).unwrap();
        assert_eq!(answer["exams"].as_array().unwrap().len(), 1);
        answer["exams"][0].clone()
    }
    fn confirm(plan: &Value, row: &Value, slot: &Value) -> Value {
        let decision = Confirmation {
            slot: Slot::of(slot),
            at: NOW.into(),
            revision: row["review"]["revision"].as_str().unwrap().into(),
        };
        import::review(
            plan.clone(),
            TERM,
            row["id"].as_str().unwrap(),
            Some(decision),
        )
        .unwrap()
    }

    #[test]
    fn choose_another_sitting_undo_reimport_and_recheck_without_duplicate_attendance() {
        let mut source = plan();
        let shifted = public("2026-12-26", "教2－403");
        let other = public("2026-12-26", "教2－404");
        let mut across = public("2026-12-26", "教2－403");
        across["campus"] = json!("三牌楼");
        let released = vec![shifted.clone(), other, across];
        let pending = effective(&source, Some(&released));
        assert_eq!(pending["date"], "2026-12-16");
        assert_eq!(pending["review"]["count"], 3);
        assert_eq!(pending["review"]["sessions"].as_array().unwrap().len(), 1);
        assert_eq!(
            pending["review"]["sessions"][0]["sites"]
                .as_array()
                .unwrap()
                .len(),
            2
        );
        assert_eq!(pending["review"]["sameRoom"], json!(Slot::of(&shifted)));
        source["exams"]["skip"] = json!([original().id()]);
        let chosen = confirm(&source, &pending, &pending["review"]["sameRoom"]);
        assert_eq!(chosen["last"], source["last"]);
        assert_eq!(chosen["exams"]["rows"][0]["date"], "2026-12-16");
        assert_eq!(chosen["exams"]["skip"], json!([]));
        let visible = effective(&chosen, Some(&released));
        assert_eq!(visible["date"], "2026-12-26");
        assert_eq!(visible["location"], "教2－403");
        assert_ne!(visible["id"], pending["id"]);
        assert!(visible["review"].is_null());
        let offline = effective(&chosen, None);
        assert_eq!(offline["date"], visible["date"]);
        assert_eq!(offline["id"], visible["id"]);
        let repeated = import::exams(chosen.clone(), NOW.into(), vec![original()]).unwrap();
        assert_eq!(repeated["next"], chosen);
        let next_day = public("2026-12-28", "教2－403");
        let changed = effective(&chosen, Some(from_ref(&next_day)));
        assert_eq!(changed["date"], "2026-12-26");
        assert_eq!(changed["review"]["sameRoom"]["date"], "2026-12-28");
        let again = confirm(&chosen, &changed, &next_day);
        assert_eq!(effective(&again, None)["date"], "2026-12-28");
        assert_eq!(
            effective(&chosen, Some(&[]))["review"]["reason"],
            "unlisted"
        );
        let saved: Seat = serde_json::from_value(chosen["exams"]["rows"][0].clone()).unwrap();
        let latest = import::exams(chosen.clone(), NOW.into(), vec![saved.effective()]).unwrap();
        assert!(latest["next"]["exams"]["rows"][0]["confirmation"].is_null());
        assert_eq!(effective(&latest["next"], None)["date"], "2026-12-26");
        assert!(import::review(chosen.clone(), TERM, &original().id(), None).is_err());
        let undone = import::review(chosen, TERM, visible["id"].as_str().unwrap(), None).unwrap();
        assert_eq!(effective(&undone, Some(&released)), pending);
    }

    #[test]
    fn keeping_a_checked_row_is_scoped_to_material_evidence_not_publication_metadata() {
        let source = plan();
        let mut catalog = vec![
            public("2026-12-26", "教2－403"),
            public("2026-12-27", "教2－403"),
        ];
        let pending = effective(&source, Some(&catalog));
        assert_eq!(pending["review"]["sessions"].as_array().unwrap().len(), 2);
        assert!(pending["review"]["sameRoom"].is_null());
        let kept = confirm(&source, &pending, &pending);
        catalog.reverse();
        catalog[0]["id"] = json!("renumbered");
        catalog[0]["location"] = json!("教2 - 403");
        catalog[0]["note"] = json!("附注");
        let mut unrelated = public("2026-12-27", "教2-405");
        unrelated["course"]["code"] = json!("other");
        catalog.push(unrelated);
        assert!(effective(&kept, Some(&catalog))["review"].is_null());
        assert_eq!(effective(&kept, None)["date"], "2026-12-16");
        catalog[0]["location"] = json!("教2-405");
        assert!(effective(&kept, Some(&catalog))["review"].is_object());
        let missing = effective(&source, Some(&[]));
        let accepted = confirm(&source, &missing, &missing);
        assert!(effective(&accepted, Some(&[]))["review"].is_null());
        assert!(effective(&accepted, Some(&catalog))["review"].is_object());
    }

    #[test]
    fn only_complete_evidence_can_suggest_a_unique_new_time() {
        let new = public("2026-12-26", "教2-403");
        let mut unknown = public("2026-12-27", "教2-404");
        unknown["location"] = Value::Null;
        let out = effective(&plan(), Some(&[new.clone(), unknown]));
        assert!(out["review"]["sameRoom"].is_null());
        let mut collapsed = new.clone();
        collapsed["copies"] = json!(2);
        let repeated = effective(&plan(), Some(&[new.clone(), new]));
        assert_eq!(repeated, effective(&plan(), Some(&[collapsed])));
        assert!(repeated["review"]["sameRoom"].is_null());
        assert_eq!(repeated["review"]["count"], 1);
    }

    #[test]
    fn a_confirmed_manual_room_is_rechecked_on_withdrawal_but_not_on_network_failure() {
        let mut source = json!({"exams":{"rows":[],"added":[original()]}});
        let show = effective;
        let shifted = public("2026-12-26", "教2-403");
        assert!(show(&source, Some(&[]))["review"].is_null());
        let pending = show(&source, Some(from_ref(&shifted)));
        source = confirm(&source, &pending, &shifted);
        assert_eq!(show(&source, None)["date"], shifted["date"]);
        assert!(show(&source, None)["review"].is_null());
        assert_eq!(show(&source, Some(&[]))["review"]["reason"], "unlisted");
    }

    #[test]
    fn declining_one_sitting_silences_only_the_evidence_already_seen() {
        let source = plan();
        let old = original().id();
        let catalog = [public("2026-12-26", "教2－403")];
        let project = |value: &Value, data: Option<&[Value]>| {
            let personal = serde_json::from_value(value["exams"].clone()).unwrap();
            exams::project(&personal, data, &[]).unwrap()
        };
        let decide = |value: &Value, attend: bool, revision: &Value| {
            let input = json!({"kind":"attend","previous":value,"choices":{(old.clone()):{"attend":attend,"revision":revision}}});
            crate::run(&serde_json::to_vec(&input).unwrap(), &[]).unwrap()
        };
        let current = project(&source, Some(&catalog));
        let evidence = &current["exams"][0]["review"]["revision"];
        assert_eq!(current["pending"], 1);
        let skipped = decide(&source, false, evidence);
        for data in [
            None,
            Some(catalog.as_slice()),
            Some([public("2026-12-26", "教2 - 403")].as_slice()),
        ] {
            let result = project(&skipped, data);
            assert_eq!(result["pending"], 0);
            let row = &result["exams"][0];
            assert!(row["review"].is_null() && row["revisit"].is_null());
            assert_eq!(row["skipped"], true);
            assert_eq!(row["date"], "2026-12-16");
        }
        let again = import::exams(skipped.clone(), NOW.into(), vec![original()]).unwrap();
        assert_eq!(&again["next"], &skipped);
        let updated = [public("2026-12-28", "教2-403")];
        let result = project(&skipped, Some(&updated));
        let row = &result["exams"][0];
        assert_eq!(result["pending"], 0);
        assert_eq!(row["skipped"], true);
        assert!(row["review"].is_null() && row["revisit"]["revision"].is_string());
        let declined = decide(&skipped, false, &row["revisit"]["revision"]);
        assert!(effective(&declined, Some(&updated))["revisit"].is_null());
        let restored = decide(&declined, true, &Value::Null);
        assert!(restored["exams"]["dismissed"].is_null());
        assert_eq!(project(&restored, Some(&catalog)), current);
        let offline = decide(&source, false, &Value::Null);
        assert_eq!(
            effective(&offline, Some(&updated))["revisit"]["sameRoom"]["date"],
            "2026-12-28"
        );
        assert!(effective(&offline, None)["revisit"].is_null());
        let mut shifted = original();
        shifted.location = "教2-405".into();
        let imported = import::exams(declined, NOW.into(), vec![shifted]).unwrap();
        assert!(imported["next"]["exams"]["dismissed"].is_null());
        assert_eq!(imported["next"]["exams"]["skip"], json!([]));
        assert_eq!(imported["changes"][0]["recheck"], true);
        let cleared = import::forget(skipped).unwrap();
        assert!(cleared["exams"].is_null());
        assert_eq!(cleared["last"], source["last"]);
    }

    #[test]
    fn confirmation_cannot_overwrite_another_record_or_an_invalid_time() {
        let source = plan();
        let row = public("2026-12-26", "教2-403");
        let pending = effective(&source, Some(from_ref(&row)));
        let mut request = json!({"kind":"review","term":TERM,"previous":source,"id":pending["id"],
            "choice":{"at":NOW,"slot":Slot::of(&row),"revision":pending["review"]["revision"]}});
        let run = |input: &Value| crate::run(&serde_json::to_vec(input).unwrap(), &[]);
        assert!(run(&request).is_ok());
        let mut other = original();
        other.date = "2026-12-26".into();
        other.start = "10:25".into();
        other.end = "12:15".into();
        request["previous"]["exams"]["added"] = json!([other]);
        assert!(run(&request).is_err());
        request["previous"] = plan();
        request["choice"]["slot"]["end"] = json!("10:00");
        assert!(run(&request).is_err());
    }
}
