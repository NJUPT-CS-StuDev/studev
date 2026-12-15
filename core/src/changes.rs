//! Publication identifiers are opaque. Positions in the publisher's history define order.
pub fn visits(words: &mut [i32]) -> Option<()> {
    let [read, index, versions @ ..] = words else {
        return None;
    };
    let prior = *read != 0;
    let truncated = prior && !versions.is_empty() && *index < 0;
    let from = usize::try_from(index.checked_add(1)?).ok()?;
    *read = i32::from(prior && versions.get(from..)?.iter().any(|&impact| impact != 0));
    *index = i32::from(truncated);
    Some(())
}

/// Newest first. Keep the current edition, baselines and observed changes.
/// Replace every other maximal run with its length at its head and zeroes
/// thereafter. A gap says only that no change was *recorded* for this class.
/// It is a view over the unchanged publication order, never a read receipt.
pub fn history(words: &mut [i32]) -> Option<()> {
    if let Some((latest, rest)) = words.split_first_mut() {
        *latest = 1;
        for run in rest.chunk_by_mut(|a, b| *a == 0 && *b == 0) {
            run[0] = i32::try_from(run.len()).ok()?;
        }
    }
    Some(())
}

/// Calendar leads for exam reminders in minutes: week, three days, previous 20:00, two hours, hour.
pub fn reminders(words: &mut [i32]) -> Option<()> {
    for row in words.chunks_exact_mut(5) {
        let start = row[0];
        if !(0..1440).contains(&start) {
            return None;
        }
        row.copy_from_slice(&[7 * 1440, 3 * 1440, start + 240, 120, 60]);
    }
    words.len().is_multiple_of(5).then_some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn history_is_lossless_and_never_folds_across_an_anchor() {
        for len in 0..=13 {
            for mask in 0..(1 << len) {
                let mut spans: Vec<i32> = (0..len).map(|i| (mask >> i) & 1).collect();
                let anchors = spans.clone();
                history(&mut spans).unwrap();
                let mut at = 0;
                while at < len {
                    let end = at + spans[at] as usize;
                    assert!(end > at && end <= len);
                    assert!(spans[at + 1..end].iter().all(|&s| s == 0));
                    if at == 0 || anchors[at] != 0 {
                        assert_eq!(end, at + 1);
                    } else {
                        assert!(anchors[at..end].iter().all(|&a| a == 0));
                        assert_ne!(anchors.get(end), Some(&0));
                    }
                    at = end;
                }
                assert_eq!(at, len);
            }
        }
    }
    #[test]
    fn publications_are_positions_and_change_is_class_specific() {
        for (mut input, expected) in [
            ([0, -1, 1, 0, 1, 0], [0, 0]),
            ([1, -1, 1, 0, 1, 0], [1, 1]),
            ([1, 1, 1, 0, 1, 0], [1, 0]),
            ([1, 2, 1, 0, 1, 0], [0, 0]),
            ([1, 3, 1, 0, 1, 0], [0, 0]),
        ] {
            visits(&mut input).unwrap();
            assert_eq!(input[..2], expected);
        }
        let mut times = [810, 0, 0, 0, 0, 480, 0, 0, 0, 0];
        reminders(&mut times).unwrap();
        assert_eq!(
            times,
            [10080, 4320, 1050, 120, 60, 10080, 4320, 720, 120, 60]
        );
    }
}
