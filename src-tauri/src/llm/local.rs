use super::{
    prompt, ChunkCallback, LlmConfig, LlmProvider, PolishRequest, PolishResponse, TermHint,
};
use crate::{error::AppError, local_models::LocalModels};
use async_trait::async_trait;
use serde_json::json;

pub struct LocalLlmProvider {
    pub models: LocalModels,
}

fn numeric_facts(text: &str, resolve_corrections: bool) -> Vec<String> {
    use regex::Regex;
    use std::sync::OnceLock;
    use unicode_normalization::UnicodeNormalization;
    static NUMBER: OnceLock<Regex> = OnceLock::new();
    static CORRECTION: OnceLock<Regex> = OnceLock::new();
    let number = NUMBER.get_or_init(|| {
        Regex::new(r"[-+−]?(?:[0-9]{1,3}(?:,[0-9]{3})+|[0-9]+)(?:\.[0-9]+)?").unwrap()
    });
    let correction = CORRECTION.get_or_init(|| Regex::new(r"(?i)^(?:个人|分钟|小时|人|条|个|点|元|天|次|份)?[\s,，。]*(?:不对[,，\s]*(?:应该是|是)?|说错了[,，\s]*(?:应该是|是)?|sorry[,\s]*|i mean)[\s,，]*$").unwrap());
    let normalized: String = text.nfkc().collect();
    let mut facts = Vec::new();
    let mut previous_end = None;
    for token in number.find_iter(&normalized) {
        if let Some(end) = previous_end {
            if resolve_corrections && correction.is_match(&normalized[end..token.start()]) {
                facts.pop();
            }
        }
        let mut value = token.as_str().replace(',', "").replace('−', "-");
        if value.starts_with('-')
            && normalized[..token.start()].ends_with(|c: char| c.is_ascii_digit())
        {
            value.remove(0);
        }
        if value.contains('.') {
            value = value.trim_end_matches('0').trim_end_matches('.').to_owned();
        }
        facts.push(value);
        previous_end = Some(token.end());
    }
    facts
}

fn term_count(text: &str, word: &str) -> usize {
    text.match_indices(word)
        .filter(|(at, _)| crate::term_match::term_boundaries_match(text, word, *at))
        .count()
}

fn check_term_output(
    original: &str,
    output: &str,
    dictionary: &[String],
    hints: &[TermHint],
) -> Result<(), AppError> {
    let same_numbers = |before: &str, after: &str| {
        let expected = numeric_facts(after, false);
        numeric_facts(before, false) == expected || numeric_facts(before, true) == expected
    };
    if !same_numbers(
        &super::chinese_numbers::expand_scales(original),
        &super::chinese_numbers::expand_scales(output),
    ) && !same_numbers(
        &super::chinese_numbers::comparable(original),
        &super::chinese_numbers::comparable(output),
    ) {
        tracing::warn!("Local polish rejected: digit_sequence_changed");
        return Err(AppError::Config(
            "本地润色改变了数字，保留替换规则处理后的识别文本".into(),
        ));
    }
    let mut allowed = original.to_lowercase();
    let output = output.to_lowercase();
    // Each hint can account for one substitution, never for a list of
    // alternatives or a term appended alongside the unchanged source.
    let mut cursor = 0;
    for hint in hints {
        let source = hint.source.to_lowercase();
        let Some(start) = allowed[cursor..]
            .match_indices(&source)
            .map(|(at, _)| cursor + at)
            .find(|&at| crate::term_match::term_boundaries_match(&allowed, &source, at))
        else {
            continue;
        };
        cursor = start + source.len();
        let before = term_count(&allowed, &source);
        let after = term_count(&output, &source);
        if let Some(candidate) =
            hint.candidates
                .iter()
                .map(|word| word.to_lowercase())
                .find(|word| {
                    // A saved alias can also be part of its full name.
                    after < before + term_count(word, &source)
                        && term_count(&output, word) > term_count(&allowed, word)
                })
        {
            allowed.replace_range(start..cursor, &candidate);
            cursor = start + candidate.len();
        }
    }
    if dictionary.iter().any(|word| {
        let word = word.to_lowercase();
        let count = term_count(&output, &word);
        count > 0 && count > term_count(&allowed, &word)
    }) {
        tracing::warn!("Local polish rejected: unexpected_dictionary_term");
        return Err(AppError::Config(
            "本地润色加入了原文中没有的词条，保留替换规则处理后的识别文本".into(),
        ));
    }
    Ok(())
}

