//! Import local data before the application's SQLite stores open. Dictation-only
//! users can migrate without installing the optional writing environment.
use anyhow::{anyhow, ensure, Result};
use rusqlite::{params_from_iter, types::Value as Cell, Connection, OpenFlags, OptionalExtension};
use serde_json::{json, Value};
use std::{collections::HashSet, fs, path::Path, time::Duration};

const TABLES: &[(&str, &[&str])] = &[
    ("history", &["created_at", "raw_text", "polished_text"]),
    ("dictionary", &["word"]),
    ("correction_rules", &["pattern"]),
    (
        "personalization_samples",
        &["created_at", "original_text", "corrected_text"],
    ),
    ("personalization_settings", &["id"]),
];

fn readonly(path: &Path) -> Result<Connection> {
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; BEGIN")?;
    Ok(db)
}

fn tables(db: &Connection) -> Result<HashSet<String>> {
    Ok(db
        .prepare("SELECT name FROM sqlite_master WHERE type='table'")?
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?)
}

fn quoted(name: &str) -> String {
    format!("\"{}\"", name.replace('"', "\"\""))
}

fn columns(db: &Connection, table: &str) -> Result<Vec<String>> {
    Ok(db
        .prepare(&format!("PRAGMA table_info({})", quoted(table)))?
        .query_map([], |r| r.get(1))?
        .collect::<rusqlite::Result<_>>()?)
}

fn merge_db(source: &Path, existing: &Path, stage: &Path, personal: bool) -> Result<usize> {
    let old = readonly(source)?;
    let mut new = Connection::open(stage)?;
    if existing.is_file() {
        let current = readonly(existing)?;
        rusqlite::backup::Backup::new(&current, &mut new)?.run_to_completion(
            256,
            Duration::from_millis(1),
            None,
        )?;
        ensure!(
            new.query_row("PRAGMA quick_check", [], |r| r.get::<_, String>(0))? == "ok",
            "数据库完整性检查未通过"
        );
    }
    // A staged database must be self-contained when it is renamed into place.
    new.execute_batch("PRAGMA journal_mode=DELETE; PRAGMA trusted_schema=OFF")?;
    let tx = new.transaction()?;
    if personal {
        tx.execute_batch(include_str!("../../runtime/schema/personalization.sql"))?;
    } else {
        tx.execute_batch(include_str!("../../runtime/schema/history.sql"))?;
        tx.execute_batch(include_str!("../../runtime/schema/dictionary.sql"))?;
    }
    let from = tables(&old)?;
    let to = tables(&tx)?;
    let mut conflicts = 0;
    for &(table, keys) in TABLES {
        if !from.contains(table) || !to.contains(table) {
            continue;
        }
        let empty: bool = tx.query_row(
            &format!("SELECT NOT EXISTS(SELECT 1 FROM {table})"),
            [],
            |r| r.get(0),
        )?;
        let allowed = columns(&tx, table)?;
        let cols: Vec<_> = columns(&old, table)?
            .into_iter()
            .filter(|c| allowed.contains(c) && (empty || c != "id" || keys == ["id"]))
            .collect();
        let indices = keys
            .iter()
            .map(|k| {
                cols.iter()
                    .position(|c| c == k)
                    .ok_or_else(|| anyhow!("数据表格式不兼容：{table}"))
            })
            .collect::<Result<Vec<_>>>()?;
        let names = cols.iter().map(|c| quoted(c)).collect::<Vec<_>>().join(",");
        let predicate = keys
            .iter()
            .map(|k| format!("{} IS ?", quoted(k)))
            .collect::<Vec<_>>()
            .join(" AND ");
        let placeholders = vec!["?"; cols.len()].join(",");
        let mut scan = old.prepare(&format!("SELECT {names} FROM {table}"))?;
        let mut find = tx.prepare(&format!(
            "SELECT {names} FROM {table} WHERE {predicate} LIMIT 1"
        ))?;
        let mut add = tx.prepare(&format!(
            "INSERT INTO {table} ({names}) VALUES ({placeholders})"
        ))?;
        let values = |r: &rusqlite::Row<'_>| {
            (0..cols.len())
                .map(|i| r.get::<_, Cell>(i))
                .collect::<rusqlite::Result<Vec<_>>>()
        };
        for row in scan.query_map([], values)? {
            let row = row?;
            if !empty {
                if let Some(found) = find
                    .query_row(params_from_iter(indices.iter().map(|&i| &row[i])), values)
                    .optional()?
                {
                    conflicts += usize::from(found != row);
                    continue;
                }
            }
            add.execute(params_from_iter(&row))?;
        }
    }
    tx.commit()?;
    Ok(conflicts)
}

