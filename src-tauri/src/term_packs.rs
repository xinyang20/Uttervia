use crate::{storage::DictionaryEntry, term_match::PublicTerms};
use anyhow::{bail, Context, Result};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

const BUNDLED: [&str; 2] = [
    include_str!("../resources/term-packs/ai-dev.json"),
    include_str!("../resources/term-packs/research.json"),
];

#[derive(Clone, Deserialize, Serialize)]
struct TermPack {
    format: u32,
    id: String,
    version: u64,
    name: String,
    description: String,
    source: String,
    license: String,
    terms: Vec<PackTerm>,
}

#[derive(Clone, Deserialize, Serialize)]
struct PackTerm {
    id: String,
    word: String,
    #[serde(default)]
    aliases: Vec<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    wikidata: Option<String>,
}

#[derive(Clone, Default, Deserialize, Serialize)]
struct PackState {
    #[serde(default)]
    enabled: BTreeSet<String>,
    #[serde(default)]
    disabled: BTreeMap<String, BTreeSet<String>>,
}

#[derive(Serialize)]
pub struct TermPackInfo {
    #[serde(skip_serializing_if = "Vec::is_empty")]
    warnings: Vec<String>,
    id: String,
    version: u64,
    name: String,
    description: String,
    source: String,
    license: String,
    term_count: usize,
    enabled: bool,
    installed_version: Option<u64>,
}

#[derive(Serialize)]
pub struct TermPackSearchEntry {
    id: String,
    word: String,
    aliases: Vec<String>,
    disabled: bool,
}

struct LoadedPack {
    pack: TermPack,
    installed_version: Option<u64>,
}

struct Loaded {
    warnings: Vec<String>,
    packs: BTreeMap<String, LoadedPack>,
    state: PackState,
    entries: Arc<PublicTerms>,
}

pub struct TermPacks {
    directory: PathBuf,
    loaded: Mutex<Loaded>,
}

fn valid_id(id: &str) -> bool {
    !id.is_empty()
        && id
            .bytes()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'-')
}

fn parse_install(bytes: &[u8]) -> Result<TermPack> {
    if bytes.len() > 5 * 1024 * 1024 {
        bail!("词包文件不能超过 5 MB / Pack file exceeds 5 MB");
    }
    let pack: TermPack =
        serde_json::from_slice(bytes).context("词包 JSON 格式不正确 / Invalid pack JSON")?;
    if pack.format != 1 {
        bail!("不支持的词包格式版本 / Unsupported pack format");
    }
    // state.json is reserved for local preferences, never an installed pack.
    if !valid_id(&pack.id) || pack.id == "state" {
        bail!("词包 ID 无效或为保留名称 / Invalid or reserved pack ID");
    }
    if pack.terms.is_empty() || pack.terms.len() > 20_000 {
        bail!("词包必须包含 1 至 20000 条词条 / Pack requires 1 to 20000 terms");
    }
    let mut ids = BTreeSet::new();
    for term in &pack.terms {
        if !valid_id(&term.id) || !ids.insert(&term.id) {
            bail!(
                "词条 ID 无效或重复 / Invalid or duplicate term ID: {}",
                term.id
            );
        }
        for value in std::iter::once(&term.word).chain(&term.aliases) {
            if value.trim().is_empty() || value.chars().count() > 100 {
                bail!("词名或别名须为 1 至 100 个字符 / Term or alias must contain 1 to 100 characters: {}", term.id);
            }
        }
    }
    Ok(pack)
}

fn write_file(path: &Path, bytes: &[u8]) -> Result<()> {
    if path.file_name().is_some_and(|name| name == "state.json")
        && path.is_file()
        && serde_json::from_slice::<PackState>(&std::fs::read(path)?).is_err()
    {
        std::fs::copy(
            path,
            path.with_extension(format!("invalid-{}", uuid::Uuid::new_v4())),
        )?;
    }
    let temporary = path.with_extension("tmp");
    std::fs::write(&temporary, bytes)?;
    std::fs::rename(temporary, path)?;
    Ok(())
}

