import tempfile
import unittest
from pathlib import Path
from unittest import mock

import sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
import video_studio as vs


class VideoStudioTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        root = Path(self.tmp.name)
        vs.DATA_ROOT = root / "video-studio"
        vs.JOBS_FILE = vs.DATA_ROOT / "jobs.json"
        vs.SETTINGS_FILE = vs.DATA_ROOT / "settings.json"
        vs.REFS_DIR = vs.DATA_ROOT / "refs"
        vs.SCENES_DIR = vs.DATA_ROOT / "scenes"
        vs.OUTPUT_DIR = root / "movies"
        vs._jobs = []
        vs._settings = dict(vs.DEFAULT_SETTINGS)
        vs._loaded = True

    def tearDown(self):
        self.tmp.cleanup()

    def test_frame_count_and_resolution_rules(self):
        for secs in (3, 4, 5, 7, 10):
            n = vs._frames_for_duration(secs, 24)
            self.assertEqual((n - 1) % 8, 0)
        self.assertEqual(vs.parse_resolution("704x480"), (704, 480))
        self.assertEqual(vs.parse_resolution("1920x1088"), (1920, 1088))
        w, h = vs.parse_resolution("800x600")
        self.assertEqual(w % 32, 0)
        self.assertEqual(h % 32, 0)

    def test_enqueue_and_non_interrupting_stop(self):
        with mock.patch.object(vs, "_ensure_worker"):
            job = vs.enqueue_job({"prompt": "Ein Spaziergang im Regen", "scenes": 3, "continuous": True})
            self.assertEqual(job["status"], "queued")
            self.assertTrue(job["continuous"])
            # Simulate active rendering: serie_stoppen must NOT cancel the active clip
            job["status"] = "rendering"
            res = vs.control_job("serie_stoppen", job["id"])
            self.assertTrue(res["ok"])
            self.assertTrue(job["stopAfterCurrent"])
            self.assertFalse(job["continuous"])
            self.assertEqual(job["status"], "rendering")

    def test_watcher_prompt_strips_thinking_blocks(self):
        vs.configure_hooks(
            local_chat=lambda model, msgs: "[THINK]planning shot[/THINK] Cinematic tracking shot in rain with thunder.",
            list_models=lambda: [{"id": "qwen4-35b-a3b", "name": "Qwen4-35B-A3B-oQ4e", "path": "/m/qwen4", "sizeBytes": 100}],
        )
        prompt = vs.generate_scene_prompt("Regen in Berlin", 1, 3, False, [], True)
        self.assertEqual(prompt, "Cinematic tracking shot in rain with thunder.")
        self.assertEqual(vs.pick_default_watcher_model(), "/m/qwen4")

    def test_save_reference_image_and_resolve(self):
        saved = vs.save_reference_image("held.png", b"\x89PNG\r\n\x1a\n12345")
        resolved = vs.resolve_video_file("", ref_id=saved["id"])
        self.assertIsNotNone(resolved)
        path, mime = resolved
        self.assertEqual(mime, "image/png")
        self.assertTrue(path.is_file())

    def test_phosphene_discovery_marks_engine_ready_without_duplicate_download(self):
        root = Path(self.tmp.name)
        disc_dir = root / ".phosphene/servers"
        disc_dir.mkdir(parents=True)
        (disc_dir / "8931.json").write_text(
            '{"app":"phosphene","url":"http://127.0.0.1:8931","pid":999999}',
            encoding="utf-8",
        )
        models_dir = root / "Library/Application Support/Phosphene/models"
        (models_dir / "ltx-2.5-mlx-q8").mkdir(parents=True)
        fake_app = root / "Phosphene.app"
        fake_app.mkdir()
        with mock.patch.object(vs, "PHOSPHENE_DISCOVERY_DIR", disc_dir), \
                mock.patch.object(vs, "PHOSPHENE_MAC_APP_SUPPORT", root / "Library/Application Support/Phosphene"), \
                mock.patch.object(vs, "PHOSPHENE_MAC_APPS", (fake_app,)), \
                mock.patch.object(vs, "_pid_alive", return_value=True), \
                mock.patch.object(vs, "_probe_phosphene_url", return_value={"app": "phosphene"}), \
                mock.patch.object(vs, "_detect_ltx_runner", return_value=None):
            status = vs.engine_status()
        self.assertTrue(status["ready"])
        self.assertEqual(status["activeBackend"], "phosphene")
        self.assertTrue(status["phospheneRunning"])
        self.assertEqual(status["phospheneUrl"], "http://127.0.0.1:8931")
        self.assertEqual(status["phospheneModels"], ["ltx-2.5-mlx-q8"])
        self.assertEqual(status["phospheneModelsCount"], 1)


if __name__ == "__main__":
    unittest.main()