#[async_trait]
impl LlmProvider for LocalLlmProvider {
    async fn polish(
        &self,
        _config: &LlmConfig,
        req: &PolishRequest,
        on_chunk: Option<&ChunkCallback>,
    ) -> Result<PolishResponse, AppError> {
        let selected = req
            .selected_text
            .as_deref()
            .is_some_and(|s| !s.trim().is_empty());
        let ordinary_dictation = !req.translate_enabled
            && !selected
            && req.voice_intent.kind == crate::voice_intent::VoiceIntentKind::DictateInsert;
        let system = if !ordinary_dictation {
            prompt::build_context_system_prompt(prompt::ContextPromptOptions {
                context: &req.context,
                dictionary: &req.dictionary,
                correction_rules: &req.correction_rules,
                polish_style: &req.polish_style,
                personal_style_prompt: &req.personal_style_prompt,
                scene_prompt: &req.scene_prompt,
                scene_style_prompt: &crate::scenes::style_prompt_en(&req.scene_style),
                polish_custom_prompt: &req.polish_custom_prompt,
                translate_enabled: req.translate_enabled,
                target_lang: &req.target_lang,
                has_selected_text: selected,
                voice_intent: Some(&req.voice_intent),
            })
        } else {
            let mut system = include_str!("../../../runtime/polish_prompt.txt").to_string();
            let polish_style =
                crate::scenes::polish_style_zh(&req.polish_style).unwrap_or_default();
            let scene_style = crate::scenes::style_prompt_zh(&req.scene_style);
            for (label, preference) in [
                ("整理力度", polish_style),
                ("用户已保存的写作偏好，即使原文已经通顺也应应用其格式和措辞要求。数字可按偏好等值转换写法", req.personal_style_prompt.as_str()),
                ("当前使用场景的格式", scene_style.as_str()),
                ("当前使用场景的要求", req.scene_prompt.as_str()),
                ("用户格式偏好", req.polish_custom_prompt.as_str()),
            ] {
                if !preference.trim().is_empty() {
                    system.push_str(&format!(
                        "\n{label}（不得删减或改变原话事实）：{preference}"
                    ));
                }
            }
            system
        };
        let mut user = match req.selected_text.as_deref().filter(|s| !s.is_empty()) {
            Some(selected) => format!(
                "<selected_text>{selected}</selected_text>\n<transcription>{}</transcription>",
                req.raw_text
            ),
            None => format!("<transcription>{}</transcription>", req.raw_text),
        };
        if ordinary_dictation && !req.term_hints.is_empty() {
            user.push_str("\n<term_hints>");
            for hint in &req.term_hints {
                user.push_str(&format!(
                    "\n{} → {}",
                    hint.source,
                    hint.candidates.join(" / ")
                ));
            }
            user.push_str("\n</term_hints>");
        }
        // Buffer until completion so a truncated or rejected result is never inserted.
        let result = self
            .models
            .chat(
                json!([{"role":"system","content":system},{"role":"user","content":user}]),
                4096,
                0.0,
                None,
            )
            .await
            .map_err(AppError::Config)?;
        if result["finish_reason"] == "length" {
            return Err(AppError::Config(
                "本地润色达到生成长度限制，保留原始识别文本".into(),
            ));
        }
        let text = result["text"].as_str().unwrap_or_default().trim();
        if text.is_empty() {
            return Err(AppError::Config(
                "本地润色返回空文本，保留原始识别文本".into(),
            ));
        }
        if ordinary_dictation {
            check_term_output(&req.raw_text, text, &req.dictionary, &req.term_hints)?;
        }
        if let Some(callback) = on_chunk {
            callback(text);
        }
        Ok(PolishResponse {
            polished_text: text.to_string(),
        })
    }
    fn name(&self) -> &str {
        "Uttervia Gemma4 E2B"
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn checks_digits_and_new_dictionary_terms_when_hints_are_present() {
        let dictionary = vec!["向量检索".into(), "Gemma".into(), "Qwen".into()];
        let hints = vec![TermHint {
            source: "向量减索".into(),
            candidates: vec!["向量检索".into()],
        }];
        let original = "GEMMA 用向量减索查找 12 条文档，版本 1.7";
        assert!(check_term_output(
            original,
            "Gemma 用向量检索查找12条文档，版本1.7。",
            &dictionary,
            &hints
        )
        .is_ok());
        assert!(check_term_output(
            original,
            "Gemma 用向量检索查找13条文档，版本1.7。",
            &dictionary,
            &hints
        )
        .is_err());
        assert!(check_term_output(
            original,
            "Qwen 用向量检索查找12条文档，版本1.7。",
            &dictionary,
            &hints
        )
        .is_err());
        assert!(check_term_output(
            original,
            "GEMMA 用向量减索查找12条文档，版本1.7。",
            &dictionary,
            &hints
        )
        .is_ok());
    }

    #[test]
    fn rejects_unrelated_terms_and_repetitions_even_without_hints() {
        let dictionary = vec!["Gemma".into(), "AI".into(), "向量检索".into()];
        assert!(check_term_output("明天开会", "明天开会，Gemma。", &dictionary, &[]).is_err());
        assert!(check_term_output("用 Gemma", "用 Gemma，Gemma。", &dictionary, &[]).is_err());
        assert!(check_term_output("用 gemma", "用 Gemma。", &dictionary, &[]).is_ok());
        assert!(check_term_output("用 ai", "用 AI。", &dictionary, &[]).is_ok());
        assert!(check_term_output("用这个", "用这个 chair。", &dictionary, &[]).is_ok());
        assert!(check_term_output("chair", "AI", &dictionary, &[]).is_err());
    }

    #[test]
    fn a_candidate_can_replace_a_source_but_cannot_be_appended_to_it() {
        let dictionary = vec!["Gemma".into()];
        let hints = vec![TermHint {
            source: "杰玛".into(),
            candidates: dictionary.clone(),
        }];
        assert!(check_term_output("试试杰玛", "试试 Gemma。", &dictionary, &hints).is_ok());
        assert!(check_term_output("试试杰玛", "试试杰玛，Gemma。", &dictionary, &hints).is_err());
        assert!(check_term_output("试试杰玛", "试试 Gemma Gemma。", &dictionary, &hints).is_err());
    }

    #[test]
    fn a_saved_short_name_can_expand_once_per_mention() {
        let dictionary = vec!["紫荆花园".into(), "紫荆公园".into()];
        let hint = TermHint {
            source: "紫荆".into(),
            candidates: dictionary.clone(),
        };
        let hints = [hint.clone(), hint];
        assert!(check_term_output("紫荆和紫荆", "紫荆花园和紫荆公园", &dictionary, &hints).is_ok());
        assert!(check_term_output("紫荆", "紫荆花园和紫荆公园", &dictionary, &hints[..1]).is_err());
        assert!(check_term_output("紫荆", "紫荆和紫荆花园", &dictionary, &hints[..1]).is_err());
    }

    #[test]
    fn preserves_numbers_without_term_hints() {
        assert!(check_term_output("12条", "13条。", &[], &[]).is_err());
        assert!(check_term_output("12条", "12 条。", &[], &[]).is_ok());
        assert!(check_term_output("１２人，不对，是13人", "13人。", &[], &[]).is_ok());
        assert!(check_term_output(
            "2026-11-12 合计1,200.50元",
            "2026年11月12日，合计1200.5元。",
            &[],
            &[]
        )
        .is_ok());
        assert!(check_term_output("12人，另有13人", "13人", &[], &[]).is_err());
        assert!(check_term_output("浓度1.2", "浓度1、2", &[], &[]).is_err());
    }

    #[test]
    fn accepts_personal_number_formatting_but_rejects_changed_values() {
        for (spoken, formatted) in [
            ("五十个项目用了四十七天", "50个项目用了47天"),
            ("共一万零五十条", "共10050条"),
            ("二〇二六年，编号零零七", "2026年，编号007"),
            ("浓度为负三点五", "浓度为-3.5"),
            ("五十人，不对，是四十七人", "47人"),
            ("预算十二万元", "预算12万元"),
        ] {
            assert!(
                check_term_output(spoken, formatted, &[], &[]).is_ok(),
                "{spoken}"
            );
        }
        for (spoken, wrong) in [
            ("五十个人", "15个人"),
            ("12万元", "12元"),
            ("一万二", "10002"),
            ("编号零零七", "编号7"),
            ("预算十二万元", "预算12元"),
            ("五十个和四十七个", "47个和50个"),
        ] {
            assert!(
                check_term_output(spoken, wrong, &[], &[]).is_err(),
                "{spoken}"
            );
        }
    }
}