impl Loaded {
    fn load(directory: &Path) -> Result<Self> {
        let mut packs: BTreeMap<_, _> = BUNDLED
            .iter()
            .map(|json| {
                let pack: TermPack = serde_json::from_str(json).expect("tested bundled term pack");
                (
                    pack.id.clone(),
                    LoadedPack {
                        pack,
                        installed_version: None,
                    },
                )
            })
            .collect();
        let mut warnings = Vec::new();
        let state_path = directory.join("state.json");
        let state = if state_path.exists() {
            match std::fs::read(&state_path)
                .ok()
                .and_then(|data| serde_json::from_slice(&data).ok())
            {
                Some(state) => state,
                None => {
                    warnings
                        .push("state.json 无法读取，公共词包已暂停。可重新选择需要的词包。".into());
                    PackState::default()
                }
            }
        } else {
            PackState::default()
        };
        for file in std::fs::read_dir(directory)? {
            let path = file?.path();
            if path.extension().is_none_or(|ext| ext != "json")
                || path.file_name().is_some_and(|name| name == "state.json")
            {
                continue;
            }
            // Installed files were validated at installation; do not repeat validation here.
            let pack = match std::fs::read(&path)
                .ok()
                .and_then(|bytes| parse_install(&bytes).ok())
            {
                Some(pack) if path.file_stem().and_then(|s| s.to_str()) == Some(&pack.id) => pack,
                _ => {
                    warnings.push(format!(
                        "{} 无法读取，请重新安装该词包。",
                        path.file_name().unwrap_or_default().to_string_lossy()
                    ));
                    continue;
                }
            };
            let version = pack.version;
            match packs.get_mut(&pack.id) {
                Some(current) => {
                    current.installed_version = Some(version);
                    if version > current.pack.version {
                        current.pack = pack;
                    }
                }
                None => {
                    packs.insert(
                        pack.id.clone(),
                        LoadedPack {
                            pack,
                            installed_version: Some(version),
                        },
                    );
                }
            }
        }
        let mut entries = Vec::new();
        for (id, loaded) in &packs {
            if !state.enabled.contains(id) {
                continue;
            }
            for term in &loaded.pack.terms {
                if state
                    .disabled
                    .get(id)
                    .is_some_and(|ids| ids.contains(&term.id))
                {
                    continue;
                }
                for pronunciation in
                    std::iter::once(None).chain(term.aliases.iter().cloned().map(Some))
                {
                    entries.push(DictionaryEntry {
                        usage_weight: 0,
                        id: -(entries.len() as i64) - 1,
                        word: term.word.clone(),
                        pronunciation,
                    });
                }
            }
        }
        Ok(Self {
            warnings,
            packs,
            state,
            entries: Arc::new(PublicTerms::new(entries)),
        })
    }

    fn info(&self, id: &str) -> Result<TermPackInfo> {
        let loaded = self.packs.get(id).context("词包不存在 / Pack not found")?;
        let pack = &loaded.pack;
        Ok(TermPackInfo {
            warnings: if self.packs.keys().next().is_some_and(|first| first == id) {
                self.warnings.clone()
            } else {
                Vec::new()
            },
            id: pack.id.clone(),
            version: pack.version,
            name: pack.name.clone(),
            description: pack.description.clone(),
            source: pack.source.clone(),
            license: pack.license.clone(),
            term_count: pack.terms.len(),
            enabled: self.state.enabled.contains(id),
            installed_version: loaded.installed_version,
        })
    }
}

impl TermPacks {
    pub fn new(directory: PathBuf) -> Result<Self> {
        std::fs::create_dir_all(&directory)?;
        let loaded = Loaded::load(&directory)?;
        Ok(Self {
            directory,
            loaded: Mutex::new(loaded),
        })
    }

    pub fn list(&self) -> Vec<TermPackInfo> {
        let loaded = self.loaded.lock().unwrap_or_else(|e| e.into_inner());
        loaded
            .packs
            .keys()
            .map(|id| loaded.info(id).expect("existing pack"))
            .collect()
    }

    pub fn snapshot(&self) -> Arc<PublicTerms> {
        self.loaded
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .entries
            .clone()
    }

