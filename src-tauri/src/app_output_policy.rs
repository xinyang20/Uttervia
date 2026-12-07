use crate::{app_detector::types::TargetAppGuard, storage::AppConfig};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct CopyOnlyApp {
    pub id: String,
    pub name: String,
}

/// Unknown targets must not receive automated input when app restrictions exist.
pub fn requires_copy(config: &AppConfig, target: &TargetAppGuard) -> bool {
    if config.copy_only_apps.is_empty() {
        return false;
    }
    let Some(identity) = target
        .native_identity
        .as_deref()
        .filter(|id| !id.trim().is_empty())
    else {
        return true;
    };
    config
        .copy_only_apps
        .iter()
        .any(|app| app.id.eq_ignore_ascii_case(identity))
}

pub fn apply(config: &mut AppConfig, target: &TargetAppGuard) -> bool {
    if !requires_copy(config, target) {
        return false;
    }
    config.insertion_strategy = "clipboardCopyOnly".into();
    config.streaming_insert_enabled = false;
    config.selected_text_enabled = false;
    true
}

/// A local app bundle found on disk. `path` and `icon_file` are only used inside the backend.
#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct InstalledApp {
    pub id: String,
    pub name: String,
    pub path: std::path::PathBuf,
    pub icon_file: Option<String>,
    /// `LSApplicationCategoryType` declared by the bundle.
    pub category: Option<String>,
}

#[tauri::command]
pub async fn list_output_applications() -> Result<Vec<CopyOnlyApp>, String> {
    tauri::async_runtime::spawn_blocking(|| {
        installed_applications()
            .into_iter()
            .map(|app| CopyOnlyApp {
                id: app.id,
                name: app.name,
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())
}

pub(crate) fn installed_applications() -> Vec<InstalledApp> {
    #[cfg(target_os = "macos")]
    {
        fn scan(dir: &std::path::Path, depth: usize, found: &mut Vec<InstalledApp>) {
            let Ok(entries) = std::fs::read_dir(dir) else {
                return;
            };
            for entry in entries.flatten() {
                let path = entry.path();
                if path.extension().is_some_and(|ext| ext == "app") {
                    let Ok(output) = std::process::Command::new("/usr/bin/plutil")
                        .args(["-convert", "json", "-o", "-"])
                        .arg(path.join("Contents/Info.plist"))
                        .output()
                    else {
                        continue;
                    };
                    if !output.status.success() {
                        continue;
                    }
                    let Ok(value) = serde_json::from_slice::<serde_json::Value>(&output.stdout)
                    else {
                        continue;
                    };
                    let Some(id) = value["CFBundleIdentifier"]
                        .as_str()
                        .filter(|id| !id.is_empty())
                    else {
                        continue;
                    };
                    let name = value["CFBundleDisplayName"]
                        .as_str()
                        .or_else(|| value["CFBundleName"].as_str())
                        .map(str::to_string)
                        .unwrap_or_else(|| {
                            path.file_stem()
                                .unwrap_or_default()
                                .to_string_lossy()
                                .into_owned()
                        });
                    let icon_file = value["CFBundleIconFile"]
                        .as_str()
                        .filter(|file| !file.is_empty())
                        .map(str::to_string);
                    let category = value["LSApplicationCategoryType"]
                        .as_str()
                        .filter(|category| !category.is_empty())
                        .map(str::to_string);
                    found.push(InstalledApp {
                        id: id.into(),
                        name,
                        path: path.clone(),
                        icon_file,
                        category,
                    });
                } else if depth > 0
                    && path.is_dir()
                    && !entry.file_type().is_ok_and(|kind| kind.is_symlink())
                {
                    scan(&path, depth - 1, found);
                }
            }
        }
        let mut apps = Vec::new();
        for root in ["/Applications", "/System/Applications"] {
            scan(std::path::Path::new(root), 1, &mut apps);
        }
        if let Some(home) = std::env::var_os("HOME") {
            scan(
                &std::path::PathBuf::from(home).join("Applications"),
                1,
                &mut apps,
            );
        }
        apps.sort_by_key(|app| app.id.to_lowercase());
        apps.dedup_by(|a, b| a.id.eq_ignore_ascii_case(&b.id));
        apps.sort_by_key(|app| app.name.to_lowercase());
        apps
    }
    #[cfg(not(target_os = "macos"))]
    {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(target_os = "macos")]
    #[test]
    fn discovers_native_app_ids_without_launching_apps() {
        let apps = installed_applications();
        assert!(apps.iter().any(|app| app.id == "com.apple.TextEdit"));
        let mut ids = std::collections::HashSet::new();
        for app in apps {
            assert!(!app.name.is_empty());
            assert!(ids.insert(app.id.to_lowercase()));
        }
    }

    #[test]
    fn rules_match_exact_identity_and_fail_closed_when_unknown() {
        let mut config = AppConfig::default();
        assert!(!requires_copy(&config, &TargetAppGuard::default()));
        config.copy_only_apps = vec![CopyOnlyApp {
            id: "com.tencent.xinWeChat".into(),
            name: "WeChat".into(),
        }];
        assert!(requires_copy(&config, &TargetAppGuard::default()));
        let target = |id: &str| TargetAppGuard {
            native_identity: Some(id.into()),
            process_id: Some(1),
        };
        assert!(requires_copy(&config, &target("com.tencent.xinwechat")));
        assert!(!requires_copy(
            &config,
            &target("com.tencent.xinwechat.other")
        ));
        config.streaming_insert_enabled = true;
        config.selected_text_enabled = true;
        assert!(apply(&mut config, &target("com.tencent.xinwechat")));
        assert_eq!(config.insertion_strategy, "clipboardCopyOnly");
        assert!(!config.streaming_insert_enabled);
        assert!(!config.selected_text_enabled);
    }
}
