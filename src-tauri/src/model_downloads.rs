//! Explicit, app-owned Qwen downloads. Existing model directories remain read-only.
use crate::local_models::{LocalModelEntry, LocalModels};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::{
    io::Read,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tauri::Manager;
use tokio::io::AsyncWriteExt;

const REPO: &str = "ggml-org/Qwen3-ASR-1.7B-GGUF";
const GEMMA_REPO: &str = "lmstudio-community/gemma-4-E2B-it-MLX-4bit";
const GEMMA_FOLDER: &str = "gemma-4-E2B-it-MLX-4bit";
const FOLDER: &str = "recommended";
const FILES: &[(&str, u64)] = &[
    ("Qwen3-ASR-1.7B-Q8_0/Qwen3-ASR-1.7B-Q8_0.gguf", 2165034944),
    (
        "Qwen3-ASR-1.7B-Q8_0/mmproj-Qwen3-ASR-1.7B-Q8_0.gguf",
        355709344,
    ),
    ("gemma-4-E2B-it-MLX-4bit/README.md", 2267),
    ("gemma-4-E2B-it-MLX-4bit/chat_template.jinja", 16317),
    ("gemma-4-E2B-it-MLX-4bit/config.json", 31206),
    ("gemma-4-E2B-it-MLX-4bit/generation_config.json", 208),
    ("gemma-4-E2B-it-MLX-4bit/model.safetensors", 4339886573),
    (
        "gemma-4-E2B-it-MLX-4bit/model.safetensors.index.json",
        230503,
    ),
    ("gemma-4-E2B-it-MLX-4bit/processor_config.json", 902),
    ("gemma-4-E2B-it-MLX-4bit/tokenizer.json", 32169626),
    ("gemma-4-E2B-it-MLX-4bit/tokenizer_config.json", 21700),
];

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum DownloadSource {
    HuggingFace,
    HfMirror,
    Modelscope,
}
impl DownloadSource {
    fn url(self, file: &str) -> String {
        let (folder, file) = file.split_once('/').unwrap_or(("", file));
        let repo = if folder == GEMMA_FOLDER {
            GEMMA_REPO
        } else {
            REPO
        };
        match self {
            Self::HuggingFace => format!("https://huggingface.co/{repo}/resolve/main/{file}"),
            Self::HfMirror => format!("https://hf-mirror.com/{repo}/resolve/main/{file}"),
            Self::Modelscope => {
                format!("https://modelscope.cn/models/{repo}/resolve/master/{file}")
            }
        }
    }
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DownloadStatus {
    pub id: String,
    pub state: String,
    pub downloaded: u64,
    pub total: u64,
    pub file: String,
    pub directory: String,
    pub source: Option<DownloadSource>,
    pub message: Option<String>,
    pub model: Option<LocalModelEntry>,
    pub polish_directory: Option<String>,
}
#[derive(Default)]
struct Inner {
    status: Mutex<DownloadStatus>,
    running: AtomicBool,
    cancel: AtomicBool,
}
#[derive(Clone, Default)]
pub struct ModelDownloads(Arc<Inner>);
impl ModelDownloads {
    fn status(&self) -> DownloadStatus {
        self.0
            .status
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }
    fn update(&self, f: impl FnOnce(&mut DownloadStatus)) {
        f(&mut self.0.status.lock().unwrap_or_else(|e| e.into_inner()));
    }
    fn cancelled(&self) -> Result<(), String> {
        if self.0.cancel.load(Ordering::SeqCst) {
            Err("下载已取消；已完成的文件会保留，重试时复用。".into())
        } else {
            Ok(())
        }
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadInfo {
    directory: String,
    total: u64,
    engine_ready: bool,
}

#[tauri::command]
pub fn get_model_download_info(
    app: tauri::AppHandle,
    models: tauri::State<'_, LocalModels>,
) -> Result<DownloadInfo, String> {
    Ok(DownloadInfo {
        directory: app
            .path()
            .app_data_dir()
            .map_err(|e| e.to_string())?
            .join("models")
            .to_string_lossy()
            .into(),
        total: FILES.iter().map(|(_, size)| size).sum(),
        engine_ready: models.asr_engine_available(),
    })
}

#[tauri::command]
pub fn get_model_download_status(downloads: tauri::State<'_, ModelDownloads>) -> DownloadStatus {
    downloads.status()
}

#[tauri::command]
pub fn cancel_model_download(
    id: String,
    downloads: tauri::State<'_, ModelDownloads>,
) -> Result<(), String> {
    if downloads.status().id != id {
        return Err("下载任务已改变，请刷新后重试".into());
    }
    downloads.0.cancel.store(true, Ordering::SeqCst);
    Ok(())
}

fn model_entry(directory: &Path) -> LocalModelEntry {
    LocalModelEntry {
        name: "Qwen3-ASR-1.7B-Q8_0".into(),
        kind: "qwen3-asr".into(),
        path: directory.join(FILES[0].0).to_string_lossy().into(),
        projector_path: Some(directory.join(FILES[1].0).to_string_lossy().into()),
    }
}

fn valid_model_file(path: &Path, size: u64) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if !meta.is_file() || meta.len() != size {
        return false;
    }
    let Ok(mut file) = std::fs::File::open(path) else {
        return false;
    };
    // .part files use the format indicated before the suffix.
    let name = path.file_name().unwrap_or_default().to_string_lossy();
    let name = name.trim_end_matches(".part");
    if name.ends_with(".gguf") {
        let mut header = [0; 4];
        return file.read_exact(&mut header).is_ok() && &header == b"GGUF";
    }
    if name.ends_with(".safetensors") {
        let mut header = [0; 8];
        if file.read_exact(&mut header).is_err() {
            return false;
        }
        let len = u64::from_le_bytes(header);
        if len == 0 || len > 16 * 1024 * 1024 || len + 8 >= size {
            return false;
        }
        let mut json = vec![0; len as usize];
        return file.read_exact(&mut json).is_ok()
            && serde_json::from_slice::<serde_json::Value>(&json).is_ok_and(|v| v.is_object());
    }
    if name.ends_with(".json") {
        return serde_json::from_reader::<_, serde_json::Value>(file).is_ok_and(|v| v.is_object());
    }
    size > 0
}

fn owned_directory(root: &Path, config_dir: &Path) -> Result<PathBuf, String> {
    if !root.is_absolute() {
        return Err(
            "请输入绝对路径，例如 /Users/你的用户名/Models/Speakmore；不支持 ~ 缩写".into(),
        );
    }
    std::fs::create_dir_all(root).map_err(|e| format!("无法创建模型目录：{e}"))?;
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    if config_dir.canonicalize().ok().as_ref() == Some(&root) {
        return Err("请使用配置目录下的 models 子目录，或另选模型目录".into());
    }
    Ok(root)
}

#[tauri::command]
pub async fn start_model_download(
    app: tauri::AppHandle,
    directory: String,
    source: DownloadSource,
    downloads: tauri::State<'_, ModelDownloads>,
) -> Result<DownloadStatus, String> {
    if downloads.0.running.swap(true, Ordering::SeqCst) {
        return Err("已有模型正在下载".into());
    }
    let config_dir = app.path().app_data_dir().map_err(|e| e.to_string());
    let root = config_dir.and_then(|config| owned_directory(Path::new(&directory), &config));
    let root = match root {
        Ok(root) => root,
        Err(error) => {
            downloads.0.running.store(false, Ordering::SeqCst);
            return Err(error);
        }
    };
    downloads.0.cancel.store(false, Ordering::SeqCst);
    downloads.update(|status| {
        *status = DownloadStatus {
            id: uuid::Uuid::new_v4().to_string(),
            state: "downloading".into(),
            total: FILES.iter().map(|(_, size)| size).sum(),
            directory: root.to_string_lossy().into(),
            source: Some(source),
            ..Default::default()
        }
    });
    let initial = downloads.status();
    let manager = downloads.inner().clone();
    tauri::async_runtime::spawn(async move {
        let result = download(&manager, &root, source).await;
        manager.update(|status| match result {
            Ok(model) => {
                status.state = "complete".into();
                status.downloaded = status.total;
                status.polish_directory = Some(
                    root.join(FOLDER)
                        .join(GEMMA_FOLDER)
                        .to_string_lossy()
                        .into(),
                );
                status.model = Some(model);
            }
            Err(error) => {
                status.state = if manager.0.cancel.load(Ordering::SeqCst) {
                    "cancelled"
                } else {
                    "error"
                }
                .into();
                status.message = Some(error);
            }
        });
        manager.0.running.store(false, Ordering::SeqCst);
    });
    Ok(initial)
}

async fn download(
    manager: &ModelDownloads,
    root: &Path,
    source: DownloadSource,
) -> Result<LocalModelEntry, String> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let urls: Vec<String> = FILES.iter().map(|(name, _)| source.url(name)).collect();
    download_files(manager, root, source, &client, FILES, &urls).await
}

async fn download_files(
    manager: &ModelDownloads,
    root: &Path,
    source: DownloadSource,
    client: &reqwest::Client,
    files: &[(&str, u64)],
    urls: &[String],
) -> Result<LocalModelEntry, String> {
    let final_dir = root.join(FOLDER);
    if final_dir.exists() {
        if std::fs::symlink_metadata(&final_dir)
            .map_err(|e| e.to_string())?
            .file_type()
            .is_symlink()
        {
            return Err("目标模型目录不能是符号链接".into());
        }
        if files
            .iter()
            .all(|(file, size)| valid_model_file(&final_dir.join(file), *size))
        {
            return Ok(model_entry(&final_dir));
        }
        return Err(
            "目标目录已存在但模型不完整，请选择新的保存目录或手动检查已有文件；不会覆盖它们".into(),
        );
    }
    // A hidden staging directory is never returned by the model scanner.
    let staging = root.join(format!(".{FOLDER}.download"));
    if let Ok(meta) = std::fs::symlink_metadata(&staging) {
        if !meta.is_dir() {
            return Err("下载临时目录被其他文件或符号链接占用".into());
        }
    }
    tokio::fs::create_dir_all(&staging)
        .await
        .map_err(|e| e.to_string())?;
    let mut completed = 0;
    for (index, &(name, expected)) in files.iter().enumerate() {
        manager.cancelled()?;
        let target = staging.join(name);
        let parent = target.parent().ok_or("模型路径无效")?;
        if std::fs::symlink_metadata(parent).is_ok_and(|meta| !meta.is_dir()) {
            return Err("模型临时子目录不能是符号链接或其他文件".into());
        }
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| e.to_string())?;
        if valid_model_file(&target, expected) {
            completed += expected;
            manager.update(|s| s.downloaded = completed);
            continue;
        }
        if std::fs::symlink_metadata(&target).is_ok() {
            return Err(format!("临时目录中 {name} 不完整，请移除该文件后重试"));
        }
        let partial = staging.join(format!("{name}.part"));
        // Delete only our fixed-name unfinished file; never follow a symlink.
        if tokio::fs::symlink_metadata(&partial).await.is_ok() {
            tokio::fs::remove_file(&partial)
                .await
                .map_err(|e| e.to_string())?;
        }
        manager.update(|s| {
            s.file = name.into();
            s.downloaded = completed;
        });
        let response =
            tokio::time::timeout(Duration::from_secs(30), client.get(&urls[index]).send())
                .await
                .map_err(|_| "连接下载源超时，请重试或换源")?
                .map_err(|e| format!("连接下载源失败：{e}"))?;
        if !response.status().is_success() {
            return Err(format!(
                "下载源返回 HTTP {}，请重试或选择其他来源",
                response.status()
            ));
        }
        if response
            .content_length()
            .is_some_and(|size| size != expected)
        {
            return Err("下载源文件大小与已核验版本不一致，已停止下载".into());
        }
        let mut output = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&partial)
            .await
            .map_err(|e| format!("无法写入模型目录：{e}"))?;
        let mut stream = response.bytes_stream();
        let mut received = 0;
        let mut progress = Instant::now();
        loop {
            manager.cancelled()?;
            // Check cancellation while a server stalls, with a bounded idle timeout.
            let next = async {
                let deadline = tokio::time::sleep(Duration::from_secs(30));
                tokio::pin!(deadline);
                loop {
                    tokio::select! {
                        chunk = stream.next() => return Ok(chunk),
                        _ = &mut deadline => return Err("下载停滞超过 30 秒，请重试或换源".to_string()),
                        _ = tokio::time::sleep(Duration::from_millis(200)) => manager.cancelled()?,
                    }
                }
            }.await?;
            let Some(chunk) = next else { break };
            let chunk = chunk.map_err(|e| format!("下载中断：{e}"))?;
            received += chunk.len() as u64;
            if received > expected {
                return Err("下载内容超过预期大小，已停止".into());
            }
            output
                .write_all(&chunk)
                .await
                .map_err(|e| format!("写入失败，请检查空间和权限：{e}"))?;
            if progress.elapsed() >= Duration::from_millis(150) {
                manager.update(|s| s.downloaded = completed + received);
                progress = Instant::now();
            }
        }
        output.sync_all().await.map_err(|e| e.to_string())?;
        drop(output);
        if received != expected || !valid_model_file(&partial, expected) {
            return Err("模型文件不完整或格式不正确，请重试".into());
        }
        tokio::fs::rename(&partial, &target)
            .await
            .map_err(|e| e.to_string())?;
        completed += expected;
    }
    manager.cancelled()?;
    // Include upstream terms and conversion attribution alongside the model bundle.
    for name in ["LICENSE.txt", "SOURCE.txt"] {
        if std::fs::symlink_metadata(staging.join(name)).is_ok_and(|meta| !meta.is_file()) {
            return Err("模型许可或来源文件被符号链接或目录占用".into());
        }
    }
    tokio::fs::write(
        staging.join("LICENSE.txt"),
        include_str!("../../licenses/Qwen3-ASR-APACHE-2.0.txt"),
    )
    .await
    .map_err(|e| e.to_string())?;
    tokio::fs::write(staging.join("SOURCE.txt"), format!("Original model: https://huggingface.co/Qwen/Qwen3-ASR-1.7B\nGGUF conversion by ggml-org: https://huggingface.co/{REPO}\nGemma original: https://huggingface.co/google/gemma-4-E2B-it\nMLX conversion by LM Studio community: https://huggingface.co/{GEMMA_REPO}\nLicense: Apache-2.0\nDownload source: {source:?}\nFiles are not modified by Speakmore.\n")).await.map_err(|e| e.to_string())?;
    if final_dir.exists() {
        return Err("目标模型目录已被创建，请检查后重试".into());
    }
    tokio::fs::rename(&staging, &final_dir)
        .await
        .map_err(|e| format!("无法完成模型保存：{e}"))?;
    Ok(model_entry(&final_dir))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn source_urls_use_the_verified_repository_and_separate_hosts() {
        assert!(DownloadSource::HuggingFace
            .url(FILES[0].0)
            .starts_with("https://huggingface.co/ggml-org/"));
        assert!(DownloadSource::HfMirror
            .url(FILES[0].0)
            .starts_with("https://hf-mirror.com/ggml-org/"));
        assert!(DownloadSource::Modelscope
            .url(FILES[1].0)
            .contains("/resolve/master/mmproj-Qwen3-ASR-1.7B-Q8_0.gguf"));
        assert!(serde_json::from_str::<DownloadSource>("\"https://invalid\"").is_err());
    }
    #[test]
    fn models_get_an_independent_directory_and_incomplete_files_are_rejected() {
        let root =
            std::env::temp_dir().join(format!("speakmore-download-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        assert!(owned_directory(&root, &root).is_err());
        assert!(owned_directory(Path::new("~/Models"), &root).is_err());
        let models = owned_directory(&root.join("models"), &root).unwrap();
        assert!(models.is_dir());
        let file = models.join("test.gguf");
        std::fs::write(&file, b"GGUFtest").unwrap();
        assert!(valid_model_file(&file, 8));
        assert!(!valid_model_file(&file, 9));
        std::fs::write(&file, b"<html>xx").unwrap();
        assert!(!valid_model_file(&file, 8));
        std::fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn incomplete_existing_model_is_never_overwritten() {
        let root =
            std::env::temp_dir().join(format!("speakmore-download-test-{}", uuid::Uuid::new_v4()));
        let final_dir = root.join(FOLDER);
        std::fs::create_dir_all(final_dir.join("Qwen3-ASR-1.7B-Q8_0")).unwrap();
        std::fs::write(final_dir.join(FILES[0].0), b"original").unwrap();
        assert!(download(
            &ModelDownloads::default(),
            &root,
            DownloadSource::HuggingFace
        )
        .await
        .unwrap_err()
        .contains("不会覆盖"));
        assert_eq!(
            std::fs::read(final_dir.join(FILES[0].0)).unwrap(),
            b"original"
        );
        std::fs::remove_dir_all(root).unwrap();
    }
    #[tokio::test]
    async fn downloads_both_formats_and_reuses_completed_files_after_failure() {
        use axum::{routing::get, Router};
        use std::sync::atomic::AtomicUsize;
        let root =
            std::env::temp_dir().join(format!("speakmore-download-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let calls = Arc::new(AtomicUsize::new(0));
        let first_calls = calls.clone();
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let router = Router::new()
            .route(
                "/asr",
                get(move || {
                    let calls = first_calls.clone();
                    async move {
                        calls.fetch_add(1, Ordering::SeqCst);
                        b"GGUFtest".to_vec()
                    }
                }),
            )
            .route("/projector", get(|| async { b"GGUFproj".to_vec() }))
            .route("/config", get(|| async { "{}" }))
            .route(
                "/tensor",
                get(|| async {
                    let mut bytes = 2u64.to_le_bytes().to_vec();
                    bytes.extend_from_slice(b"{}data");
                    bytes
                }),
            );
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let files = &[
            (FILES[0].0, 8),
            (FILES[1].0, 8),
            ("gemma-4-E2B-it-MLX-4bit/config.json", 2),
            ("gemma-4-E2B-it-MLX-4bit/model.safetensors", 14),
        ];
        let urls: Vec<_> = ["asr", "missing", "config", "tensor"]
            .iter()
            .map(|route| format!("http://{address}/{route}"))
            .collect();
        let manager = ModelDownloads::default();
        let client = reqwest::Client::new();
        let error = download_files(
            &manager,
            &root,
            DownloadSource::HuggingFace,
            &client,
            files,
            &urls,
        )
        .await
        .unwrap_err();
        assert!(error.contains("404"));
        assert!(!root.join(FOLDER).exists());
        assert!(crate::local_models::scan_models(&root).unwrap().is_empty());
        let mut urls = urls;
        urls[1] = format!("http://{address}/projector");
        let result = download_files(
            &manager,
            &root,
            DownloadSource::HuggingFace,
            &client,
            files,
            &urls,
        )
        .await
        .unwrap();
        assert!(Path::new(&result.path).is_file());
        assert_eq!(
            calls.load(Ordering::SeqCst),
            1,
            "retry must reuse the finished ASR file"
        );
        let found = crate::local_models::scan_models(&root).unwrap();
        assert_eq!(found.len(), 2);
        assert!(found.iter().any(|entry| entry.kind == "gemma"));
        assert!(root.join(FOLDER).join("LICENSE.txt").is_file());
        assert!(root.join(FOLDER).join("SOURCE.txt").is_file());
        assert!(!root.join(format!(".{FOLDER}.download")).exists());
        // Completed downloads are reused without a network request.
        download_files(
            &manager,
            &root,
            DownloadSource::HuggingFace,
            &client,
            files,
            &[],
        )
        .await
        .unwrap();
        assert_eq!(calls.load(Ordering::SeqCst), 1);
        server.abort();
        std::fs::remove_dir_all(root).unwrap();
    }

    #[tokio::test]
    async fn cancellation_does_not_publish_a_partial_model() {
        let root =
            std::env::temp_dir().join(format!("speakmore-download-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let manager = ModelDownloads::default();
        manager.0.cancel.store(true, Ordering::SeqCst);
        let error = download_files(
            &manager,
            &root,
            DownloadSource::HuggingFace,
            &reqwest::Client::new(),
            FILES,
            &[],
        )
        .await
        .unwrap_err();
        assert!(error.contains("取消"));
        assert!(!root.join(FOLDER).exists());
        std::fs::remove_dir_all(root).unwrap();
    }
}
