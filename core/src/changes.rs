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
