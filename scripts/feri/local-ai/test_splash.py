"""Unit tests for the fourth local inference engine (Splash / Inco AI, port 8000)."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch


class SplashEngineTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        spec = importlib.util.spec_from_file_location("local_ai_splash", Path(__file__).with_name("server.py"))
        self.s = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, HOME=temp.name, LOCAL_AI_MODELS_DIR=temp.name):
            spec.loader.exec_module(self.s)
        self.model = self.s.MODELS_DIR / "mlx-community__Qwen4-35B-A3B-4bit"
        self.model.mkdir(parents=True)
        (self.model / "feri-model.json").write_text(
            json.dumps({"id": "mlx-community/Qwen4-35B-A3B-4bit"}),
            encoding="utf-8",
        )

    def test_settings_accept_all_four_engines_and_stop_splash_on_switch(self):
        s = self.s
        for eng in ("mlx", "omlx", "gguf", "splash"):
            saved = s.save_settings({"engine": eng})
            self.assertEqual(saved["engine"], eng)
            self.assertEqual(s.load_settings()["engine"], eng)

        fake_proc = MagicMock()
        fake_proc.poll.return_value = None
        s.runtimes["splash"] = {"proc": fake_proc, "model": str(self.model)}
        s.save_settings({"engine": "mlx"})
        self.assertNotIn("splash", s.runtimes)
        fake_proc.terminate.assert_called_once()

    def test_runtime_kind_routes_mlx_and_gguf_to_splash_when_selected(self):
        s = self.s
        s.save_settings({"engine": "splash"})
        self.assertEqual(s.runtime_kind(str(self.model)), "splash")
        self.assertEqual(s.runtime_kind(str(self.s.MODELS_DIR / "demo.gguf")), "splash")

    def test_build_serve_command_uses_local_model_dir_and_port_8000(self):
        s = self.s
        with patch.object(s.splash_engine, "command_prefix", return_value=["/opt/homebrew/bin/splash"]):
            cmd, model_id = s.splash_engine.build_serve_command(
                str(self.model),
                context_length=32768,
                offline=True,
            )
        self.assertEqual(model_id, "mlx-community/Qwen4-35B-A3B-4bit")
        self.assertEqual(cmd[:5], ["/opt/homebrew/bin/splash", "serve", "--model", model_id, "--host"])
        self.assertIn("8000", cmd)
        self.assertIn("--model-dir", cmd)
        self.assertIn(str(self.model), cmd)
        self.assertIn("--max-context", cmd)
        self.assertIn("32768", cmd)
        self.assertIn("--offline", cmd)

    def test_ensure_runtime_starts_splash_and_returns_port_8000_and_model_id(self):
        s = self.s
        s.save_settings({"engine": "splash"})
        fake_proc = MagicMock()
        fake_proc.poll.return_value = None
        with patch.object(s.splash_engine, "command_prefix", return_value=["splash"]), \
                patch.object(s, "start_local_inference", return_value=fake_proc) as starter, \
                patch.object(s.splash_engine, "wait_ready", return_value=True) as waiter:
            port, served_id = s.ensure_runtime(str(self.model))
        self.assertEqual(port, 8000)
        self.assertEqual(served_id, "mlx-community/Qwen4-35B-A3B-4bit")
        starter.assert_called_once()
        waiter.assert_called_once_with(fake_proc, s.SPLASH_START_TIMEOUT)


if __name__ == "__main__":
    unittest.main()
