use crate::{llm::TermHint, storage::DictionaryEntry};
use pinyin::{Pinyin, ToPinyin};
use std::cmp::Reverse;
use std::collections::{BTreeMap, HashSet};

pub(crate) const PROMPT_WORD_LIMIT: usize = 40;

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

// A recording holds this immutable list and its precomputed public matching keys together.
#[derive(Default)]
pub struct PublicTerms {
    pub entries: Vec<DictionaryEntry>,
    keys: Vec<Keys>,
}

impl PublicTerms {
    pub fn new(entries: Vec<DictionaryEntry>) -> Self {
        let keys = entries.iter().map(|entry| keys(entry, true)).collect();
        Self { entries, keys }
    }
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

fn keys(entry: &DictionaryEntry, strict: bool) -> Keys {
    let mut literal = vec![literal_key(&entry.word)];
    let latin_pronunciation = entry.pronunciation.as_deref().and_then(|value| {
        value
            .chars()
            .all(|c| c.is_ascii_alphabetic() || c.is_whitespace())
            .then(|| literal_key(value))
            .filter(|key| !key.is_empty())
    });
    if let Some(value) = entry.pronunciation.as_deref() {
        // Strict matching also accepts an explicitly written Chinese alias.
        if strict || !value.chars().any(|c| c.to_pinyin().is_some()) {
            let key = literal_key(value);
            if !key.is_empty() {
                literal.push(key);
            }
        }
    }
    let pinyin: Vec<Vec<Pinyin>> = std::iter::once(entry.word.as_str())
        .chain(entry.pronunciation.as_deref())
        // Never infer a mixed name such as "AI助手" from just "助手".
        // An explicitly saved all-Chinese pronunciation is still a full alias.
        .filter(|value| {
            value
                .chars()
                .all(|c| c.is_whitespace() || c.to_pinyin().is_some())
        })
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

fn matches<'a>(
    text: &str,
    entries: &'a [DictionaryEntry],
    strict: bool,
    prepared: Option<&[Keys]>,
) -> Vec<Match<'a>> {
    let units = split_units(text);
    let mut matches = Vec::new();
    for (index, entry) in entries.iter().enumerate() {
        let computed;
        let keys = match prepared {
            Some(keys) => &keys[index],
            None => {
                computed = keys(entry, strict);
                &computed
            }
        };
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
                } else if all_hanzi && syllables.len() >= if strict { 3 } else { 2 } {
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
                    } else if !strict
                        && (same_plain || keys.latin_pronunciation.as_deref() == Some(&plain))
                    {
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
                // Stop extending this window once neither a literal nor a pronunciation key can match.
                let literal_prefix = keys
                    .literal
                    .iter()
                    .any(|key| key.len() > literal.len() && key.starts_with(&literal));
                let pronunciation_prefix = all_hanzi
                    && (keys.pinyin.iter().any(|key| {
                        key.len() > syllables.len()
                            && key.iter().zip(&syllables).all(|(a, b)| {
                                if strict {
                                    a.with_tone_num_end() == b.with_tone_num_end()
                                } else {
                                    a.plain() == b.plain()
                                }
                            })
                    }) || (!strict
                        && keys.latin_pronunciation.as_ref().is_some_and(|key| {
                            key.len() > plain.len() && key.starts_with(&plain)
                        })));
                if !literal_prefix && !pronunciation_prefix {
                    break;
                }
            }
        }
    }
    matches
}

