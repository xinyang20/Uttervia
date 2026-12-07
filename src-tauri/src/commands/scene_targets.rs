//! Local apps and known websites shown on the Scenes page, with batch rule editing.

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use base64::Engine;
use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::app_detector::types::{ContextFamily, ContextSignals, ContextSource};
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
    /// Scene automatic recognition suggests before the category scene, such as email for mail apps.
    pub builtin_scene_id: Option<String>,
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
    pub builtin_scene_id: Option<String>,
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

struct Builtin {
    family: ContextFamily,
    scene_id: Option<String>,
    recognized: bool,
}

/// Signals the detector would see for a rule target, including the scanned app's name and category.
fn target_signals(matcher: &UserAppMatcher, installed: &[InstalledApp]) -> ContextSignals {
    match matcher {
        UserAppMatcher::ExactWebHost(host) => ContextSignals {
            browser_host: Some(host.clone()),
            is_supported_browser: true,
            ..ContextSignals::default()
        },
        UserAppMatcher::NativeBundleId(id) | UserAppMatcher::NativeExecutable(id) => {
            let app = installed.iter().find(|app| app.id.eq_ignore_ascii_case(id));
            ContextSignals {
                native_identity: Some(id.clone()),
                process_alias: Some(app.map_or(id, |app| &app.name).clone()),
                app_category: app.and_then(|app| app.category.clone()),
                ..ContextSignals::default()
            }
        }
    }
}

/// What automatic recognition picks for a target when the user has no rule for it.
fn builtin(
    store: &UserAppMappingStore,
    matcher: &UserAppMatcher,
    installed: &[InstalledApp],
) -> Builtin {
    let registry = store.registry();
    let profile = registry.classify(&target_signals(matcher, installed));
    Builtin {
        family: profile.family,
        scene_id: registry.scene_hint(&profile.id).map(str::to_string),
        recognized: profile.source != ContextSource::Fallback,
    }
}

/// Rules that pick the same category and scene as automatic recognition go back to automatic.
fn remove_redundant_rules(
    store: &UserAppMappingStore,
    config: &crate::storage::AppConfig,
    installed: &[InstalledApp],
) -> Result<usize, String> {
    store.remove_redundant_rules(config, |matcher| {
        let builtin = builtin(store, matcher, installed);
        (builtin.family, builtin.scene_id)
    })
}

fn targets(store: &UserAppMappingStore, apps: &[InstalledApp]) -> SceneTargets {
    let registry = store.registry();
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
            let builtin = builtin(store, &matcher, apps);
            SceneAppView {
                id: app.id.clone(),
                name: app.name.clone(),
                builtin_family: builtin.family,
                builtin_scene_id: builtin.scene_id,
                recognized: builtin.recognized,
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
        let builtin = builtin(store, &rule.matcher, apps);
        app_views.push(SceneAppView {
            id: id.clone(),
            name: rule.label.clone(),
            builtin_family: builtin.family,
            builtin_scene_id: builtin.scene_id,
            recognized: builtin.recognized,
            installed: false,
            mapping: Some(rule.clone().into()),
        });
    }
    app_views.sort_by_key(|app| app.name.to_lowercase());

    let mut websites: Vec<SceneWebsiteView> = rules
        .iter()
        .filter_map(|rule| match &rule.matcher {
            UserAppMatcher::ExactWebHost(host) => {
                let builtin = builtin(store, &rule.matcher, apps);
                Some(SceneWebsiteView {
                    id: host.clone(),
                    name: rule.label.clone(),
                    builtin_family: builtin.family,
                    builtin_scene_id: builtin.scene_id,
                    hosts: vec![host.clone()],
                    user_rule: true,
                    mapping: Some(rule.clone().into()),
                })
            }
            _ => None,
        })
        .collect();
    let mut builtin_sites: Vec<SceneWebsiteView> = registry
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
                builtin_scene_id: definition.scene_id.clone(),
                hosts,
                user_rule: false,
                mapping: None,
            })
        })
        .collect();
    websites.sort_by_key(|site| site.name.to_lowercase());
    builtin_sites.sort_by_key(|site| site.name.to_lowercase());
    websites.extend(builtin_sites);
    SceneTargets {
        apps: app_views,
        websites,
    }
}

