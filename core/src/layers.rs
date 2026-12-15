//! A timetable is an ordered set of half-open intervals on a single day.
//! Connected groups are useful in lists. Only direct intersections count as covered edges.
use std::cmp::Reverse;

pub const KINDS: usize = 5;
const WIDTH: usize = 10;
const EXAM: usize = 0;

#[derive(Copy, Clone)]
struct Event {
    index: usize,
    start: i32,
    end: i32,
    priority: usize,
    pin: i64,
    ordinal: i32,
}
impl Event {
    fn overlaps(self, other: Self) -> bool {
        self.index != other.index && self.start < other.end && other.start < self.end
    }
    fn front(self) -> (Reverse<i64>, usize, i32, i32) {
        (Reverse(self.pin), self.priority, self.start, self.ordinal)
    }
}

fn ranks(order: &[i32]) -> Option<[usize; KINDS]> {
    let mut rank = [usize::MAX; KINDS];
    for (i, &kind) in order.iter().enumerate() {
        let next = rank.get_mut(kind as usize)?;
        if *next != usize::MAX {
            return None;
        }
        *next = i;
    }
    Some(rank)
}

/// Date cells group by day, not time interval. All days share just 32 possible
/// sets of kinds. Build their front-to-back rows once per ordering. An editor
/// may temporarily bring its kind to the front without changing a preference.
/// Input: selected kind (-1 normally), full order. Output: one row of kind ids
/// per presence mask, padded with -1. The mask comes from the visible timeline.
pub fn calendar(data: &mut [i32]) -> Option<()> {
    let (header, table) = data.split_at_mut_checked(KINDS + 1)?;
    if table.len() != (1 << KINDS) * KINDS {
        return None;
    }
    let (selected, order) = header.split_first_mut()?;
    let rank = ranks(order)?;
    if *selected != -1 {
        let i = *rank.get(*selected as usize)?;
        order[..=i].rotate_right(1);
    }
    for (mask, row) in table.chunks_exact_mut(KINDS).enumerate() {
        row.fill(-1);
        let kinds = order.iter().filter(|&&kind| mask & (1 << kind) != 0);
        for (dst, &kind) in row.iter_mut().zip(kinds) {
            *dst = kind;
        }
    }
    Some(())
}

