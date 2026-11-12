//! First-use installation of the optional text worker. Speech never enters this module.
use super::{find_uv, LocalModels, LocalModelsConfig};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
    time::Duration,
};
use tokio::process::Command;

#[derive(Clone, Serialize)]
pub struct WritingRuntimeStatus {
    state: &'static str,
    message: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Bootstrap {
    uv_version: String,
    url: String,
    sha256: String,
    executable_path: String,
    python_version: String,
}

struct Managed {
    spec: Bootstrap,
    directory: PathBuf,
}

pub(super) struct WritingRuntime {
    project: PathBuf,
    data: PathBuf,
    // A checkout reuses its existing uv project. A distributed app always uses
    // private storage, even if a developer happens to have uv on their PATH.
    managed: Option<Result<Managed, String>>,
    gate: tokio::sync::Mutex<()>,
    status: Mutex<WritingRuntimeStatus>,
}

impl WritingRuntime {
    pub(super) fn new(project: &Path, data: &Path) -> Self {
        let checkout = project
            .parent()
            .is_some_and(|p| p.join("src-tauri/Cargo.toml").is_file());
        let managed = (!checkout).then(|| -> Result<Managed, String> {
            let read = |name: &str| {
                fs::read(project.join(name))
                    .map_err(|_| "安装包缺少文字功能文件，请重新安装 Uttervia".to_owned())
            };
            let manifest = read("bootstrap.json")?;
            let spec: Bootstrap =
                serde_json::from_slice(&manifest).map_err(|_| "文字功能安装清单无效")?;
            // Different dependency sets must never overwrite a working environment.
            // uv environments contain absolute paths, so build in their final directory
            // and publish only the ready marker once an offline import succeeds.
            let mut key = Sha256::new();
            for part in [&manifest, &read("pyproject.toml")?, &read("uv.lock")?] {
                key.update((part.len() as u64).to_le_bytes());
                key.update(part);
            }
            let directory = data
                .join("writing-runtime")
                .join(format!("{:x}", key.finalize()));
            Ok(Managed { spec, directory })
        });
        Self {
            project: project.to_owned(),
            data: data.to_owned(),
            managed,
            gate: Default::default(),
            status: Mutex::new(WritingRuntimeStatus {
                state: "idle",
                message: None,
            }),
        }
    }

    fn set(&self, state: &'static str, msg: Option<&str>) {
        *self.status.lock().unwrap_or_else(|e| e.into_inner()) = WritingRuntimeStatus {
            state,
            message: msg.map(str::to_owned),
        };
    }

    fn managed(&self) -> Result<Option<&Managed>, String> {
        self.managed
            .as_ref()
            .map(|r| r.as_ref().map_err(Clone::clone))
            .transpose()
    }

    fn ready(&self) -> bool {
        let venv = match self.managed() {
            Ok(Some(m))
                if m.directory.join("ready").is_file()
                    && m.directory.join("tools/uv").is_file() =>
            {
                m.directory.join("venv")
            }
            Ok(None) => self.project.join(".venv"),
            _ => return false,
        };
        venv.join("bin/python").is_file()
            && venv.join("lib/python3.12/site-packages/mlx_lm").is_dir()
    }

    fn uv(&self) -> Result<Command, String> {
        let managed = self.managed()?;
        let binary = match managed {
            Some(m) => m.directory.join("tools/uv"),
            None => find_uv().ok_or("找不到开发环境所需的 uv")?,
        };
        let mut command = Command::new(binary);
        // Do not inherit another project's index, Python mirror, virtualenv,
        // Python modules or uv project settings from the launching shell.
        for (name, _) in std::env::vars_os() {
            if name.to_string_lossy().starts_with("UV_")
                || name.to_string_lossy().starts_with("PYTHON")
            {
                command.env_remove(name);
            }
        }
        command
            .args(["--no-config", "--no-progress"])
            .env_remove("VIRTUAL_ENV")
            .env("PYTHONDONTWRITEBYTECODE", "1")
            .env("PYTHONNOUSERSITE", "1")
            .env("HF_HUB_OFFLINE", "1")
            .env("TRANSFORMERS_OFFLINE", "1")
            .env("HF_HUB_DISABLE_TELEMETRY", "1")
            .env("UV_CACHE_DIR", self.data.join("uv-cache"))
            .current_dir(&self.project)
            .stdin(Stdio::null())
            .kill_on_drop(true);
        if let Some(m) = managed {
            command
                .env("UV_PROJECT_ENVIRONMENT", m.directory.join("venv"))
                .env("UV_PYTHON_INSTALL_DIR", m.directory.join("python"))
                .env("UV_PYTHON_BIN_DIR", m.directory.join("bin"));
        }
        Ok(command)
    }

