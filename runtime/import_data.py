"""Import a previous Uttervia data folder while the desktop stores are closed."""
import argparse
import json
import os
from pathlib import Path
import shutil
import sqlite3
import sys
import tempfile
from contextlib import closing

TABLES = {
    "history": ("created_at", "raw_text", "polished_text"),
    "dictionary": ("word",),
    "correction_rules": ("pattern",),
    "personalization_samples": ("created_at", "original_text", "corrected_text"),
    "personalization_settings": ("id",),
}


def readonly(path):
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)


def database_names(db):
    return {row[0] for row in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}


def snapshot(source, target):
    with closing(readonly(source)) as original, closing(sqlite3.connect(target)) as copy:
        original.backup(copy)
        if copy.execute("PRAGMA quick_check").fetchone() != ("ok",):
            raise ValueError("数据库完整性检查未通过")


def merge(source, existing, target):
    if existing.is_file():
        snapshot(existing, target)
    skipped = 0
    with closing(readonly(source)) as old, closing(sqlite3.connect(target)) as new, new:
        schemas = ("personalization",) if target.suffix == ".sqlite" else ("history", "dictionary")
        for schema in schemas:
            new.executescript((Path(__file__).parent / "schema" / (schema + ".sql")).read_text())
        old.execute("PRAGMA trusted_schema=OFF")
        old.execute("BEGIN")
        old_tables = database_names(old)
        current_tables = database_names(new)
        for table, keys in TABLES.items():
            if table not in old_tables or table not in current_tables:
                continue
            old_cols = [r[1] for r in old.execute(f'PRAGMA table_info("{table}")')]
            current = {r[1] for r in new.execute(f'PRAGMA table_info("{table}")')}
            empty = not new.execute(f'SELECT 1 FROM "{table}" LIMIT 1').fetchone()
            cols = [c for c in old_cols if c in current and (empty or c != "id" or keys == ("id",))]
            if not set(keys).issubset(cols):
                raise ValueError("数据表格式不兼容：" + table)
            names = ",".join('"' + c.replace('"','""') + '"' for c in cols)
            predicate = " AND ".join('"' + k + '" IS ?' for k in keys)
            for row in old.execute(f'SELECT {names} FROM "{table}"'):
                ident = tuple(row[cols.index(k)] for k in keys)
                found = new.execute(f'SELECT {names} FROM "{table}" WHERE {predicate} LIMIT 1', ident).fetchone()
                if not empty and found is not None:
                    skipped += found != row
                    continue
                placeholders = ",".join("?" for _ in cols)
                new.execute(f'INSERT INTO "{table}" ({names}) VALUES ({placeholders})', row)
    return skipped


def save_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def keep_existing(new, old):
    if isinstance(new, dict) and isinstance(old, dict):
        return {**old, **{k: keep_existing(v, old.get(k)) for k, v in new.items()}}
    return new


def copy_models(src, dst):
    if src.is_symlink():
        raise ValueError("模型目录包含符号链接，请在设置中选用原目录")
    if src.is_dir():
        dst.mkdir(exist_ok=True)
        for item in src.iterdir():
            copy_models(item, dst / item.name)
    elif not dst.exists():
        try:
            os.link(src, dst)
        except OSError:
            shutil.copy2(src, dst)