    pub fn set_enabled(&self, id: &str, enabled: bool) -> Result<()> {
        let mut loaded = self.loaded.lock().unwrap_or_else(|e| e.into_inner());
        loaded.info(id)?;
        let mut state = loaded.state.clone();
        if enabled {
            state.enabled.insert(id.into());
        } else {
            state.enabled.remove(id);
        }
        write_file(
            &self.directory.join("state.json"),
            &serde_json::to_vec_pretty(&state)?,
        )?;
        *loaded = Loaded::load(&self.directory)?;
        Ok(())
    }

    pub fn install(&self, bytes: &[u8]) -> Result<TermPackInfo> {
        let pack = parse_install(bytes)?;
        let mut loaded = self.loaded.lock().unwrap_or_else(|e| e.into_inner());
        if loaded
            .packs
            .get(&pack.id)
            .is_some_and(|current| pack.version <= current.pack.version)
        {
            bail!("新版本必须高于当前版本 / Pack version must be newer than the active version");
        }
        write_file(&self.directory.join(format!("{}.json", pack.id)), bytes)?;
        *loaded = Loaded::load(&self.directory)?;
        loaded.info(&pack.id)
    }

    pub fn remove_installed(&self, id: &str) -> Result<()> {
        let mut loaded = self.loaded.lock().unwrap_or_else(|e| e.into_inner());
        if loaded.info(id)?.installed_version.is_none() {
            bail!("附带词包只能停用 / Bundled packs can only be disabled");
        }
        std::fs::remove_file(self.directory.join(format!("{id}.json")))?;
        *loaded = Loaded::load(&self.directory)?;
        Ok(())
    }

    pub fn search(&self, id: &str, query: &str) -> Result<Vec<TermPackSearchEntry>> {
        let loaded = self.loaded.lock().unwrap_or_else(|e| e.into_inner());
        let pack = &loaded
            .packs
            .get(id)
            .context("词包不存在 / Pack not found")?
            .pack;
        let query = query.trim().to_lowercase();
        Ok(pack
            .terms
            .iter()
            .filter(|term| {
                std::iter::once(&term.word)
                    .chain(&term.aliases)
                    .any(|value| value.to_lowercase().contains(&query))
            })
            .take(50)
            .map(|term| TermPackSearchEntry {
                id: term.id.clone(),
                word: term.word.clone(),
                aliases: term.aliases.clone(),
                disabled: loaded
                    .state
                    .disabled
                    .get(id)
                    .is_some_and(|ids| ids.contains(&term.id)),
            })
            .collect())
    }

