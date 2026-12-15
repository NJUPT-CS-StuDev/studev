//! Teaching days are dates in the campus calendar. Hosts convert dates to
//! integral days, with 1970-01-01 as day zero. No clock or time zone is read here.
use crate::rooms::Bell;

const NO_END: i32 = i32::MAX;
#[derive(Default)]
pub struct Term {
    weeks: std::collections::BTreeMap<i32, (i32, i32)>,
    holidays: std::collections::BTreeSet<i32>,
}
impl Term {
    pub fn week(&mut self, number: i32, first: i32, last: i32) -> Option<()> {
        if number <= 0
            || !(0..7).contains(&last.checked_sub(first)?)
            || self.weeks.insert(number, (first, last)).is_some()
        {
            return None;
        }
        Some(())
    }
    pub fn holiday(&mut self, day: i32) {
        self.holidays.insert(day);
    }
    pub fn date(&self, week: i32, weekday: i32) -> Option<i32> {
        let &(first, last) = self.weeks.get(&week)?;
        if !(1..=7).contains(&weekday) {
            return None;
        }
        let date = first.checked_add(weekday - 1)?;
        (date <= last).then_some(date)
    }
    pub fn covers(&self, day: i32) -> bool {
        self.weeks
            .values()
            .any(|&(start, end)| start <= day && day <= end)
    }
    pub fn teaching_day(&self, day: i32) -> Option<(i32, i32)> {
        if self.holidays.contains(&day) {
            return None;
        }
        self.weeks.iter().find_map(|(&week, &(from, to))| {
            if from <= day && day <= to {
                Some((week, day - from + 1))
            } else {
                None
            }
        })
    }
}

fn take<'a>(data: &'a mut [i32], width: usize) -> Option<(&'a mut [i32], &'a mut [i32])> {
    let (size, rest) = data.split_first_mut()?;
    rest.split_at_mut_checked(usize::try_from(*size).ok()?.checked_mul(width)?)
}

/// Dense lookup of the published weeks, including weeks shortened by the end of term.
/// [epoch of first day, week count, (week, start, end)*, ...week numbers]
pub fn calendar(data: &mut [i32]) -> Option<()> {
    let (&mut first, rest) = data.split_first_mut()?;
    let (weeks, days) = take(rest, 3)?;
    days.fill(0);
    for w in weeks.chunks_exact(3) {
        let from = usize::try_from(w[1].checked_sub(first)?).ok()?;
        let to = usize::try_from(w[2].checked_sub(first)?).ok()?;
        if w[0] <= 0 || from > to || to - from > 6 {
            return None;
        }
        let range = days.get_mut(from..=to)?;
        if range.iter().any(|&week| week != 0) {
            return None;
        }
        range.fill(w[0]);
    }
    Some(())
}

/// Weeks, holidays and periods are counted tables. Every subsequent row is one
/// meeting pattern: weekday, first and last period, optional last day/period,
/// and a counted list of week numbers. Replace each week with the date of that
/// sitting, or NO_END if unlisted. The next word reports whether it occurs
/// (1), falls on a holiday (2), lies after the chosen end (3), or both (4).
pub fn lessons(data: &mut [i32]) -> Option<()> {
    let (weeks, rest) = take(data, 3)?;
    let (holidays, rest) = take(rest, 1)?;
    let (periods, mut rows) = take(rest, 3)?;
    let mut term = Term::default();
    for w in weeks.chunks_exact(3) {
        term.week(w[0], w[1], w[2])?;
    }
    for &day in holidays.iter() {
        term.holiday(day);
    }
    let mut bell = Bell::default();
    for p in periods.chunks_exact(3) {
        bell.insert(p[0], p[1], p[2])?;
    }
    while !rows.is_empty() {
        let (header, rest) = rows.split_at_mut_checked(5)?;
        let (days, rest) = take(rest, 2)?;
        rows = rest;
        let (weekday, first, last, bound, through) =
            (header[0], header[1], header[2], header[3], header[4]);
        let slot = bell.interval(first, last);
        header[1] = slot.map_or(-1, |v| v.0);
        header[2] = slot.map_or(-1, |v| v.1);
        for pair in days.chunks_exact_mut(2) {
            let Some(date) = term.date(pair[0], weekday) else {
                pair[0] = NO_END;
                pair[1] = 0;
                continue;
            };
            let late = (date, last) > (bound, through);
            pair[0] = date;
            pair[1] = 1 + i32::from(term.holidays.contains(&date)) + i32::from(late) * 2;
        }
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inclusive_end_only_limits_a_later_sitting() {
        let mut input = [
            2, 1, 0, 6, 2, 7, 13, 1, 8, 2, 1, 480, 525, 2, 530, 575, 2, 1, 1, 1, 1, 2, 1, 0, 2, 0,
            2, 2, 2, 1, 1, 1, 1, 0, 2, 2, 2, NO_END, 0, 1, 1, 0,
        ];
        lessons(&mut input).unwrap();
        assert_eq!(&input[16..26], &[2, 480, 525, 1, 1, 2, 1, 1, 8, 4]);
        assert_eq!(&input[32..34], &[1, 3]);
        assert_eq!(&input[40..], &[1, 1]);
    }
    #[test]
    fn missing_days_are_outside_the_calendar() {
        let mut data = [0, 2, 1, 0, 1, 3, 3, 5, 0, 0, 0, 0, 0, 0];
        calendar(&mut data).unwrap();
        assert_eq!(&data[8..], &[1, 1, 0, 3, 3, 3]);
    }
}
