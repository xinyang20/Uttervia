//! App-managed speech and writing model downloads. Existing model directories remain read-only.
use crate::local_models::{LocalModelEntry, LocalModels, LocalModelsConfig};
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
    pub writing: bool,
    pub automatic: bool,
    pub message: Option<String>,
    pub model: Option<LocalModelEntry>,
    pub polish_directory: Option<String>,
}
#[derive(Default)]
struct Inner {
    status: Mutex<DownloadStatus>,
    job: Arc<tokio::sync::Mutex<()>>,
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
        return Err("请输入绝对路径，例如 /Users/你的用户名/Models/Uttervia；不支持 ~ 缩写".into());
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
    writing: Option<bool>,
    downloads: tauri::State<'_, ModelDownloads>,
) -> Result<DownloadStatus, String> {
    let config_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let root = owned_directory(Path::new(&directory), &config_dir)?;
    let guard = downloads
        .0
        .job
        .clone()
        .try_lock_owned()
        .map_err(|_| "已有模型正在下载")?;
    let (initial, _) = start_download(
        &downloads,
        root,
        source,
        writing.unwrap_or(false),
        false,
        guard,
    );
    Ok(initial)
}

fn start_download(
    downloads: &ModelDownloads,
    root: PathBuf,
    source: DownloadSource,
    writing: bool,
    automatic: bool,
    guard: tokio::sync::OwnedMutexGuard<()>,
) -> (
    DownloadStatus,
    tokio::task::JoinHandle<Result<PathBuf, String>>,
) {
    let files = if writing { &FILES[2..] } else { &FILES[..2] };
    downloads.0.cancel.store(false, Ordering::SeqCst);
    downloads.update(|status| {
        *status = DownloadStatus {
            id: uuid::Uuid::new_v4().to_string(),
            state: "downloading".into(),
            total: files.iter().map(|(_, size)| size).sum(),
            directory: root.to_string_lossy().into(),
            source: Some(source),
            writing,
            automatic,
            ..Default::default()
        }
    });
    let initial = downloads.status();
    let manager = downloads.clone();
    let job = tokio::spawn(async move {
        let _guard = guard;
        let existing = root.join(FOLDER);
        let result = if files
            .iter()
            .all(|(name, size)| valid_model_file(&existing.join(name), *size))
        {
            Ok(existing)
        } else {
            download(
                &manager,
                &root,
                source,
                files,
                if writing { "writing" } else { FOLDER },
            )
            .await
        };
        manager.update(|status| match &result {
            Ok(directory) => {
                status.state = "complete".into();
                status.downloaded = status.total;
                if writing {
                    status.polish_directory =
                        Some(directory.join(GEMMA_FOLDER).to_string_lossy().into());
                } else {
                    status.model = Some(model_entry(directory));
                }
            }
            Err(error) => {
                status.state = if manager.0.cancel.load(Ordering::SeqCst) {
                    "cancelled"
                } else {
                    "error"
                }
                .into();
                status.message = Some(error.clone());
            }
        });
        result
    });
    (initial, job)
}

fn has_writing_model(directory: &Path) -> bool {
    fn usable_weight(path: &Path) -> bool {
        let Ok(mut file) = std::fs::File::open(path) else {
            return false;
        };
        let mut bytes = [0; 8];
        if file.read_exact(&mut bytes).is_err() {
            return false;
        }
        let header_len = u64::from_le_bytes(bytes);
        (1..=16 * 1024 * 1024).contains(&header_len)
            && file
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() > header_len + 8)
    }
    if !directory.is_absolute()
        || !directory.join("config.json").is_file()
        || !(directory.join("tokenizer.json").is_file()
            || directory.join("tokenizer.model").is_file())
    {
        return false;
    }
    if usable_weight(&directory.join("model.safetensors")) {
        return true;
    }
    // User-selected MLX models can split parameters across several files.
    let index = std::fs::File::open(directory.join("model.safetensors.index.json"))
        .ok()
        .and_then(|file| serde_json::from_reader::<_, serde_json::Value>(file).ok());
    index
        .as_ref()
        .and_then(|v| v["weight_map"].as_object())
        .is_some_and(|map| {
            let shards: std::collections::HashSet<_> =
                map.values().filter_map(|v| v.as_str()).collect();
            !shards.is_empty()
                && shards.iter().all(|name| {
                    Path::new(name).file_name().and_then(|n| n.to_str()) == Some(*name)
                        && usable_weight(&directory.join(name))
                })
        })
}