    pub(super) fn offline_command(&self) -> Result<Command, String> {
        let mut cmd = self.uv()?;
        cmd.args(["run", "--locked", "--offline", "--no-sync", "--project"])
            .arg(&self.project)
            .arg("python")
            .env("UV_PYTHON_DOWNLOADS", "never");
        Ok(cmd)
    }

    async fn install(&self) -> Result<(), String> {
        if self.ready() {
            return Ok(());
        }
        if !cfg!(all(target_os = "macos", target_arch = "aarch64")) {
            return Err("本机文字整理和提问需要使用 Apple 芯片的 Mac。".into());
        }
        #[cfg(target_os = "macos")]
        {
            let output = Command::new("/usr/bin/sw_vers")
                .arg("-productVersion")
                .output()
                .await
                .map_err(|e| e.to_string())?;
            if String::from_utf8_lossy(&output.stdout)
                .trim()
                .split('.')
                .next()
                .and_then(|s| s.parse::<u32>().ok())
                .is_some_and(|major| major < 14)
            {
                return Err("本机文字整理和提问需要 macOS 14 或更新版本。".into());
            }
        }
        let managed = self.managed()?;
        if let Some(m) = managed {
            self.set("preparing", Some("正在下载安装工具…"));
            m.install_uv().await?;
        }
        self.set("preparing", Some("正在下载文字处理组件，完成后可离线使用…"));
        let mut cmd = self.uv()?;
        cmd.args([
            "sync",
            "--locked",
            "--no-build",
            "--no-dev",
            "--no-install-project",
            "--managed-python",
            "--project",
        ])
        .arg(&self.project)
        .arg("--python")
        .arg(managed.map_or("3.12", |m| m.spec.python_version.as_str()));
        // Only the final installed files are needed; discard temporary wheel copies.
        cmd.arg("--no-cache");
        self.run_setup(cmd, "文字处理组件下载失败，请检查网络和磁盘空间后重试")
            .await?;
        self.set("preparing", Some("正在检查离线文字功能…"));
        let mut check = self.offline_command()?;
        check.args([
            "-c",
            "import mlx.core; from mlx_lm import load, stream_generate",
        ]);
        self.run_setup(check, "文字处理组件未能启动，请重试")
            .await?;
        if let Some(m) = managed {
            tempfile::NamedTempFile::new_in(&m.directory)
                .and_then(|f| {
                    f.persist(m.directory.join("ready"))
                        .map(|_| ())
                        .map_err(|e| e.error)
                })
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    async fn run_setup(&self, mut cmd: Command, problem: &str) -> Result<(), String> {
        let output = cmd.output().await.map_err(|e| format!("{problem}：{e}"))?;
        if !output.status.success() {
            let log = self.data.join("writing-setup.log");
            let _ = fs::write(&log, &output.stderr);
            return Err(format!("{problem}。详细信息：{}", log.display()));
        }
        Ok(())
    }
}

impl Managed {
    async fn install_uv(&self) -> Result<(), String> {
        if self.directory.join("tools/uv").is_file() {
            return Ok(());
        }
        let address = reqwest::Url::parse(&self.spec.url).map_err(|_| "文字组件下载地址无效")?;
        if address.scheme() != "https" || address.host_str() != Some("files.pythonhosted.org") {
            return Err("文字组件下载地址无效".into());
        }
        let response = reqwest::Client::builder()
            .https_only(true)
            .connect_timeout(Duration::from_secs(20))
            .read_timeout(Duration::from_secs(60))
            .build()
            .map_err(|e| e.to_string())?
            .get(address)
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(|e| format!("安装工具下载失败，请检查网络后重试：{e}"))?;
        let mut chunks = response.bytes_stream();
        let mut bytes = Vec::new();
        while let Some(chunk) = chunks.next().await {
            let chunk = chunk.map_err(|_| "安装工具下载中断，请重试")?;
            if bytes.len() + chunk.len() > 32 * 1024 * 1024 {
                return Err("安装工具下载大小异常，请重试".into());
            }
            bytes.extend_from_slice(&chunk);
        }
        if format!("{:x}", Sha256::digest(&bytes)) != self.spec.sha256 {
            return Err("安装工具下载不完整，未执行，请重试。".into());
        }
        let directory = self.directory.clone();
        let uv_path = self.spec.executable_path.clone();
        let version = self.spec.uv_version.clone();
        tokio::task::spawn_blocking(move || extract_tools(&directory, &bytes, &uv_path, &version))
            .await
            .map_err(|e| e.to_string())?
            .map_err(|e| format!("无法安装文字工具：{e}"))
    }
}

// Read only these three entries; archive names are never used as output paths.
fn extract_tools(directory: &Path, bytes: &[u8], uv_path: &str, version: &str) -> io::Result<()> {
    let mut archive = zip::ZipArchive::new(io::Cursor::new(bytes))?;
    fs::create_dir_all(directory)?;
    let staging = tempfile::tempdir_in(directory)?;
    for (entry, target) in [
        (uv_path.to_owned(), "uv"),
        (
            format!("uv-{version}.dist-info/licenses/LICENSE-APACHE"),
            "LICENSE-APACHE",
        ),
        (
            format!("uv-{version}.dist-info/licenses/LICENSE-MIT"),
            "LICENSE-MIT",
        ),
    ] {
        let mut input = archive.by_name(&entry)?;
        let path = staging.path().join(target);
        let mut output = fs::File::create(&path)?;
        io::copy(&mut input, &mut output)?;
        #[cfg(unix)]
        if target == "uv" {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(path, fs::Permissions::from_mode(0o700))?;
        }
    }
    fs::rename(staging.path(), directory.join("tools"))
}

impl LocalModels {
    pub fn writing_status(&self) -> WritingRuntimeStatus {
        let runtime = &self.0.writing;
        let mut status = runtime
            .status
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .clone();
        if status.state == "ready" || status.state == "idle" {
            let ready = runtime.ready()
                && crate::model_downloads::available_writing_model(&self.config(), &self.0.log_dir)
                    .is_some();
            status.state = if ready { "ready" } else { "idle" };
        }
        status
    }

    pub async fn prepare_writing_runtime(&self) -> Result<(), String> {
        self.prepare_writing(&self.config()).await.map(|_| ())
    }

    pub(super) async fn prepare_writing(
        &self,
        config: &LocalModelsConfig,
    ) -> Result<PathBuf, String> {
        // Cancelling a question drops its inference future. The shared installation
        // should still finish for other requests and for the next offline launch.
        // Only preparation is detached: no transcript or question is captured here.
        let models = self.clone();
        let config = config.clone();
        tokio::spawn(async move { models.prepare_writing_once(&config).await })
            .await
            .map_err(|_| "文字功能准备中断，请重试。".to_owned())?
    }

    async fn prepare_writing_once(&self, config: &LocalModelsConfig) -> Result<PathBuf, String> {
        let runtime = &self.0.writing;
        let _guard = match runtime.gate.try_lock() {
            Ok(guard) => guard,
            Err(_) => {
                let guard = runtime.gate.lock().await;
                let status = runtime
                    .status
                    .lock()
                    .unwrap_or_else(|e| e.into_inner())
                    .clone();
                if status.state == "error" {
                    return Err(status
                        .message
                        .unwrap_or_else(|| "文字功能未准备好，请重试。".into()));
                }
                guard
            }
        };
        let result: Result<PathBuf, String> = async {
            runtime.install().await?;
            if let Some(path) =
                crate::model_downloads::available_writing_model(config, &self.0.log_dir)
            {
                return Ok(path);
            }
            runtime.set("preparing", Some("正在准备文字模型…"));
            self.0
                .downloads
                .ensure_writing_model(config, &self.0.log_dir)
                .await
        }
        .await;
        match &result {
            Ok(_) => runtime.set("ready", None),
            Err(e) => runtime.set("error", Some(e)),
        }
        result
    }
}

#[cfg(all(test, target_os = "macos", target_arch = "aarch64"))]
mod tests {
    use super::*;
    use std::os::unix::fs::PermissionsExt;

    #[tokio::test]
    async fn first_use_recovers_from_failed_setup_and_shares_one_offline_ready_installation() {
        let temp = tempfile::tempdir().unwrap();
        let project = temp.path().join("Resources/runtime");
        let data = temp.path().join("data");
        let weights = temp.path().join("selected-model");
        fs::create_dir_all(&project).unwrap();
        fs::create_dir_all(&weights).unwrap();
        for name in ["config.json", "tokenizer.json"] {
            fs::write(weights.join(name), "{}").unwrap();
        }
        let header = br#"{"a":{"dtype":"U8","shape":[1],"data_offsets":[0,1]}}"#;
        let mut weight = (header.len() as u64).to_le_bytes().to_vec();
        weight.extend_from_slice(header);
        weight.push(0);
        fs::write(weights.join("model.safetensors"), weight).unwrap();
        for (name, content) in [
            (
                "bootstrap.json",
                include_str!("../../../runtime/bootstrap.json"),
            ),
            (
                "pyproject.toml",
                include_str!("../../../runtime/pyproject.toml"),
            ),
            ("uv.lock", include_str!("../../../runtime/uv.lock")),
        ] {
            fs::write(project.join(name), content).unwrap();
        }
        let models = LocalModels::new(project.clone(), temp.path().join("engines"), data.clone());
        let config = LocalModelsConfig {
            polish_model_dir: weights.to_string_lossy().into(),
            ..Default::default()
        };
        models.configure(config.clone());
        assert_eq!(models.writing_status().state, "idle");
        assert!(
            !data.exists(),
            "startup and polling must not prepare components"
        );

        let install = &models.0.writing.managed().unwrap().unwrap().directory;
        let uv = install.join("tools/uv");
        fs::create_dir_all(uv.parent().unwrap()).unwrap();
        fs::write(&uv, r#"#!/bin/sh
set -eu
root="${UV_PROJECT_ENVIRONMENT%/venv}"
case " $* " in
    *" sync "*)
        echo sync >> "$root/calls"
        test ! -e "$root/fail"
        while test -e "$root/pause"; do sleep 0.03; done
        mkdir -p "$UV_PROJECT_ENVIRONMENT/bin" "$UV_PROJECT_ENVIRONMENT/lib/python3.12/site-packages/mlx_lm"
        touch "$UV_PROJECT_ENVIRONMENT/bin/python"
        ;;
    *" run --locked --offline --no-sync "*)
        echo checked-offline >> "$root/calls"
        ;;
    *) exit 25 ;;
esac
"#).unwrap();
        fs::set_permissions(&uv, fs::Permissions::from_mode(0o700)).unwrap();
        fs::write(install.join("fail"), "").unwrap();
        assert!(models.prepare_writing_runtime().await.is_err());
        assert_eq!(models.writing_status().state, "error");
        assert!(!install.join("ready").exists());
        fs::remove_file(install.join("fail")).unwrap();
        fs::write(install.join("pause"), "").unwrap();
        let caller = models.clone();
        let cancelled_question =
            tokio::spawn(async move { caller.prepare_writing_runtime().await });
        tokio::time::timeout(Duration::from_secs(5), async {
            while fs::read_to_string(install.join("calls"))
                .unwrap()
                .lines()
                .count()
                != 2
            {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        cancelled_question.abort();
        assert!(cancelled_question.await.unwrap_err().is_cancelled());
        fs::remove_file(install.join("pause")).unwrap();
        let (first, concurrent) = tokio::join!(
            models.prepare_writing_runtime(),
            models.prepare_writing_runtime()
        );
        first.unwrap();
        concurrent.unwrap();

        let restarted = LocalModels::new(project, temp.path().join("engines"), data);
        restarted.configure(config);
        assert_eq!(restarted.writing_status().state, "ready");
        restarted.prepare_writing_runtime().await.unwrap();
        assert_eq!(
            fs::read_to_string(install.join("calls")).unwrap(),
            "sync\nsync\nchecked-offline\n"
        );
    }
}