#[tauri::command]
pub async fn list_scene_targets(
    cache: tauri::State<'_, InstalledAppCache>,
    store: tauri::State<'_, UserAppMappingStore>,
    detector: tauri::State<'_, ContextDetectorHandle>,
    config_manager: tauri::State<'_, crate::storage::ConfigManager>,
) -> Result<SceneTargets, String> {
    let apps = tauri::async_runtime::spawn_blocking(installed_applications)
        .await
        .map_err(|error| error.to_string())?;
    cache.replace(apps.clone());
    match config_manager.load().await {
        Ok(config) => match remove_redundant_rules(&store, &config, &apps) {
            Ok(0) => {}
            Ok(_) => detector.notify_focus_changed(),
            Err(error) => tracing::warn!("Could not tidy app rules: {error}"),
        },
        Err(error) => tracing::warn!("Could not load settings to tidy app rules: {error}"),
    }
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
            let family = builtin(store, &matcher, installed).family;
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
                builtin(store, &rule.matcher, installed).family,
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
    let config = config_manager
        .load()
        .await
        .map_err(|error| error.to_string())?;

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
        remove_redundant_rules(&store, &config, &installed)?;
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
            category: None,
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
    fn lists_scene_hints_and_app_categories() {
        let store = UserAppMappingStore::memory(AppRegistry::builtin().unwrap());
        let tool = InstalledApp {
            category: Some("public.app-category.developer-tools".into()),
            ..app("com.example.tool", "Example Tool")
        };
        let listed = targets(&store, &[app("com.apple.mail", "Mail"), tool]);
        let mail = find(&listed, "com.apple.mail");
        assert_eq!(
            (mail.builtin_family, mail.builtin_scene_id.as_deref()),
            (ContextFamily::WorkChat, Some("preset_email"))
        );
        let tool = find(&listed, "com.example.tool");
        assert!(tool.recognized);
        assert_eq!(tool.builtin_family, ContextFamily::DeveloperCollaboration);
        assert!(listed.websites.iter().any(|site| site.id == "email.gmail"
            && site.builtin_scene_id.as_deref() == Some("preset_email")));
    }

    #[test]
    fn rules_matching_automatic_recognition_return_to_automatic() {
        let mut config = crate::storage::AppConfig::default();
        crate::scenes::seed_presets(&mut config);
        let store = UserAppMappingStore::memory(AppRegistry::builtin().unwrap());
        let apps = vec![
            app("com.microsoft.vscode", "Code"),
            app("com.apple.dt.xcode", "Xcode"),
            app("com.hnc.discord", "Discord"),
            app("com.apple.mail", "Mail"),
            app("com.openai.codex", "Codex"),
        ];
        let rule = |id: &str, family, scene: Option<&str>| {
            store
                .update_rules(
                    &[(UserAppMatcher::NativeBundleId(id.into()), id.into(), family)],
                    Some(family),
                    Some(scene.map(str::to_string)),
                )
                .unwrap()
        };
        // Same category, following the category scene.
        rule(
            "com.microsoft.vscode",
            ContextFamily::DeveloperCollaboration,
            None,
        );
        // Same category with the scene that category already uses.
        rule(
            "com.apple.dt.xcode",
            ContextFamily::DeveloperCollaboration,
            Some("preset_code"),
        );
        // Different category with the same scene stays a rule.
        rule("com.hnc.discord", ContextFamily::WorkChat, None);
        // Mail suggests the email scene, so following the chat scene is a real change.
        rule("com.apple.mail", ContextFamily::WorkChat, None);
        rule(
            "com.openai.codex",
            ContextFamily::PromptOrCode,
            Some("preset_email"),
        );

        assert_eq!(remove_redundant_rules(&store, &config, &apps).unwrap(), 2);
        let listed = targets(&store, &apps);
        let custom: Vec<_> = listed
            .apps
            .iter()
            .filter(|app| app.mapping.is_some())
            .map(|app| app.id.as_str())
            .collect();
        assert_eq!(
            custom,
            vec!["com.openai.codex", "com.hnc.discord", "com.apple.mail"]
        );

        rule(
            "com.apple.mail",
            ContextFamily::WorkChat,
            Some("preset_email"),
        );
        assert_eq!(remove_redundant_rules(&store, &config, &apps).unwrap(), 1);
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
