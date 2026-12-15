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
    for (i, flags) in days.iter_mut().enumerate() {
        let day = first.checked_add(i as i32)?;
        let elapsed = (day, end) <= (today, minute);
        let future = (day, start) > (today, minute);
        if elapsed {
            *flags |= FINISHED;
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
    // The last four counters partition the target. A penalty increases work
    // owed, a reward replaces work, and a planned run never counts as done.
    // Keep the actual counts above the goal even when the graph is full.
    let target = required - adjustment.min(0);
    let ran = done.min(target);
    let reward = adjustment.clamp(0, target - ran);
    let scheduled = planned.min(target - ran - reward);
    let unplanned = target - ran - reward - scheduled;
    head.copy_from_slice(&[done, planned, count, unplanned, ran, reward, scheduled]);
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

/// The school calendar bounds a personal plan. A school notice can prefill it,
/// but a saved window wins, even when a notice arrives later. Unpublished
/// periods carry suggestions only, never the school's bonus or pass criteria.
/// Semester bounds followed by two 5-tuples (start day, end day, goal, start minute, end minute).
/// A personal plan keeps its time as well as its dates when the notice changes.
pub fn window(words: &mut [i32]) -> Option<()> {
    let [first, last, school @ ..] = words else {
        return None;
    };
    if !(0..366).contains(&last.checked_sub(*first)?) || school.len() != 10 {
        return None;
    }
    let valid = |plan: &[i32]| {
        matches!(plan, [from, to, count, start, end]
        if *first <= *from && from <= to && *to <= *last &&
        (1..=366).contains(count) && (0..*end).contains(start) && *end < 1440)
    };
    let (notice, personal) = school.split_at(5);
    let published = valid(notice);
    let suggested = [*first, *last, 30, 395, 440];
    let chosen = if valid(personal) {
        personal
    } else if published {
        notice
    } else {
        &suggested
    };
    let result = [
        chosen[0],
        chosen[1],
        chosen[2],
        chosen[3],
        chosen[4],
        i32::from(published && chosen == notice),
    ];
    words[..6].copy_from_slice(&result);
    Some(())
}

/// Select the dates in the visible window of an already term-scoped plan.
/// Narrowing the window must not erase stored dates or the term's adjustment.
pub fn scope(input: &mut [i32]) -> Option<()> {
    let [first, last, adjust, dates @ ..] = input else {
        return None;
    };
    if *first > *last {
        return None;
    }
    *adjust = (*adjust).clamp(-200, 200);
    for date in dates {
        *date = i32::from((*first..=*last).contains(date));
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn a_personal_window_survives_a_later_notice() {
        for (mut plan, expected) in [
            (
                [1, 140, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
                [1, 140, 30, 395, 440, 0],
            ),
            (
                [1, 140, 0, 0, 0, 0, 0, 10, 70, 12, 390, 427],
                [10, 70, 12, 390, 427, 0],
            ),
            (
                [1, 140, 8, 100, 25, 400, 430, 10, 70, 12, 390, 427],
                [10, 70, 12, 390, 427, 0],
            ),
            (
                [1, 140, 8, 100, 25, 400, 430, 8, 100, 25, 400, 430],
                [8, 100, 25, 400, 430, 1],
            ),
            (
                [1, 140, 8, 100, 25, 400, 430, 0, 0, 0, 0, 0],
                [8, 100, 25, 400, 430, 1],
            ),
            (
                [1, 140, 8, 100, 25, 400, 430, 100, 150, 30, 395, 440],
                [8, 100, 25, 400, 430, 1],
            ),
        ] {
            window(&mut plan).unwrap();
            assert_eq!(plan[..6], expected);
        }
        assert!(window(&mut [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]).is_none());
    }

    #[test]
    fn the_window_includes_both_boundaries_and_keeps_credit_even_when_empty() {
        let mut input = [10, 80, 3, 9, 10, 50, 80, 81];
        scope(&mut input).unwrap();
        assert_eq!(input[2..], [3, 0, 1, 1, 1, 0]);
        let mut empty = [10, 10, -201];
        scope(&mut empty).unwrap();
        assert_eq!(empty[2], -200);
        assert!(scope(&mut [11, 10, 0]).is_none());
    }
    #[test]
    fn work_still_due_is_the_planned_and_unplanned_parts() {
        for done in 0..=35 {
            for planned in 0..=35 {
                for adjustment in [-40, -3, 0, 3, 45] {
                    let mut words = vec![1, 395, 440, done + 1, 0, 30, adjustment];
                    words.resize((7 + done + planned) as usize, CHOSEN);
                    evaluate(&mut words).unwrap();
                    assert_eq!(words[..3], [done, planned, done + adjustment]);
                    assert_eq!(words[3], (30 - done - adjustment - planned).max(0));
                    assert_eq!(words[3] + words[6], (30 - done - adjustment).max(0));
                    assert_eq!(words[3..7].iter().sum::<i32>(), 30 - adjustment.min(0));
                    assert!(words[3..7].iter().all(|n| *n >= 0));
                    if (done, planned, adjustment) == (12, 10, 3) {
                        assert_eq!(words[3..7], [5, 12, 3, 10]);
                    }
                }
            }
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
