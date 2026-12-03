use serde::{Deserialize, Serialize};
use tauri::Emitter;

use crate::app_detector::types::{BrowserAccessStatus, ContextFamily, ContextProfileSummary};
use crate::app_detector::user_mappings::UserAppMappingStore;
use crate::app_detector::ContextDetectorHandle;
use crate::credentials::{resolve_llm_config_secret, SystemCredentialVault};
use crate::llm::{self, LlmConfig, PolishRequest};
use crate::pipeline::PipelineHandle;
use crate::scenes::{self, SessionSceneChoice, SessionSceneView};
use crate::storage::{self, CustomScene, FamilySceneAssignment};

const PREVIEW_TEXT_MAX_CHARS: usize = 2000;

#[tauri::command]
pub fn set_session_scene(
    pipeline: tauri::State<'_, PipelineHandle>,
    choice: String,
) -> Result<SessionSceneView, String> {
    pipeline.set_session_scene(SessionSceneChoice::parse(&choice))
}

/// Stores the scene chosen for this dictation as the rule for the current app or website.
#[tauri::command]
pub fn remember_session_scene(
    pipeline: tauri::State<'_, PipelineHandle>,
    detector: tauri::State<'_, ContextDetectorHandle>,
    mapping_store: tauri::State<'_, UserAppMappingStore>,
) -> Result<(), String> {
    let (candidate, family, scene_id) = pipeline.session_scene_to_remember()?;
    mapping_store.remember_scene(&candidate, family, scene_id)?;
    detector.notify_focus_changed();
    Ok(())
}

#[derive(Debug, Serialize)]
pub struct PresetRestoreResult {
    custom_scenes: Vec<CustomScene>,
    family_scene_assignments: Vec<FamilySceneAssignment>,
}

#[tauri::command]
pub async fn restore_preset_scenes(
    app: tauri::AppHandle,
    config_manager: tauri::State<'_, storage::ConfigManager>,
) -> Result<PresetRestoreResult, String> {
    let mut config = config_manager
        .load()
        .await
        .map_err(|error| error.to_string())?;
    scenes::restore_missing_presets(&mut config);
    config_manager
        .save(&config)
        .await
        .map_err(|error| error.to_string())?;
    let result = PresetRestoreResult {
        custom_scenes: config.custom_scenes,
        family_scene_assignments: config.family_scene_assignments,
    };
    let _ = app.emit("config:patch", &result);
    Ok(result)
}

#[tauri::command]
pub async fn get_default_preset_scene(
    config_manager: tauri::State<'_, storage::ConfigManager>,
    preset_id: String,
) -> Result<Option<CustomScene>, String> {
    let config = config_manager
        .load()
        .await
        .map_err(|error| error.to_string())?;
    Ok(scenes::default_preset_scene(&config, preset_id.trim()))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScenePreviewInput {
    pub scene: CustomScene,
    pub family: ContextFamily,
    pub text: String,
    pub use_ai: bool,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ScenePreviewResult {
    pub text: String,
    pub used_ai: bool,
}

fn preview_context(family: ContextFamily) -> ContextProfileSummary {
    ContextProfileSummary {
        profile_id: "preview".to_string(),
        family,
        app_label: "Preview".to_string(),
        icon_key: "general".to_string(),
        override_id: None,
        browser_access_status: BrowserAccessStatus::NotApplicable,
        browser_target: None,
    }
}

fn dictation_intent() -> crate::voice_intent::VoiceIntent {
    crate::voice_intent::VoiceIntent::from_parts(
        crate::voice_intent::VoiceIntentKind::DictateInsert,
        crate::voice_intent::VoiceOutputPlacement::InsertAtCursor,
        1.0,
        None,
        None,
        None,
        None,
    )
    .expect("valid dictation intent")
}

/// Runs a sample sentence through an unsaved scene with the configured text model, then the scene's text rules.
#[tauri::command]
pub async fn preview_scene(
    app: tauri::AppHandle,
    config_manager: tauri::State<'_, storage::ConfigManager>,
    input: ScenePreviewInput,
) -> Result<ScenePreviewResult, String> {
    let config = config_manager
        .load()
        .await
        .map_err(|error| error.to_string())?;
    let mut scene = input.scene;
    scenes::sanitize_scene_options(&mut scene);
    let text: String = input
        .text
        .replace('\0', "")
        .trim()
        .chars()
        .take(PREVIEW_TEXT_MAX_CHARS)
        .collect();
    if text.is_empty() {
        return Ok(ScenePreviewResult {
            text,
            used_ai: false,
        });
    }

    let api_key = resolve_llm_config_secret(&config, &SystemCredentialVault).unwrap_or_default();
    let use_ai = input.use_ai
        && config.polish_enabled
        && config.llm_provider != "cloud"
        && llm::has_usable_provider_credentials(&config.llm_provider, &api_key);
    let polished = if use_ai {
        let provider = llm::create_provider_for_app(&app, &config.llm_provider, None)
            .await
            .map_err(|error| error.to_string())?;
        let request = PolishRequest {
            raw_text: text.clone(),
            context: preview_context(input.family),
            dictionary: Vec::new(),
            term_hints: Vec::new(),
            correction_rules: Vec::new(),
            polish_style: scenes::effective_polish_style(&config.polish_style, Some(&scene))
                .to_string(),
            scene_prompt: scene.prompt_template.clone(),
            scene_style: scene.style.clone(),
            polish_custom_prompt: config.polish_custom_prompt.clone(),
            personal_style_prompt: String::new(),
            translate_enabled: false,
            target_lang: config.translation.active_target.clone(),
            selected_text: None,
            operation_id: None,
            voice_intent: dictation_intent(),
        };
        let llm_config = LlmConfig {
            provider: config.llm_provider.clone(),
            api_key,
            model: config.llm_model.clone(),
            base_url: config.llm_base_url.clone(),
            max_tokens: 2048,
            temperature: 0.3,
        };
        provider
            .polish(&llm_config, &request, None)
            .await
            .map_err(|error| error.to_string())?
            .polished_text
    } else {
        text
    };
    let text =
        crate::dictation_text::clean_start(&scenes::apply_formatting(&polished, &scene.formatting))
            .to_string();
    Ok(ScenePreviewResult {
        text,
        used_ai: use_ai,
    })
}
