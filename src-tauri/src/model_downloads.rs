//! App-managed speech and writing model downloads. Existing model directories remain read-only.
mod catalog;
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
use tauri::{Emitter, Manager};
use tokio::io::AsyncWriteExt;

const REPO: &str = "ggml-org/Qwen3-ASR-1.7B-GGUF";
const GEMMA_REPO: &str = "lmstudio-community/gemma-4-E2B-it-MLX-4bit";
const GEMMA_FOLDER: &str = "gemma-4-E2B-it-MLX-4bit";
const FOLDER: &str = "recommended";
const SPEECH: &[&str] = &[
    "Qwen3-ASR-1.7B-Q8_0/Qwen3-ASR-1.7B-Q8_0.gguf",
    "Qwen3-ASR-1.7B-Q8_0/mmproj-Qwen3-ASR-1.7B-Q8_0.gguf",
];
const WRITING: &[&str] = &[
    "gemma-4-E2B-it-MLX-4bit/README.md",
    "gemma-4-E2B-it-MLX-4bit/chat_template.jinja",
    "gemma-4-E2B-it-MLX-4bit/config.json",
    "gemma-4-E2B-it-MLX-4bit/generation_config.json",
    "gemma-4-E2B-it-MLX-4bit/model.safetensors",
    "gemma-4-E2B-it-MLX-4bit/model.safetensors.index.json",
    "gemma-4-E2B-it-MLX-4bit/processor_config.json",
    "gemma-4-E2B-it-MLX-4bit/tokenizer.json",
    "gemma-4-E2B-it-MLX-4bit/tokenizer_config.json",
];

#[derive(Clone, Copy, Debug, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum DownloadSource {
    HuggingFace,
    HfMirror,
    Modelscope,
}

#[derive(Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct DownloadStatus {
    id: String,
    state: String,
    downloaded: u64,
    total: u64,
    file: String,
    directory: String,
    source: Option<DownloadSource>,
    writing: bool,
    message: Option<String>,
}
#[derive(Default)]
struct Inner {
    status: Mutex<DownloadStatus>,
    cancel: AtomicBool,
}
#[derive(Clone, Default)]
struct Transfer(Arc<Inner>);
impl Transfer {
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
            Err("下载已取消。".into())
        } else {
            Ok(())
        }
    }
    async fn wait_cancelled(&self) {
        while self.cancelled().is_ok() {
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
    }
}

