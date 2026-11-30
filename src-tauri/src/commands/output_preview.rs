//! Keeps the latest output available while the result window is being created.
use serde::Serialize;
use std::sync::Mutex;
use tauri::{Emitter, Manager};

#[derive(Clone, Serialize)]
#[serde(tag = "kind", content = "text", rename_all = "snake_case")]
pub enum OutputPreview {
    Text(String),
    Error(String),
}

#[derive(Default)]
pub struct PreviewState(Mutex<Option<OutputPreview>>);

fn show(app: &tauri::AppHandle, preview: OutputPreview) -> Result<(), String> {
    *app.state::<PreviewState>()
        .0
        .lock()
        .unwrap_or_else(|e| e.into_inner()) = Some(preview);
    let window = crate::show_ask_popup_window(app).map_err(|e| e.to_string())?;
    window.emit("output:preview", ()).map_err(|e| e.to_string())
}
pub(crate) fn show_text(app: &tauri::AppHandle, text: String) -> Result<(), String> {
    show(app, OutputPreview::Text(text))
}
pub(crate) fn show_error(app: &tauri::AppHandle, text: String) -> Result<(), String> {
    show(app, OutputPreview::Error(text))
}

#[tauri::command]
pub fn take_output_preview(state: tauri::State<'_, PreviewState>) -> Option<OutputPreview> {
    state.0.lock().unwrap_or_else(|e| e.into_inner()).take()
}
