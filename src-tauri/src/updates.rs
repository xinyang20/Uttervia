//! Update notices from the `latest.json` attached to the newest GitHub Release.
//! Nothing is installed here: the app only shows what changed and opens the download.
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::Duration,
};
use tauri::{Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

const FEED: &str = "https://github.com/xinyang20/Uttervia/releases/latest/download/latest.json";
const RELEASES: &str = "https://github.com/xinyang20/Uttervia/releases";
const SIZE_LIMIT: usize = 256 * 1024;
const DAY: i64 = 24 * 3600;
const RETRY: i64 = 6 * 3600;

type Version = [u64; 3];

fn parse_version(text: &str) -> Option<Version> {
    let mut parts = text.split('.').map(|part| {
        part.bytes()
            .all(|byte| byte.is_ascii_digit())
            .then(|| part.parse().ok())
            .flatten()
    });
    let version = [parts.next()??, parts.next()??, parts.next()??];
    parts.next().is_none().then_some(version)
}

/// macOS versions may omit trailing zeros, as in `14` or `13.3`.
fn parse_system(text: &str) -> Option<Version> {
    let missing = 2usize.checked_sub(text.matches('.').count())?;
    parse_version(&format!("{}{}", text.trim(), ".0".repeat(missing)))
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
struct ReleaseNotes {
    version: String,
    notes: BTreeMap<String, Vec<String>>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Manifest {
    schema: u32,
    version: String,
    #[serde(default)]
    published_at: Option<String>,
    minimum_version: String,
    minimum_system: String,
    download: String,
    releases: Vec<ReleaseNotes>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
enum Status {
    Current,
    Unsupported,
    Optional,
    Required,
}

impl Manifest {
    /// The file is untrusted until every field passes.
    fn parse(bytes: &[u8]) -> Option<Self> {
        let manifest: Self = serde_json::from_slice(bytes).ok()?;
        manifest.valid().then_some(manifest)
    }

    fn valid(&self) -> bool {
        let (Some(version), Some(minimum)) = (
            parse_version(&self.version),
            parse_version(&self.minimum_version),
        ) else {
            return false;
        };
        self.schema == 1
            && minimum <= version
            && parse_system(&self.minimum_system).is_some()
            && self.download == format!("{RELEASES}/download/v{}/Uttervia.dmg", self.version)
    }

    fn status(&self, current: Version, system: Option<Version>) -> Status {
        let version = parse_version(&self.version).unwrap_or_default();
        if version <= current {
            Status::Current
        } else if system < parse_system(&self.minimum_system) && system.is_some() {
            // A Mac that cannot run the new version must never be locked out of this one.
            Status::Unsupported
        } else if Some(current) < parse_version(&self.minimum_version) {
            Status::Required
        } else {
            Status::Optional
        }
    }

    /// Changes from every release the user skipped, newest first.
    fn notes_since(&self, current: Version) -> Vec<ReleaseNotes> {
        let latest = parse_version(&self.version).unwrap_or_default();
        let mut notes: Vec<_> = self
            .releases
            .iter()
            .filter_map(|release| Some((parse_version(&release.version)?, release.clone())))
            .filter(|(version, _)| *version > current && *version <= latest)
            .collect();
        notes.sort_by_key(|(version, _)| std::cmp::Reverse(*version));
        notes.into_iter().map(|(_, release)| release).collect()
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
struct Stored {
    automatic: bool,
    manifest: Option<Manifest>,
    prompted_version: Option<String>,
    checked_at: Option<i64>,
    attempted_at: Option<i64>,
    /// The version that last ran with Accessibility access, or first ran on this Mac.
    settled_version: Option<String>,
}

impl Default for Stored {
    fn default() -> Self {
        Self {
            automatic: true,
            manifest: None,
            prompted_version: None,
            checked_at: None,
            attempted_at: None,
            settled_version: None,
        }
    }
}

impl Stored {
    /// Daily after a success, every six hours after a failure. A clock set back never postpones the next check.
    fn due(&self, now: i64) -> bool {
        let elapsed = |at: Option<i64>, wait: i64| at.is_none_or(|at| at > now || now - at >= wait);
        elapsed(self.checked_at, DAY) && elapsed(self.attempted_at, RETRY)
    }
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateState {
    current_version: String,
    automatic: bool,
    status: Status,
    version: Option<String>,
    published_at: Option<String>,
    notes: Vec<ReleaseNotes>,
    checked_at: Option<i64>,
    /// Whether this version still has to be offered once.
    prompt: bool,
    /// Whether Accessibility access was probably lost by replacing the app.
    reauthorize: bool,
}

pub struct Updates {
    file: PathBuf,
    current: Version,
    system: Option<Version>,
    stored: Mutex<Stored>,
    required: AtomicBool,
    checking: tokio::sync::Mutex<()>,
}

impl Updates {
    pub fn load(data_dir: &Path, existing_install: bool) -> Self {
        Self::with(
            data_dir.join("update-state.json"),
            parse_version(env!("CARGO_PKG_VERSION")).unwrap_or_default(),
            system_version(),
            existing_install,
        )
    }

    fn with(
        file: PathBuf,
        current: Version,
        system: Option<Version>,
        existing_install: bool,
    ) -> Self {
        let mut stored: Stored = std::fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        stored.manifest = stored.manifest.filter(Manifest::valid);
        let updates = Self {
            file,
            current,
            system,
            stored: Mutex::new(stored),
            required: AtomicBool::new(false),
            checking: tokio::sync::Mutex::new(()),
        };
        updates.edit(|stored| {
            if stored.settled_version.is_none() && !existing_install {
                stored.settled_version = Some(updates.current_text());
            }
        });
        updates
    }

    fn current_text(&self) -> String {
        self.current.map(|part| part.to_string()).join(".")
    }

    fn status(&self, stored: &Stored) -> Status {
        stored
            .manifest
            .as_ref()
            .map_or(Status::Current, |m| m.status(self.current, self.system))
    }

    fn edit(&self, change: impl FnOnce(&mut Stored)) {
        let mut stored = self.stored.lock().unwrap_or_else(|e| e.into_inner());
        change(&mut stored);
        self.required
            .store(self.status(&stored) == Status::Required, Ordering::SeqCst);
        if let Err(error) = write_atomically(&self.file, &stored) {
            tracing::warn!("Failed to save update state: {error}");
        }
    }

    pub fn is_required(&self) -> bool {
        self.required.load(Ordering::SeqCst)
    }

    pub fn available_version(&self) -> Option<String> {
        let stored = self.stored.lock().unwrap_or_else(|e| e.into_inner());
        matches!(self.status(&stored), Status::Optional | Status::Required)
            .then(|| stored.manifest.as_ref().map(|m| m.version.clone()))
            .flatten()
    }

    fn state(&self, accessibility: bool) -> UpdateState {
        let current = self.current_text();
        let settled = self
            .stored
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .settled_version
            .clone();
        if accessibility && settled.as_ref() != Some(&current) {
            self.edit(|stored| stored.settled_version = Some(current.clone()));
        }
        let stored = self.stored.lock().unwrap_or_else(|e| e.into_inner());
        let status = self.status(&stored);
        let newer = stored
            .manifest
            .as_ref()
            .filter(|_| status != Status::Current);
        UpdateState {
            automatic: stored.automatic,
            status,
            version: newer.map(|m| m.version.clone()),
            published_at: newer.and_then(|m| m.published_at.clone()),
            notes: newer.map_or_else(Vec::new, |m| m.notes_since(self.current)),
            checked_at: stored.checked_at,
            prompt: status == Status::Optional
                && stored.prompted_version.as_ref() != newer.map(|m| &m.version),
            reauthorize: !accessibility && stored.settled_version.as_ref() != Some(&current),
            current_version: current,
        }
    }

    async fn check(&self, feed: &str) -> Result<(), &'static str> {
        let _guard = self.checking.lock().await;
        self.edit(|stored| stored.attempted_at = Some(now()));
        let bytes = fetch(feed).await?;
        let manifest = Manifest::parse(&bytes).ok_or("invalid")?;
        self.edit(|stored| {
            stored.manifest = Some(manifest);
            stored.checked_at = Some(now());
        });
        Ok(())
    }
}

fn now() -> i64 {
    chrono::Utc::now().timestamp()
}

fn write_atomically(file: &Path, stored: &Stored) -> anyhow::Result<()> {
    let parent = file
        .parent()
        .ok_or_else(|| anyhow::anyhow!("missing parent"))?;
    let mut temporary = tempfile::NamedTempFile::new_in(parent)?;
    serde_json::to_writer_pretty(&mut temporary, stored)?;
    temporary.persist(file)?;
    Ok(())
}

fn system_version() -> Option<Version> {
    if !cfg!(target_os = "macos") {
        return None;
    }
    let output = std::process::Command::new("/usr/bin/sw_vers")
        .arg("-productVersion")
        .output()
        .ok()?;
    parse_system(String::from_utf8_lossy(&output.stdout).trim())
}

/// GitHub serves release attachments from its own download hosts.
fn trusted_redirect(url: &reqwest::Url) -> bool {
    url.scheme() == "https"
        && url
            .host_str()
            .is_some_and(|host| host == "github.com" || host.ends_with(".githubusercontent.com"))
}

async fn fetch(feed: &str) -> Result<Vec<u8>, &'static str> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .connect_timeout(Duration::from_secs(15))
        .user_agent("Uttervia")
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() < 6 && trusted_redirect(attempt.url()) {
                attempt.follow()
            } else {
                attempt.stop()
            }
        }))
        .build()
        .map_err(|_| "unreachable")?;
    let mut response = client.get(feed).send().await.map_err(|_| "unreachable")?;
    match response.status().as_u16() {
        200 => {}
        404 => return Err("unpublished"),
        _ => return Err("unreachable"),
    }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| "unreachable")? {
        if bytes.len() + chunk.len() > SIZE_LIMIT {
            return Err("invalid");
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(bytes)
}

fn current_state(app: &tauri::AppHandle) -> UpdateState {
    app.state::<Updates>()
        .state(crate::pipeline::is_accessibility_trusted())
}

fn publish(app: &tauri::AppHandle) -> UpdateState {
    let state = current_state(app);
    let _ = app.emit("updates:changed", &state);
    crate::tray::refresh_tray(app);
    state
}

/// Refuse new recordings at the native entry point so shortcuts, the tray and
/// the command line cannot bypass a required update. A running one still finishes.
pub fn ensure_allowed(app: &tauri::AppHandle) -> Result<(), String> {
    if !app
        .try_state::<Updates>()
        .is_some_and(|updates| updates.is_required())
    {
        return Ok(());
    }
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.show();
        let _ = window.set_focus();
    }
    Err("当前版本已停止使用，请在 Uttervia 主窗口更新。 / This version can no longer be used. Update from the Uttervia window.".into())
}

pub fn start(app: tauri::AppHandle) {
    if !cfg!(target_os = "macos") {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        let mut first = true;
        loop {
            let updates = app.state::<Updates>();
            let (automatic, due) = {
                let stored = updates.stored.lock().unwrap_or_else(|e| e.into_inner());
                (stored.automatic, stored.due(now()))
            };
            if automatic && (first || due) {
                match updates.check(FEED).await {
                    Ok(()) => {
                        publish(&app);
                    }
                    Err(reason) => tracing::debug!("Update check failed: {reason}"),
                }
            }
            first = false;
            tokio::time::sleep(Duration::from_secs(900)).await;
        }
    });
}

#[tauri::command]
pub fn get_update_state(app: tauri::AppHandle) -> UpdateState {
    current_state(&app)
}

#[tauri::command]
pub async fn check_for_updates(app: tauri::AppHandle) -> Result<UpdateState, String> {
    app.state::<Updates>().check(FEED).await?;
    Ok(publish(&app))
}

#[tauri::command]
pub fn set_automatic_updates(app: tauri::AppHandle, enabled: bool) -> UpdateState {
    app.state::<Updates>()
        .edit(|stored| stored.automatic = enabled);
    publish(&app)
}

#[tauri::command]
pub fn mark_update_prompted(app: tauri::AppHandle, version: String) {
    app.state::<Updates>()
        .edit(|stored| stored.prompted_version = Some(version));
}

#[derive(Debug, Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum UpdatePage {
    Download,
    Releases,
    Data,
}