#[derive(Default)]
struct Queue {
    tasks: Mutex<Vec<Transfer>>,
    job: Arc<tokio::sync::Mutex<()>>,
}
#[derive(Clone, Default)]
pub struct ModelDownloads(Arc<Queue>);
impl ModelDownloads {
    fn statuses(&self) -> Vec<DownloadStatus> {
        self.0
            .tasks
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .map(Transfer::status)
            .collect()
    }
    fn cancel(&self, id: &str) -> Result<(), String> {
        let tasks = self.0.tasks.lock().unwrap_or_else(|e| e.into_inner());
        let transfer = tasks
            .iter()
            .find(|t| t.status().id == id)
            .ok_or("下载任务已改变，请刷新。")?;
        transfer.update(|s| {
            if matches!(s.state.as_str(), "queued" | "downloading") {
                transfer.0.cancel.store(true, Ordering::SeqCst);
                if s.state == "queued" {
                    s.state = "cancelled".into();
                }
            }
        });
        Ok(())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadInfo {
    directory: String,
    engine_ready: bool,
    runtime_ready: bool,
    recommended_speech: bool,
    recommended_writing: bool,
    speech: Option<LocalModelEntry>,
    writing: Option<String>,
}

#[tauri::command]
pub async fn get_model_download_info(
    app: tauri::AppHandle,
    directory: Option<String>,
    models: tauri::State<'_, LocalModels>,
) -> Result<DownloadInfo, String> {
    let data = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let mut config = models.config();
    if let Some(dir) = directory {
        config.download_dir = dir;
    }
    let root = if config.download_dir.trim().is_empty() {
        data.join("models")
    } else {
        PathBuf::from(&config.download_dir)
    };
    let speech = existing_speech(&config, &root);
    let writing = available_writing_model(&config, &data).map(|p| p.to_string_lossy().into_owned());
    Ok(DownloadInfo {
        directory: root.to_string_lossy().into_owned(),
        engine_ready: models.asr_engine_available(),
        runtime_ready: models.writing_runtime_installed(),
        recommended_speech: recommended_dir(&root, false).is_some(),
        recommended_writing: recommended_dir(&root, true).is_some(),
        speech,
        writing,
    })
}

#[tauri::command]
pub async fn get_model_download_size(source: DownloadSource, writing: bool) -> Result<u64, String> {
    let client = catalog::client()?;
    Ok(catalog::total(
        &source.catalog(&client, writing).await?.files,
    ))
}

#[tauri::command]
pub fn get_model_download_status(
    downloads: tauri::State<'_, ModelDownloads>,
) -> Vec<DownloadStatus> {
    downloads.statuses()
}

#[tauri::command]
pub fn cancel_model_download(
    id: String,
    downloads: tauri::State<'_, ModelDownloads>,
) -> Result<(), String> {
    downloads.cancel(&id)
}

fn existing_speech(config: &LocalModelsConfig, root: &Path) -> Option<LocalModelEntry> {
    let path = Path::new(&config.asr_model_path);
    let fun = config.asr_engine == "fun-asr-nano";
    if let Some(dir) = path.parent().and_then(Path::parent) {
        if path == dir.join(SPEECH[0])
            && dir.join("sizes.json").exists()
            && Path::new(&config.asr_projector_path) == dir.join(SPEECH[1])
        {
            return installed(dir, SPEECH).then(|| model_entry(dir));
        }
    }
    if path.is_file()
        && (fun || (valid_existing(path) && valid_existing(Path::new(&config.asr_projector_path))))
    {
        return Some(LocalModelEntry {
            name: path.file_name()?.to_string_lossy().into(),
            kind: config.asr_engine.clone(),
            path: config.asr_model_path.clone(),
            projector_path: (!fun).then(|| config.asr_projector_path.clone()),
        });
    }
    let dir = root.join(FOLDER);
    installed(&dir, SPEECH).then(|| model_entry(&dir))
}

fn valid_existing(path: &Path) -> bool {
    path.metadata()
        .is_ok_and(|m| m.len() > 0 && valid_model_file(path, m.len()))
}
fn installed(dir: &Path, names: &[&str]) -> bool {
    if !dir.is_absolute() || !std::fs::symlink_metadata(dir).is_ok_and(|m| m.is_dir()) {
        return false;
    }
    let sizes = std::fs::read(dir.join("sizes.json")).ok();
    let Some(bytes) = sizes else {
        return names.iter().all(|name| valid_existing(&dir.join(name)));
    };
    let Ok(list) = serde_json::from_slice::<std::collections::BTreeMap<String, u64>>(&bytes) else {
        return false;
    };
    names.iter().all(|&name| {
        list.get(name)
            .is_some_and(|&size| valid_model_file(&dir.join(name), size))
    })
}

fn model_entry(directory: &Path) -> LocalModelEntry {
    LocalModelEntry {
        name: "Qwen3-ASR-1.7B-Q8_0".into(),
        kind: "qwen3-asr".into(),
        path: directory.join(SPEECH[0]).to_string_lossy().into(),
        projector_path: Some(directory.join(SPEECH[1]).to_string_lossy().into()),
    }
}

fn valid_model_file(path: &Path, size: u64) -> bool {
    let Ok(meta) = std::fs::symlink_metadata(path) else {
        return false;
    };
    if size == 0 || !meta.is_file() || meta.len() != size {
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
    speech: bool,
    writing: bool,
    downloads: tauri::State<'_, ModelDownloads>,
) -> Result<Vec<DownloadStatus>, String> {
    if !speech && !writing {
        return Err("请选择需要下载的模型。".into());
    }
    let config_dir = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let root = owned_directory(Path::new(&directory), &config_dir)?;
    let guard = downloads
        .0
        .job
        .clone()
        .try_lock_owned()
        .map_err(|_| "已有模型正在下载。")?;
    let before = app.state::<LocalModels>().config();
    let mut jobs = Vec::new();
    for (selected, kind) in [(speech, false), (writing, true)] {
        if selected {
            let job = Transfer::default();
            job.update(|s| {
                s.writing = kind;
                s.state = "queued".into();
                s.id = uuid::Uuid::new_v4().to_string();
                s.directory = root.to_string_lossy().into();
                s.source = Some(source);
            });
            jobs.push(job);
        }
    }
    let initial = jobs.iter().map(Transfer::status).collect();
    *downloads.0.tasks.lock().unwrap_or_else(|e| e.into_inner()) = jobs.clone();
    tokio::spawn(async move {
        let _guard = guard;
        for transfer in jobs {
            let writing = transfer.status().writing;
            if transfer.cancelled().is_err() {
                continue;
            }
            transfer.update(|s| s.state = "downloading".into());
            let result = install(&app, &transfer, &root, source, writing, &before).await;
            transfer.update(|s| match result {
                Ok(()) => {
                    s.state = "complete".into();
                    s.message = None;
                }
                Err(e) => {
                    s.state = if transfer.cancelled().is_err() {
                        "cancelled"
                    } else {
                        "error"
                    }
                    .into();
                    s.message = Some(e);
                }
            });
        }
    });
    Ok(initial)
}

fn recommended_dir(root: &Path, writing: bool) -> Option<PathBuf> {
    if writing {
        [root.join("writing"), root.join(FOLDER)]
            .into_iter()
            .find(|dir| installed(dir, WRITING))
    } else {
        let dir = root.join(FOLDER);
        installed(&dir, SPEECH).then_some(dir)
    }
}

async fn install(
    app: &tauri::AppHandle,
    transfer: &Transfer,
    root: &Path,
    source: DownloadSource,
    writing: bool,
    before: &LocalModelsConfig,
) -> Result<(), String> {
    let models = app.state::<LocalModels>();
    let old = recommended_dir(root, writing);
    let folder = if writing { "writing" } else { FOLDER };
    let dir = if let Some(dir) = old {
        dir
    } else {
        tokio::select! {
            _=transfer.wait_cancelled()=>return Err("下载已取消。".into()),
            result=download(transfer,root,source,writing,folder)=>result?,
        }
    };
    transfer.update(|s| {
        s.state = "preparing".into();
        s.file.clear();
    });
    let task = transfer.status();
    let store = app.state::<crate::storage::ConfigManager>();
    let saved = store
        .edit_local_models(|config| {
            if writing {
                if config.polish_model_dir != before.polish_model_dir {
                    return false;
                }
                config.polish_model_dir = dir.join(GEMMA_FOLDER).to_string_lossy().into();
            } else {
                if config.asr_model_path != before.asr_model_path
                    || config.asr_projector_path != before.asr_projector_path
                {
                    return false;
                }
                let entry = model_entry(&dir);
                config.asr_model_path = entry.path;
                config.asr_projector_path = entry.projector_path.unwrap();
                config.asr_engine = entry.kind;
            }
            config.download_source = match source {
                DownloadSource::HuggingFace => "hugging-face",
                DownloadSource::HfMirror => "hf-mirror",
                DownloadSource::Modelscope => "modelscope",
            }
            .into();
            config.download_dir = task.directory.clone();
            if config.root_dir.is_empty() {
                config.root_dir = task.directory.clone();
            }
            config.last_download_id = task.id;
            true
        })
        .map_err(|e| format!("无法保存模型设置：{e}"))?;
    if let Some(config) = saved {
        models.configure(config.clone());
        let _ = app.emit("config:patch", serde_json::json!({"local_models":config}));
        if writing {
            models.prepare_writing_runtime().await?;
        } else if store.load().await.map_err(|e| e.to_string())?.stt_provider == "local-model" {
            models
                .ensure_asr()
                .await
                .map_err(|e| format!("语音模型加载失败。{e}"))?;
        }
    }
    Ok(())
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
    if let Some(dir) = directory.parent() {
        if directory == dir.join(GEMMA_FOLDER) && dir.join("sizes.json").exists() {
            let Ok(bytes) = std::fs::read(dir.join("sizes.json")) else {
                return false;
            };
            let Ok(sizes) =
                serde_json::from_slice::<std::collections::BTreeMap<String, u64>>(&bytes)
            else {
                return false;
            };
            if !WRITING.iter().all(|&file| {
                sizes.get(file).is_some_and(|&len| {
                    dir.join(file)
                        .metadata()
                        .is_ok_and(|m| m.is_file() && m.len() == len)
                })
            }) {
                return false;
            }
        }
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

async fn download(
    manager: &Transfer,
    root: &Path,
    source: DownloadSource,
    writing: bool,
    folder: &str,
) -> Result<PathBuf, String> {
    let client = catalog::client()?;
    let snapshot = source.catalog(&client, writing).await?;
    manager.update(|s| s.total = catalog::total(&snapshot.files));
    download_into(
        manager,
        root,
        source,
        &client,
        &snapshot.files,
        &snapshot.urls,
        folder,
        &snapshot.revision,
    )
    .await
}

#[cfg(unix)]
fn free_bytes(path: &Path) -> Option<u64> {
    use std::os::unix::ffi::OsStrExt;
    let name = std::ffi::CString::new(path.as_os_str().as_bytes()).ok()?;
    let mut info = std::mem::MaybeUninit::<libc::statvfs>::uninit();
    // statvfs initializes the record on success. Both pointers live through the call.
    let stats = unsafe {
        if libc::statvfs(name.as_ptr(), info.as_mut_ptr()) != 0 {
            return None;
        }
        info.assume_init()
    };
    Some((stats.f_bavail as u64).saturating_mul(stats.f_frsize as u64))
}

fn check_space(path: &Path, needed: u64) -> Result<(), String> {
    #[cfg(unix)]
    if let Some(free) = free_bytes(path).filter(|n| *n < needed) {
        return Err(format!(
            "磁盘空间不足，还需释放 {:.2} GB。",
            (needed - free) as f64 / 1e9
        ));
    }
    Ok(())
}

fn response_range(header: &str, start: u64, expected: u64) -> Option<u64> {
    let (range, total) = header.strip_prefix("bytes ")?.split_once('/')?;
    let total = total.parse::<u64>().ok()?;
    if total <= start
        || (expected > 0 && total != expected)
        || range != format!("{start}-{}", total - 1)
    {
        return None;
    }
    Some(total)
}

#[cfg(test)]
async fn download_files(
    manager: &Transfer,
    root: &Path,
    source: DownloadSource,
    client: &reqwest::Client,
    files: &[(&str, u64)],
    urls: &[String],
) -> Result<LocalModelEntry, String> {
    download_into(manager, root, source, client, files, urls, FOLDER, "")
        .await
        .map(|dir| model_entry(&dir))
}

async fn download_into(
    manager: &Transfer,
    root: &Path,
    source: DownloadSource,
    client: &reqwest::Client,
    files: &[(&str, u64)],
    urls: &[String],
    folder: &str,
    revision: &str,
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
        if files.iter().all(|(file, size)| {
            if *size == 0 {
                valid_existing(&final_dir.join(file))
            } else {
                valid_model_file(&final_dir.join(file), *size)
            }
        }) {
            return Ok(final_dir);
        }
        return Err("该目录中的模型不完整，请选择其他保存目录。".into());
    }
    // A hidden staging directory is never returned by the model scanner.
    let staging = if revision.is_empty() {
        root.join(format!(".{folder}.download"))
    } else {
        // The mirror can share a Hugging Face snapshot. Resume still requires a matching strong ETag.
        let origin = match source {
            DownloadSource::Modelscope => "Modelscope",
            _ => "HuggingFace",
        };
        root.join(format!(".{folder}.{origin}.{revision}.download"))
    };
    if let Ok(meta) = std::fs::symlink_metadata(&staging) {
        if !meta.is_dir() {
            return Err("下载临时目录被其他文件或符号链接占用".into());
        }
    }
    tokio::fs::create_dir_all(&staging)
        .await
        .map_err(|e| e.to_string())?;
    let required = files
        .iter()
        .map(|(name, len)| {
            if *len == 0 || valid_model_file(&staging.join(name), *len) {
                return 0;
            }
            let part = staging.join(format!("{name}.part"));
            let offset = std::fs::symlink_metadata(part)
                .ok()
                .filter(|m| m.is_file())
                .map_or(0, |m| m.len());
            len.saturating_sub(offset)
        })
        .sum();
    check_space(root, required)?;
    let mut completed = 0;
    let mut sizes = std::collections::BTreeMap::new();
    for (index, &(name, expected)) in files.iter().enumerate() {
        manager.cancelled()?;
        manager.update(|s| {
            s.file = name.into();
            s.downloaded = completed;
        });
        sizes.insert(name, expected);
        let target = staging.join(name);
        let parent = target.parent().ok_or("模型路径无效")?;
        if std::fs::symlink_metadata(parent).is_ok_and(|meta| !meta.is_dir()) {
            return Err("模型临时子目录不能是符号链接或其他文件".into());
        }
        tokio::fs::create_dir_all(parent)
            .await
            .map_err(|e| e.to_string())?;
        if expected == 0 && valid_existing(&target) {
            let size = std::fs::metadata(&target).map_err(|e| e.to_string())?.len();
            sizes.insert(name, size);
            completed += size;
            continue;
        }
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
        // Retry interrupted transfers against the same snapshot. Re-read the
        // actual offset and require a strong validator before appending.
        let mut retries = 0;
        'file: loop {
            let offset = match tokio::fs::symlink_metadata(&partial).await {
                Ok(meta) if !meta.is_file() => return Err("下载临时文件不是普通文件".into()),
                Ok(meta) => meta.len(),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => 0,
                Err(e) => return Err(e.to_string()),
            };
            if offset > 0 && offset == expected && valid_model_file(&partial, expected) {
                tokio::fs::rename(&partial, &target)
                    .await
                    .map_err(|e| e.to_string())?;
                completed += expected;
                manager.update(|s| s.downloaded = completed);
                break 'file;
            }
            if std::fs::symlink_metadata(&tag_file).is_ok_and(|meta| !meta.is_file()) {
                return Err("下载版本信息不是普通文件".into());
            }
            let tag = tokio::fs::read_to_string(&tag_file)
                .await
                .unwrap_or_default();
            let resume = offset > 0
                && (expected == 0 || offset < expected)
                && tag.len() > 1
                && tag.starts_with('"')
                && tag.ends_with('"');
            let mut request = client
                .get(&urls[index])
                .header("Accept-Encoding", "identity");
            if resume {
                request = request
                    .header("Range", format!("bytes={offset}-"))
                    .header("If-Range", &tag);
            }
            let response = tokio::time::timeout(Duration::from_secs(30), request.send())
                .await
                .map_err(|_| "连接下载源超时，请重试或换源")?
                .map_err(|e| format!("连接下载源失败，请重试或换源。{}", e.without_url()))?;
            if !response.status().is_success() {
                if resume && response.status() == reqwest::StatusCode::RANGE_NOT_SATISFIABLE {
                    tokio::fs::remove_file(&tag_file)
                        .await
                        .map_err(|e| e.to_string())?;
                    continue 'file;
                }
                return Err(format!(
                    "下载失败，请重试或切换下载源。HTTP {}",
                    response.status()
                ));
            }
            let mut received = 0;
            let mut expected = expected;
            if response.status() == reqwest::StatusCode::PARTIAL_CONTENT {
                received = if resume { offset } else { 0 };
                let full = response
                    .headers()
                    .get("Content-Range")
                    .and_then(|v| v.to_str().ok())
                    .and_then(|header| response_range(header, received, expected));
                if resume
                    && response.headers().get("ETag").and_then(|v| v.to_str().ok()) != Some(&tag)
                {
                    tokio::fs::remove_file(&tag_file)
                        .await
                        .map_err(|e| e.to_string())?;
                    continue 'file;
                }
                expected = full.ok_or("续传位置有误，请切换下载源。")?;
            } else if response.status() != reqwest::StatusCode::OK {
                return Err("下载源未返回模型文件，请切换下载源。".into());
            }
            if let Some(length) = response.content_length() {
                if expected == 0 {
                    expected = length;
                }
                if length == 0 || length != expected - received {
                    return Err(format!(
                        "文件大小不符，请重试或切换下载源。{name} 预计 {} 字节，收到 {length} 字节。",
                        expected - received
                    ));
                }
            }
            check_space(root, expected.saturating_sub(received))?;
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
            let strong_tag = response
                .headers()
                .get("ETag")
                .and_then(|v| v.to_str().ok())
                .filter(|s| s.len() > 1 && s.starts_with('"') && s.ends_with('"'));
            if let Some(etag) = strong_tag {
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
            let can_resume = strong_tag.is_some();
            let mut stream = response.bytes_stream();
            let mut progress = Instant::now();
            loop {
                manager.cancelled()?;
                let next = tokio::time::timeout(Duration::from_secs(30), stream.next()).await;
                let chunk = match next {
                    Ok(None) => break,
                    Ok(Some(Ok(chunk))) => chunk,
                    failure => {
                        output.flush().await.map_err(|e| e.to_string())?;
                        drop(output);
                        if retries < 3 && received > 0 && received < expected && can_resume {
                            retries += 1;
                            manager.update(|s| s.downloaded = completed + received);
                            tokio::time::sleep(Duration::from_secs(retries)).await;
                            manager.cancelled()?;
                            continue 'file;
                        }
                        return Err(if failure.is_err() {
                            "连接超时，请重试或切换下载源。"
                        } else {
                            "下载中断，请重试或切换下载源。"
                        }
                        .into());
                    }
                };
                received += chunk.len() as u64;
                if (expected != 0 && received > expected) || received > 32 * 1024 * 1024 * 1024 {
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
            if expected == 0 {
                expected = received;
            }
            if received == 0 || received != expected || !valid_model_file(&partial, expected) {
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
            sizes.insert(name, expected);
            completed += expected;
            manager.update(|s| s.downloaded = completed);
            break 'file;
        }
    }
    manager.cancelled()?;
    // Include upstream terms and conversion attribution alongside the model bundle.
    for name in ["LICENSE.txt", "SOURCE.txt", "sizes.json"] {
        if std::fs::symlink_metadata(staging.join(name)).is_ok_and(|meta| !meta.is_file()) {
            return Err("模型许可或来源文件被符号链接或目录占用".into());
        }
    }
    tokio::fs::write(
        staging.join("sizes.json"),
        serde_json::to_vec(&sizes).map_err(|e| e.to_string())?,
    )
    .await
    .map_err(|e| e.to_string())?;
    tokio::fs::write(
        staging.join("LICENSE.txt"),
        include_str!("../../licenses/Qwen3-ASR-APACHE-2.0.txt"),
    )
    .await
    .map_err(|e| e.to_string())?;
    tokio::fs::write(staging.join("SOURCE.txt"), format!("Original model: https://huggingface.co/Qwen/Qwen3-ASR-1.7B\nGGUF conversion by ggml-org: https://huggingface.co/{REPO}\nGemma original: https://huggingface.co/google/gemma-4-E2B-it\nMLX conversion by LM Studio community: https://huggingface.co/{GEMMA_REPO}\nLicense: Apache-2.0\nDownload source: {source:?}\nRevision: {revision}\nFiles are not modified by Uttervia.\n")).await.map_err(|e| e.to_string())?;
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

    #[tokio::test]
    #[ignore = "downloads both models into a dedicated, caller-specified test directory"]
    async fn live_model_install() {
        let root = PathBuf::from(
            std::env::var_os("UTTERVIA_TEST_MODELS").expect("set an isolated model directory"),
        );
        assert!(root.is_absolute() && root.is_dir());
        for writing in [false, true] {
            let folder = if writing { "writing" } else { FOLDER };
            let job = Transfer::default();
            let dir = download(&job, &root, DownloadSource::HuggingFace, writing, folder)
                .await
                .unwrap();
            let files = if writing { WRITING } else { SPEECH };
            assert!(installed(&dir, files));
            eprintln!("{folder} complete: {} files", files.len());
        }
    }

    #[test]
    fn cancelling_one_job_does_not_cancel_its_sibling() {
        let jobs = ModelDownloads::default();
        let speech = Transfer::default();
        let writing = Transfer::default();
        speech.update(|s| {
            s.id = "asr".into();
            s.state = "downloading".into()
        });
        writing.update(|s| {
            s.id = "text".into();
            s.state = "queued".into();
            s.writing = true;
        });
        *jobs.0.tasks.lock().unwrap() = vec![speech.clone(), writing.clone()];
        jobs.cancel("text").unwrap();
        assert!(speech.cancelled().is_ok());
        assert!(writing.cancelled().is_err());
        assert_eq!(jobs.statuses()[1].state, "cancelled");
        assert!(jobs.cancel("old").is_err());
    }
    #[tokio::test]
    async fn unknown_length_records_observed_size_and_rejects_truncated_install() {
        use axum::{body::Body, routing::get, Router};
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let router = Router::new().route(
            "/file",
            get(|| async {
                Body::from_stream(futures_util::stream::iter([Ok::<_, std::io::Error>(
                    "GGUFcontent",
                )]))
            }),
        );
        let server = tokio::spawn(async move { axum::serve(listener, router).await.unwrap() });
        let root = tempfile::tempdir().unwrap();
        let url = format!("http://{addr}/file");
        let files = [(SPEECH[0], 0), (SPEECH[1], 0)];
        let dir = download_into(
            &Transfer::default(),
            root.path(),
            DownloadSource::HuggingFace,
            &reqwest::Client::new(),
            &files,
            &[url.clone(), url],
            FOLDER,
            "revision",
        )
        .await
        .unwrap();
        assert!(installed(&dir, SPEECH));
        let config = LocalModelsConfig {
            asr_model_path: dir.join(SPEECH[0]).to_string_lossy().into(),
            asr_projector_path: dir.join(SPEECH[1]).to_string_lossy().into(),
            ..Default::default()
        };
        assert!(existing_speech(&config, root.path()).is_some());
        std::fs::write(dir.join(SPEECH[1]), b"GGUF").unwrap();
        assert!(existing_speech(&config, root.path()).is_none());
        server.abort();
    }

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
        assert_eq!(
            available_writing_model(&config, data.path()).unwrap(),
            user_models.path()
        );
        assert!(!data.path().join("models").exists());
        std::fs::write(user_models.path().join("model.safetensors"), b"").unwrap();
        assert!(available_writing_model(&config, data.path()).is_none());
    }
    #[tokio::test]
    async fn unselected_writing_model_never_downloads_on_first_use() {
        let data = tempfile::tempdir().unwrap();
        let models = LocalModels::new(
            data.path().join("runtime"),
            data.path().join("engines"),
            data.path().to_owned(),
        );
        assert!(models
            .prepare_writing_runtime()
            .await
            .unwrap_err()
            .contains("下载文字处理模型"));
        assert!(!data.path().join("models").exists());
    }
    #[test]
    fn source_urls_use_the_verified_repository_and_separate_hosts() {
        assert!(DownloadSource::HuggingFace
            .url(SPEECH[0], "r")
            .starts_with("https://huggingface.co/ggml-org/"));
        assert!(DownloadSource::HfMirror
            .url(SPEECH[0], "r")
            .starts_with("https://hf-mirror.com/ggml-org/"));
        assert!(DownloadSource::Modelscope
            .url(SPEECH[1], "r")
            .contains("/resolve/r/mmproj-Qwen3-ASR-1.7B-Q8_0.gguf"));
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
        std::fs::write(final_dir.join(SPEECH[0]), b"original").unwrap();
        assert!(download_files(
            &Transfer::default(),
            &root,
            DownloadSource::HuggingFace,
            &reqwest::Client::new(),
            &[(SPEECH[0], 8)],
            &[]
        )
        .await
        .unwrap_err()
        .contains("其他保存目录"));
        assert_eq!(
            std::fs::read(final_dir.join(SPEECH[0])).unwrap(),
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
            (SPEECH[0], 8),
            (SPEECH[1], 8),
            ("gemma-4-E2B-it-MLX-4bit/config.json", 2),
            ("gemma-4-E2B-it-MLX-4bit/model.safetensors", 14),
        ];
        let urls: Vec<_> = ["asr", "missing", "config", "tensor"]
            .iter()
            .map(|route| format!("http://{address}/{route}"))
            .collect();
        let manager = Transfer::default();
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
                &Transfer::default(),
                root.path(),
                DownloadSource::HuggingFace,
                &reqwest::Client::new(),
                &[("sample.gguf", 8)],
                &[format!("http://{address}/{mode}")],
                "recommended",
                "",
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
    async fn interrupted_body_retries_only_the_remaining_bytes() {
        use tokio::io::AsyncReadExt;
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let server = tokio::spawn(async move {
            for retry in [false, true] {
                let (mut socket, _) = listener.accept().await.unwrap();
                let mut request = Vec::new();
                while !request.ends_with(b"\r\n\r\n") {
                    request.push(socket.read_u8().await.unwrap());
                }
                let headers = String::from_utf8(request).unwrap().to_ascii_lowercase();
                let response = if retry {
                    assert!(headers.contains("range: bytes=4-"));
                    assert!(headers.contains("if-range: \"v1\""));
                    "HTTP/1.1 206 Partial Content\r\nContent-Length: 4\r\nContent-Range: bytes 4-7/8\r\nETag: \"v1\"\r\nConnection: close\r\n\r\nDATA"
                } else {
                    "HTTP/1.1 200 OK\r\nContent-Length: 8\r\nETag: \"v1\"\r\nConnection: close\r\n\r\nGGUF"
                };
                socket.write_all(response.as_bytes()).await.unwrap();
                socket.shutdown().await.unwrap();
            }
        });
        let root = tempfile::tempdir().unwrap();
        let dir = download_into(
            &Transfer::default(),
            root.path(),
            DownloadSource::HuggingFace,
            &reqwest::Client::new(),
            &[("sample.gguf", 8)],
            &[format!("http://{address}/sample")],
            FOLDER,
            "revision",
        )
        .await
        .unwrap();
        server.await.unwrap();
        assert_eq!(std::fs::read(dir.join("sample.gguf")).unwrap(), b"GGUFDATA");
    }

    #[tokio::test]
    async fn cancellation_does_not_publish_a_partial_model() {
        let root =
            std::env::temp_dir().join(format!("uttervia-download-test-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&root).unwrap();
        let manager = Transfer::default();
        manager.0.cancel.store(true, Ordering::SeqCst);
        let error = download_files(
            &manager,
            &root,
            DownloadSource::HuggingFace,
            &reqwest::Client::new(),
            &[(SPEECH[0], 8)],
            &[],
        )
        .await
        .unwrap_err();
        assert!(error.contains("取消"));
        assert!(!root.join(FOLDER).exists());
        std::fs::remove_dir_all(root).unwrap();
    }
}
