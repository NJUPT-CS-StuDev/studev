//! A teaching week may end on Friday. The next cell is Saturday, even if
//! the school calls it the first day of the vacation. Calendar cells never
//! extend the scope of teaching, scheduling or reminders.
const TERM: i32 = 1;
const BREAK: i32 = 2;
const OPENING: i32 = 3;

/// Six epoch days: term, break and following term (inclusive pairs, 0/0 if
/// unannounced). Output: first Monday, row count, break length, opening day,
/// then [week label, Mon..Sun] per row. Label 0 is empty, -1 names the break
/// and -2 the return. Unpublished dates are blank, including gaps.
pub fn grid(data: &mut [i32]) -> Option<()> {
    let &[from, to, leave, last, back, end] = data.first_chunk::<6>()?;
    if !(0..366).contains(&to.checked_sub(from)?) {
        return None;
    }
    let monday = from.checked_sub((from.rem_euclid(7) + 3) % 7)?;
    let vacation = (leave, last) != (0, 0)
        && leave > to
        && last >= leave
        && last.checked_sub(from).is_some_and(|n| n < 366);
    // A subsequent semester elsewhere in the file is not evidence for a
    // return date. Preview at most seven published days immediately after leave.
    let opens =
        vacation && (back, end) != (0, 0) && Some(back) == last.checked_add(1) && back <= end;
    let until = if opens {
        end.min(back.saturating_add(6))
    } else if vacation {
        last
    } else {
        to
    };
    let count = (until.checked_sub(monday)? / 7 + 1) as usize;
    let (header, rows) = data.split_at_mut(4);
    header.copy_from_slice(&[
        monday,
        count as i32,
        if vacation { last - leave + 1 } else { 0 },
        if opens { back } else { 0 },
    ]);
    let mut previous = 0;
    for (i, row) in rows.get_mut(..count * 8)?.chunks_exact_mut(8).enumerate() {
        let week = monday.checked_add(i as i32 * 7)?;
        for (offset, cell) in row[1..].iter_mut().enumerate() {
            let date = week.checked_add(offset as i32)?;
            *cell = if (from..=to).contains(&date) {
                TERM
            } else if vacation && (leave..=last).contains(&date) {
                BREAK
            } else if opens && (back..=until).contains(&date) {
                OPENING
            } else {
                0
            };
        }
        let first = row[1..]
            .iter()
            .copied()
            .find(|&role| role != 0)
            .unwrap_or(0);
        row[0] = match first {
            TERM => i as i32 + 1,
            BREAK if previous != BREAK => -1,
            OPENING if previous != OPENING => -2,
            _ => 0,
        };
        previous = first;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn weeks(input: [i32; 6]) -> Vec<i32> {
        let mut data = vec![0; 4 + 55 * 8];
        data[..6].copy_from_slice(&input);
        grid(&mut data).unwrap();
        data.truncate(4 + data[1] as usize * 8);
        data
    }

    #[test]
    fn winter_of_2027_shares_week_twenty() {
        let data = weeks([20696, 20833, 20834, 20870, 20871, 21003]);
        assert_eq!(&data[..4], &[20696, 26, 37, 20871]);
        let rows: Vec<_> = data[4..].chunks_exact(8).collect();
        assert_eq!(rows[19], [20, 1, 1, 1, 1, 1, 2, 2]);
        assert_eq!(rows[20], [-1, 2, 2, 2, 2, 2, 2, 2]);
        assert_eq!(rows[25], [-2, 3, 3, 3, 3, 3, 3, 3]);
        let summer = weeks([20871, 21003, 21004, 21059, 0, 0]);
        assert_eq!(&summer[..4], &[20871, 27, 56, 0]);
        assert_eq!(&summer[4 + 19 * 8..12 + 19 * 8], &[-1, 2, 2, 2, 2, 2, 2, 2]);
    }

    #[test]
    fn each_day_has_one_cell_for_every_boundary_weekday() {
        // Includes pre-epoch dates and the leap day in February 2024.
        for base in [-300, 19750] {
            for from in base..base + 7 {
                for to in from + 1..from + 8 {
                    for last in to + 1..to + 8 {
                        let data = weeks([from, to, to + 1, last, last + 1, last + 5]);
                        assert_eq!(data[0].rem_euclid(7), 4);
                        let dates: Vec<_> = data[4..]
                            .chunks_exact(8)
                            .flat_map(|w| &w[1..])
                            .enumerate()
                            .filter_map(|(i, &kind)| {
                                (kind != 0).then_some((data[0] + i as i32, kind))
                            })
                            .collect();
                        assert_eq!(
                            dates,
                            (from..=to)
                                .map(|d| (d, TERM))
                                .chain((to + 1..=last).map(|d| (d, BREAK)))
                                .chain((last + 1..=last + 5).map(|d| (d, OPENING)))
                                .collect::<Vec<_>>()
                        );
                    }
                }
            }
        }
    }

    #[test]
    fn an_omission_is_never_an_invented_holiday_or_return() {
        let data = weeks([20829, 20833, 0, 0, 20871, 21003]);
        assert_eq!(&data[..5], &[20829, 1, 0, 0, 1]);
        assert_eq!(&data[5..], &[1, 1, 1, 1, 1, 0, 0]);
        let gap = weeks([20829, 20833, 20835, 20836, 20871, 21003]);
        assert_eq!(&gap[..5], &[20829, 2, 2, 0, 1]);
        assert_eq!(&gap[5..12], &[1, 1, 1, 1, 1, 0, 2]);
        assert_eq!(grid(&mut [0; 5]), None);
        assert_eq!(grid(&mut [10, 12, 0, 0, 0, 0]), None);
    }
}