    pub fn set_disabled(&self, id: &str, term_id: &str, disabled: bool) -> Result<()> {
        let mut loaded = self.loaded.lock().unwrap_or_else(|e| e.into_inner());
        let pack = &loaded
            .packs
            .get(id)
            .context("词包不存在 / Pack not found")?
            .pack;
        if !pack.terms.iter().any(|term| term.id == term_id) {
            bail!("词条不存在 / Term not found");
        }
        let mut state = loaded.state.clone();
        let ids = state.disabled.entry(id.into()).or_default();
        if disabled {
            ids.insert(term_id.into());
        } else {
            ids.remove(term_id);
        }
        write_file(
            &self.directory.join("state.json"),
            &serde_json::to_vec_pretty(&state)?,
        )?;
        *loaded = Loaded::load(&self.directory)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> TermPacks {
        TermPacks::new(
            std::env::temp_dir().join(format!("uttervia-packs-{}", uuid::Uuid::new_v4())),
        )
        .unwrap()
    }
    fn update() -> Vec<u8> {
        let mut pack: TermPack = serde_json::from_str(BUNDLED[0]).unwrap();
        pack.version += 1;
        pack.name = "Updated AI pack".into();
        serde_json::to_vec(&pack).unwrap()
    }

    #[test]
    fn bundled_packs_follow_install_format_and_start_disabled() {
        for json in BUNDLED {
            let pack = parse_install(json.as_bytes()).unwrap();
            assert!(pack.terms.iter().all(|term| std::iter::once(&term.word)
                .chain(&term.aliases)
                .all(|v| v.chars().count() >= 2)));
        }
        let store = store();
        assert_eq!(store.list().len(), 2);
        assert!(store.snapshot().entries.is_empty());
        std::fs::remove_dir_all(&store.directory).unwrap();
    }

    #[test]
    fn damaged_pack_and_state_do_not_block_dictation() {
        let store = store();
        std::fs::write(store.directory.join("broken.json"), b"{").unwrap();
        std::fs::write(store.directory.join("state.json"), b"{").unwrap();
        let loaded = TermPacks::new(store.directory.clone()).unwrap();
        assert_eq!(loaded.list().len(), 2);
        assert_eq!(loaded.list()[0].warnings.len(), 2);
        assert!(loaded.snapshot().entries.is_empty());
        loaded.set_enabled("ai-dev", true).unwrap();
        assert!(!loaded.snapshot().entries.is_empty());
        assert!(store.directory.join("broken.json").is_file());
        assert!(std::fs::read_dir(&store.directory)
            .unwrap()
            .flatten()
            .any(|f| f.file_name().to_string_lossy().contains("invalid")));
        std::fs::remove_dir_all(store.directory).unwrap();
    }

    #[test]
    fn rejects_invalid_install_without_changing_active_pack() {
        let store = store();
        assert!(store.install(b"{}").is_err());
        assert!(store.install(BUNDLED[0].as_bytes()).is_err());
        let mut invalid: serde_json::Value = serde_json::from_slice(&update()).unwrap();
        invalid["id"] = "state".into();
        assert!(store
            .install(&serde_json::to_vec(&invalid).unwrap())
            .is_err());
        assert_eq!(store.list()[0].version, 1);
        std::fs::remove_dir_all(&store.directory).unwrap();
    }

    #[test]
    fn newer_file_overrides_bundled_pack_and_survives_reload() {
        let store = store();
        let info = store.install(&update()).unwrap();
        assert_eq!(info.installed_version, Some(2));
        let reopened = TermPacks::new(store.directory.clone()).unwrap();
        assert_eq!(reopened.list()[0].name, "Updated AI pack");
        assert_eq!(reopened.search("ai-dev", "").unwrap().len(), 50);
        std::fs::remove_dir_all(&store.directory).unwrap();
    }

    #[test]
    fn disabled_terms_stay_disabled_while_existing_snapshot_is_unchanged() {
        let store = store();
        store.set_enabled("ai-dev", true).unwrap();
        let snapshot = store.snapshot();
        assert!(snapshot.entries.iter().any(|term| term.word == "Gemma"));
        assert!(snapshot.entries.iter().all(|term| term.id < 0));
        store.set_disabled("ai-dev", "gemma", true).unwrap();
        assert!(!store
            .snapshot()
            .entries
            .iter()
            .any(|term| term.word == "Gemma"));
        assert!(snapshot.entries.iter().any(|term| term.word == "Gemma"));
        store.install(&update()).unwrap();
        store.set_enabled("ai-dev", false).unwrap();
        store.set_enabled("ai-dev", true).unwrap();
        assert!(!TermPacks::new(store.directory.clone())
            .unwrap()
            .snapshot()
            .entries
            .iter()
            .any(|term| term.word == "Gemma"));
        std::fs::remove_dir_all(&store.directory).unwrap();
    }

    #[test]
    fn removing_file_restores_bundle_and_preserves_disabled_terms() {
        let store = store();
        store.set_enabled("ai-dev", true).unwrap();
        store.set_disabled("ai-dev", "gemma", true).unwrap();
        store.install(&update()).unwrap();
        store.remove_installed("ai-dev").unwrap();
        let info = &store.list()[0];
        assert_eq!(info.version, 1);
        assert!(info.installed_version.is_none());
        assert!(info.enabled);
        assert!(!store
            .snapshot()
            .entries
            .iter()
            .any(|term| term.word == "Gemma"));
        assert!(store.remove_installed("ai-dev").is_err());
        std::fs::remove_dir_all(&store.directory).unwrap();
    }
}
