//! A slot is a suggestion, never a write. Only the user's attended events and
//! their avoidance settings can block one. All times are school-local minutes.
#[derive(Clone, Copy, Debug)]
pub struct Request {
    pub days: i32,
    pub minutes: i32,
    pub earliest: i32,
    pub latest: i32,
    /// Minute offsets from the first day's midnight.
    pub now: i32,
    pub deadline: i32,
    pub limit: usize,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Avoid {
    Allow,
    Prefer,
    Must,
}

#[derive(Clone, Copy, Debug)]
pub struct Block {
    pub day: i32,
    pub start: i32,
    pub end: i32,
    pub avoid: Avoid,
}

#[derive(Debug, PartialEq, Eq)]
pub struct Slot {
    pub day: i32,
    pub start: i32,
    pub end: i32,
    pub penalty: i32,
    /// Indices in the supplied event list, never names or personal details.
    pub clashes: Vec<usize>,
}

const DAY: i32 = 1440;
const LIMIT: usize = 12;

pub fn suggest(request: Request, events: &[Block]) -> Vec<Slot> {
    let limit = request.limit.min(LIMIT);
    if limit == 0 || !(1..=840).contains(&request.minutes) {
        return Vec::new();
    }
    let mut best: Vec<Slot> = Vec::with_capacity(limit);
    for day in 0..request.days.min(60) {
        let midnight = day * DAY;
        let first = request
            .earliest
            .max(0)
            .max(request.now.saturating_sub(midnight));
        let last = request
            .latest
            .min(DAY)
            .min(request.deadline.saturating_sub(midnight));
        if first.saturating_add(request.minutes) > last {
            continue;
        }
        let blocks: Vec<_> = events
            .iter()
            .enumerate()
            .filter(|(_, e)| e.day == day && e.start < e.end)
            .collect();
        let mut starts = vec![first];
        starts.extend((((first + 14) / 15 * 15)..=last - request.minutes).step_by(15));
        starts.extend(
            blocks
                .iter()
                .map(|(_, e)| e.end)
                .filter(|&end| first <= end && end <= last - request.minutes),
        );
        starts.sort_unstable();
        starts.dedup();
        // Visit chronologically. Ties always fall after previous candidates,
        // so no later day can displace a full set of zero-penalty results.
        'candidate: for start in starts {
            let end = start + request.minutes;
            let mut penalty = 0_i32;
            let mut clashes = Vec::new();
            for &(index, e) in &blocks {
                if e.start >= end || start >= e.end {
                    continue;
                }
                match e.avoid {
                    Avoid::Must => continue 'candidate,
                    Avoid::Allow => {}
                    Avoid::Prefer => {
                        penalty = penalty.saturating_add(end.min(e.end) - start.max(e.start));
                        clashes.push(index);
                    }
                }
            }
            let rank = best.partition_point(|s| s.penalty <= penalty);
            if rank < limit {
                if best.len() == limit {
                    best.pop();
                }
                best.insert(
                    rank,
                    Slot {
                        day,
                        start,
                        end,
                        penalty,
                        clashes,
                    },
                );
                if best.len() == limit && best[limit - 1].penalty == 0 {
                    return best;
                }
            }
        }
    }
    best
}

// Input: request, count, then (day, start, end, avoidance) per attended event.
// Output: count, then (day, start, penalty, clash count, event indices...) per slot.
pub(crate) fn query(words: &mut [i32]) -> Option<()> {
    let &[days, minutes, earliest, latest, now, deadline, limit, count, ..] = &*words else {
        return None;
    };
    let request = Request {
        days,
        minutes,
        earliest,
        latest,
        now,
        deadline,
        limit: limit.try_into().ok()?,
    };
    let len = usize::try_from(count).ok()?.checked_mul(4)?;
    let events = words[8..]
        .get(..len)?
        .chunks_exact(4)
        .map(|e| {
            Some(Block {
                day: e[0],
                start: e[1],
                end: e[2],
                avoid: match e[3] {
                    0 => Avoid::Allow,
                    1 => Avoid::Prefer,
                    2 => Avoid::Must,
                    _ => return None,
                },
            })
        })
        .collect::<Option<Vec<_>>>()?;
    let slots = suggest(request, &events);
    words[0] = slots.len() as i32;
    let mut output = words[1..].iter_mut();
    for slot in slots {
        for word in [
            slot.day,
            slot.start,
            slot.penalty,
            slot.clashes.len() as i32,
        ]
        .into_iter()
        .chain(slot.clashes.into_iter().map(|id| id as i32))
        {
            *output.next()? = word;
        }
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    const REQUEST: Request = Request {
        days: 2,
        minutes: 30,
        earliest: 480,
        latest: 540,
        now: 487,
        deadline: i32::MAX,
        limit: 12,
    };
    const LAB: Block = Block {
        day: 0,
        start: 480,
        end: 503,
        avoid: Avoid::Prefer,
    };

    #[test]
    fn keep_unsnapped_end_times_and_respect_half_open_intervals() {
        let events = [
            LAB,
            Block {
                start: 533,
                end: 570,
                avoid: Avoid::Must,
                ..LAB
            },
        ];
        let slots = suggest(REQUEST, &events);
        assert_eq!(
            slots
                .iter()
                .map(|s| (s.day, s.start, s.penalty))
                .collect::<Vec<_>>(),
            [
                (0, 503, 0),
                (1, 480, 0),
                (1, 495, 0),
                (1, 510, 0),
                (0, 495, 8),
                (0, 487, 16)
            ]
        );
        assert_eq!(slots.last().unwrap().clashes, [0]);
        assert_eq!(
            suggest(
                Request {
                    limit: 1,
                    ..REQUEST
                },
                &events
            ),
            slots[..1]
        );
        assert_eq!(
            suggest(
                Request {
                    deadline: 533,
                    ..REQUEST
                },
                &events
            )
            .len(),
            3
        );
        assert!(suggest(
            Request {
                deadline: 516,
                ..REQUEST
            },
            &events
        )
        .is_empty());
    }

    #[test]
    fn tomorrow_can_displace_a_full_day_of_conflicts() {
        let events = [Block { end: 1320, ..LAB }];
        let slots = suggest(
            Request {
                latest: 1320,
                ..REQUEST
            },
            &events,
        );
        assert_eq!(slots.len(), 12);
        assert!(slots.iter().all(|s| s.day == 1 && s.penalty == 0));
        assert_eq!(slots[0].start, 480);
    }

    #[test]
    fn wire_preserves_event_references_and_rejects_truncation() {
        let mut input = [
            1, 30, 480, 530, 487, 517, 1, 2, 0, 480, 517, 0, 0, 490, 504, 1,
        ];
        assert!(query(&mut input[..15]).is_none());
        query(&mut input).unwrap();
        assert_eq!(input[..6], [1, 0, 487, 14, 1, 1]);
        assert!(query(&mut [1, 30, 480, 600, 0, 1440, 12, 0]).is_none());
    }
}
