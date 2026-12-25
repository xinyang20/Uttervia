use crate::{
    local_models::{LocalModelEntry, LocalModelStatus, LocalModels},
    storage,
};
use tauri::Manager;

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

#[tauri::command]
pub fn get_writing_runtime_status(
    models: tauri::State<'_, LocalModels>,
) -> crate::local_models::WritingRuntimeStatus {
    models.writing_status()
}

#[tauri::command]
pub async fn prepare_writing_runtime(app: tauri::AppHandle) -> Result<(), String> {
    configure_models(&app)
        .await?
        .prepare_writing_runtime()
        .await
}

pub async fn configure_models(app: &tauri::AppHandle) -> Result<LocalModels, String> {
    let config_state = app.state::<storage::ConfigManager>();
    let config = config_state.load().await.map_err(|e| e.to_string())?;
    let models = app.state::<LocalModels>().inner().clone();
    models.configure(config.local_models);
    Ok(models)
}

#[tauri::command]
pub async fn load_local_models(
    app: tauri::AppHandle,
    speech_only: Option<bool>,
    writing_only: Option<bool>,
) -> Result<LocalModelStatus, String> {
    let models = configure_models(&app).await?;
    if speech_only.unwrap_or(false) {
        models.ensure_asr().await?;
        Ok(models.status())
    } else if writing_only.unwrap_or(false) {
        models.ensure_polish().await?;
        Ok(models.status())
    } else {
        models.load_all().await
    }
}

#[tauri::command]
pub async fn unload_local_models(
    models: tauri::State<'_, LocalModels>,
    speech_only: Option<bool>,
    writing_only: Option<bool>,
) -> Result<(), String> {
    models
        .unload_selected(
            !writing_only.unwrap_or(false),
            !speech_only.unwrap_or(false),
        )
        .await;
    Ok(())
}

#[tauri::command]
pub async fn import_previous_data(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        let folder = tokio::process::Command::new("/usr/bin/osascript").args(["-e",
            "POSIX path of (choose folder with prompt \"选择原有听写数据目录以在重新启动后导入\")"]).output().await.map_err(|e|e.to_string())?;
        if !folder.status.success() {
            return Ok(());
        }
        let source = std::path::PathBuf::from(String::from_utf8_lossy(&folder.stdout).trim());
        let dest = app.path().app_data_dir().map_err(|e| e.to_string())?;
        if source.canonicalize().ok() == dest.canonicalize().ok()
            || !source.join("settings.json").is_file()
        {
            return Err("请选择包含原有应用设置和听写数据库的目录".into());
        }
        let pending = dest.join("import-pending.json");
        std::fs::write(
            &pending,
            serde_json::to_vec(&source).map_err(|e| e.to_string())?,
        )
        .map_err(|e| e.to_string())?;
        app.request_restart();
        Ok(())
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = app;
        Err("请在原设备导出后导入".into())
    }
}

pub(crate) fn finish_data_import(dest: &std::path::Path) {
    let pending = dest.join("import-pending.json");
    if !pending.is_file() {
        return;
    }
    let result = (|| -> anyhow::Result<usize> {
        let source: std::path::PathBuf = serde_json::from_slice(&std::fs::read(&pending)?)?;
        crate::data_import::import_data(&source, dest)
    })();
    let notice = match result {
        Ok(count) => {
            format!("导入完成。已有内容优先，保留了 {count} 条存在冲突的记录。")
        }
        Err(message) => format!("导入未完成，可重新选择数据目录并重试：{message}"),
    };
    if std::fs::write(dest.join("import-result.txt"), notice).is_ok() {
        let _ = std::fs::remove_file(pending);
    }
}

#[tauri::command]
pub fn get_data_import_result(app: tauri::AppHandle) -> Option<String> {
    std::fs::read_to_string(app.path().app_data_dir().ok()?.join("import-result.txt")).ok()
}