fn read_json(path: &Path) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(path)?)?)
}
fn save_json(path: &Path, value: &Value) -> Result<()> {
    Ok(fs::write(path, serde_json::to_vec_pretty(value)?)?)
}

fn keep_existing(mut old: Value, current: &Value) -> Value {
    if let (Some(a), Some(b)) = (old.as_object_mut(), current.as_object()) {
        for (k, v) in b {
            let merged = keep_existing(a.remove(k).unwrap_or(Value::Null), v);
            a.insert(k.clone(), merged);
        }
        old
    } else {
        current.clone()
    }
}

fn copy_models(src: &Path, dst: &Path) -> Result<()> {
    ensure!(
        !src.is_symlink(),
        "模型目录包含符号链接，请在设置中选用原目录"
    );
    if src.is_dir() {
        fs::create_dir(dst)?;
        for item in fs::read_dir(src)? {
            let item = item?;
            copy_models(&item.path(), &dst.join(item.file_name()))?;
        }
    } else {
        ensure!(src.is_file(), "模型目录包含非普通文件");
        if fs::hard_link(src, dst).is_err() {
            fs::copy(src, dst)?;
        }
    }
    Ok(())
}

fn publish(stage: &Path, dest: &Path, root: bool) -> Result<()> {
    for item in fs::read_dir(stage)? {
        let item = item?;
        let src = item.path();
        let target = dest.join(item.file_name());
        ensure!(!target.is_symlink(), "目标目录包含符号链接");
        if item.file_type()?.is_dir() {
            fs::create_dir_all(&target)?;
            publish(&src, &target, false)?;
        } else {
            let name = item.file_name();
            if root
                && (name == "uttervia.db" || name == "personalization.sqlite")
                && target.exists()
            {
                let db = Connection::open(&target)?;
                let busy: i64 =
                    db.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| r.get(0))?;
                ensure!(busy == 0, "目标数据库正在使用，请退出应用后重试");
            }
            if root || !target.exists() {
                fs::rename(&src, target)?;
            }
        }
    }
    Ok(())
}

