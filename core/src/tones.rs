//! Course colour is a property of the complete timetable. A filter changes
//! visibility only. Two courses compete for a colour if they share a weekday.
use std::cmp::Reverse;

// In the product's twelve-colour palette, one position is 30 degrees.
// In case of equal scores spread the first three choices a third of a turn apart.
const POSITION: [u32; 12] = [7, 5, 4, 3, 2, 1, 0, 11, 10, 9, 8, 6];
const ORDER: [usize; 12] = [0, 7, 3, 9, 5, 1, 10, 6, 2, 8, 4, 11];

/// Courses arrive in ordinal ID order as (weekday bits, spare).
/// Return (input index, colour) in assignment order, busiest first.
pub fn assign(data: &mut [i32]) -> Option<()> {
    if !data.len().is_multiple_of(2) {
        return None;
    }
    let mut counts = [0usize; 128];
    let mut courses = Vec::with_capacity(data.len() / 2);
    for (id, row) in data.chunks_exact(2).enumerate() {
        let days = usize::try_from(row[0]).ok()?;
        *counts.get_mut(days)? += 1;
        courses.push((id, days));
    }
    // A disjoint schedule is a subset of the complementary weekdays.
    // Counting those subsets avoids constructing the pairwise conflict graph.
    for d in 0..7 {
        for mask in 0..128 {
            if mask & (1 << d) != 0 {
                counts[mask] += counts[mask ^ (1 << d)];
            }
        }
    }
    courses.sort_unstable_by_key(|&(id, days)| (counts[127 ^ days], id));
    let mut used = [0usize; 12];
    let mut weekdays = [0u32; 7];
    for (pair, (id, days)) in data.chunks_exact_mut(2).zip(courses) {
        let mut neighbours = 0;
        for (day, &colours) in weekdays.iter().enumerate() {
            if days & (1 << day) != 0 {
                neighbours |= colours;
            }
        }
        let adjacent =
            (neighbours << 1) | (neighbours >> 1) | (neighbours << 11) | (neighbours >> 11);
        let tone = ORDER.into_iter().rev().max_by_key(|&i| {
            let bit = 1 << POSITION[i];
            let clear = neighbours & bit == 0;
            (
                clear,
                used[i] == 0,
                clear && adjacent & bit == 0,
                Reverse(used[i]),
            )
        })?;
        used[tone] += 1;
        for (d, colours) in weekdays.iter_mut().enumerate() {
            if days & (1 << d) != 0 {
                *colours |= 1 << POSITION[tone];
            }
        }
        pair.copy_from_slice(&[id as i32, tone as i32]);
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_day_uses_the_whole_palette_before_repeating() {
        let mut words = [1; 50];
        assign(&mut words).unwrap();
        let tones: Vec<_> = words.chunks_exact(2).map(|p| p[1]).collect();
        assert_eq!(&tones[..3], &[0, 7, 3]);
        for cycle in tones.chunks_exact(12) {
            let mut unique = cycle.to_vec();
            unique.sort();
            assert_eq!(unique, (0..12).collect::<Vec<_>>());
        }
        assert_eq!(tones[24], 0);
    }

    #[test]
    fn orders_by_number_of_neighbours_not_number_of_weekdays() {
        let mut words = [0b1111000, 0, 1, 0, 3, 0, 2, 0];
        assign(&mut words).unwrap();
        assert_eq!(
            words.chunks_exact(2).map(|r| r[0]).collect::<Vec<_>>(),
            [2, 1, 3, 0]
        );
        assert!(assign(&mut [128, 0]).is_none());
    }
}
