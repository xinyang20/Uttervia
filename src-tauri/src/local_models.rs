//! App-owned inference processes. Model files are opened in place and never copied.
mod writing_runtime;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, Mutex, Weak};
use std::time::Duration;
pub use writing_runtime::WritingRuntimeStatus;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader, Lines};
use tokio::process::{Child, ChildStdin, ChildStdout, Command};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default)]
pub struct LocalModelsConfig {
    pub download_source: String,
    pub download_dir: String,
    pub last_download_id: String,
    pub root_dir: String,
    pub asr_model_path: String,
    pub asr_projector_path: String,
    pub asr_engine: String,
    pub polish_model_dir: String,
    pub llama_server_path: String,
}

impl Default for LocalModelsConfig {
    fn default() -> Self {
        Self {
            download_source: "hugging-face".into(),
            download_dir: String::new(),
            last_download_id: String::new(),
            root_dir: String::new(),
            asr_model_path: String::new(),
            asr_projector_path: String::new(),
            asr_engine: "qwen3-asr".into(),
            polish_model_dir: String::new(),
            llama_server_path: String::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalModelEntry {
    pub name: String,
    pub kind: String,
    pub path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub projector_path: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ModelStatus {
    pub state: String,
    pub model_path: String,
    pub message: Option<String>,
}

impl Default for ModelStatus {
    fn default() -> Self {
        Self {
            state: "unloaded".into(),
            model_path: String::new(),
            message: None,
        }
    }
}

#[derive(Debug, Clone, Default, Serialize)]
pub struct LocalModelStatus {
    pub asr: ModelStatus,
    pub polish: ModelStatus,
}

struct AsrProcess {
    child: Arc<Mutex<Child>>,
    model_path: String,
    projector_path: String,
    engine: String,
    url: String,
    client: reqwest::Client,
    key: String,
    // Keep the private Unix socket directory alive for the lifetime of the engine.
    _socket_dir: Option<tempfile::TempDir>,
}

struct PolishProcess {
    child: Arc<Mutex<Child>>,
    input: ChildStdin,
    output: Lines<BufReader<ChildStdout>>,
    model_path: String,
}

struct Inner {
    downloads: crate::model_downloads::ModelDownloads,
    writing: writing_runtime::WritingRuntime,
    config: Mutex<LocalModelsConfig>,
    status: Mutex<LocalModelStatus>,
    asr: tokio::sync::Mutex<Option<AsrProcess>>,
    polish: tokio::sync::Mutex<Option<PolishProcess>>,
    children: Mutex<Vec<Weak<Mutex<Child>>>>,
    pub runtime_dir: PathBuf,
    pub engine_dir: PathBuf,
    log_dir: PathBuf,
}

#[derive(Clone)]
pub struct LocalModels(Arc<Inner>);

impl LocalModels {
    pub fn new(runtime_dir: PathBuf, engine_dir: PathBuf, log_dir: PathBuf) -> Self {
        Self(Arc::new(Inner {
            downloads: Default::default(),
            writing: writing_runtime::WritingRuntime::new(&runtime_dir, &log_dir),
            config: Mutex::new(LocalModelsConfig::default()),
            status: Mutex::new(LocalModelStatus::default()),
            asr: tokio::sync::Mutex::new(None),
            polish: tokio::sync::Mutex::new(None),
            children: Mutex::new(Vec::new()),
            runtime_dir,
            engine_dir,
            log_dir,
        }))
    }

    pub fn discover(app: &tauri::AppHandle) -> Result<Self, String> {
        use tauri::Manager;
        let resource = app.path().resource_dir().map_err(|e| e.to_string())?;
        let executable = std::env::current_exe().map_err(|e| e.to_string())?;
        let project = executable
            .ancestors()
            .find(|p| p.join("runtime/worker.py").is_file());
        let packaged = executable
            .parent()
            .is_some_and(|p| p.ends_with("Contents/MacOS"));
        let (runtime, engines) = if packaged || resource.join("runtime/worker.py").is_file() {
            (resource.join("runtime"), resource.join("engines"))
        } else {
            match project {
                Some(root) => (root.join("runtime"), root.join("work/runtime")),
                None => (resource.join("runtime"), resource.join("engines")),
            }
        };
        let logs = app.path().app_data_dir().map_err(|e| e.to_string())?;
        Ok(Self::new(runtime, engines, logs))
    }

    pub fn downloads(&self) -> crate::model_downloads::ModelDownloads {
        self.0.downloads.clone()
    }

    pub fn configure(&self, config: LocalModelsConfig) {
        *self.0.config.lock().unwrap_or_else(|e| e.into_inner()) = config;
    }

    pub fn config(&self) -> LocalModelsConfig {
        self.0
            .config
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    pub fn status(&self) -> LocalModelStatus {
        self.0
            .status
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone()
    }

    fn track_child(&self, child: Child) -> Arc<Mutex<Child>> {
        let child = Arc::new(Mutex::new(child));
        let mut children = self.0.children.lock().unwrap_or_else(|e| e.into_inner());
        children.retain(|child| child.strong_count() > 0);
        children.push(Arc::downgrade(&child));
        child
    }

    fn interrupt_active_children(&self) {
        for child in self
            .0
            .children
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .iter()
            .filter_map(Weak::upgrade)
        {
            // The ASR supervisor owns stdin until shutdown. The writing worker
            // has already moved its stdin into PolishProcess.
            #[cfg(unix)]
            if child
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .stdin
                .take()
                .is_some()
            {
                continue;
            }
            stop_child(&child);
        }
    }

    fn set_status(&self, asr: bool, state: &str, path: &str, message: Option<String>) {
        let mut status = self.0.status.lock().unwrap_or_else(|e| e.into_inner());
        let target = if asr {
            &mut status.asr
        } else {
            &mut status.polish
        };
        *target = ModelStatus {
            state: state.into(),
            model_path: path.into(),
            message,
        };
    }

    fn log_file(&self, name: &str) -> Result<std::fs::File, String> {
        std::fs::create_dir_all(&self.0.log_dir).map_err(|e| e.to_string())?;
        std::fs::File::create(self.0.log_dir.join(name)).map_err(|e| e.to_string())
    }

    pub fn asr_engine_available(&self) -> bool {
        let custom = self.config().llama_server_path;
        if custom.is_empty() {
            self.0.engine_dir.join("llama/llama-server").is_file()
        } else {
            Path::new(&custom).is_file()
        }
    }

    pub async fn load_all(&self) -> Result<LocalModelStatus, String> {
        let config = self.config();
        let (asr, polish) = tokio::join!(
            async {
                if config.asr_model_path.is_empty() {
                    Ok(())
                } else {
                    self.ensure_asr().await
                }
            },
            async {
                if config.polish_model_dir.is_empty() {
                    Ok(())
                } else {
                    self.ensure_polish().await
                }
            },
        );
        asr?;
        polish?;
        Ok(self.status())
    }

    pub async fn ensure_asr(&self) -> Result<(), String> {
        let config = self.config();
        let mut process = self.0.asr.lock().await;
        if config.asr_engine == "fun-asr-nano" {
            if let Some(previous) = process.take() {
                stop_asr(&previous.child).await;
            }
            if !Path::new(&config.asr_model_path).is_file()
                || !self.0.engine_dir.join("audio/audiocpp_cli").is_file()
            {
                return Err("未找到所选语音模型或其运行组件".into());
            }
            self.set_status(true, "ready", &config.asr_model_path, None);
            return Ok(());
        }
        if let Some(current) = process.as_mut() {
            if current.model_path == config.asr_model_path
                && current.projector_path == config.asr_projector_path
                && current.engine == config.asr_engine
                && current
                    .child
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .try_wait()
                    .map_err(|e| e.to_string())?
                    .is_none()
            {
                return Ok(());
            }
        }
        if let Some(previous) = process.take() {
            stop_asr(&previous.child).await;
        }
        self.set_status(true, "loading", &config.asr_model_path, None);
        match self.spawn_asr(&config).await {
            Ok(loaded) => {
                *process = Some(loaded);
                self.set_status(true, "ready", &config.asr_model_path, None);
                Ok(())
            }
            Err(error) => {
                self.set_status(true, "error", &config.asr_model_path, Some(error.clone()));
                Err(error)
            }
        }
    }

    async fn spawn_asr(&self, config: &LocalModelsConfig) -> Result<AsrProcess, String> {
        if !Path::new(&config.asr_model_path).is_file() {
            return Err("请选择已有的语音识别 GGUF 文件".into());
        }
        let (host, port, url, client, socket_dir) = private_asr_transport()?;
        let key = uuid::Uuid::new_v4().simple().to_string();
        let mut command = {
            if !Path::new(&config.asr_projector_path).is_file() {
                return Err("Qwen3-ASR 需要同版本的 mmproj GGUF 文件".into());
            }
            let binary = if config.llama_server_path.trim().is_empty() {
                self.0.engine_dir.join("llama/llama-server")
            } else {
                PathBuf::from(&config.llama_server_path)
            };
            let mut command =
                supervised_asr_command(&binary, socket_dir.as_ref().map(|dir| dir.path()));
            command.args([
                "--model",
                &config.asr_model_path,
                "--mmproj",
                &config.asr_projector_path,
                "--host",
                &host,
                "--port",
                &port.to_string(),
                "--alias",
                "local-asr",
                "--ctx-size",
                "8192",
                "--parallel",
                "1",
                "--n-gpu-layers",
                "99",
                "--no-webui",
                "--n-predict",
                "512",
            ]);
            command
        };
        command.env("LLAMA_API_KEY", &key);
        let log = self.log_file("local-asr.log")?;
        command.stdout(Stdio::null()).stderr(log).kill_on_drop(true);
        #[cfg(unix)]
        command.process_group(0);
        let child = self.track_child(
            command
                .spawn()
                .map_err(|e| format!("无法启动识别引擎：{e}。请准备项目内运行时或选择引擎路径"))?,
        );
        for _ in 0..1800 {
            if let Some(status) = child
                .lock()
                .unwrap_or_else(|e| e.into_inner())
                .try_wait()
                .map_err(|e| e.to_string())?
            {
                return Err(format!(
                    "识别引擎退出（{status}），详情见 {}",
                    self.0.log_dir.join("local-asr.log").display()
                ));
            }
            if client
                .get(format!("{url}/health"))
                .bearer_auth(&key)
                .timeout(Duration::from_secs(1))
                .send()
                .await
                .is_ok_and(|r| r.status().is_success())
            {
                return Ok(AsrProcess {
                    child,
                    model_path: config.asr_model_path.clone(),
                    projector_path: config.asr_projector_path.clone(),
                    engine: config.asr_engine.clone(),
                    url,
                    client,
                    key,
                    _socket_dir: socket_dir,
                });
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        Err("识别模型加载超时，请查看 local-asr.log".into())
    }

    pub async fn transcribe(&self, wav: Vec<u8>, language: Option<&str>) -> Result<String, String> {
        self.transcribe_with_prompt(wav, language, None).await
    }

    pub async fn transcribe_with_prompt(
        &self,
        wav: Vec<u8>,
        language: Option<&str>,
        prompt: Option<&str>,
    ) -> Result<String, String> {
        self.ensure_asr().await?;
        let config = self.config();
        if config.asr_engine == "fun-asr-nano" {
            let dir = private_tempdir()?;
            let input = dir.path().join("input.wav");
            let output = dir.path().join("text.txt");
            tokio::fs::write(&input, wav)
                .await
                .map_err(|e| e.to_string())?;
            let mut cmd = Command::new(self.0.engine_dir.join("audio/audiocpp_cli"));
            cmd.args([
                "--task",
                "asr",
                "--family",
                "fun_asr_nano",
                "--mode",
                "offline",
                "--backend",
                "metal",
                "--model",
            ])
            .arg(&config.asr_model_path)
            .arg("--audio")
            .arg(input)
            .arg("--text-out")
            .arg(&output)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .kill_on_drop(true);
            if let Some(lang) = language.filter(|s| !s.is_empty() && *s != "multi") {
                cmd.arg("--language").arg(lang);
            }
            let status = tokio::time::timeout(Duration::from_secs(120), cmd.status())
                .await
                .map_err(|_| "本机识别超时".to_string())?
                .map_err(|e| e.to_string())?;
            if !status.success() {
                return Err(format!("本机识别失败（{status}）"));
            }
            return tokio::fs::read_to_string(output)
                .await
                .map(|s| clean_asr_text(&s))
                .map_err(|e| e.to_string());
        }
        let process = self.0.asr.lock().await;
        let process = process.as_ref().ok_or("识别模型未加载")?;
        let part = reqwest::multipart::Part::bytes(wav)
            .file_name("speech.wav")
            .mime_str("audio/wav")
            .map_err(|e| e.to_string())?;
        let mut form = reqwest::multipart::Form::new()
            .text("model", "local-asr")
            .text("response_format", "json")
            .part("file", part);
        if let Some(language) = language.filter(|l| !l.is_empty() && *l != "multi") {
            form = form.text("language", language.to_string());
        }
        if let Some(prompt) = prompt.filter(|p| !p.trim().is_empty()) {
            form = form.text("prompt", prompt.to_string());
        }
        let response = process
            .client
            .post(format!("{}/v1/audio/transcriptions", process.url))
            .bearer_auth(&process.key)
            .multipart(form)
            .timeout(Duration::from_secs(120))
            .send()
            .await
            .map_err(|e| format!("本机识别请求失败：{e}"))?;
        let status = response.status();
        let body: Value = response
            .json()
            .await
            .map_err(|e| format!("识别响应不是 JSON：{e}"))?;
        if !status.is_success() {
            return Err(format!("本机识别失败（{status}）：{body}"));
        }
        let text = body
            .get("text")
            .and_then(Value::as_str)
            .ok_or("识别响应缺少 text 字段")?;
        Ok(clean_asr_text(text))
    }

    pub async fn ensure_polish(&self) -> Result<(), String> {
        let mut config = self.config();
        config.polish_model_dir = self
            .prepare_writing(&config)
            .await?
            .to_string_lossy()
            .into();
        let mut process = self.0.polish.lock().await;
        if let Some(current) = process.as_mut() {
            if current.model_path == config.polish_model_dir
                && current
                    .child
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .try_wait()
                    .map_err(|e| e.to_string())?
                    .is_none()
            {
                return Ok(());
            }
        }
        if let Some(previous) = process.take() {
            stop_child(&previous.child);
        }
        self.set_status(false, "loading", &config.polish_model_dir, None);
        let result = self.spawn_polish(&config).await;
        match result {
            Ok(loaded) => {
                *process = Some(loaded);
                self.set_status(false, "ready", &config.polish_model_dir, None);
                Ok(())
            }
            Err(error) => {
                self.set_status(
                    false,
                    "error",
                    &config.polish_model_dir,
                    Some(error.clone()),
                );
                Err(error)
            }
        }
    }

    async fn spawn_polish(&self, config: &LocalModelsConfig) -> Result<PolishProcess, String> {
        if !Path::new(&config.polish_model_dir)
            .join("config.json")
            .is_file()
        {
            return Err("请在“设置 → 本地模型”下载文字模型，或选择已有的 Gemma 模型目录".into());
        }
        let mut command = self.0.writing.offline_command()?;
        command
            .arg(self.0.runtime_dir.join("worker.py"))
            .env("HF_HUB_OFFLINE", "1")
            .env("TRANSFORMERS_OFFLINE", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(self.log_file("local-polish.log")?)
            .kill_on_drop(true);
        #[cfg(unix)]
        command.process_group(0);
        let mut child = command
            .spawn()
            .map_err(|e| format!("无法启动 Gemma 推理进程：{e}"))?;
        let input = child.stdin.take().ok_or("推理进程缺少标准输入")?;
        let output = BufReader::new(child.stdout.take().ok_or("推理进程缺少标准输出")?).lines();
        let mut process = PolishProcess {
            child: self.track_child(child),
            input,
            output,
            model_path: config.polish_model_dir.clone(),
        };
        write_worker(
            &mut process,
            &json!({"op":"load", "model_path":config.polish_model_dir}),
        )
        .await?;
        let event = tokio::time::timeout(Duration::from_secs(180), read_worker(&mut process))
            .await
            .map_err(|_| "Gemma 模型加载超时")??;
        if event["event"] != "ready" {
            return Err(worker_error(&event));
        }
        Ok(process)
    }

    pub async fn chat(
        &self,
        messages: Value,
        max_tokens: u32,
        temperature: f64,
        on_chunk: Option<&(dyn Fn(&str) + Send + Sync)>,
    ) -> Result<Value, String> {
        self.ensure_polish().await?;
        let mut guard = self.0.polish.lock().await;
        let process = guard.as_mut().ok_or("Gemma 未加载")?;
        write_worker(process, &json!({"op":"polish", "messages":messages, "max_tokens":max_tokens, "temperature":temperature})).await?;
        let inference = async {
            loop {
                let event = read_worker(process).await?;
                match event["event"].as_str() {
                    Some("chunk") => {
                        if let (Some(callback), Some(text)) = (on_chunk, event["text"].as_str()) {
                            callback(text);
                        }
                    }
                    Some("done") => return Ok(event),
                    Some("error") => return Err(worker_error(&event)),
                    _ => {}
                }
            }
        };
        match tokio::time::timeout(Duration::from_secs(120), inference).await {
            Ok(result) => result,
            Err(_) => {
                stop_child(&process.child);
                *guard = None;
                Err("Gemma 生成超时，推理进程已停止".into())
            }
        }
    }

    pub async fn unload(&self) {
        self.unload_selected(true, true).await;
    }

    pub async fn unload_selected(&self, speech: bool, writing: bool) {
        if speech && writing {
            self.interrupt_active_children();
        }
        let config = self.config();
        if speech {
            let mut process = self.0.asr.lock().await;
            if let Some(process) = process.take() {
                stop_asr(&process.child).await;
            }
            self.set_status(true, "unloaded", &config.asr_model_path, None);
        }
        if writing {
            let mut process = self.0.polish.lock().await;
            if let Some(process) = process.take() {
                stop_child(&process.child);
            }
            self.set_status(false, "unloaded", &config.polish_model_dir, None);
        }
    }

    pub async fn shutdown(&self) {
        self.unload().await;
    }
}

fn supervised_asr_command(binary: &Path, socket_dir: Option<&Path>) -> Command {
    #[cfg(unix)]
    {
        let mut command = Command::new("/bin/sh");
        command
            .arg("-c")
            .arg(include_str!("../../runtime/supervise-asr.sh"))
            .arg("uttervia-engine")
            .arg(socket_dir.unwrap_or_else(|| Path::new("")))
            .arg(binary)
            .stdin(Stdio::piped());
        command
    }
    #[cfg(not(unix))]
    {
        let _ = socket_dir;
        let mut command = Command::new(binary);
        command.stdin(Stdio::null());
        command
    }
}

async fn stop_asr(child: &Mutex<Child>) {
    #[cfg(unix)]
    {
        // Closing the control pipe asks the supervisor to send a single TERM.
        // Let the engine release Metal resources before dropping the supervisor.
        drop(child.lock().unwrap_or_else(|e| e.into_inner()).stdin.take());
        for _ in 0..100 {
            if let Ok(Some(_)) = child.lock().unwrap_or_else(|e| e.into_inner()).try_wait() {
                return;
            }
            tokio::time::sleep(Duration::from_millis(20)).await;
        }
    }
    stop_child(child);
}

fn stop_child(child: &Mutex<Child>) {
    let mut child = child.lock().unwrap_or_else(|e| e.into_inner());
    // uv owns a Python subprocess. Stop this app-created process group together.
    #[cfg(unix)]
    if let Some(id) = child.id() {
        unsafe extern "C" {
            fn kill(pid: i32, signal: i32) -> i32;
        }
        unsafe {
            kill(-(id as i32), 15);
        }
    }
    let _ = child.start_kill();
}

async fn write_worker(process: &mut PolishProcess, request: &Value) -> Result<(), String> {
    let mut data = serde_json::to_vec(request).map_err(|e| e.to_string())?;
    data.push(b'\n');
    process
        .input
        .write_all(&data)
        .await
        .map_err(|e| format!("推理进程已断开：{e}"))?;
    process.input.flush().await.map_err(|e| e.to_string())
}

async fn read_worker(process: &mut PolishProcess) -> Result<Value, String> {
    let line = process
        .output
        .next_line()
        .await
        .map_err(|e| e.to_string())?
        .ok_or("Gemma 推理进程退出，请查看 local-polish.log")?;
    serde_json::from_str(&line).map_err(|e| format!("推理进程返回无效协议：{e}"))
}

fn worker_error(event: &Value) -> String {
    event["message"]
        .as_str()
        .or_else(|| event["error"].as_str())
        .unwrap_or("本机推理失败")
        .to_string()
}

fn private_tempdir() -> Result<tempfile::TempDir, String> {
    let mut builder = tempfile::Builder::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        builder.permissions(std::fs::Permissions::from_mode(0o700));
    }
    builder.prefix("uvia-").tempdir().map_err(|e| e.to_string())
}

type AsrTransport = (
    String,
    u16,
    String,
    reqwest::Client,
    Option<tempfile::TempDir>,
);
fn private_asr_transport() -> Result<AsrTransport, String> {
    let client = reqwest::Client::builder().no_proxy();
    #[cfg(unix)]
    {
        let dir = private_tempdir()?;
        let socket = dir.path().join("asr.sock");
        let client = client
            .unix_socket(socket.clone())
            .build()
            .map_err(|e| e.to_string())?;
        Ok((
            socket.to_string_lossy().into_owned(),
            0,
            "http://localhost".into(),
            client,
            Some(dir),
        ))
    }
    #[cfg(not(unix))]
    {
        let port = free_port()?;
        Ok((
            "127.0.0.1".into(),
            port,
            format!("http://127.0.0.1:{port}"),
            client.build().map_err(|e| e.to_string())?,
            None,
        ))
    }
}

#[cfg(not(unix))]
fn free_port() -> Result<u16, String> {
    let listener = std::net::TcpListener::bind((std::net::Ipv4Addr::LOCALHOST, 0))
        .map_err(|e| e.to_string())?;
    listener
        .local_addr()
        .map(|a| a.port())
        .map_err(|e| e.to_string())
}

fn find_uv() -> Option<PathBuf> {
    std::env::var_os("PATH")
        .into_iter()
        .flat_map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .chain([
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ])
        .map(|p| p.join("uv"))
        .find(|p| p.is_file())
}

pub fn clean_asr_text(text: &str) -> String {
    let text = text.trim();
    // An unfinished Qwen language header is metadata, never a transcript.
    if text.strip_prefix("language ").is_some_and(|header| {
        matches!(
            header.trim_end_matches("<|im_end|>").trim(),
            "Chinese"
                | "English"
                | "Japanese"
                | "Korean"
                | "French"
                | "German"
                | "Spanish"
                | "Russian"
                | "None"
        )
    }) && !text.contains("<asr_text>")
    {
        return String::new();
    }
    let text = text.split_once("<asr_text>").map_or(text, |(_, text)| text);
    if text.contains("<|nospeech|>") || text.contains("<|no_speech|>") {
        return String::new();
    }
    text.replace("<|im_end|>", "")
        .replace("<|endoftext|>", "")
        .trim()
        .to_string()
}

pub fn scan_models(root: &Path) -> Result<Vec<LocalModelEntry>, String> {
    if !root.is_dir() {
        return Err("模型目录不存在".into());
    }
    let mut models = Vec::new();
    scan_directory(root, 0, &mut models)?;
    models.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(models)
}

fn scan_directory(
    directory: &Path,
    depth: u8,
    models: &mut Vec<LocalModelEntry>,
) -> Result<(), String> {
    let entries = std::fs::read_dir(directory)
        .map_err(|e| e.to_string())?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|e| e.to_string())?;
    for entry in &entries {
        let path = entry.path();
        let name = entry.file_name().to_string_lossy().to_string();
        let lower = name.to_ascii_lowercase();
        if path.is_file() && lower.ends_with(".gguf") && !lower.starts_with("mmproj") {
            let kind = if lower.contains("qwen3-asr") {
                "qwen3-asr"
            } else if lower.contains("fun-asr-nano") {
                "fun-asr-nano"
            } else {
                continue;
            };
            let expected_projector = format!("mmproj-{lower}");
            let projectors: Vec<_> = entries
                .iter()
                .filter(|entry| {
                    let name = entry.file_name().to_string_lossy().to_ascii_lowercase();
                    entry.path().is_file() && name.starts_with("mmproj") && name.ends_with(".gguf")
                })
                .collect();
            let projector = projectors
                .iter()
                .find(|entry| {
                    entry.file_name().to_string_lossy().to_ascii_lowercase() == expected_projector
                })
                .copied()
                .or_else(|| {
                    if projectors.len() == 1 {
                        Some(projectors[0])
                    } else {
                        None
                    }
                })
                .map(|entry| entry.path().to_string_lossy().to_string());
            models.push(LocalModelEntry {
                name,
                kind: kind.into(),
                path: path.to_string_lossy().to_string(),
                projector_path: projector,
            });
        } else if path.is_dir() {
            if lower.contains("gemma")
                && lower.contains("e2b")
                && path.join("config.json").is_file()
            {
                models.push(LocalModelEntry {
                    name,
                    kind: "gemma".into(),
                    path: path.to_string_lossy().to_string(),
                    projector_path: None,
                });
            } else if depth < 3 && !lower.starts_with('.') {
                scan_directory(&path, depth + 1, models)?;
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn asr_marker_removal_preserves_all_sentences_and_questions() {
        assert_eq!(clean_asr_text("language Chinese<|im_end|>"), "");
        assert_eq!(clean_asr_text("language None<asr_text><|nospeech|>"), "");
        assert_eq!(clean_asr_text("language is useful"), "language is useful");
        assert_eq!(
            clean_asr_text("language Chinese<asr_text>PostgreSQL"),
            "PostgreSQL"
        );
        assert_eq!(clean_asr_text("language Chinese<asr_text>你好，我是某某某。接下来我需要你完成一些任务，可以吗？<|im_end|>"), "你好，我是某某某。接下来我需要你完成一些任务，可以吗？");
        assert_eq!(
            clean_asr_text("Keep PostgreSQL API unchanged."),
            "Keep PostgreSQL API unchanged."
        );
    }
    #[cfg(unix)]
    #[tokio::test]
    async fn engine_terminates_when_its_parent_pipe_closes() {
        let mut child = supervised_asr_command(Path::new("/bin/sleep"), None)
            .arg("30")
            .spawn()
            .unwrap();
        drop(child.stdin.take());
        let result = tokio::time::timeout(Duration::from_secs(5), child.wait())
            .await
            .unwrap()
            .unwrap();
        assert!(!result.success());
    }

    #[cfg(unix)]
    #[tokio::test]
    async fn unloading_speech_lets_the_supervisor_exit_once() {
        let temp = tempfile::tempdir().unwrap();
        let models = LocalModels::new(temp.path().into(), temp.path().into(), temp.path().into());
        for both in [false, true] {
            let child = models.track_child(
                supervised_asr_command(Path::new("/bin/sh"), None)
                    .args([
                        "-c",
                        "trap 'exit 0' TERM; echo ready; while :; do sleep 0.05; done",
                    ])
                    .stdout(Stdio::piped())
                    .process_group(0)
                    .spawn()
                    .unwrap(),
            );
            let stdout = child.lock().unwrap().stdout.take().unwrap();
            let mut lines = BufReader::new(stdout).lines();
            assert_eq!(lines.next_line().await.unwrap().as_deref(), Some("ready"));
            if both {
                models.interrupt_active_children();
            }
            stop_asr(&child).await;
            assert!(child.lock().unwrap().try_wait().unwrap().unwrap().success());
        }
    }

    #[tokio::test]
    async fn unloading_one_model_keeps_the_other_ready() {
        let temp = tempfile::tempdir().unwrap();
        let models = LocalModels::new(temp.path().into(), temp.path().into(), temp.path().into());
        for speech in [true, false] {
            models.set_status(true, "ready", "/speech", None);
            models.set_status(false, "ready", "/writing", None);
            models.unload_selected(speech, !speech).await;
            let status = models.status();
            let (selected, other) = if speech {
                (status.asr, status.polish)
            } else {
                (status.polish, status.asr)
            };
            assert_eq!(selected.state, "unloaded");
            assert_eq!(other.state, "ready");
        }
    }

    #[test]
    fn model_locations_are_user_configuration() {
        let config = LocalModelsConfig::default();
        assert!(config.root_dir.is_empty());
        assert!(config.asr_model_path.is_empty());
        assert!(config.polish_model_dir.is_empty());
    }
}
