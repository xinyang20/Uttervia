//! Copies local data before a newer version changes its structure.
use rusqlite::{Connection, OpenFlags};
use std::{
    fs,
    path::{Path, PathBuf},
    time::Duration,
};

/// Raise this whenever a release changes the structure of the local databases or settings.
/// 0.0.1 and 0.0.2 did not record a version and read as 0.
const DATA_VERSION: i64 = 1;
const KEPT: usize = 2;
const DATABASES: [&str; 2] = ["uttervia.db", "personalization.sqlite"];
const FILES: [&str; 2] = ["settings.json", "context-mappings.json"];

#[derive(Debug, PartialEq, Eq)]
pub enum DataIssue {
    SavedByNewerVersion,
    BackupFailed,
}

fn saved_version(database: &Path) -> anyhow::Result<i64> {
    let db = Connection::open_with_flags(database, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    db.busy_timeout(Duration::from_secs(5))?;
    Ok(db.query_row("PRAGMA user_version", [], |row| row.get(0))?)
}

/// Must run before any store opens. Returns without touching anything on failure.
pub fn prepare(data_dir: &Path) -> Result<(), DataIssue> {
    let database = data_dir.join(DATABASES[0]);
    if !database.is_file() {
        return Ok(());
    }
    let version = saved_version(&database).map_err(|error| {
        tracing::error!("Could not read the data version: {error}");
        DataIssue::BackupFailed
    })?;
    if version > DATA_VERSION {
        return Err(DataIssue::SavedByNewerVersion);
    }
    if version == DATA_VERSION {
        return Ok(());
    }
    back_up(data_dir, version).map_err(|error| {
        tracing::error!("Could not back up local data: {error}");
        DataIssue::BackupFailed
    })
}

/// Records the structure once every store has opened successfully.
pub fn finish(data_dir: &Path) -> anyhow::Result<()> {
    let db = Connection::open(data_dir.join(DATABASES[0]))?;
    db.busy_timeout(Duration::from_secs(5))?;
    db.pragma_update(None, "user_version", DATA_VERSION)?;
    Ok(())
}

fn back_up(data_dir: &Path, version: i64) -> anyhow::Result<()> {
    let root = data_dir.join("Backups");
    fs::create_dir_all(&root)?;
    let stage = tempfile::Builder::new()
        .prefix(".partial-")
        .tempdir_in(&root)?;
    for name in DATABASES {
        let source = data_dir.join(name);
        if !source.is_file() {
            continue;
        }
        let from = Connection::open_with_flags(&source, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        let mut to = Connection::open(stage.path().join(name))?;
        rusqlite::backup::Backup::new(&from, &mut to)?.run_to_completion(
            1024,
            Duration::from_millis(1),
            None,
        )?;
        // Keep the copy in one file so it can be restored by moving it back.
        to.execute_batch("PRAGMA journal_mode=DELETE")?;
    }
    for name in FILES {
        let source = data_dir.join(name);
        if source.is_file() {
            fs::copy(source, stage.path().join(name))?;
        }
    }
    let stamp = chrono::Local::now().format("%Y%m%d-%H%M%S%3f");
    fs::rename(stage.path(), root.join(format!("{stamp}-v{version}")))?;
    let mut saved = backups(&root)?;
    saved.truncate(saved.len().saturating_sub(KEPT));
    for old in saved {
        let _ = fs::remove_dir_all(old);
    }
    Ok(())
}

fn backups(root: &Path) -> anyhow::Result<Vec<PathBuf>> {
    let mut found: Vec<_> = fs::read_dir(root)?
        .filter_map(|entry| Some(entry.ok()?.path()))
        .filter(|path| {
            path.is_dir()
                && path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .is_some_and(|name| name.starts_with(|c: char| c.is_ascii_digit()))
        })
        .collect();
    found.sort();
    Ok(found)
}

/// The main window cannot load without its data, so explain the problem natively.
pub fn explain(issue: &DataIssue) {
    #[cfg(target_os = "macos")]
    {
        const RELEASES: &str = "https://github.com/xinyang20/Uttervia/releases/latest";
        let script = match issue {
            DataIssue::SavedByNewerVersion => {
                r#"button returned of (display alert "需要更新 Uttervia / Update Uttervia" message "本机数据由更新版本的 Uttervia 保存，当前版本无法读取。数据没有改动。

Local data was saved by a newer version of Uttervia. Nothing was changed." buttons {"退出 / Quit", "下载 / Download"} default button 2)"#
            }
            DataIssue::BackupFailed => {
                r#"button returned of (display alert "无法备份本机数据 / Could not back up local data" message "升级数据前需要先备份。请检查磁盘剩余空间和数据目录权限后重新打开 Uttervia。数据没有改动。

Check free disk space and folder access, then reopen Uttervia. Nothing was changed." buttons {"退出 / Quit"} default button 1)"#
            }
        };
        let answer = std::process::Command::new("/usr/bin/osascript")
            .args(["-e", script])
            .output();
        if answer.is_ok_and(|a| String::from_utf8_lossy(&a.stdout).contains("Download")) {
            let _ = std::process::Command::new("/usr/bin/open")
                .arg(RELEASES)
                .status();
        }
    }
    #[cfg(not(target_os = "macos"))]
    tracing::error!("Local data cannot be opened: {issue:?}");
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::storage::{DictionaryStore, HistoryStore};

    /// The history table as 0.0.1 created it, without the columns added later.
    fn old_install(dir: &Path) {
        let db = Connection::open(dir.join("uttervia.db")).unwrap();
        db.execute_batch(
            "PRAGMA journal_mode=WAL;
             CREATE TABLE history (id INTEGER PRIMARY KEY AUTOINCREMENT, created_at TEXT NOT NULL,
                app_name TEXT NOT NULL, app_type TEXT NOT NULL, raw_text TEXT NOT NULL,
                polished_text TEXT NOT NULL, language TEXT, duration_ms INTEGER);
             INSERT INTO history (created_at, app_name, app_type, raw_text, polished_text)
                VALUES ('2026-12-01', '', '', '原文', '整理后');",
        )
        .unwrap();
        fs::write(dir.join("settings.json"), r#"{"app_config":{}}"#).unwrap();
    }
    fn version(dir: &Path) -> i64 {
        saved_version(&dir.join("uttervia.db")).unwrap()
    }

    #[tokio::test]
    async fn upgrade_keeps_history_and_a_restorable_copy() {
        let dir = tempfile::tempdir().unwrap();
        old_install(dir.path());
        prepare(dir.path()).unwrap();
        let history = HistoryStore::new(dir.path().join("uttervia.db")).unwrap();
        DictionaryStore::new(dir.path().join("uttervia.db")).unwrap();
        finish(dir.path()).unwrap();
        assert_eq!(version(dir.path()), DATA_VERSION);
        let entries = history.list(10, 0).await.unwrap();
        assert_eq!(entries.len(), 1);

        let saved = backups(&dir.path().join("Backups")).unwrap();
        assert_eq!(saved.len(), 1);
        assert!(saved[0].join("settings.json").is_file());
        let copy = Connection::open_with_flags(
            saved[0].join("uttervia.db"),
            OpenFlags::SQLITE_OPEN_READ_ONLY,
        )
        .unwrap();
        let text: String = copy
            .query_row("SELECT raw_text FROM history", [], |r| r.get(0))
            .unwrap();
        assert_eq!(text, "原文");

        prepare(dir.path()).unwrap();
        assert_eq!(backups(&dir.path().join("Backups")).unwrap().len(), 1);
    }

    #[test]
    fn only_recent_backups_remain() {
        let dir = tempfile::tempdir().unwrap();
        old_install(dir.path());
        for _ in 0..4 {
            back_up(dir.path(), 0).unwrap();
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(backups(&dir.path().join("Backups")).unwrap().len(), KEPT);
    }

    #[test]
    fn data_is_untouched_when_backup_fails_or_version_is_newer() {
        let dir = tempfile::tempdir().unwrap();
        prepare(dir.path()).unwrap();
        assert!(!dir.path().join("Backups").exists());
        old_install(dir.path());
        fs::write(dir.path().join("Backups"), "").unwrap();
        assert_eq!(prepare(dir.path()), Err(DataIssue::BackupFailed));
        assert_eq!(version(dir.path()), 0);
        Connection::open(dir.path().join("uttervia.db"))
            .unwrap()
            .pragma_update(None, "user_version", DATA_VERSION + 1)
            .unwrap();
        assert_eq!(prepare(dir.path()), Err(DataIssue::SavedByNewerVersion));
    }
}
