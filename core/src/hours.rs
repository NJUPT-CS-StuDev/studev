//! A weekly window belongs to the weekday on which it starts.
//! Half-open adjacent windows are continuous, even across Sunday midnight.
const DAY: i32 = 1440;

/// [weekday, minute, (weekday, start, end)*] -> [1 closed / 2 closing / 3 open, closing minute].
/// Missing hours are unknown at the data boundary. A published empty week is closed.
pub fn evaluate(words: &mut [i32]) -> Option<()> {
    let [day, time, schedule @ ..] = words else {
        return None;
    };
    let minute = *time;
    if !(1..=7).contains(day) || !(0..DAY).contains(&minute) || schedule.len() % 3 != 0 {
        return None;
    }
    let mut windows = Vec::new();
    for period in schedule.chunks_exact(3) {
        let (weekday, start, end) = (period[0], period[1], period[2]);
        if !(1..=7).contains(&weekday) || !(0..DAY).contains(&start) || !(0..=DAY).contains(&end) {
            return None;
        }
        let offset = match (weekday - *day).rem_euclid(7) {
            6 => -DAY,
            0 => 0,
            1 => DAY,
            _ => continue,
        };
        let end = offset + end + if end <= start { DAY } else { 0 };
        if end > minute {
            windows.push((offset + start, end));
        }
    }
    windows.sort_unstable();
    let mut until = minute;
    for (start, end) in windows {
        if start > until {
            break;
        }
        until = until.max(end);
    }
    *day = match until - minute {
        0 => 1,
        1..=30 => 2,
        _ => 3,
    };
    *time = until % DAY;
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn state(day: i32, minute: i32, windows: &[i32]) -> [i32; 2] {
        let mut words = vec![day, minute];
        words.extend_from_slice(windows);
        evaluate(&mut words).unwrap();
        [words[0], words[1]]
    }

    #[test]
    fn overnight_and_adjacent_windows_are_one_visit() {
        let windows = [1, 90, 150, 7, 1320, 60, 1, 60, 90, 1, 151, 210];
        assert_eq!(state(7, 1319, &windows)[0], 1);
        assert_eq!(state(7, 1320, &windows), [3, 150]);
        assert_eq!(state(1, 119, &windows), [3, 150]);
        assert_eq!(state(1, 120, &windows), [2, 150]);
        assert_eq!(state(1, 150, &windows)[0], 1);
        assert_eq!(state(1, 151, &windows), [3, 210]);
        assert_eq!(state(6, 10, &[])[0], 1);
        assert_eq!(state(1, 1439, &[1, 0, 0, 2, 0, 0]), [3, 0]);
        assert_eq!(state(2, 449, &[1, 450, 450]), [2, 450]);
        assert!(evaluate(&mut [1, 30, 1, 0]).is_none());
    }
}