/// Input: visible order length, selected event index (-1 for none), visible kinds front first,
/// then (kind, start, end, pin high, pin low, ordinal ID rank, four spare words) per event.
/// Output: visible count, switchable count, visible kinds, then parallel projections of the same set. Each row holds
/// (time index, drawing index, directly underneath, group member index, group's first event
/// by priority, group's end minute, whether the time index intersects the selected event,
/// the start and end of the longest uncovered part of the drawing index, and the index
/// in the detail switcher. A group may bridge unrelated events; the switcher cannot.
pub fn arrange(data: &mut [i32]) -> Option<()> {
    let [count, selected, tail @ ..] = data else {
        return None;
    };
    let (order, rows) = tail.split_at_mut_checked(usize::try_from(*count).ok()?)?;
    if rows.len() % WIDTH != 0 {
        return None;
    }
    let rank = ranks(order)?;
    let mut events = Vec::with_capacity(rows.len() / WIDTH);
    for (index, row) in rows.chunks_exact(WIDTH).enumerate() {
        let priority = *rank.get(row[0] as usize)?;
        if priority != usize::MAX {
            events.push(Event {
                index,
                priority,
                start: row[1],
                end: row[2],
                pin: (i64::from(row[3]) << 32) | i64::from(row[4] as u32),
                ordinal: row[5],
            });
        }
    }
    *count = events.len() as i32;
    let reference = events
        .iter()
        .find(|e| e.index == *selected as usize)
        .copied();
    // Preserve the host's input order for groups with identical times.
    events.sort_by_key(|e| (e.start, e.end));
    let mut at = 0;
    while at < events.len() {
        let mut front = events[at];
        let mut end = front.end;
        let mut next = at + 1;
        while next < events.len() && events[next].start < end {
            let event = events[next];
            if event.front() < front.front() {
                front = event;
            }
            end = end.max(event.end);
            next += 1;
        }
        for (row, event) in rows[at * WIDTH..next * WIDTH]
            .chunks_exact_mut(WIDTH)
            .zip(&events[at..next])
        {
            row[3] = event.index as i32;
            row[4] = front.index as i32;
            row[5] = end;
        }
        at = next;
    }
    events.sort_by_key(|e| e.front());
    // A lower tile retains its full interval. Its label belongs in the longest
    // remaining gap of the union above it, with the earlier gap winning ties.
    let mut cover = Vec::new();
    for (i, &event) in events.iter().rev().enumerate() {
        let p = i * WIDTH;
        rows[p + 1] = event.index as i32;
        rows[p + 2] = events[events.len() - i..]
            .iter()
            .filter(|&&other| event.overlaps(other))
            .count() as i32;
        cover.clear();
        cover.extend(
            events[..events.len() - i - 1]
                .iter()
                .filter(|&&e| event.overlaps(e))
                .map(|e| (e.start.max(event.start), e.end.min(event.end))),
        );
        cover.sort_unstable();
        let mut next = event.start;
        let mut best = (next, next);
        for &(start, end) in cover.iter().chain(std::iter::once(&(event.end, event.end))) {
            if start - next > best.1 - best.0 {
                best = (next, start);
            }
            next = next.max(end);
        }
        rows[p + 7] = best.0;
        rows[p + 8] = best.1;
    }
    *selected = 0;
    let day_exams = reference.is_some_and(|r| r.priority == rank[EXAM])
        && events.iter().filter(|e| e.priority == rank[EXAM]).count() > 1;
    // Switch in priority order, except when comparing a day's exams in chronological order.
    if let Some(r) = reference {
        let mut peers: Vec<_> = events
            .iter()
            .filter(|e| {
                e.index == r.index || e.overlaps(r) || (day_exams && e.priority == rank[EXAM])
            })
            .collect();
        if day_exams {
            peers.sort_by_key(|e| e.start);
        }
        *selected = peers.len() as i32;
        for (i, e) in peers.iter().enumerate() {
            rows[i * WIDTH + 9] = e.index as i32;
        }
    }
    events.sort_by_key(|e| e.start);
    for (i, &event) in events.iter().enumerate() {
        rows[i * WIDTH] = event.index as i32;
        rows[i * WIDTH + 6] = i32::from(reference.is_some_and(|r| event.overlaps(r)));
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn check(order: &mut [i32], index: usize, n: &mut usize) {
        if index < order.len() {
            for j in index..order.len() {
                order.swap(index, j);
                check(order, index + 1, n);
                order.swap(index, j);
            }
            return;
        }
        for selected in -1..KINDS as i32 {
            let mut table = vec![selected];
            table.extend_from_slice(order);
            table.resize(1 + KINDS + (1 << KINDS) * KINDS, 0);
            calendar(&mut table).unwrap();
            for (mask, row) in table[1 + KINDS..].chunks_exact(KINDS).enumerate() {
                let mut expected: Vec<_> = order
                    .iter()
                    .copied()
                    .filter(|&k| mask & (1 << k) != 0)
                    .collect();
                expected.sort_by_key(|&k| k != selected);
                expected.resize(KINDS, -1);
                assert_eq!(row, expected);
            }
        }
        for mask in 0..32 {
            let visible: Vec<_> = order
                .iter()
                .copied()
                .filter(|k| mask & (1 << *k) != 0)
                .collect();
            let mut input = vec![visible.len() as i32, -1];
            input.extend(&visible);
            let offset = input.len();
            for kind in 0..5 {
                input.extend([kind, 480, 575, 0, 0, kind, 0, 0, 0, 0]);
            }
            let draw = |mut words: Vec<i32>| {
                arrange(&mut words).unwrap();
                assert_eq!(words[0], visible.len() as i32);
                words[offset..]
                    .chunks_exact(WIDTH)
                    .take(visible.len())
                    .enumerate()
                    .map(|(i, r)| {
                        assert_eq!(r[2], i as i32);
                        r[1]
                    })
                    .rev()
                    .collect::<Vec<_>>()
            };
            assert_eq!(draw(input.clone()), visible);
            for &pinned in &visible {
                let pos = offset + WIDTH * pinned as usize;
                input[pos + 3] = 409;
                input[pos + 4] = -1;
                let mut expected = visible.clone();
                expected.retain(|&k| k != pinned);
                expected.insert(0, pinned);
                assert_eq!(draw(input.clone()), expected);
                input[pos + 3] = 0;
                input[pos + 4] = 0;
                assert_eq!(draw(input.clone()), visible);
            }
            *n += 1;
        }
    }
    #[test]
    fn labels_fit_the_uncovered_part_without_moving_the_event() {
        let mut input = vec![3, -1, 0, 1, 2];
        for (i, (start, end)) in [(10, 35), (60, 70), (0, 90)].into_iter().enumerate() {
            input.extend([i as i32, start, end, 0, 0, i as i32, 0, 0, 0, 0]);
        }
        arrange(&mut input).unwrap();
        assert_eq!(input[6], 2);
        assert_eq!(&input[12..14], &[35, 60]);
        assert_eq!(&input[22..24], &[60, 70]);
    }
    #[test]
    fn all_visibility_orders_with_pin_and_undo() {
        let mut n = 0;
        check(&mut [0, 1, 2, 3, 4], 0, &mut n);
        assert_eq!(n, 3840);
    }
    #[test]
    fn selecting_an_exam_also_shows_other_exams_in_time_order() {
        let mut input = vec![3, 1, 0, 1, 2];
        for (kind, start) in [(0, 800), (0, 500), (2, 505), (1, 600)] {
            input.extend([kind, start, start + 45, 0, 0, kind, 0, 0, 0, 0]);
        }
        arrange(&mut input).unwrap();
        assert_eq!(input[1], 3);
        assert_eq!([input[14], input[24], input[34]], [1, 2, 0]);
    }
    #[test]
    fn connected_runs_are_not_pairwise_clashes() {
        let mut input = vec![1, 0, 1];
        for (i, (start, end)) in [(0, 30), (20, 50), (30, 60), (60, 90)]
            .into_iter()
            .enumerate()
        {
            input.extend([1, start, end, 0, 0, i as i32, 0, 0, 0, 0]);
        }
        arrange(&mut input).unwrap();
        let rows: Vec<_> = input[3..].chunks_exact(WIDTH).collect();
        assert_eq!(input[1], 2);
        assert_eq!([rows[0][9], rows[1][9]], [0, 1]);
        assert_eq!(rows.iter().map(|r| r[6]).collect::<Vec<_>>(), [0, 1, 0, 0]);
        assert_eq!(rows.iter().map(|r| r[4]).collect::<Vec<_>>(), [0, 0, 0, 3]);
        assert_eq!(rows.iter().map(|r| r[2]).collect::<Vec<_>>(), [0, 0, 1, 1]);
        assert!(arrange(&mut [2, -1, 1, 1]).is_none());
    }
}
