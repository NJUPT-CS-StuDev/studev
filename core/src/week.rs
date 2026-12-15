//! A week uses one clock. Neither a lesson nor an empty day can move a bell.
//! Keep long breaks visible, and reserve the ends of the axis for early and late plans.

const DAY: usize = 24 * 60;

/// [wide, occupied weekday bits, earliest start, latest finish] -> columns, from, until.
/// The bits include today's date, the selected date, due dates, previews and off-week hints.
pub fn frame(data: &mut [i32]) -> Option<()> {
    let [wide, mask, start, end] = data else {
        return None;
    };
    if !matches!(*wide, 0 | 1)
        || !(0..128).contains(mask)
        || !(0..=1440).contains(start)
        || !(0..=1440).contains(end)
    {
        return None;
    }
    let days = if *wide != 0 {
        7
    } else {
        (i32::BITS - mask.leading_zeros()).max(5) as i32
    };
    data[0] = days;
    data[1] = (data[2].min(480) - 4).max(0);
    data[2] = (data[3] + 4).clamp(1268, 1440);
    Some(())
}

/// Input is a period count followed by start/finish pairs, padded to one day.
/// Output maps each wall minute, including midnight at either end, to thousandths
/// of a display minute. An unbroken period retains its actual duration.
pub fn axis(data: &mut [i32]) -> Option<()> {
    if data.len() != DAY + 1 {
        return None;
    }
    let count = usize::try_from(data[0]).ok()?;
    if !(1..=DAY / 2).contains(&count) {
        return None;
    }
    let periods = data[1..=2 * count].to_vec();
    let mut at = 0;
    data[0] = 0;
    let mut span = |until: usize, limit: usize| -> Option<()> {
        if until < at || until > DAY {
            return None;
        }
        let minutes = until - at;
        let units = minutes.min(limit) * 1000;
        for i in 1..=minutes {
            data[at + i] = data[at] + (units * i / minutes) as i32;
        }
        at = until;
        Some(())
    };
    for (i, pair) in periods.chunks_exact(2).enumerate() {
        let start = usize::try_from(pair[0]).ok()?;
        let end = usize::try_from(pair[1]).ok()?;
        if start >= end {
            return None;
        }
        // Leave real space for morning exercise, even on weeks without a run.
        if i == 0 {
            span(start.saturating_sub(90), 12)?;
        }
        span(start, if i == 0 { 32 } else { 45 })?;
        span(end, DAY)?;
    }
    span(DAY, 32)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_week_keeps_the_furthest_day_in_use() {
        for mask in 0..128 {
            let mut words = [0, mask, 1440, 0];
            frame(&mut words).unwrap();
            assert_eq!(
                words[0],
                if mask & 64 != 0 {
                    7
                } else if mask & 32 != 0 {
                    6
                } else {
                    5
                }
            );
            assert_eq!(&words[1..3], &[476, 1268]);
            let mut full = [1, mask, 0, 1440];
            frame(&mut full).unwrap();
            assert_eq!(&full[..3], &[7, 0, 1440]);
        }
    }

    #[test]
    fn every_minute_can_be_located_and_bells_keep_their_lengths() {
        let mut y = [0; DAY + 1];
        y[..9].copy_from_slice(&[4, 480, 525, 530, 575, 825, 870, 1220, 1265]);
        axis(&mut y).unwrap();
        assert!(y.windows(2).all(|p| p[0] < p[1]));
        assert_eq!(y[525] - y[480], 45000);
        assert_eq!(y[530] - y[525], 5000);
        assert_eq!(y[825] - y[575], 45000);
        assert_eq!(y[1265] - y[1220], 45000);
        y[..5].copy_from_slice(&[2, 480, 525, 524, 575]);
        assert!(axis(&mut y).is_none());
    }
}
