use crate::{
    local_models::{LocalModelEntry, LocalModelStatus, LocalModels},
    storage,
};
use tauri::{Emitter, Manager};

#[tauri::command]
pub async fn scan_local_models(directory: String) -> Result<Vec<LocalModelEntry>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::local_models::scan_models(std::path::Path::new(&directory))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn get_local_model_status(models: tauri::State<'_, LocalModels>) -> LocalModelStatus {
    models.status()
}

pub async fn configure_models(app: &tauri::AppHandle) -> Result<LocalModels, String> {
    let config_state = app.state::<storage::ConfigManager>();
    let mut config = config_state.load().await.map_err(|e| e.to_string())?;
    if config.local_models.api_key.is_empty() {
        config.local_models.api_key = format!("sk-speakmore-{}", uuid::Uuid::new_v4());
        config_state
            .save(&config)
            .await
            .map_err(|e| e.to_string())?;
        let _ = app.emit(
            "config:patch",
            serde_json::json!({"local_models":config.local_models}),
        );
    }
    let models = app.state::<LocalModels>().inner().clone();
    models.configure(config.local_models);
    Ok(models)
}

#[tauri::command]
pub async fn load_local_models(app: tauri::AppHandle) -> Result<LocalModelStatus, String> {
    configure_models(&app).await?.load_all().await
}

#[tauri::command]
pub async fn unload_local_models(models: tauri::State<'_, LocalModels>) -> Result<(), String> {
    models.unload().await;
    Ok(())
}
