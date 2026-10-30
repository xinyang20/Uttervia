/// Remove only stray leading punctuation. Opening quotes, brackets, signs and tags
/// carry meaning and are deliberately preserved. A leading decimal point is valid.
pub fn clean_start(text: &str) -> &str {
    let mut text = text.trim_start();
    loop {
        let Some(first) = text.chars().next() else {
            return text;
        };
        if first == '.' && text[1..].starts_with(|c: char| c.is_ascii_digit()) {
            return text;
        }
        if !matches!(
            first,
            ',' | '.'
                | ';'
                | ':'
                | '?'
                | '!'
                | '，'
                | '。'
                | '、'
                | '；'
                | '：'
                | '？'
                | '！'
                | '…'
        ) {
            return text;
        }
        text = text[first.len_utf8()..].trim_start();
    }
}

/// Apply explicit rules sequentially, longest pattern first. ASCII case folding
/// preserves byte offsets so the original spelling outside matches stays intact.
pub fn apply_correction_rules(text: &str, rules: &[crate::llm::CorrectionRule]) -> String {
    let mut rules: Vec<_> = rules.iter().filter(|rule| rule.enabled).collect();
    rules.sort_by_key(|rule| std::cmp::Reverse(rule.pattern.chars().count()));
    rules.into_iter().fold(text.to_string(), |text, rule| {
        let folded = text.to_ascii_lowercase();
        let pattern = rule.pattern.to_ascii_lowercase();
        let mut result = String::new();
        let mut previous_end = 0;
        for (start, _) in folded.match_indices(&pattern) {
            result.push_str(&text[previous_end..start]);
            result.push_str(&rule.replacement);
            previous_end = start + pattern.len();
        }
        result.push_str(&text[previous_end..]);
        result
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn strips_stray_prefix_without_changing_meaning() {
        assert_eq!(clean_start(" \n，。！？我们开始。"), "我们开始。");
        assert_eq!(clean_start("， ;！"), "");
        for text in [
            "“你好。”",
            "(hello)",
            "-3 摄氏度",
            ".5",
            "@名字",
            "#标签",
            "Hello, world.",
        ] {
            assert_eq!(clean_start(text), text);
        }
    }
    fn rule(
        id: i64,
        pattern: &str,
        replacement: &str,
        enabled: bool,
    ) -> crate::llm::CorrectionRule {
        crate::llm::CorrectionRule {
            id,
            pattern: pattern.into(),
            replacement: replacement.into(),
            enabled,
        }
    }

    #[test]
    fn correction_rules_apply_longer_patterns_first() {
        let rules = [
            rule(1, "类型", "分类", true),
            rule(2, "类型系统", "Type System", true),
        ];
        assert_eq!(
            apply_correction_rules("类型系统与类型", &rules),
            "Type System与分类"
        );
    }

    #[test]
    fn correction_rules_ignore_ascii_case_and_treat_patterns_literally() {
        let rules = [
            rule(1, "open type less", "OpenTypeless", true),
            rule(2, "a.b", "literal", true),
        ];
        assert_eq!(
            apply_correction_rules("用 OPEN Type Less；a.b 和 axb", &rules),
            "用 OpenTypeless；literal 和 axb"
        );
    }

    #[test]
    fn correction_rules_are_sequential_and_skip_disabled_rules() {
        let rules = [
            rule(1, "abcdef", "abc", true),
            rule(2, "abc", "Z", true),
            rule(3, "Z", "禁止", false),
        ];
        assert_eq!(apply_correction_rules("abcdef abc", &rules), "Z Z");
        assert_eq!(apply_correction_rules("保留原话", &[]), "保留原话");
    }
}
