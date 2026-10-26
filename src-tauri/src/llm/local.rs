use super::{prompt, ChunkCallback, LlmConfig, LlmProvider, PolishRequest, PolishResponse};
use crate::{error::AppError, local_models::LocalModels};
use async_trait::async_trait;
use serde_json::json;

pub struct LocalLlmProvider {
    pub models: LocalModels,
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
        let mut system = if req.translate_enabled
            || selected
            || req.voice_intent.kind != crate::voice_intent::VoiceIntentKind::DictateInsert
        {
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
            include_str!("../../../runtime/polish_prompt.txt").to_string()
        };
        if !req.dictionary.is_empty() {
            system.push_str(&format!(
                "\n术语参考（只纠正明确同音误识，不添加内容）：{}",
                req.dictionary.join(", ")
            ));
        }
        if !req.correction_rules.is_empty() {
            system.push_str(&format!(
                "\n用户明确替换规则：{}",
                serde_json::to_string(&req.correction_rules).unwrap_or_default()
            ));
        }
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
        let user = match req.selected_text.as_deref().filter(|s| !s.is_empty()) {
            Some(selected) => format!(
                "<selected_text>{selected}</selected_text>\n<transcription>{}</transcription>",
                req.raw_text
            ),
            None => format!("<transcription>{}</transcription>", req.raw_text),
        };
        // Buffer until completion so a truncated result cannot replace the user's full text.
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
        if let Some(callback) = on_chunk {
            callback(text);
        }
        Ok(PolishResponse {
            polished_text: text.to_string(),
        })
    }
    fn name(&self) -> &str {
        "Speakmore Gemma4 E2B"
    }
}