pub(crate) fn available_writing_model(
    config: &LocalModelsConfig,
    app_data: &Path,
) -> Option<PathBuf> {
    let selected = PathBuf::from(&config.polish_model_dir);
    if has_writing_model(&selected) {
        return Some(selected);
    }
    [
        PathBuf::from(&config.download_dir),
        PathBuf::from(&config.root_dir),
        app_data.join("models"),
    ]
    .into_iter()
    .filter(|root| root.is_absolute())
    .flat_map(|root| {
        [
            root.join("writing").join(GEMMA_FOLDER),
            root.join(FOLDER).join(GEMMA_FOLDER),
            root.join(GEMMA_FOLDER),
        ]
    })
    .find(|directory| has_writing_model(directory))
}

impl ModelDownloads {
    pub(crate) async fn ensure_writing_model(
        &self,
        config: &LocalModelsConfig,
        app_data: &Path,
    ) -> Result<PathBuf, String> {
        if let Some(path) = available_writing_model(config, app_data) {
            return Ok(path);
        }

        // A download started in Settings may be ahead of us, including speech-only downloads.
        let pending = self.status();
        let guard = self.0.job.clone().lock_owned().await;
        if let Some(path) = available_writing_model(config, app_data) {
            return Ok(path);
        }
        let finished = self.status();
        if pending.state == "downloading" && pending.writing && pending.id == finished.id {
            if let Some(path) = finished
                .polish_directory
                .map(PathBuf::from)
                .filter(|p| has_writing_model(p))
            {
                return Ok(path);
            }
            if let Some(error) = finished.message {
                return Err(error);
            }
        }

        let source = match config.download_source.as_str() {
            "hf-mirror" => DownloadSource::HfMirror,
            "modelscope" => DownloadSource::Modelscope,
            _ => DownloadSource::HuggingFace,
        };
        let target = if config.download_dir.trim().is_empty() {
            app_data.join("models")
        } else {
            PathBuf::from(config.download_dir.trim())
        };
        let root = owned_directory(&target, app_data)?;
        let (_, job) = start_download(self, root, source, true, true, guard);
        job.await
            .map_err(|e| e.to_string())?
            .map(|directory| directory.join(GEMMA_FOLDER))
    }
}

async fn download(
    manager: &ModelDownloads,
    root: &Path,
    source: DownloadSource,
    files: &[(&str, u64)],
    folder: &str,
) -> Result<PathBuf, String> {
    let client = reqwest::Client::builder()
        .https_only(true)
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let urls: Vec<String> = files.iter().map(|(name, _)| source.url(name)).collect();
    download_into(manager, root, source, &client, files, &urls, folder).await
}

#[cfg(test)]
async fn download_files(
    manager: &ModelDownloads,
    root: &Path,
    source: DownloadSource,
    client: &reqwest::Client,
    files: &[(&str, u64)],
    urls: &[String],
) -> Result<LocalModelEntry, String> {
    download_into(manager, root, source, client, files, urls, FOLDER)
        .await
        .map(|dir| model_entry(&dir))
}