/// The renderer picks a destination, never an address.
#[tauri::command]
pub fn open_update_page(app: tauri::AppHandle, page: UpdatePage) -> Result<(), String> {
    let opener = app.opener();
    match page {
        UpdatePage::Releases => opener.open_url(RELEASES, None::<&str>),
        UpdatePage::Download => {
            let url = {
                let updates = app.state::<Updates>();
                let stored = updates.stored.lock().unwrap_or_else(|e| e.into_inner());
                stored.manifest.as_ref().map(|m| m.download.clone())
            };
            opener.open_url(url.unwrap_or_else(|| RELEASES.into()), None::<&str>)
        }
        UpdatePage::Data => {
            let folder = app.path().app_data_dir().map_err(|e| e.to_string())?;
            opener.open_path(folder.to_string_lossy(), None::<&str>)
        }
    }
    .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use axum::{http::StatusCode, routing::get, Router};

    const CURRENT: Version = [0, 0, 2];

    fn manifest(version: &str, minimum: &str) -> serde_json::Value {
        let releases: Vec<_> = ["0.0.3", "0.0.10", "0.0.4", "0.0.2"]
            .iter()
            .map(|version| {
                serde_json::json!({
                    "version": version, "notes": { "zh-Hans": ["中文"], "en": ["English"] },
                })
            })
            .collect();
        serde_json::json!({
            "schema": 1, "version": version, "publishedAt": "2027-01-05T08:00:00Z",
            "minimumVersion": minimum, "minimumSystem": "13.3",
            "download": format!("{RELEASES}/download/v{version}/Uttervia.dmg"),
            "releases": releases,
        })
    }
    fn parsed(value: &serde_json::Value) -> Option<Manifest> {
        Manifest::parse(value.to_string().as_bytes())
    }
    fn updates(dir: &Path, existing: bool) -> Updates {
        Updates::with(
            dir.join("update-state.json"),
            CURRENT,
            Some([15, 2, 0]),
            existing,
        )
    }
    async fn serve(status: StatusCode, body: String) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        let app = Router::new().route(
            "/latest.json",
            get(move || async move { (status, body.clone()) }),
        );
        tokio::spawn(async move { axum::serve(listener, app).await.unwrap() });
        format!("http://{address}/latest.json")
    }

    #[test]
    fn versions_compare_by_number() {
        assert!(parse_version("0.0.10") > parse_version("0.0.9"));
        for text in ["", "1.2", "1.2.3.4", "v1.2.3", "1.2.x", "1..3", "+1.0.0"] {
            assert_eq!(parse_version(text), None, "{text}");
        }
        assert_eq!(parse_system("14"), Some([14, 0, 0]));
        assert_eq!(parse_system("13.3"), Some([13, 3, 0]));
    }

    #[test]
    fn minimum_version_decides_whether_an_update_is_required() {
        let update = parsed(&manifest("0.0.10", "0.0.4")).unwrap();
        let mac = Some([15, 2, 0]);
        assert_eq!(update.status([0, 0, 3], mac), Status::Required);
        assert_eq!(update.status([0, 0, 4], mac), Status::Optional);
        assert_eq!(update.status([0, 0, 10], mac), Status::Current);
        assert_eq!(
            update.status([0, 0, 3], Some([13, 2, 9])),
            Status::Unsupported
        );
        let versions: Vec<_> = update
            .notes_since([0, 0, 3])
            .into_iter()
            .map(|n| n.version)
            .collect();
        assert_eq!(versions, ["0.0.10", "0.0.4"]);
    }

    #[test]
    fn untrusted_manifests_and_redirects_are_rejected() {
        for (key, value) in [
            ("schema", serde_json::json!(2)),
            ("version", serde_json::json!("0.0")),
            ("minimumVersion", serde_json::json!("0.0.9")),
            ("minimumSystem", serde_json::json!("13.x")),
            (
                "download",
                serde_json::json!("https://example.com/Uttervia.dmg"),
            ),
        ] {
            let mut bad = manifest("0.0.3", "0.0.1");
            bad[key] = value;
            assert!(parsed(&bad).is_none(), "{key}");
        }
        let trusted = |url: &str| trusted_redirect(&url.parse().unwrap());
        assert!(trusted("https://release-assets.githubusercontent.com/a"));
        assert!(!trusted("http://github.com/a"));
        assert!(!trusted("https://github.com.example.com/a"));
        assert!(!trusted("https://evilgithubusercontent.com/a"));
    }

    #[tokio::test]
    async fn prompts_once_and_keeps_requirements_offline_until_withdrawn() {
        let dir = tempfile::tempdir().unwrap();
        let app = updates(dir.path(), true);
        app.check(&serve(StatusCode::OK, manifest("0.0.3", "0.0.1").to_string()).await)
            .await
            .unwrap();
        assert!(app.state(true).prompt);
        app.edit(|s| s.prompted_version = Some("0.0.3".into()));
        let relaunched = updates(dir.path(), true);
        assert!(!relaunched.state(true).prompt);
        assert_eq!(relaunched.available_version().as_deref(), Some("0.0.3"));

        relaunched
            .check(&serve(StatusCode::OK, manifest("0.0.4", "0.0.3").to_string()).await)
            .await
            .unwrap();
        let offline = updates(dir.path(), true);
        assert!(offline.is_required());
        assert_eq!(
            offline.check("http://127.0.0.1:9/latest.json").await,
            Err("unreachable")
        );
        assert!(offline.is_required());
        offline
            .check(&serve(StatusCode::OK, manifest("0.0.4", "0.0.1").to_string()).await)
            .await
            .unwrap();
        assert!(!offline.is_required());
        assert!(offline.state(true).prompt);
    }

    #[tokio::test]
    async fn failures_never_lock_and_are_retried_later() {
        let dir = tempfile::tempdir().unwrap();
        let app = updates(dir.path(), true);
        for (status, body, reason) in [
            (StatusCode::NOT_FOUND, String::new(), "unpublished"),
            (StatusCode::BAD_GATEWAY, String::new(), "unreachable"),
            (StatusCode::OK, "{}".into(), "invalid"),
            (StatusCode::OK, "x".repeat(SIZE_LIMIT + 1), "invalid"),
        ] {
            assert_eq!(app.check(&serve(status, body).await).await, Err(reason));
            assert_eq!(app.state(true).status, Status::Current);
        }
        let stored = Stored {
            attempted_at: Some(1_000_000),
            ..Default::default()
        };
        assert!(!stored.due(1_000_000 + RETRY - 1));
        assert!(stored.due(1_000_000 + RETRY));
        let checked = Stored {
            checked_at: Some(1_000_000),
            ..stored
        };
        assert!(!checked.due(1_000_000 + DAY - 1));
        assert!(checked.due(1_000_000 + DAY));
        assert!(checked.due(999_999));
    }

    #[test]
    fn replaced_app_asks_for_accessibility_until_it_is_granted() {
        let dir = tempfile::tempdir().unwrap();
        assert!(updates(dir.path(), true).state(false).reauthorize);
        assert!(!updates(dir.path(), true).state(true).reauthorize);
        assert!(!updates(dir.path(), true).state(false).reauthorize);
        let fresh = tempfile::tempdir().unwrap();
        assert!(!updates(fresh.path(), false).state(false).reauthorize);
    }

    #[test]
    fn damaged_state_falls_back_to_defaults() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::write(dir.path().join("update-state.json"), "{broken").unwrap();
        let state = updates(dir.path(), true).state(true);
        assert!(state.automatic);
        assert_eq!(state.status, Status::Current);
    }
}
