//! Local apps and known websites shown on the Scenes page, with batch rule editing.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::app_detector::types::ContextFamily;
use crate::app_detector::user_mappings::{
    normalize_matcher, CustomAppMapping, UserAppMappingStore, UserAppMatcher,
};
use crate::app_detector::ContextDetectorHandle;
use crate::app_output_policy::{installed_applications, InstalledApp};

const ICON_SIZE: &str = "64";
const ICONS_PER_REQUEST: usize = 80;

/// Apps from the most recent scan, so later requests only refer to apps the backend found itself.
#[derive(Default)]
pub struct InstalledAppCache(Mutex<Vec<InstalledApp>>);

impl InstalledAppCache {
    fn replace(&self, apps: Vec<InstalledApp>) {
        *self.0.lock().unwrap_or_else(|error| error.into_inner()) = apps;
    }

    fn snapshot(&self) -> Vec<InstalledApp> {
        self.0
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneTargetMapping {
    pub id: String,
    pub family: ContextFamily,
    pub scene_id: Option<String>,
    pub enabled: bool,
}

impl From<CustomAppMapping> for SceneTargetMapping {
    fn from(mapping: CustomAppMapping) -> Self {
        Self {
            id: mapping.id,
            family: mapping.family,
            scene_id: mapping.scene_id,
            enabled: mapping.enabled,
        }
    }
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneAppView {
    pub id: String,
    pub name: String,
    pub builtin_family: ContextFamily,
    pub recognized: bool,
    /// False for apps that only have a rule and were not found in the scanned folders.
    pub installed: bool,
    pub mapping: Option<SceneTargetMapping>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneWebsiteView {
    pub id: String,
    pub name: String,
    pub builtin_family: ContextFamily,
    pub hosts: Vec<String>,
    /// Built-in entries are read-only; rule entries are websites the user saved while dictating.
    pub user_rule: bool,
    pub mapping: Option<SceneTargetMapping>,
}

#[derive(Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SceneTargets {
    pub apps: Vec<SceneAppView>,
    pub websites: Vec<SceneWebsiteView>,
}

fn targets(store: &UserAppMappingStore, apps: &[InstalledApp]) -> SceneTargets {
    let registry = store.registry();
    let native_ids: HashSet<String> = registry
        .definitions()
        .iter()
        .flat_map(|definition| definition.native_identities.iter())
        .map(|id| id.to_ascii_lowercase())
        .collect();
    let rules = store.rules();
    let rule_for = |matcher: &UserAppMatcher| {
        rules
            .iter()
            .find(|rule| &rule.matcher == matcher)
            .cloned()
            .map(SceneTargetMapping::from)
    };
    let installed_ids: HashSet<String> =
        apps.iter().map(|app| app.id.to_ascii_lowercase()).collect();

    let mut app_views: Vec<SceneAppView> = apps
        .iter()
        .map(|app| {
            let matcher = UserAppMatcher::NativeBundleId(app.id.clone());
            SceneAppView {
                id: app.id.clone(),
                name: app.name.clone(),
                builtin_family: store.builtin_family(&matcher),
                recognized: native_ids.contains(&app.id.to_ascii_lowercase()),
                installed: true,
                mapping: normalize_matcher(matcher).ok().and_then(|m| rule_for(&m)),
            }
        })
        .collect();
    for rule in &rules {
        let (UserAppMatcher::NativeBundleId(id) | UserAppMatcher::NativeExecutable(id)) =
            &rule.matcher
        else {
            continue;
        };
        if installed_ids.contains(&id.to_ascii_lowercase()) {
            continue;
        }
        app_views.push(SceneAppView {
            id: id.clone(),
            name: rule.label.clone(),
            builtin_family: store.builtin_family(&rule.matcher),
            recognized: native_ids.contains(&id.to_ascii_lowercase()),
            installed: false,
            mapping: Some(rule.clone().into()),
        });
    }
    app_views.sort_by_key(|app| app.name.to_lowercase());

    let mut websites: Vec<SceneWebsiteView> = rules
        .iter()
        .filter_map(|rule| match &rule.matcher {
            UserAppMatcher::ExactWebHost(host) => Some(SceneWebsiteView {
                id: host.clone(),
                name: rule.label.clone(),
                builtin_family: store.builtin_family(&rule.matcher),
                hosts: vec![host.clone()],
                user_rule: true,
                mapping: Some(rule.clone().into()),
            }),
            _ => None,
        })
        .collect();
    let mut builtin: Vec<SceneWebsiteView> = registry
        .definitions()
        .iter()
        .filter(|definition| definition.family != ContextFamily::General)
        .filter_map(|definition| {
            let mut hosts: Vec<String> = definition
                .exact_hosts
                .iter()
                .chain(definition.host_suffixes.iter())
                .cloned()
                .collect();
            hosts.dedup();
            (!hosts.is_empty()).then(|| SceneWebsiteView {
                id: definition.id.clone(),
                name: definition.app_label.clone(),
                builtin_family: definition.family,
                hosts,
                user_rule: false,
                mapping: None,
            })
        })
        .collect();
    websites.sort_by_key(|site| site.name.to_lowercase());
    builtin.sort_by_key(|site| site.name.to_lowercase());
    websites.extend(builtin);
    SceneTargets {
        apps: app_views,
        websites,
    }
}

#[tauri::command]
pub async fn list_scene_targets(
    cache: tauri::State<'_, InstalledAppCache>,
    store: tauri::State<'_, UserAppMappingStore>,
) -> Result<SceneTargets, String> {
    let apps = tauri::async_runtime::spawn_blocking(installed_applications)
        .await
        .map_err(|error| error.to_string())?;
    cache.replace(apps.clone());
    Ok(targets(&store, &apps))
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UpdateSceneTargetsInput {
    #[serde(default)]
    pub app_ids: Vec<String>,
    /// Hosts of websites that already have a user rule.
    #[serde(default)]
    pub hosts: Vec<String>,
    /// Category to assign; `None` keeps each target's current category.
    pub family: Option<ContextFamily>,
    /// `None` keeps each target's scene, `""` follows the category, `"none"` uses no scene.
    pub scene_id: Option<String>,
    /// Removes the selected rules so the targets return to automatic recognition.
    #[serde(default)]
    pub reset: bool,
}

/// Resolves requested ids to rule targets the backend knows: scanned apps or existing rules.
fn selected_targets(
    store: &UserAppMappingStore,
    installed: &[InstalledApp],
    input: &UpdateSceneTargetsInput,
) -> Vec<(UserAppMatcher, String, ContextFamily)> {
    let rules = store.rules();
    let mut selected = Vec::new();
    for id in &input.app_ids {
        let label = installed
            .iter()
            .find(|app| app.id.eq_ignore_ascii_case(id))
            .map(|app| app.name.clone())
            .or_else(|| {
                rules
                    .iter()
                    .find(|rule| match &rule.matcher {
                        UserAppMatcher::NativeBundleId(value)
                        | UserAppMatcher::NativeExecutable(value) => value.eq_ignore_ascii_case(id),
                        UserAppMatcher::ExactWebHost(_) => false,
                    })
                    .map(|rule| rule.label.clone())
            });
        if let Some(label) = label {
            let matcher = rules
                .iter()
                .find(|rule| matches!(&rule.matcher, UserAppMatcher::NativeExecutable(value) if value.eq_ignore_ascii_case(id)))
                .map(|rule| rule.matcher.clone())
                .unwrap_or_else(|| UserAppMatcher::NativeBundleId(id.clone()));
            let family = store.builtin_family(&matcher);
            selected.push((matcher, label, family));
        }
    }
    for host in &input.hosts {
        if let Some(rule) = rules.iter().find(
            |rule| matches!(&rule.matcher, UserAppMatcher::ExactWebHost(value) if value.eq_ignore_ascii_case(host)),
        ) {
            selected.push((
                rule.matcher.clone(),
                rule.label.clone(),
                store.builtin_family(&rule.matcher),
            ));
        }
    }
    selected
}

#[tauri::command]
pub async fn update_scene_targets(
    cache: tauri::State<'_, InstalledAppCache>,
    store: tauri::State<'_, UserAppMappingStore>,
    detector: tauri::State<'_, ContextDetectorHandle>,
    config_manager: tauri::State<'_, crate::storage::ConfigManager>,
    input: UpdateSceneTargetsInput,
) -> Result<SceneTargets, String> {
    let installed = cache.snapshot();
    let selected = selected_targets(&store, &installed, &input);
    if selected.is_empty() {
        return Err("scene_targets_not_found".to_string());
    }

    if input.reset {
        let matchers: Vec<UserAppMatcher> = selected
            .iter()
            .map(|(matcher, _, _)| matcher.clone())
            .collect();
        store.remove_rules(&matchers)?;
    } else {
        let scene = match input.scene_id.map(|id| id.trim().to_string()) {
            None => None,
            Some(id) if id.is_empty() => Some(None),
            Some(id) => {
                let config = config_manager
                    .load()
                    .await
                    .map_err(|error| error.to_string())?;
                if id != crate::scenes::NO_SCENE_ID && !crate::storage::scene_exists(&config, &id) {
                    return Err("scene_not_found".to_string());
                }
                Some(Some(id))
            }
        };
        if input.family.is_none() && scene.is_none() {
            return Ok(targets(&store, &installed));
        }
        store.update_rules(&selected, input.family, scene)?;
    }
    detector.notify_focus_changed();
    Ok(targets(&store, &installed))
}

fn icon_source(app: &InstalledApp) -> Option<PathBuf> {
    let resources = app.path.join("Contents/Resources");
    let named = app.icon_file.as_deref().map(|file| {
        if Path::new(file).extension().is_some() {
            resources.join(file)
        } else {
            resources.join(format!("{file}.icns"))
        }
    });
    named
        .into_iter()
        .chain(std::iter::once(resources.join("AppIcon.icns")))
        .find(|path| path.is_file())
}

fn cached_icon_name(bundle_id: &str) -> String {
    let safe: String = bundle_id
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '.' || ch == '-' {
                ch
            } else {
                '_'
            }
        })
        .collect();
    format!("{safe}.png")
}

/// Converts the bundle's icon to a small PNG once, then reuses the cached file.
fn app_icon_png(app: &InstalledApp, cache_dir: &Path) -> Option<Vec<u8>> {
    let target = cache_dir.join(cached_icon_name(&app.id));
    if !target.is_file() {
        let source = icon_source(app)?;
        std::fs::create_dir_all(cache_dir).ok()?;
        let status = std::process::Command::new("/usr/bin/sips")
            .args(["-s", "format", "png", "-Z", ICON_SIZE])
            .arg(&source)
            .arg("--out")
            .arg(&target)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
            .ok()?;
        if !status.success() {
            return None;
        }
    }
    std::fs::read(&target).ok()
}

/// Returns `data:` URLs for the requested local apps; apps without a readable icon are omitted.
#[tauri::command]
pub async fn scene_app_icons(
    app: tauri::AppHandle,
    cache: tauri::State<'_, InstalledAppCache>,
    app_ids: Vec<String>,
) -> Result<HashMap<String, String>, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("app-icons");
    let installed = cache.snapshot();
    let wanted: Vec<InstalledApp> = app_ids
        .iter()
        .take(ICONS_PER_REQUEST)
        .filter_map(|id| {
            installed
                .iter()
                .find(|app| app.id.eq_ignore_ascii_case(id))
                .cloned()
        })
        .collect();
    tauri::async_runtime::spawn_blocking(move || {
        wanted
            .into_iter()
            .filter_map(|app| {
                let png = app_icon_png(&app, &cache_dir)?;
                Some((
                    app.id,
                    format!(
                        "data:image/png;base64,{}",
                        base64::engine::general_purpose::STANDARD.encode(png)
                    ),
                ))
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::app_detector::registry::AppRegistry;

    fn app(id: &str, name: &str) -> InstalledApp {
        InstalledApp {
            id: id.to_string(),
            name: name.to_string(),
            path: PathBuf::from(format!("/Applications/{name}.app")),
            icon_file: None,
        }
    }

    fn input(app_ids: &[&str], hosts: &[&str]) -> UpdateSceneTargetsInput {
        UpdateSceneTargetsInput {
            app_ids: app_ids.iter().map(|id| id.to_string()).collect(),
            hosts: hosts.iter().map(|host| host.to_string()).collect(),
            family: None,
            scene_id: None,
            reset: false,
        }
    }

    fn find<'a>(targets: &'a SceneTargets, id: &str) -> &'a SceneAppView {
        targets.apps.iter().find(|app| app.id == id).unwrap()
    }

    #[test]
    fn lists_local_apps_with_builtin_category_and_rules() {
        let store = UserAppMappingStore::memory(AppRegistry::builtin().unwrap());
        let apps = vec![
            app("com.tinyspeck.slackmacgap", "Slack"),
            app("com.example.notes", "Notes Pro"),
        ];

        let before = targets(&store, &apps);
        let slack = find(&before, "com.tinyspeck.slackmacgap");
        assert_eq!(slack.builtin_family, ContextFamily::WorkChat);
        assert!(slack.recognized && slack.installed && slack.mapping.is_none());
        assert_eq!(
            find(&before, "com.example.notes").builtin_family,
            ContextFamily::General
        );
        assert!(before
            .websites
            .iter()
            .all(|site| !site.user_rule && site.builtin_family != ContextFamily::General));

        let selected = selected_targets(
            &store,
            &apps,
            &input(
                &["com.tinyspeck.slackmacgap", "com.example.notes", "missing"],
                &[],
            ),
        );
        assert_eq!(selected.len(), 2);
        store
            .update_rules(&selected, None, Some(Some("none".into())))
            .unwrap();
        let notes = selected_targets(&store, &apps, &input(&["com.example.notes"], &[]));
        store
            .update_rules(&notes, Some(ContextFamily::Document), None)
            .unwrap();

        let after = targets(&store, &apps);
        let slack = find(&after, "com.tinyspeck.slackmacgap")
            .mapping
            .as_ref()
            .unwrap();
        assert_eq!(
            (slack.family, slack.scene_id.as_deref()),
            (ContextFamily::WorkChat, Some("none"))
        );
        let notes = find(&after, "com.example.notes").mapping.as_ref().unwrap();
        assert_eq!(
            (notes.family, notes.scene_id.as_deref()),
            (ContextFamily::Document, Some("none"))
        );
    }

    #[test]
    fn shows_rules_for_websites_and_apps_outside_the_scanned_folders() {
        let store = UserAppMappingStore::memory(AppRegistry::builtin().unwrap());
        store
            .update_rules(
                &[
                    (
                        UserAppMatcher::ExactWebHost("docs.example.com".into()),
                        "Example Docs".into(),
                        ContextFamily::General,
                    ),
                    (
                        UserAppMatcher::NativeBundleId("com.example.portable".into()),
                        "Portable Editor".into(),
                        ContextFamily::General,
                    ),
                ],
                Some(ContextFamily::Document),
                None,
            )
            .unwrap();

        let listed = targets(&store, &[app("com.apple.TextEdit", "TextEdit")]);
        let portable = find(&listed, "com.example.portable");
        assert!(!portable.installed);
        assert_eq!(portable.name, "Portable Editor");
        let site = &listed.websites[0];
        assert!(site.user_rule);
        assert_eq!(site.hosts, vec!["docs.example.com".to_string()]);
        assert_eq!(
            site.mapping.as_ref().unwrap().family,
            ContextFamily::Document
        );

        let selected = selected_targets(
            &store,
            &[],
            &input(
                &["com.example.portable"],
                &["docs.example.com", "unknown.example.com"],
            ),
        );
        assert_eq!(selected.len(), 2);
        let matchers: Vec<_> = selected
            .into_iter()
            .map(|(matcher, _, _)| matcher)
            .collect();
        store.remove_rules(&matchers).unwrap();
        let cleared = targets(&store, &[]);
        assert!(cleared.apps.is_empty());
        assert!(cleared.websites.iter().all(|site| !site.user_rule));
    }

    #[test]
    fn cached_icon_names_stay_inside_the_cache_directory() {
        assert_eq!(
            cached_icon_name("com.apple.TextEdit"),
            "com.apple.TextEdit.png"
        );
        assert_eq!(cached_icon_name("../../evil/x"), ".._.._evil_x.png");
    }
}