def import_data(source, dest):
    if source.is_symlink() or dest.is_symlink():
        raise ValueError("请选择实际数据目录")
    source = source.resolve(strict=True)
    dest = dest.resolve()
    if source == dest or source in dest.parents or dest in source.parents:
        raise ValueError("请选择不同的来源与目标目录")
    for directory in (source, dest):
        for name in ("settings.json", "context-mappings.json", "personalization.sqlite", "term-packs", "models", "uttervia.db"):
            if (directory / name).is_symlink():
                raise ValueError("数据目录包含符号链接：" + name)
    if not (source / "settings.json").is_file():
        raise ValueError("所选目录不含应用设置")
    old_settings = json.loads((source / "settings.json").read_text())
    config = old_settings.get("app_config")
    if not isinstance(config, dict):
        raise ValueError("所选设置不含应用配置")
    local = config.get("local_models", {})
    for field in ("api_enabled", "api_port", "api_key"):
        local.pop(field, None)
    for key in ("stt_api_key", "llm_api_key", "stt_custom_api_key"):
        config.pop(key, None)
    if config.get("llm_provider") == "local-model":
        config["llm_base_url"] = ""
    for field in ("stt_provider", "llm_provider"):
        if config.get(field) == "cloud":
            config[field] = "local-model"
    for key in list(old_settings):
        if key not in ("app_config", "window_state", "onboarding_completed"):
            del old_settings[key]
    managed = source / "models"
    for key in ("root_dir", "asr_model_path", "asr_projector_path", "polish_model_dir"):
        value = local.get(key)
        if value and Path(value).is_absolute():
            path = Path(value).resolve()
            if path.is_relative_to(managed):
                local[key] = str(dest / "models" / path.relative_to(managed))
    candidates = []
    for path in source.glob("*.db"):
        if not path.is_symlink() and path.is_file():
            with closing(readonly(path)) as db:
                if {"history", "dictionary"}.issubset(database_names(db)):
                    candidates.append(path)
    if len(candidates) != 1:
        raise ValueError("需要且只能有一个听写历史数据库")
    dest.parent.mkdir(parents=True, exist_ok=True)
    conflicts = 0
    with tempfile.TemporaryDirectory(prefix=".uttervia-import-", dir=dest.parent) as tmp:
        stage = Path(tmp)
        for old, name in [(candidates[0], "uttervia.db"), (source / "personalization.sqlite", "personalization.sqlite")]:
            if old.is_file():
                conflicts += merge(old, dest / name, stage / name)
        # A restart repeats only missing records if the system interrupted a previous import.
        if (dest / "settings.json").is_file():
            old_settings = keep_existing(json.loads((dest / "settings.json").read_text()), old_settings)
        save_json(stage / "settings.json", old_settings)
        mapping = source / "context-mappings.json"
        if mapping.is_file():
            previous = json.loads(mapping.read_text())
            current_path = dest / mapping.name
            current = json.loads(current_path.read_text()) if current_path.is_file() else {}
            if current == []:
                current = {}
            if not isinstance(previous, dict) or not isinstance(current, dict):
                raise ValueError("应用场景设置格式不兼容")
            combined = keep_existing(current, previous)
            before = previous.get("mapping_state", {})
            after = current.get("mapping_state", {})
            if after and before and after.get("version") == before.get("version"):
                mappings = after.get("mappings", [])
                seen = {row["id"] for row in mappings}
                combined["mapping_state"]["mappings"] = mappings + [row for row in before.get("mappings", []) if row["id"] not in seen]
            save_json(stage / mapping.name, combined)
        packs = source / "term-packs"
        if packs.is_dir():
            (stage / packs.name).mkdir()
            for src in packs.glob("*.json"):
                if not src.is_symlink() and not (dest / packs.name / src.name).exists():
                    shutil.copy2(src, stage / packs.name / src.name)
        if managed.is_dir():
            copy_models(managed, stage / "models")
        if not dest.exists():
            os.rename(stage, dest)
        else:
            for f in sorted(stage.rglob("*")):
                target = dest / f.relative_to(stage)
                if f.is_dir():
                    if target.is_symlink():
                        raise ValueError("目标目录包含符号链接")
                    target.mkdir(exist_ok=True)
                elif f.suffix in (".db", ".sqlite"):
                    # Checkpoint the closed destination before installing its merged snapshot.
                    if target.exists():
                        with closing(sqlite3.connect(target)) as db:
                            if db.execute("PRAGMA wal_checkpoint(TRUNCATE)").fetchone()[0]:
                                raise RuntimeError("目标数据库正在使用，请退出应用后重试")
                    os.replace(f, target)
                elif not target.exists() or f.parent == stage and f.name in ("settings.json", "context-mappings.json"):
                    os.replace(f, target)
    return conflicts


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("source", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    try:
        print(json.dumps({"conflicts_preserved": import_data(args.source, args.destination)}))
    except (ValueError, OSError, RuntimeError, sqlite3.Error) as error:
        sys.exit(str(error))
