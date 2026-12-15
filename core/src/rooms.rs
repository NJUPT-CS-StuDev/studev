//! One day's public occupancy, independent of personal participation.
//! A class covering two periods still occupies the break between them.
pub const UNKNOWN: i32 = -2;
pub const FROM_OCCUPANTS: i32 = -1;
pub const TIERS: [&str; 5] = ["other", "long", "mid", "short", "busy"];

/// A written location is neither a timetable link nor a map link.
/// The teaching office also identifies rooms that have no space binding yet.
pub fn address(id: &str) -> i32 {
    for (separator, code) in [('/', 2), (':', 1)] {
        if id
            .split_once(separator)
            .is_some_and(|(a, b)| !a.is_empty() && !b.is_empty())
        {
            return code;
        }
    }
    0
}

pub fn classroom(listed: bool, kind: &str) -> bool {
    listed && (kind.contains("多媒体") || kind.contains("翻转课堂"))
}

/// [listed, id length, id UTF-16 units, kind labels separated by NUL]
/// -> [link kind, classroom]. Each host string already uses UTF-16.
pub fn describe(words: &mut [i32]) -> Option<()> {
    let [listed, length, tail @ ..] = words else {
        return None;
    };
    let (id, kinds) = tail.split_at_checked(usize::try_from(*length).ok()?)?;
    let text = |units: &[i32]| -> Option<String> {
        char::decode_utf16(units.iter().map(|u| *u as u16))
            .collect::<Result<String, _>>()
            .ok()
    };
    let link = address(&text(id)?);
    let eligible = classroom(*listed == 1, &text(kinds)?);
    *listed = link;
    *length = eligible as i32;
    Some(())
}

#[derive(Default)]
pub struct Bell {
    spans: [(i32, i32); 31],
    end: i32,
}

impl Bell {
    pub fn insert(&mut self, number: i32, start: i32, end: i32) -> Option<()> {
        if !(1..=30).contains(&number) || !(0..end).contains(&start) || end > 1440 {
            return None;
        }
        self.spans[number as usize] = (start, end);
        self.end = self.end.max(end);
        Some(())
    }
    pub fn interval(&self, first: i32, last: i32) -> Option<(i32, i32)> {
        let (start, stop) = *self.spans.get(first as usize)?;
        let end = self.spans.get(last as usize)?.1;
        (first <= last && stop > 0 && end > start).then_some((start, end))
    }

    /// Occupants are ordered by first period. Replace period numbers with minutes
    /// while marking occupancy. An explicit free list is authoritative.
    pub fn state(&self, minute: i32, listed: i32, occupants: &mut [i32]) -> Option<[i32; 4]> {
        if listed == UNKNOWN {
            return Some([0, minute, 0, -1]);
        }
        if self.end == 0 || !occupants.len().is_multiple_of(2) {
            return None;
        }
        let mut free = listed;
        let mut current = -1;
        let mut busy_until = 0;
        for (index, span) in occupants.chunks_exact_mut(2).enumerate() {
            let (first, last) = (span[0], span[1]);
            let (start, end) = self.interval(first, last)?;
            if listed == FROM_OCCUPANTS {
                for period in first..=last {
                    free &= !(1 << period);
                }
            }
            if start <= minute && minute < end {
                if current < 0 {
                    current = index as i32;
                }
                busy_until = busy_until.max(end);
            }
            span.copy_from_slice(&[start, end]);
        }
        let mut next = self.end;
        for (index, &(start, end)) in self.spans.iter().enumerate() {
            if end == 0 || free & (1 << index) != 0 {
                continue;
            }
            if start <= minute && minute < end
                || busy_until > 0 && start >= busy_until && start - busy_until <= 25
            {
                busy_until = busy_until.max(end);
            } else if start >= minute {
                next = next.min(start);
            }
        }
        if busy_until > 0 {
            return Some([4, busy_until, 0, current]);
        }
        let duration = (next - minute).max(0);
        let tier = match duration {
            180.. => 1,
            60.. => 2,
            _ => 3,
        };
        Some([tier, next, duration, -1])
    }
}

/// Evaluate the requested rooms for one day and minute in one crossing.
/// [minute, number of periods, (period, start, end)*, room*]
/// Each room holds [free bits, count, four result words, (first, last)*].
/// The result is [tier, until, duration, occupant index] and the pairs become times.
pub fn batch(words: &mut [i32]) -> Option<()> {
    let [minute, count, tail @ ..] = words else {
        return None;
    };
    let (periods, mut rooms) =
        tail.split_at_mut_checked(usize::try_from(*count).ok()?.checked_mul(3)?)?;
    let mut bell = Bell::default();
    for p in periods.chunks_exact(3) {
        bell.insert(p[0], p[1], p[2])?;
    }
    while !rooms.is_empty() {
        let (header, rest) = rooms.split_at_mut_checked(6)?;
        let (uses, rest) =
            rest.split_at_mut_checked(usize::try_from(header[1]).ok()?.checked_mul(2)?)?;
        let state = bell.state(*minute, header[0], uses)?;
        header[2..].copy_from_slice(&state);
        rooms = rest;
    }
    Some(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn known_room_and_geographic_binding_are_independent() {
        for (id, link) in [
            ("仙林/教4-312", 2),
            ("三牌楼:图408", 1),
            ("另行通知", 0),
            ("教4/", 0),
            ("/", 0),
        ] {
            let mut words = vec![1, id.encode_utf16().count() as i32];
            words.extend(
                id.encode_utf16()
                    .chain("其他\0非多媒体".encode_utf16())
                    .map(i32::from),
            );
            describe(&mut words).unwrap();
            assert_eq!(&words[..2], &[link, 1]);
        }
        assert!(!classroom(false, "多媒体"));
        assert!(!classroom(true, "实验室"));
    }
    #[test]
    fn occupancy_and_coverage() {
        let mut bell = Bell::default();
        bell.insert(1, 480, 525).unwrap();
        bell.insert(2, 530, 575).unwrap();
        bell.insert(3, 590, 635).unwrap();
        assert_eq!(bell.state(530, UNKNOWN, &mut []), Some([0, 530, 0, -1]));
        assert_eq!(
            bell.state(530, FROM_OCCUPANTS, &mut []),
            Some([2, 635, 105, -1])
        );
        assert_eq!(
            bell.state(527, FROM_OCCUPANTS, &mut [1, 2]),
            Some([4, 575, 0, 0])
        );
        assert_eq!(
            bell.state(525, FROM_OCCUPANTS, &mut [1, 1, 2, 2]),
            Some([3, 530, 5, -1])
        );
        assert_eq!(bell.state(530, 0, &mut []), Some([4, 635, 0, -1]));
        assert_eq!(bell.state(530, 1 << 2, &mut []), Some([2, 590, 60, -1]));
        assert_eq!(bell.state(635, 0, &mut []), Some([3, 635, 0, -1]));
        assert_eq!(
            bell.state(540, FROM_OCCUPANTS, &mut [1, 2, 2, 3]),
            Some([4, 635, 0, 0])
        );
        assert!(batch(&mut [0, -1]).is_none());
        assert!(batch(&mut [530, 1, 1, 480, 525, 0, 2]).is_none());
    }
}
