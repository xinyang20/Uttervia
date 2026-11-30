//! Parse explicit Chinese integers and compare equivalent number spellings.
use regex::{Captures, Regex};
use std::{borrow::Cow, sync::LazyLock};

fn digit(c: char) -> Option<char> {
    match c {
        '零' | '〇' => Some('0'),
        '两' | '兩' => Some('2'),
        _ => "一二三四五六七八九"
            .chars()
            .position(|d| d == c)
            .and_then(|n| char::from_digit(n as u32 + 1, 10)),
    }
}

pub(crate) fn integer(s: &str) -> Option<String> {
    if s.is_empty() {
        return None;
    }
    if let Some(digits) = s.chars().map(digit).collect::<Option<String>>() {
        return Some(digits); // Years and identifiers can contain leading zeroes.
    }
    // Parse groups separated by 亿 and 万, in descending order.
    for unit in ['亿', '万'] {
        if let Some((left, right)) = s.split_once(unit) {
            if right.contains(unit)
                || left.is_empty()
                || (right.chars().count() == 1 && right != "零")
            {
                return None; // Colloquial 一万二 has no explicit place for 二.
            }
            let scale = if unit == '亿' { 100_000_000 } else { 10_000 };
            let high: u64 = integer(left)?.parse().ok()?;
            let low: u64 = if right.is_empty() {
                0
            } else {
                integer(right)?.parse().ok()?
            };
            if low >= scale {
                return None;
            }
            return high
                .checked_mul(scale)?
                .checked_add(low)
                .map(|n| n.to_string());
        }
    }
    let mut sum = 0;
    let mut pending = None;
    let mut last_unit = 10000;
    let mut zero = false;
    for c in s.chars() {
        if let Some(d) = digit(c) {
            if pending.is_some() {
                return None;
            }
            if d == '0' {
                zero = true;
            } else {
                pending = d.to_digit(10);
            }
        } else {
            let unit = match c {
                '十' => 10,
                '百' => 100,
                '千' => 1000,
                _ => return None,
            };
            if unit >= last_unit {
                return None;
            }
            let n = pending.take().or((sum == 0 && unit == 10).then_some(1))?;
            sum += n * unit;
            last_unit = unit;
            zero = false;
        }
    }
    if pending.is_some() && last_unit > 10 && !zero {
        return None;
    }
    Some((sum + pending.unwrap_or(0)).to_string())
}

pub(super) fn comparable(text: &str) -> Cow<'_, str> {
    static NUMBER: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
        r"(?P<sign>负|負|正)?(?P<int>[零〇一二两兩三四五六七八九十百千万亿]+)(?:点(?P<frac>[零〇一二三四五六七八九]+))?"
    ).unwrap()
    });
    let convert = |m: &Captures| {
        let Some(mut number) = integer(&m["int"]) else {
            return m[0].to_owned();
        };
        if let Some(frac) = m.name("frac") {
            number.push('.');
            number.extend(frac.as_str().chars().filter_map(digit));
        }
        match m.name("sign").map(|s| s.as_str()) {
            Some("负" | "負") => number.insert(0, '-'),
            Some("正") => number.insert(0, '+'),
            _ => {}
        }
        number
    };
    match NUMBER.replace_all(text, convert) {
        Cow::Borrowed(s) => expand_scales(s),
        Cow::Owned(s) => Cow::Owned(expand_scales(&s).into_owned()),
    }
}

pub(super) fn expand_scales(text: &str) -> Cow<'_, str> {
    // Expand Arabic 万 / 亿 too, so both 50000 and 5万 compare with 五万.
    static SCALED: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.([0-9]+))?([万亿])").unwrap()
    });
    SCALED.replace_all(text, |m: &Captures| {
        let places: usize = if &m[3] == "万" { 4 } else { 8 };
        let fraction = m.get(2).map_or("", |f| f.as_str());
        let mut result = m[1].replace(',', "");
        if fraction.len() <= places {
            result.push_str(fraction);
            result.push_str(&"0".repeat(places - fraction.len()));
        } else {
            result.push_str(&fraction[..places]);
            result.push('.');
            result.push_str(&fraction[places..]);
        }
        let result = result.trim_start_matches('0');
        if result.is_empty() || result.starts_with('.') {
            format!("0{result}")
        } else {
            result.to_owned()
        }
    })
}