async fn download_into(
    manager: &ModelDownloads,
    root: &Path,
    source: DownloadSource,
    client: &reqwest::Client,
    files: &[(&str, u64)],
    urls: &[String],
    folder: &str,
) -> Result<PathBuf, String> {
    let final_dir = root.join(folder);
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
            return Ok(final_dir);
        }
        return Err(
            "目标目录已存在但模型不完整，请选择新的保存目录或手动检查已有文件；不会覆盖它们".into(),
        );
    }
    // A hidden staging directory is never returned by the model scanner.
    let staging = root.join(format!(".{folder}.download"));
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
        let tag_file = partial.with_extension("etag");
        let offset = match tokio::fs::symlink_metadata(&partial).await {
            Ok(meta) if !meta.is_file() => return Err("下载临时文件不是普通文件".into()),
            Ok(meta) => meta.len(),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
            Err(e) => return Err(e.to_string()),
        };
        if offset == expected && valid_model_file(&partial, expected) {
            tokio::fs::rename(&partial, &target)
                .await
                .map_err(|e| e.to_string())?;
            completed += expected;
            continue;
        }
        if std::fs::symlink_metadata(&tag_file).is_ok_and(|meta| !meta.is_file()) {
            return Err("下载版本信息不是普通文件".into());
        }
        let tag = tokio::fs::read_to_string(&tag_file)
            .await
            .unwrap_or_default();
        let resume = offset > 0 && offset < expected && tag.starts_with('"') && tag.ends_with('"');
        let mut request = client.get(&urls[index]);
        if resume {
            request = request
                .header("Range", format!("bytes={offset}-"))
                .header("If-Range", &tag);
        }
        let response = tokio::time::timeout(Duration::from_secs(30), request.send())
            .await
            .map_err(|_| "连接下载源超时，请重试或换源")?
            .map_err(|e| format!("连接下载源失败：{e}"))?;
        if !response.status().is_success() {
            return Err(format!("下载源返回 HTTP {}", response.status()));
        }
        let mut received = 0;
        if response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
            let expected_range = format!(
                "bytes {}-{}/{}",
                if resume { offset } else { 0 },
                expected - 1,
                expected
            );
            if response
                .headers()
                .get("Content-Range")
                .and_then(|v| v.to_str().ok())
                != Some(expected_range.as_str())
                || (resume
                    && response
                        .headers()
                        .get("ETag")
                        .and_then(|v| v.to_str().ok())
                        .is_some_and(|v| v != tag))
            {
                return Err("下载源返回的续传范围或文件版本不一致".into());
            }
            if resume {
                received = offset;
            }
        }
        if response
            .content_length()
            .is_some_and(|size| size != expected - received)
        {
            return Err("下载源文件大小与已核验版本不一致".into());
        }
        let mut options = tokio::fs::OpenOptions::new();
        options.write(true).create(true);
        #[cfg(unix)]
        options.custom_flags(libc::O_NOFOLLOW);
        if received == 0 {
            options.truncate(true);
        } else {
            options.append(true);
        }
        let mut output = options.open(&partial).await.map_err(|e| e.to_string())?;
        if let Some(etag) = response.headers().get("ETag").and_then(|v| v.to_str().ok()) {
            tokio::fs::write(&tag_file, etag)
                .await
                .map_err(|e| e.to_string())?;
        } else if received == 0 && tag_file.is_file() {
            tokio::fs::remove_file(&tag_file)
                .await
                .map_err(|e| e.to_string())?;
        }
        manager.update(|s| {
            s.file = name.into();
            s.downloaded = completed + received;
        });
        let mut stream = response.bytes_stream();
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
        if tag_file.exists() {
            tokio::fs::remove_file(tag_file)
                .await
                .map_err(|e| e.to_string())?;
        }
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
    tokio::fs::write(staging.join("SOURCE.txt"), format!("Original model: https://huggingface.co/Qwen/Qwen3-ASR-1.7B\nGGUF conversion by ggml-org: https://huggingface.co/{REPO}\nGemma original: https://huggingface.co/google/gemma-4-E2B-it\nMLX conversion by LM Studio community: https://huggingface.co/{GEMMA_REPO}\nLicense: Apache-2.0\nDownload source: {source:?}\nFiles are not modified by Uttervia.\n")).await.map_err(|e| e.to_string())?;
    if final_dir.exists() {
        return Err("目标模型目录已被创建，请检查后重试".into());
    }
    tokio::fs::rename(&staging, &final_dir)
        .await
        .map_err(|e| format!("无法完成模型保存：{e}"))?;
    Ok(final_dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn create_writing_model(dir: &Path) {
        std::fs::create_dir_all(dir).unwrap();
        std::fs::write(dir.join("config.json"), "{}").unwrap();
        std::fs::write(dir.join("tokenizer.json"), "{}").unwrap();
        let mut weights = 2_u64.to_le_bytes().to_vec();
        weights.extend_from_slice(b"{}x");
        std::fs::write(dir.join("model.safetensors"), weights).unwrap();
    }

    #[tokio::test]
    async fn selected_writing_model_is_used_offline_without_managing_its_directory() {
        let data = tempfile::tempdir().unwrap();
        let user_models = tempfile::tempdir().unwrap();
        create_writing_model(user_models.path());
        let config = LocalModelsConfig {
            polish_model_dir: user_models.path().to_string_lossy().into(),
            ..Default::default()
        };
        let manager = ModelDownloads::default();
        assert_eq!(
            manager
                .ensure_writing_model(&config, data.path())
                .await
                .unwrap(),
            user_models.path()
        );
        assert!(manager.status().id.is_empty());
        assert!(!data.path().join("models").exists());
        std::fs::write(user_models.path().join("model.safetensors"), b"").unwrap();
        assert!(available_writing_model(&config, data.path()).is_none());
    }

    #[tokio::test]
    async fn first_use_waits_for_active_job_and_rechecks_model_destination() {
        let data = tempfile::tempdir().unwrap();
        let downloads = tempfile::tempdir().unwrap();
        let manager = ModelDownloads::default();
        let guard = manager.0.job.clone().lock_owned().await;
        let config = LocalModelsConfig {
            download_dir: downloads.path().to_string_lossy().into(),
            ..Default::default()
        };
        let pending = manager.ensure_writing_model(&config, data.path());
        tokio::pin!(pending);
        assert!(
            tokio::time::timeout(Duration::from_millis(10), &mut pending)
                .await
                .is_err()
        );
        let model = downloads.path().join("writing").join(GEMMA_FOLDER);
        create_writing_model(&model);
        drop(guard);
        assert_eq!(pending.await.unwrap(), model);
        assert!(manager.status().id.is_empty());
    }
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
            std::env::temp_dir().join(format!("uttervia-download-test-{}", uuid::Uuid::new_v4()));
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
            std::env::temp_dir().join(format!("uttervia-download-test-{}", uuid::Uuid::new_v4()));
        let final_dir = root.join(FOLDER);
        std::fs::create_dir_all(final_dir.join("Qwen3-ASR-1.7B-Q8_0")).unwrap();
        std::fs::write(final_dir.join(FILES[0].0), b"original").unwrap();
        assert!(download(
            &ModelDownloads::default(),
            &root,
            DownloadSource::HuggingFace,
            FILES,
            FOLDER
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
            std::env::temp_dir().join(format!("uttervia-download-test-{}", uuid::Uuid::new_v4()));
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
    async fn resumes_only_at_validated_offsets_and_restarts_on_full_response() {
        use axum::{
            http::{HeaderMap, StatusCode},
            routing::get,
            Router,
        };
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let router = Router::new().route("/{mode}", get(|axum::extract::Path(mode): axum::extract::Path<String>, headers: HeaderMap| async move {
            assert_eq!(headers["range"], "bytes=4-");
            assert_eq!(headers["if-range"], "\"v1\"");
            match mode.as_str() {
                "resume" => (StatusCode::PARTIAL_CONTENT, [("content-range", "bytes 4-7/8"), ("etag", "\"v1\"")], "DATA"),
                "wrong" => (StatusCode::PARTIAL_CONTENT, [("content-range", "bytes 5-7/8"), ("etag", "\"v1\"")], "BAD"),
                _ => (StatusCode::OK, [("accept-ranges", "bytes"), ("etag", "\"v2\"")], "GGUFNEXT"),
            }
        }));
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        for mode in ["resume", "wrong", "replace"] {
            let root = tempfile::tempdir().unwrap();
            let staging = root.path().join(".recommended.download");
            std::fs::create_dir(&staging).unwrap();
            std::fs::write(staging.join("sample.gguf.part"), b"GGUF").unwrap();
            std::fs::write(staging.join("sample.gguf.etag"), b"\"v1\"").unwrap();
            let result = download_into(
                &ModelDownloads::default(),
                root.path(),
                DownloadSource::HuggingFace,
                &reqwest::Client::new(),
                &[("sample.gguf", 8)],
                &[format!("http://{address}/{mode}")],
                "recommended",
            )
            .await;
            if mode == "wrong" {
                assert!(result.is_err());
                assert!(!root.path().join("recommended").exists());
            } else {
                let contents = std::fs::read(result.unwrap().join("sample.gguf")).unwrap();
                assert_eq!(
                    contents,
                    if mode == "resume" {
                        b"GGUFDATA"
                    } else {
                        b"GGUFNEXT"
                    }
                );
            }
        }
        server.abort();
    }

    #[tokio::test]
    async fn cancellation_does_not_publish_a_partial_model() {
        let root =
            std::env::temp_dir().join(format!("uttervia-download-test-{}", uuid::Uuid::new_v4()));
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
