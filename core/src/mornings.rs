//! The morning plan is scoped to one term. Each date has one word regardless of
//! how many courses, reminders or views there are. Bits 0..2 encode a chosen
//! morning, a day off and an early lesson. Bits 3..5 report availability,
//! completion and the proposed choice. Day zero (1970-01-01) was a Thursday.
const CHOSEN: i32 = 1;
const OFF: i32 = 2;
const EARLY: i32 = 4;
const OPEN: i32 = 8;
const FINISHED: i32 = 16;
const PROPOSED: i32 = 32;

/// first day, start/end minute, campus day/minute, requirement, adjustment, then one word per day.
/// A chosen date stays chosen until the start. Replanning replaces only mornings yet to begin.
pub fn evaluate(data: &mut [i32]) -> Option<()> {
    let (head, days) = data.split_at_mut_checked(7)?;
    let [first, start, end, today, minute, required, adjustment]: [i32; 7] =
        head.try_into().ok()?;
    if days.len() > 366
        || !(0..end).contains(&start)
        || end > 1440
        || !(0..=366).contains(&required)
    {
        return None;
    }
    let mut open = Vec::new();
    let mut planned = 0;
    let mut done = 0;
    let mut kept = 0;
    let mut last_finished = -1;
    for (i, flags) in days.iter_mut().enumerate() {
        let day = first.checked_add(i as i32)?;
        let elapsed = (day, end) <= (today, minute);
        let future = (day, start) > (today, minute);
        if elapsed {
            *flags |= FINISHED;
            last_finished = i as i32;
        }
        if !matches!(day.rem_euclid(7), 2 | 3) && *flags & OFF == 0 {
            *flags |= OPEN;
            if future {
                open.push(i)
            }
        }
        if *flags & CHOSEN != 0 {
            if elapsed {
                done += 1
            } else {
                planned += 1
            }
            if !future {
                *flags |= PROPOSED;
                kept += 1;
            }
        }
    }
    let adjustment = adjustment.clamp(-200, 200);
    let count = done + adjustment;
    head[..5].copy_from_slice(&[
        done,
        planned,
        count,
        (required - count - planned).max(0),
        last_finished,
    ]);
    let need = ((required - kept - adjustment).max(0) as usize).min(open.len());
    let mut last = None;
    for part in 0..need {
        let range = &open[part * open.len() / need..(part + 1) * open.len() / need];
        let score = |i: usize| {
            let pos = range[i];
            let early = days[pos] & EARLY != 0;
            let nearby = last.is_some_and(|prev: usize| pos - prev < 2);
            // Integer comparison is exact even for an even-length partition.
            (
                4 * i32::from(early) - 3 * i32::from(nearby),
                std::cmp::Reverse((2 * i).abs_diff(range.len() - 1)),
            )
        };
        let mut best = 0;
        for i in 1..range.len() {
            if score(i) > score(best) {
                best = i
            }
        }
        last = Some(range[best]);
        days[range[best]] |= PROPOSED;
    }
    Some(())
}

/// Scope a saved adjustment before computing a new term. A dated record from
/// before per-term storage is attributable only if its dates identify this term.
pub fn scope(input: &mut [i32]) -> Option<()> {
    let [first, last, matching, adjust, dates @ ..] = input else {
        return None;
    };
    if *first > *last {
        return None;
    }
    let mut evidence = false;
    for date in dates {
        let current = *first <= *date && *date <= *last && *matching != 0;
        evidence |= current;
        *date = i32::from(current);
    }
    let applies = *matching == 1 || (*matching < 0 && evidence);
    *adjust = if applies {
        (*adjust).clamp(-200, 200)
    } else {
        0
    };
    *matching = i32::from(applies);
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_matching_terms_share_credit() {
        for (mut input, expected) in [
            ([10, 80, 0, 3, 11, 23], [0, 0, 0, 0]),
            ([10, 80, -1, 3, 1, 2], [0, 0, 0, 0]),
            ([10, 80, -1, 3, 11, 81], [1, 3, 1, 0]),
            ([10, 80, 1, -1, 1, 10], [1, -1, 0, 1]),
        ] {
            scope(&mut input).unwrap();
            assert_eq!(&input[2..], &expected);
        }
    }
    #[test]
    fn never_replaces_a_started_morning_or_plans_a_day_off() {
        let mut words = [4, 395, 440, 4, 395, 3, 0, 1, 2, 4, 0, 0, 0, 0];
        evaluate(&mut words).unwrap();
        assert_eq!(&words[..4], &[0, 1, 0, 2]);
        assert_eq!(
            words[7..].iter().map(|f| f & OPEN != 0).collect::<Vec<_>>(),
            [true, false, true, true, true, false, false]
        );
        assert_eq!(
            words[7..]
                .iter()
                .map(|f| f & PROPOSED != 0)
                .collect::<Vec<_>>(),
            [true, false, true, false, true, false, false]
        );
    }
}
