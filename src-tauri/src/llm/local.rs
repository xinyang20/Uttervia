use super::{
    prompt, ChunkCallback, LlmConfig, LlmProvider, PolishRequest, PolishResponse, TermHint,
};
use crate::{error::AppError, local_models::LocalModels};
use async_trait::async_trait;
use serde_json::json;

pub struct LocalLlmProvider {
    pub models: LocalModels,
}

fn check_term_output(
    original: &str,
    output: &str,
    dictionary: &[String],
    hints: &[TermHint],
) -> Result<(), AppError> {
    if hints.is_empty() {
        return Ok(());
    }
    let digits = |text: &str| {
        text.split(|c: char| !c.is_ascii_digit())
            .filter(|part| !part.is_empty())
            .map(str::to_string)
            .collect::<Vec<_>>()
    };
    if digits(original) != digits(output) {
        tracing::warn!("Local polish rejected: digit_sequence_changed");
        return Err(AppError::Config(
            "本地润色改变了数字，保留替换规则处理后的识别文本".into(),
        ));
    }
    let original = original.to_lowercase();
    let output = output.to_lowercase();
    let candidates: Vec<_> = hints
        .iter()
        .flat_map(|hint| &hint.candidates)
        .map(|word| word.to_lowercase())
        .collect();
    if dictionary.iter().any(|word| {
        let word = word.to_lowercase();
        output.contains(&word) && !original.contains(&word) && !candidates.contains(&word)
    }) {
        tracing::warn!("Local polish rejected: unprovided_dictionary_term");
        return Err(AppError::Config(
            "本地润色加入了未提供的词条，保留替换规则处理后的识别文本".into(),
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
                mapped_scene_prompt: &req.mapped_scene_prompt,
                active_scene_prompt: &req.active_scene_prompt,
                polish_custom_prompt: &req.polish_custom_prompt,
                translate_enabled: req.translate_enabled,
                target_lang: &req.target_lang,
                has_selected_text: selected,
                voice_intent: Some(&req.voice_intent),
            })
        } else {
            let mut system = include_str!("../../../runtime/polish_prompt.txt").to_string();
            for (label, preference) in [
                ("个人偏好", &req.personal_style_prompt),
                ("场景", &req.mapped_scene_prompt),
                ("当前场景", &req.active_scene_prompt),
                ("用户格式偏好", &req.polish_custom_prompt),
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
        check_term_output(&req.raw_text, text, &req.dictionary, &req.term_hints)?;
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
    fn leaves_existing_polish_checks_unchanged_without_hints() {
        assert!(check_term_output("12条", "Gemma 查找十三条。", &["Gemma".into()], &[]).is_ok());
    }
}
