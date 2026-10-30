use crate::{llm::TermHint, storage::DictionaryEntry};
use pinyin::{Pinyin, ToPinyin};
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashSet};

struct Unit {
    start: usize,
    end: usize,
    pinyin: Option<Pinyin>,
}

struct Keys {
    literal: Vec<String>,
    pinyin: Vec<Vec<Pinyin>>,
    latin_pronunciation: Option<String>,
    max_units: usize,
}

struct Match<'a> {
    start: usize,
    end: usize,
    rank: u8,
    entry: &'a DictionaryEntry,
}

fn literal_key(text: &str) -> String {
    text.chars()
        .filter(|c| !c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect()
}

fn keys(entry: &DictionaryEntry) -> Keys {
    let mut literal = vec![literal_key(&entry.word)];
    let latin_pronunciation = entry.pronunciation.as_deref().and_then(|value| {
        value
            .chars()
            .all(|c| c.is_ascii_alphabetic() || c.is_whitespace())
            .then(|| literal_key(value))
            .filter(|key| !key.is_empty())
    });
    if let Some(key) = &latin_pronunciation {
        literal.push(key.clone());
    }
    let pinyin: Vec<Vec<Pinyin>> = std::iter::once(entry.word.as_str())
        .chain(entry.pronunciation.as_deref())
        .map(|value| value.chars().filter_map(|c| c.to_pinyin()).collect())
        .filter(|key: &Vec<Pinyin>| key.len() >= 2)
        .collect();
    let max_units = literal
        .iter()
        .map(|key| key.chars().count())
        .chain(pinyin.iter().map(Vec::len))
        .max()
        .unwrap_or(0);
    Keys {
        literal,
        pinyin,
        latin_pronunciation,
        max_units,
    }
}

fn split_units(text: &str) -> Vec<Unit> {
    let mut chars = text.char_indices().peekable();
    let mut units = Vec::new();
    while let Some((start, c)) = chars.next() {
        if let Some(pinyin) = c.to_pinyin() {
            units.push(Unit {
                start,
                end: start + c.len_utf8(),
                pinyin: Some(pinyin),
            });
        } else if c.is_ascii_alphanumeric() {
            let mut end = start + 1;
            while let Some(&(offset, next)) = chars.peek() {
                if !next.is_ascii_alphanumeric() {
                    break;
                }
                end = offset + 1;
                chars.next();
            }
            units.push(Unit {
                start,
                end,
                pinyin: None,
            });
        }
    }
    units
}

fn matches<'a>(text: &str, entries: &'a [DictionaryEntry]) -> Vec<Match<'a>> {
    let units = split_units(text);
    let mut matches = Vec::new();
    for entry in entries {
        let keys = keys(entry);
        for start in 0..units.len() {
            let mut literal = String::new();
            let mut syllables = Vec::new();
            let mut plain = String::new();
            let mut all_hanzi = true;
            for end in start..(start + keys.max_units).min(units.len()) {
                let unit = &units[end];
                let previous_end = if end == start {
                    unit.start
                } else {
                    units[end - 1].end
                };
                if !text[previous_end..unit.start]
                    .chars()
                    .all(char::is_whitespace)
                {
                    all_hanzi = false;
                }
                literal.push_str(&literal_key(&text[previous_end..unit.end]));
                if let Some(pinyin) = unit.pinyin {
                    syllables.push(pinyin);
                    plain.push_str(pinyin.plain());
                } else {
                    all_hanzi = false;
                }
                let rank = if keys.literal.contains(&literal) {
                    Some(0)
                } else if all_hanzi && syllables.len() >= 2 {
                    let same_tone = keys.pinyin.iter().any(|key| {
                        key.len() == syllables.len()
                            && key
                                .iter()
                                .zip(&syllables)
                                .all(|(a, b)| a.with_tone_num_end() == b.with_tone_num_end())
                    });
                    let same_plain = keys.pinyin.iter().any(|key| {
                        key.len() == syllables.len()
                            && key
                                .iter()
                                .zip(&syllables)
                                .all(|(a, b)| a.plain() == b.plain())
                    });
                    if same_tone {
                        Some(1)
                    } else if same_plain || keys.latin_pronunciation.as_deref() == Some(&plain) {
                        Some(2)
                    } else {
                        None
                    }
                } else {
                    None
                };
                if let Some(rank) = rank {
                    matches.push(Match {
                        start: units[start].start,
                        end: unit.end,
                        rank,
                        entry,
                    });
                }
            }
        }
    }
    matches
}

