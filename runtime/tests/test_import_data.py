import json
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

from runtime.import_data import import_data


class ImportDataTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name).resolve()
        self.source = self.root / "previous"
        self.source.mkdir()
        self.dest = self.root / "current"
        self.db = sqlite3.connect(self.source / "history.db")
        self.addCleanup(self.db.close)
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE history(id INTEGER PRIMARY KEY, created_at TEXT, raw_text TEXT, polished_text TEXT);
            CREATE TABLE dictionary(id INTEGER PRIMARY KEY, word TEXT, pronunciation TEXT);
            INSERT INTO history VALUES(4,'2026-01-01','周四','周四');
            INSERT INTO dictionary VALUES(9,'Uttervia','yu');
            CREATE TABLE unrelated(value);
            CREATE TRIGGER imported_trigger AFTER INSERT ON dictionary BEGIN INSERT INTO unrelated VALUES(0); END;
        """)
        (self.source / "settings.json").write_text(json.dumps({
            "app_config": {
                "stt_provider": "local-model", "stt_api_key": "example-fixture",
                "local_models": {"root_dir": str(self.source / "models"), "polish_model_dir": "/external/gemma", "api_enabled": True}
            }, "onboarding_completed": True, "access_token": "example-session"
        }))
        (self.source / "term-packs").mkdir()
        (self.source / "term-packs" / "state.json").write_text('{"enabled":["ai-dev"],"disabled":{}}')
        (self.source / "context-mappings.json").write_text('{"mapping_state":{"version":1,"mappings":[{"id":"first"}]}}')
        with closing(sqlite3.connect(self.source / "personalization.sqlite")) as db, db:
            schema = Path(__file__).resolve().parents[1] / "schema/personalization.sql"
            db.executescript(schema.read_text())
            db.execute("INSERT INTO personalization_settings VALUES(1,1,'test')")
            db.execute("INSERT INTO personalization_samples(original_text,corrected_text,context_family) VALUES('A','B','general')")

    def test_migrates_committed_wal_preserves_ids_and_leaves_credentials_and_unrelated_sql_behind(self):
        self.assertEqual(import_data(self.source, self.dest), 0)
        with closing(sqlite3.connect(self.dest / "uttervia.db")) as db:
            self.assertEqual(db.execute("SELECT id,raw_text FROM history").fetchall(), [(4, "周四")])
            self.assertEqual(db.execute("SELECT name FROM sqlite_master WHERE name IN ('unrelated','imported_trigger')").fetchall(), [])
        config = json.loads((self.dest / "settings.json").read_text())
        self.assertNotIn("access_token", config)
        self.assertNotIn("stt_api_key", config["app_config"])
        self.assertEqual(config["app_config"]["local_models"], {"root_dir":str(self.dest / "models"), "polish_model_dir":"/external/gemma"})
        self.assertTrue((self.dest / "term-packs/state.json").is_file())
        with closing(sqlite3.connect(self.dest / "personalization.sqlite")) as db:
            self.assertEqual(db.execute("SELECT enabled FROM personalization_settings").fetchone(), (1,))
            self.assertEqual(db.execute("SELECT corrected_text FROM personalization_samples").fetchone(), ("B",))

    def test_retry_after_partial_merge_preserves_current_records_and_conflicts(self):
        import_data(self.source, self.dest)
        with closing(sqlite3.connect(self.dest / "uttervia.db")) as db, db:
            db.execute("UPDATE dictionary SET pronunciation='current'")
        (self.dest / "context-mappings.json").write_text('{"mapping_state":{"version":1,"mappings":[{"id":"second"}]}}')
        self.db.execute("INSERT INTO history VALUES(5,'2026-01-02','A','B')")
        self.db.commit()
        from runtime import import_data as migration
        original = migration.os.replace
        def interrupt(source, destination):
            if destination.name == "uttervia.db":
                raise OSError("interrupted")
            original(source, destination)
        with patch.object(migration.os, "replace", side_effect=interrupt), self.assertRaises(OSError):
            import_data(self.source, self.dest)
        for _ in range(2):
            self.assertEqual(import_data(self.source, self.dest), 1)
        with closing(sqlite3.connect(self.dest / "uttervia.db")) as db:
            self.assertEqual(db.execute("SELECT count(*) FROM history").fetchone(), (2,))
            self.assertEqual(db.execute("SELECT pronunciation FROM dictionary").fetchone(), ("current",))
        self.assertEqual(json.loads((self.dest / "context-mappings.json").read_text())["mapping_state"]["mappings"], [{"id":"second"},{"id":"first"}])

    def test_rejects_nested_target_and_linked_settings_before_writing(self):
        with self.assertRaises(ValueError):
            import_data(self.source, self.source / "inside")
        settings = self.source / "settings.json"
        settings.rename(self.root / "outside.json")
        settings.symlink_to(self.root / "outside.json")
        with self.assertRaises(ValueError):
            import_data(self.source, self.dest)
        self.assertFalse(self.dest.exists())