fn choose_groups<'a>(
    text: &str,
    hits: Vec<Match<'a>>,
    blocked: &[(usize, usize)],
) -> Vec<((usize, usize), Vec<Match<'a>>)> {
    let mut groups = BTreeMap::<(usize, usize), Vec<Match<'a>>>::new();
    for hit in hits {
        if text[hit.start..hit.end] != hit.entry.word
            && blocked
                .iter()
                .all(|(a, b)| hit.end <= *a || hit.start >= *b)
        {
            groups.entry((hit.start, hit.end)).or_default().push(hit);
        }
    }
    let mut groups: Vec<_> = groups.into_iter().collect();
    groups.sort_by_key(|((start, end), _)| (Reverse(text[*start..*end].chars().count()), *start));
    let mut chosen: Vec<((usize, usize), Vec<Match<'a>>)> = Vec::new();
    for group in groups {
        let (start, end) = group.0;
        if chosen.iter().all(|((a, b), _)| end <= *a || start >= *b) {
            chosen.push(group);
        }
    }
    chosen.sort_by_key(|((start, _), _)| *start);
    chosen
}

pub fn find_term_hints(
    text: &str,
    personal: &[DictionaryEntry],
    public: &PublicTerms,
) -> Vec<TermHint> {
    let personal_hits = matches(text, personal, false, None);
    // Also protect personal words already written correctly from public aliases.
    let protected: Vec<_> = personal_hits
        .iter()
        .map(|hit| (hit.start, hit.end))
        .collect();
    let mut chosen = choose_groups(text, personal_hits, &[]);
    chosen.truncate(20);
    let remaining = 20 - chosen.len();
    chosen.extend(
        choose_groups(
            text,
            matches(text, &public.entries, true, Some(&public.keys)),
            &protected,
        )
        .into_iter()
        .take(remaining),
    );
    chosen.sort_by_key(|((start, _), _)| *start);
    chosen
        .into_iter()
        .map(|((start, end), mut hits)| {
            hits.sort_by_key(|hit| {
                (
                    hit.rank,
                    Reverse(hit.entry.usage_weight),
                    Reverse(hit.entry.id),
                )
            });
            let mut seen = HashSet::new();
            TermHint {
                source: text[start..end].to_string(),
                candidates: hits
                    .into_iter()
                    .filter(|hit| seen.insert(hit.entry.word.clone()))
                    .take(3)
                    .map(|hit| hit.entry.word.clone())
                    .collect(),
            }
        })
        .collect()
}

pub fn relevant_public_words(text: &str, public: &PublicTerms, limit: usize) -> Vec<String> {
    let mut hits = matches(text, &public.entries, true, Some(&public.keys));
    hits.sort_by_key(|hit| {
        (
            hit.start,
            hit.rank,
            Reverse(hit.entry.usage_weight),
            Reverse(hit.entry.id),
        )
    });
    let mut seen = HashSet::new();
    hits.into_iter()
        .filter(|hit| seen.insert(hit.entry.word.clone()))
        .take(limit.min(10))
        .map(|hit| hit.entry.word.clone())
        .collect()
}

pub(crate) fn contains_term(text: &str, word: &str) -> bool {
    if word.is_empty() {
        return false;
    }
    text.match_indices(word)
        .any(|(i, _)| term_boundaries_match(text, word, i))
}

pub(crate) fn term_boundaries_match(text: &str, word: &str, i: usize) -> bool {
    let ascii_word = |c: char| c.is_ascii_alphanumeric() || c == '_';
    !(word.starts_with(ascii_word) && text[..i].ends_with(ascii_word)
        || word.ends_with(ascii_word) && text[i + word.len()..].starts_with(ascii_word))
}

pub fn relevant_words(text: &str, entries: &[DictionaryEntry], limit: usize) -> Vec<String> {
    // A recognizer can transcribe its prompt verbatim. Only boost strong matches
    // from the current audio. Weaker homophones remain candidates for polishing.
    let mut hits = matches(text, entries, true, None);
    hits.sort_by_key(|hit| {
        (
            hit.rank,
            Reverse(hit.entry.usage_weight),
            Reverse(hit.entry.id),
        )
    });
    let mut seen = HashSet::new();
    hits.into_iter()
        .filter(|hit| seen.insert(hit.entry.id))
        .take(limit)
        .map(|hit| hit.entry.word.clone())
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: i64, word: &str, pronunciation: Option<&str>) -> DictionaryEntry {
        DictionaryEntry {
            usage_weight: 0,
            id,
            word: word.to_string(),
            pronunciation: pronunciation.map(str::to_string),
        }
    }

    #[test]
    fn matches_homophones_and_ignores_already_correct_words() {
        let entries = [entry(1, "向量检索", None)];
        assert_eq!(
            find_term_hints("用向量减索查找", &entries, &PublicTerms::default()),
            vec![TermHint {
                source: "向量减索".into(),
                candidates: vec!["向量检索".into()],
            }]
        );
        assert!(find_term_hints("用向量检索查找", &entries, &PublicTerms::default()).is_empty());
    }

    #[test]
    fn matches_tone_differences_but_not_single_syllables() {
        let entries = [entry(1, "量子", None), entry(2, "码", None)];
        let hints = find_term_hints("两子和马", &entries, &PublicTerms::default());
        assert_eq!(hints.len(), 1);
        assert_eq!(hints[0].source, "两子");
        assert_eq!(hints[0].candidates, ["量子"]);
    }

    #[test]
    fn matches_literal_aliases_case_and_whitespace() {
        let entries = [entry(1, "OpenTypeless", Some("open type less"))];
        let hints = find_term_hints("用 OPEN type less 写字", &entries, &PublicTerms::default());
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
        assert!(find_term_hints(
            "chair AIs AI2 open,typeless 减，索",
            &entries,
            &PublicTerms::default()
        )
        .is_empty());
        assert_eq!(
            find_term_hints("用 ai", &entries, &PublicTerms::default())[0].source,
            "ai"
        );
    }

    #[test]
    fn uses_latin_pinyin_and_chinese_pronunciation_fields() {
        let entries = [
            entry(1, "检索", Some("jian suo")),
            entry(2, "Gemma", Some("杰玛")),
        ];
        let hints = find_term_hints("减索接玛", &entries, &PublicTerms::default());
        assert_eq!(
            hints
                .iter()
                .map(|hint| hint.candidates[0].as_str())
                .collect::<Vec<_>>(),
            ["检索", "Gemma"]
        );
        let compact = [entry(1, "Search", Some("jiansuo"))];
        assert_eq!(
            find_term_hints("减索", &compact, &PublicTerms::default())[0].candidates,
            ["Search"]
        );
    }

    #[test]
    fn keeps_longest_overlap_then_earliest_equal_length() {
        let entries = [entry(1, "检索", None), entry(2, "向量检索", None)];
        let hints = find_term_hints("向量减索", &entries, &PublicTerms::default());
        assert_eq!(hints.len(), 1);
        assert_eq!(hints[0].source, "向量减索");
        let entries = [entry(1, "AB", Some("a b")), entry(2, "BC", Some("b c"))];
        assert_eq!(
            find_term_hints("a b c", &entries, &PublicTerms::default())[0].source,
            "a b"
        );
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
        let hints = find_term_hints(&["杰果"; 21].join("，"), &entries, &PublicTerms::default());
        assert_eq!(hints.len(), 20);
        assert_eq!(hints[0].candidates, ["杰 果", "结裹", "洁裹"]);
    }

    #[test]
    fn recognition_never_fills_unused_slots_with_recent_or_frequent_terms() {
        let entries = [
            entry(1, "向量检索", None),
            entry(2, "Rust", None),
            DictionaryEntry {
                usage_weight: 50,
                ..entry(3, "Gemma", Some("杰玛"))
            },
        ];
        assert_eq!(relevant_words("向量检索", &entries, 2), ["向量检索"]);
        assert!(relevant_words("", &entries, 2).is_empty());
        assert!(relevant_words("明天去开会", &entries, 2).is_empty());
        assert_eq!(relevant_words("杰玛和 Rust", &entries, 1), ["Gemma"]);
    }

    #[test]
    fn recognition_does_not_boost_a_partial_name_or_weak_homophone() {
        let entries = [
            entry(1, "AI助手", None),
            entry(2, "量子", None),
            entry(3, "向量检索", None),
        ];
        assert!(relevant_words("助手和两子", &entries, 10).is_empty());
        assert_eq!(relevant_words("向量减索", &entries, 10), ["向量检索"]);
    }

    #[test]
    fn personal_mixed_names_need_the_complete_name_or_a_saved_pronunciation() {
        let entries = [
            entry(1, "AI助手", Some("爱爱助手")),
            entry(2, "工程组2", None),
        ];
        let public = PublicTerms::default();
        assert!(find_term_hints("请叫助手过来，联系工程组", &entries, &public).is_empty());
        assert_eq!(
            find_term_hints("请打开爱爱助手", &entries, &public)[0].candidates,
            ["AI助手"]
        );
        assert_eq!(
            find_term_hints("打开 ai 助手", &entries, &public)[0].candidates,
            ["AI助手"]
        );
    }
    #[test]
    fn public_matches_require_three_identical_tones_but_allow_exact_aliases() {
        let public = [
            entry(-1, "量子", None),
            entry(-2, "向量检索", None),
            entry(-3, "Gemma", Some("杰玛")),
            entry(-4, "VS Code", Some("VS-Code")),
            entry(-5, "Cox比例风险模型", None),
        ];
        assert!(
            find_term_hints("两子和向两减索", &[], &PublicTerms::new(public.to_vec())).is_empty()
        );
        assert_eq!(
            find_term_hints("向量减索", &[], &PublicTerms::new(public.to_vec()))[0].candidates,
            ["向量检索"]
        );
        assert_eq!(
            find_term_hints("杰玛", &[], &PublicTerms::new(public.to_vec()))[0].candidates,
            ["Gemma"]
        );
        assert_eq!(
            find_term_hints("VS-Code", &[], &PublicTerms::new(public.to_vec()))[0].candidates,
            ["VS Code"]
        );
        assert!(
            find_term_hints("比例风险模型", &[], &PublicTerms::new(public.to_vec())).is_empty()
        );
        let personal = [entry(1, "GPT-4o", Some("GPT 4o"))];
        assert_eq!(
            find_term_hints("GPT 4o", &personal, &PublicTerms::default())[0].candidates,
            ["GPT-4o"]
        );
        assert!(find_term_hints(
            "减索",
            &[],
            &PublicTerms::new(vec![entry(-1, "Search", Some("jiansuo"))])
        )
        .is_empty());
    }

    #[test]
    fn public_spans_cannot_override_personal_spans_or_correct_personal_words() {
        let personal = [
            entry(1, "我的检索", Some("向量减索")),
            entry(2, "杰玛", None),
        ];
        let public = [
            entry(-1, "向量检索", None),
            entry(-2, "Gemma", Some("杰玛")),
        ];
        let hints = find_term_hints(
            "向量减索和杰玛",
            &personal,
            &PublicTerms::new(public.to_vec()),
        );
        assert_eq!(hints.len(), 1);
        assert_eq!(hints[0].candidates, ["我的检索"]);
    }

    #[test]
    fn span_budget_keeps_personal_first_and_deduplicates_public_candidates() {
        let personal = [entry(1, "私人词", Some("personal alias"))];
        let public = [
            entry(-1, "Gemma", Some("杰玛")),
            entry(-2, "Gemma", Some("杰玛")),
        ];
        let text = format!("杰玛，{}", ["personal alias"; 20].join("，"));
        let hints = find_term_hints(&text, &personal, &PublicTerms::new(public.to_vec()));
        assert_eq!(hints.len(), 20);
        assert!(hints.iter().all(|hint| hint.candidates == ["私人词"]));
        assert_eq!(
            find_term_hints("杰玛", &[], &PublicTerms::new(public.to_vec()))[0].candidates,
            ["Gemma"]
        );
    }

    #[test]
    fn public_recognition_words_only_include_unique_matches() {
        let public = [
            entry(-1, "Gemma", None),
            entry(-2, "Gemma", Some("杰玛")),
            entry(-3, "PyTorch", None),
        ];
        assert_eq!(
            relevant_public_words("Gemma 和杰玛", &PublicTerms::new(public.to_vec()), 10),
            ["Gemma"]
        );
        assert!(
            relevant_public_words("普通句子", &PublicTerms::new(public.to_vec()), 10).is_empty()
        );
    }
}