pub(crate) fn import_data(source: &Path, dest: &Path) -> Result<usize> {
    ensure!(
        !source.is_symlink() && !dest.is_symlink(),
        "请选择实际数据目录"
    );
    let source = source.canonicalize()?;
    let parent = dest
        .parent()
        .ok_or_else(|| anyhow!("请选择实际数据目录"))?
        .canonicalize()?;
    let dest = parent.join(
        dest.file_name()
            .ok_or_else(|| anyhow!("请选择实际数据目录"))?,
    );
    ensure!(
        !source.starts_with(&dest) && !dest.starts_with(&source),
        "请选择不同的来源与目标目录"
    );
    for dir in [&source, &dest] {
        for name in [
            "settings.json",
            "context-mappings.json",
            "personalization.sqlite",
            "uttervia.db",
            "term-packs",
            "models",
        ] {
            ensure!(!dir.join(name).is_symlink(), "数据目录包含符号链接：{name}");
        }
    }
    let mut settings = read_json(&source.join("settings.json"))?;
    let entries = settings
        .as_object_mut()
        .ok_or_else(|| anyhow!("所选设置不含应用配置"))?;
    entries.retain(|k, _| {
        matches!(
            k.as_str(),
            "app_config" | "window_state" | "onboarding_completed"
        )
    });
    let cfg = entries
        .get_mut("app_config")
        .and_then(Value::as_object_mut)
        .ok_or_else(|| anyhow!("所选设置不含应用配置"))?;
    for key in ["stt_api_key", "llm_api_key", "stt_custom_api_key"] {
        cfg.remove(key);
    }
    if cfg.get("llm_provider").and_then(Value::as_str) == Some("local-model") {
        cfg.insert("llm_base_url".into(), json!(""));
    }
    for key in ["stt_provider", "llm_provider"] {
        if cfg.get(key).and_then(Value::as_str) == Some("cloud") {
            cfg.insert(key.into(), json!("local-model"));
        }
    }
    let managed = source.join("models");
    if let Some(local) = cfg.get_mut("local_models").and_then(Value::as_object_mut) {
        for key in ["api_enabled", "api_port", "api_key"] {
            local.remove(key);
        }
        for key in [
            "root_dir",
            "asr_model_path",
            "asr_projector_path",
            "polish_model_dir",
        ] {
            if let Some(path) = local.get(key).and_then(Value::as_str) {
                let path = Path::new(path);
                let normalized = path.canonicalize().unwrap_or_else(|_| path.into());
                if !normalized
                    .components()
                    .any(|c| c == std::path::Component::ParentDir)
                {
                    if let Ok(relative) = normalized.strip_prefix(&managed) {
                        local.insert(
                            key.into(),
                            json!(if relative.as_os_str().is_empty() {
                                dest.join("models")
                            } else {
                                dest.join("models").join(relative)
                            }),
                        );
                    }
                }
            }
        }
    }
    let mut candidates = Vec::new();
    for item in fs::read_dir(&source)? {
        let item = item?;
        let path = item.path();
        if path.extension().is_some_and(|x| x == "db") && item.file_type()?.is_file() {
            let t = tables(&readonly(&path)?)?;
            if t.contains("dictionary") && t.contains("history") {
                candidates.push(path);
            }
        }
    }
    ensure!(candidates.len() == 1, "需要且只能有一个听写历史数据库");
    let stage = tempfile::Builder::new()
        .prefix(".uttervia-import-")
        .tempdir_in(parent)?;
    let tmp = stage.path();
    let mut conflicts = merge_db(
        &candidates[0],
        &dest.join("uttervia.db"),
        &tmp.join("uttervia.db"),
        false,
    )?;
    let personal = "personalization.sqlite";
    if source.join(personal).is_file() {
        conflicts += merge_db(
            &source.join(personal),
            &dest.join(personal),
            &tmp.join(personal),
            true,
        )?;
    }
    let setting = "settings.json";
    if dest.join(setting).is_file() {
        settings = keep_existing(settings, &read_json(&dest.join(setting))?);
    }
    save_json(&tmp.join(setting), &settings)?;
    let mapping = "context-mappings.json";
    if source.join(mapping).is_file() {
        let previous = read_json(&source.join(mapping))?;
        let mut current = if dest.join(mapping).is_file() {
            read_json(&dest.join(mapping))?
        } else {
            json!({})
        };
        if current == json!([]) {
            current = json!({});
        }
        ensure!(
            previous.is_object() && current.is_object(),
            "应用场景设置格式不兼容"
        );
        let mut combined = keep_existing(previous.clone(), &current);
        let before = &previous["mapping_state"];
        let after = &current["mapping_state"];
        if before.is_object() && after.is_object() && before["version"] == after["version"] {
            let mut mappings = after["mappings"].as_array().cloned().unwrap_or_default();
            let ids: HashSet<_> = mappings
                .iter()
                .filter_map(|row| row["id"].as_str().map(str::to_owned))
                .collect();
            for row in before["mappings"].as_array().into_iter().flatten() {
                if !ids.contains(
                    row["id"]
                        .as_str()
                        .ok_or_else(|| anyhow!("应用场景缺少标识"))?,
                ) {
                    mappings.push(row.clone());
                }
            }
            combined["mapping_state"]["mappings"] = Value::Array(mappings);
        }
        save_json(&tmp.join(mapping), &combined)?;
    }
    let packs = "term-packs";
    if source.join(packs).is_dir() {
        fs::create_dir(tmp.join(packs))?;
        for item in fs::read_dir(source.join(packs))? {
            let item = item?;
            if item.file_type()?.is_file()
                && item.path().extension().is_some_and(|x| x == "json")
                && !dest.join(packs).join(item.file_name()).exists()
            {
                fs::copy(item.path(), tmp.join(packs).join(item.file_name()))?;
            }
        }
    }
    if managed.is_dir() {
        copy_models(&managed, &tmp.join("models"))?;
    }
    if dest.exists() {
        publish(tmp, &dest, true)?;
    } else {
        fs::rename(tmp, &dest)?;
    }
    Ok(conflicts)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn imports_only_known_records_and_retries_without_replacing_current_data() -> Result<()> {
        let root = tempfile::tempdir()?;
        let src = root.path().join("previous");
        let dest = root.path().join("current");
        fs::create_dir_all(src.join("term-packs"))?;
        fs::create_dir_all(src.join("models"))?;
        fs::write(src.join("term-packs/state.json"), "{}")?;
        fs::write(src.join("models/model.gguf"), b"fixture")?;
        save_json(
            &src.join("settings.json"),
            &json!({"app_config":{"stt_api_key":"secret","local_models":{"root_dir":src.canonicalize()?.join("models"),"polish_model_dir":"/external/model","api_enabled":true}},"access_token":"secret","onboarding_completed":true}),
        )?;
        save_json(
            &src.join("context-mappings.json"),
            &json!({"mapping_state":{"version":1,"mappings":[{"id":"first"}]}}),
        )?;
        let original = Connection::open(src.join("archive.db"))?;
        original.execute_batch("PRAGMA journal_mode=WAL; CREATE TABLE history(id INTEGER PRIMARY KEY,created_at TEXT,raw_text TEXT,polished_text TEXT); CREATE TABLE dictionary(id INTEGER PRIMARY KEY,word TEXT,pronunciation TEXT); CREATE TABLE unrelated(value); CREATE TRIGGER imported_trigger AFTER INSERT ON dictionary BEGIN INSERT INTO unrelated VALUES(0); END; INSERT INTO history VALUES(4,'2026-01-01','周四','周四'); INSERT INTO dictionary VALUES(9,'Uttervia','yu');")?;
        let personal = Connection::open(src.join("personalization.sqlite"))?;
        personal.execute_batch(include_str!("../../runtime/schema/personalization.sql"))?;
        personal.execute_batch("INSERT INTO personalization_settings VALUES(1,1,'test'); INSERT INTO personalization_samples(original_text,corrected_text,context_family) VALUES('A','B','general');")?;
        assert_eq!(import_data(&src, &dest)?, 0);
        let db = Connection::open(dest.join("uttervia.db"))?;
        assert_eq!(
            db.query_row("SELECT id FROM history WHERE raw_text='周四'", [], |r| {
                r.get::<_, i64>(0)
            })?,
            4
        );
        assert!(!tables(&db)?.contains("unrelated"));
        assert_eq!(
            db.query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='trigger'",
                [],
                |r| r.get::<_, i64>(0)
            )?,
            0
        );
        let settings = read_json(&dest.join("settings.json"))?;
        assert!(
            settings.get("access_token").is_none()
                && settings["app_config"].get("stt_api_key").is_none()
        );
        assert_eq!(
            settings["app_config"]["local_models"],
            json!({"root_dir":dest.canonicalize()?.join("models"),"polish_model_dir":"/external/model"})
        );
        assert_eq!(fs::read(dest.join("models/model.gguf"))?, b"fixture");
        assert!(dest.join("term-packs/state.json").is_file());
        let db2 = readonly(&dest.join("personalization.sqlite"))?;
        assert_eq!(
            db2.query_row(
                "SELECT corrected_text FROM personalization_samples",
                [],
                |r| r.get::<_, String>(0)
            )?,
            "B"
        );
        drop(db2);
        db.execute_batch("PRAGMA journal_mode=WAL; UPDATE dictionary SET pronunciation='current'")?;
        drop(db);
        save_json(
            &dest.join("context-mappings.json"),
            &json!({"mapping_state":{"version":1,"mappings":[{"id":"second"}]}}),
        )?;
        original.execute_batch("INSERT INTO history VALUES(5,'2026-01-02','A','B');")?;
        for _ in 0..2 {
            assert_eq!(import_data(&src, &dest)?, 1);
        }
        let db = readonly(&dest.join("uttervia.db"))?;
        assert_eq!(
            db.query_row("SELECT COUNT(*) FROM history", [], |r| r.get::<_, i64>(0))?,
            2
        );
        assert_eq!(
            db.query_row("SELECT pronunciation FROM dictionary", [], |r| r
                .get::<_, String>(0))?,
            "current"
        );
        assert_eq!(
            read_json(&dest.join("context-mappings.json"))?["mapping_state"]["mappings"],
            json!([{"id":"second"},{"id":"first"}])
        );
        Ok(())
    }

    #[cfg(unix)]
    #[test]
    fn rejects_nested_or_linked_locations_before_writing() -> Result<()> {
        let root = tempfile::tempdir()?;
        let src = root.path().join("previous");
        let dest = root.path().join("current");
        fs::create_dir(&src)?;
        assert!(import_data(&src, &src.join("nested")).is_err());
        let outside = root.path().join("outside.json");
        fs::write(&outside, "{}")?;
        std::os::unix::fs::symlink(&outside, src.join("settings.json"))?;
        assert!(import_data(&src, &dest).is_err());
        assert!(!dest.exists());
        Ok(())
    }
}
