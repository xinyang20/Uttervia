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
}
