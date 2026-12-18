//! Rank names on the map, including queries like 仙林校区 教学楼.
//! A campus qualifier limits the search to that namespace, even when no
//! map for the requested campus is installed.
fn plain(input: &str) -> String {
    let mut chars = input
        .chars()
        .filter(|c| !" \t\n\r　()（）·-—_".contains(*c))
        .peekable();
    let mut word = String::new();
    while let Some(c) = chars.next() {
        let digit = "一二三四五六七八九".chars().position(|v| v == c);
        if let Some(i) =
            digit.filter(|_| matches!(chars.peek(), None | Some('楼' | '号' | '栋' | '幢')))
        {
            word.push((b'1' + i as u8) as char);
        } else {
            word.extend(c.to_lowercase())
        }
    }
    if word
        .strip_prefix('教')
        .and_then(|s| s.strip_suffix('楼'))
        .is_some_and(|s| s.len() == 1 && matches!(s.as_bytes()[0], b'1'..=b'9'))
    {
        word.pop();
    }
    word
}

pub struct Query {
    campus: Option<(String, String)>,
    said: String,
}

impl Query {
    pub fn new(text: &str) -> Self {
        let (campus, name) = match text.split_once("校区") {
            Some((campus, name)) => (Some((campus.trim().to_owned(), plain(text))), name),
            None => (None, text),
        };
        Self {
            campus,
            said: plain(name),
        }
    }

    pub fn score<'a>(
        &self,
        id: &str,
        kind: &str,
        tier: i32,
        category: &str,
        mut names: impl Iterator<Item = &'a str>,
    ) -> i32 {
        let (campus, tail) = id.split_once('/').unwrap_or((id, id));
        let said = self.said.as_str();
        let bonus = if id.starts_with("周边/") { 0 } else { 5 } + 4 - tier;
        if let Some((wanted, full)) = &self.campus {
            if wanted != campus {
                // “校区” can be part of an actual name, e.g. 南京财经大学仙林校区.
                // Keep exact aliases without letting the tail match another campus.
                return if plain(tail) == *full || names.any(|name| plain(name) == *full) {
                    100 + bonus
                } else {
                    0
                };
            }
            if kind == "campus" && said.is_empty() {
                return 100 + bonus;
            }
        }
        if said.is_empty() || !matches!(kind, "building" | "place" | "room") {
            return 0;
        }
        let tail = plain(tail);
        let room = kind == "room";
        let mut best = if tail == said {
            95
        } else if category == said {
            55
        } else {
            0
        };
        let n = said.encode_utf16().count();
        for name in names.map(plain).chain((!room).then_some(tail)) {
            if name.is_empty() {
                continue;
            }
            let len = name.encode_utf16().count();
            let penalty = len.abs_diff(n).min(20) as i32;
            let score = if name == said {
                100
            } else if room {
                0
            } else if name.starts_with(said) {
                80 - penalty
            } else if said.starts_with(&name) && len >= 2 {
                70 - penalty
            } else if n >= 2 && name.contains(said) {
                60 - penalty
            } else {
                0
            };
            best = best.max(score)
        }
        if best == 0 {
            0
        } else {
            best + bonus
        }
    }
}

/// [query length, query, (record length, tier, id\0kind\0category\0names...)*]
/// All strings contain UTF-16 units. Write one score per record into its header.
pub fn scores(words: &mut [i32]) -> Option<()> {
    fn text(units: &[i32]) -> Option<String> {
        char::decode_utf16(units.iter().map(|u| *u as u16))
            .collect::<Result<String, _>>()
            .ok()
    }
    let (len, tail) = words.split_first_mut()?;
    let (name, mut tail) = tail.split_at_mut_checked(*len as usize)?;
    let query = Query::new(&text(name)?);
    while !tail.is_empty() {
        let (header, data) = tail.split_at_mut_checked(2)?;
        let (record, rest) = data.split_at_mut_checked(header[0] as usize)?;
        let fields = text(record)?;
        let mut fields = fields.split('\0');
        header[0] = query.score(
            fields.next()?,
            fields.next()?,
            header[1],
            fields.next()?,
            fields,
        );
        tail = rest;
    }
    Some(())
}
