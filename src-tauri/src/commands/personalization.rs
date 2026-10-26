use crate::personalization::{PersonalizationState, PersonalizationStore};

#[tauri::command]
pub fn get_personalization(
    store: tauri::State<'_, PersonalizationStore>,
) -> Result<PersonalizationState, String> {
    store.state().map_err(|error| error.to_string())
}

#[tauri::command]
pub fn save_personalization_settings(
    enabled: bool,
    style_instructions: String,
    store: tauri::State<'_, PersonalizationStore>,
) -> Result<PersonalizationState, String> {
    store
        .save_settings(enabled, &style_instructions)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn teach_personalization(
    original_text: String,
    corrected_text: String,
    context_family: String,
    store: tauri::State<'_, PersonalizationStore>,
) -> Result<PersonalizationState, String> {
    store
        .teach(&original_text, &corrected_text, &context_family)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn delete_personalization_sample(
    id: i64,
    store: tauri::State<'_, PersonalizationStore>,
) -> Result<(), String> {
    store.delete_sample(id).map_err(|error| error.to_string())
}

#[tauri::command]
pub fn clear_personalization_samples(
    store: tauri::State<'_, PersonalizationStore>,
) -> Result<(), String> {
    store.clear_samples().map_err(|error| error.to_string())
}
