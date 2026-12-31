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


if __name__ == "__main__":
    unittest.main()
