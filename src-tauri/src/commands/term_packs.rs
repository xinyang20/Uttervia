use crate::term_packs::{TermPackInfo, TermPackSearchEntry, TermPacks};

#[tauri::command]
pub fn list_term_packs(store: tauri::State<'_, TermPacks>) -> Vec<TermPackInfo> {
    store.list()
}

#[tauri::command]
pub fn set_term_pack_enabled(
    store: tauri::State<'_, TermPacks>,
    pack_id: String,
    enabled: bool,
) -> Result<(), String> {
    store
        .set_enabled(&pack_id, enabled)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub fn install_term_pack(
    store: tauri::State<'_, TermPacks>,
    bytes: Vec<u8>,
) -> Result<TermPackInfo, String> {
    store.install(&bytes).map_err(|e| format!("{e:#}"))
}

#[tauri::command]
pub fn remove_installed_term_pack(
    store: tauri::State<'_, TermPacks>,
    pack_id: String,
) -> Result<(), String> {
    store.remove_installed(&pack_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn search_term_pack(
    store: tauri::State<'_, TermPacks>,
    pack_id: String,
    query: String,
) -> Result<Vec<TermPackSearchEntry>, String> {
    store.search(&pack_id, &query).map_err(|e| e.to_string())
}

#[tauri::command]
pub fn set_term_disabled(
    store: tauri::State<'_, TermPacks>,
    pack_id: String,
    term_id: String,
    disabled: bool,
) -> Result<(), String> {
    store
        .set_disabled(&pack_id, &term_id, disabled)
        .map_err(|e| e.to_string())
}