pub fn find_term_hints(text: &str, entries: &[DictionaryEntry]) -> Vec<TermHint> {
    let mut groups = BTreeMap::<(usize, usize), Vec<Match<'_>>>::new();
    for hit in matches(text, entries) {
        if text[hit.start..hit.end] != hit.entry.word {
            groups.entry((hit.start, hit.end)).or_default().push(hit);
        }
    }
    let mut groups: Vec<_> = groups.into_iter().collect();
    groups.sort_by_key(|((start, end), _)| (Reverse(text[*start..*end].chars().count()), *start));
    let mut chosen: Vec<((usize, usize), Vec<Match<'_>>)> = Vec::new();
    for group in groups {
        let (start, end) = group.0;
        if chosen.iter().all(|((a, b), _)| end <= *a || start >= *b) {
            chosen.push(group);
        }
    }
    chosen.sort_by_key(|((start, _), _)| *start);
    chosen
        .into_iter()
        .take(20)
        .map(|((start, end), mut hits)| {
            hits.sort_by_key(|hit| (hit.rank, Reverse(hit.entry.id)));
            TermHint {
                source: text[start..end].to_string(),
                candidates: hits
                    .into_iter()
                    .take(3)
                    .map(|hit| hit.entry.word.clone())
                    .collect(),
            }
        })
        .collect()
}

pub fn relevant_words(text: &str, entries: &[DictionaryEntry], limit: usize) -> Vec<String> {
    let matched: HashSet<_> = matches(text, entries)
        .into_iter()
        .map(|hit| hit.entry.id)
        .collect();
    let mut entries: Vec<_> = entries.iter().collect();
    entries.sort_by_key(|entry| (!matched.contains(&entry.id), Reverse(entry.id)));
    entries
        .into_iter()
        .take(limit)
        .map(|entry| entry.word.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: i64, word: &str, pronunciation: Option<&str>) -> DictionaryEntry {
        DictionaryEntry {
            id,
            word: word.to_string(),
            pronunciation: pronunciation.map(str::to_string),
        }
    }

    #[test]
    fn matches_homophones_and_ignores_already_correct_words() {
        let entries = [entry(1, "向量检索", None)];
        assert_eq!(
            find_term_hints("用向量减索查找", &entries),
            vec![TermHint {
                source: "向量减索".into(),
                candidates: vec!["向量检索".into()],
            }]
        );
        assert!(find_term_hints("用向量检索查找", &entries).is_empty());
    }

    #[test]
    fn matches_tone_differences_but_not_single_syllables() {
        let entries = [entry(1, "量子", None), entry(2, "码", None)];
        let hints = find_term_hints("两子和马", &entries);
        assert_eq!(hints.len(), 1);
        assert_eq!(hints[0].source, "两子");
        assert_eq!(hints[0].candidates, ["量子"]);
    }

    #[test]
    fn matches_literal_aliases_case_and_whitespace() {
        let entries = [entry(1, "OpenTypeless", Some("open type less"))];
        let hints = find_term_hints("用 OPEN type less 写字", &entries);
        assert_eq!(hints[0].source, "OPEN type less");
        assert_eq!(hints[0].candidates, ["OpenTypeless"]);
    }

    #[test]
    fn respects_word_and_punctuation_boundaries() {
        let entries = [
            entry(1, "AI", None),
            entry(2, "OpenTypeless", None),
            entry(3, "检索", None),
        ];
        assert!(find_term_hints("chair AIs AI2 open,typeless 减，索", &entries).is_empty());
        assert_eq!(find_term_hints("用 ai", &entries)[0].source, "ai");
    }

    #[test]
    fn uses_latin_pinyin_and_chinese_pronunciation_fields() {
        let entries = [
            entry(1, "检索", Some("jian suo")),
            entry(2, "Gemma", Some("杰玛")),
        ];
        let hints = find_term_hints("减索接玛", &entries);
        assert_eq!(
            hints
                .iter()
                .map(|hint| hint.candidates[0].as_str())
                .collect::<Vec<_>>(),
            ["检索", "Gemma"]
        );
        let compact = [entry(1, "Search", Some("jiansuo"))];
        assert_eq!(find_term_hints("减索", &compact)[0].candidates, ["Search"]);
    }

    #[test]
    fn keeps_longest_overlap_then_earliest_equal_length() {
        let entries = [entry(1, "检索", None), entry(2, "向量检索", None)];
        let hints = find_term_hints("向量减索", &entries);
        assert_eq!(hints.len(), 1);
        assert_eq!(hints[0].source, "向量减索");
        let entries = [entry(1, "AB", Some("a b")), entry(2, "BC", Some("b c"))];
        assert_eq!(find_term_hints("a b c", &entries)[0].source, "a b");
    }

    #[test]
    fn ranks_by_evidence_then_id_and_limits_candidates_and_spans() {
        let entries = [
            entry(10, "解果", None),
            entry(2, "杰裹", None),
            entry(3, "洁裹", None),
            entry(4, "结裹", None),
            entry(1, "杰 果", None),
        ];
        let hints = find_term_hints(&["杰果"; 21].join("，"), &entries);
        assert_eq!(hints.len(), 20);
        assert_eq!(hints[0].candidates, ["杰 果", "结裹", "洁裹"]);
    }

    #[test]
    fn relevant_words_include_correct_terms_before_recent_fillers() {
        let entries = [
            entry(1, "向量检索", None),
            entry(2, "Rust", None),
            entry(3, "Gemma", None),
        ];
        assert_eq!(
            relevant_words("向量检索", &entries, 2),
            ["向量检索", "Gemma"]
        );
        assert_eq!(relevant_words("", &entries, 2), ["Gemma", "Rust"]);
    }
}
