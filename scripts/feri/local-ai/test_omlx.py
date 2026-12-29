"""Run with python3 -m unittest discover -s scripts/feri/local-ai."""
import importlib.util
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


class EngineTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        spec = importlib.util.spec_from_file_location("local_ai", Path(__file__).with_name("server.py"))
        self.s = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, HOME=temp.name, LOCAL_AI_MODELS_DIR=temp.name):
            spec.loader.exec_module(self.s)
        self.model = self.s.MODELS_DIR / "org__Qwen4-8bit"
        self.model.mkdir(parents=True)

    def test_settings(self):
        s = self.s
        s.save_settings({"engine": "omlx"})
        s.save_settings({"temperature": 0.4})
        with self.assertRaises(ValueError):
            s.save_settings({"engine": "other"})
        self.assertEqual(s.load_settings()["engine"], "omlx")

    def test_exact_id_and_auth(self):
        s = self.s
        s.save_settings({"engine": "omlx"})
        with patch.object(s.http.client, "HTTPConnection") as connection, \
                patch.object(s, "ensure_omlx") as start, \
                patch.object(s, "omlx_apply_context") as apply_context:
            response = connection.return_value.getresponse.return_value
            response.status = 200
            response.read.side_effect = [b'{"data":[{"id":"org__Qwen4-4bit"}]}',
                                         b'{"data":[{"id":"org__Qwen4-8bit"}]}']
            with self.assertRaisesRegex(RuntimeError, "Modellordner"):
                s.ensure_runtime(str(self.model))
            self.assertEqual(s.ensure_runtime(str(self.model)), (s.OMLX_PORT, self.model.name))
            start.assert_called()
            apply_context.assert_called_with(self.model.name)
            key = s.OMLX_KEY_FILE.read_text().strip()
            self.assertEqual(len(key), 64)
            connection.return_value.request.assert_called_with(
                "GET", "/v1/models", headers={"Authorization": f"Bearer {key}"})

    def test_keep_mlx_model_does_not_unload_shared_omlx_engine(self):
        s = self.s
        s.save_settings({"engine": "omlx"})
        engine = {"proc": object(), "model": "omlx"}
        s.runtimes["omlx"] = engine
        with patch.object(s, "stop_runtime") as stop:
            self.assertFalse(s.unload_other_models(str(self.model)))
        stop.assert_not_called()
        self.assertIs(s.runtimes["omlx"], engine)

    def test_omlx_unload_waits_for_every_shared_request(self):
        s = self.s
        s.save_settings({"engine": "omlx"})
        s.runtimes["omlx"] = {"proc": object(), "model": "omlx"}
        other_model = self.model.parent / "org__Other"
        with patch.object(s, "ensure_runtime", return_value=(s.OMLX_PORT, self.model.name)), \
                patch.object(s, "stop_runtime") as stop:
            with s.use_runtime(str(self.model)):
                with s.use_runtime(str(other_model)):
                    self.assertTrue(s.unload_other_models(None))
                    self.assertIn("omlx", s.pending_unloads)
                    stop.assert_not_called()
                stop.assert_not_called()
            stop.assert_called_once_with("omlx")
        self.assertEqual(s.active_runtime_requests, {})
        self.assertEqual(s.pending_unloads, set())

    def test_a_new_selection_cancels_the_scheduled_omlx_unload(self):
        s = self.s
        s.save_settings({"engine": "omlx"})
        s.runtimes["omlx"] = {"proc": object(), "model": "omlx"}
        with patch.object(s, "ensure_runtime", return_value=(s.OMLX_PORT, self.model.name)), \
                patch.object(s, "stop_runtime") as stop:
            with s.use_runtime(str(self.model)):
                self.assertTrue(s.unload_other_models(None))
                self.assertFalse(s.unload_other_models(str(self.model)))
            stop.assert_not_called()
        self.assertEqual(s.pending_unloads, set())

    def test_takes_over_old_settings(self):
        s = self.s
        (s.HOME / ".omlx").mkdir()
        (s.HOME / ".omlx/settings.json").write_text('{"server":{"port":8000,"host":"0.0.0.0"},"sampling":{"max_tokens":32768}}')
        (s.HOME / ".omlx/model_settings.json").write_text('{"version":3,"models":{}}')
        s.omlx_take_over_settings()
        data = s.json.loads((s.OMLX_DIR / "settings.json").read_text())
        self.assertEqual((data["server"]["port"], data["server"]["host"]), (s.OMLX_PORT, "127.0.0.1"))
        self.assertEqual(data["model"]["model_dirs"], [str(s.MODELS_DIR)])
        self.assertEqual(data["sampling"]["max_tokens"], 32768)
        self.assertTrue((s.OMLX_DIR / "model_settings.json").is_file())

    def test_missing_engine_is_reported(self):
        s = self.s
        s.OMLX_HOME_FILE.parent.mkdir(parents=True, exist_ok=True)
        s.OMLX_HOME_FILE.write_text("/nicht/vorhanden")
        with self.assertRaisesRegex(RuntimeError, "neu installieren"):
            s.omlx_home()

    def test_native_runtimes(self):
        s = self.s
        with patch.object(s.subprocess, "Popen") as start, patch.object(s, "wait_port"), \
                patch.object(s, "wait_vlm_ready"), patch.object(s, "system_info", return_value={}), \
                patch.object(s.shutil, "which", return_value="llama-server"), \
                patch.object(s, "named_llama_server", return_value="llama-server"), \
                patch.object(s, "is_vision_model") as vision:
            for engine, model, image, command, port in [
                ("mlx", "text", False, "mlx_lm", 5096),
                ("mlx", "image", True, "mlx_vlm.server", 5098),
                ("omlx", "test.gguf", False, "llama-server", 5097),
            ]:
                s.save_settings({"engine": engine})
                vision.return_value = image
                self.assertEqual(s.ensure_runtime(model), (port, model))
                self.assertIn(command, start.call_args.args[0])
                self.assertEqual(s.runtime_headers(port), {})
                start.call_args.kwargs["stdout"].close()

    def test_sanitize_local_messages_strips_base64_and_caps_oversized_tools(self):
        s = self.s
        screenshot_payload = json.dumps({
            "content": [
                {"type": "image", "data": "A" * 200_000, "mimeType": "image/jpeg"},
                {"type": "text", "text": "Titel: Startseite\nAdresse: https://example.test"},
            ],
        })
        messages = [
            {"role": "user", "content": "Öffne die Seite"},
            {"role": "tool", "tool_call_id": "call-1", "content": screenshot_payload},
            {"role": "tool", "tool_call_id": "call-2", "content": "x" * (s.MAX_LOCAL_TOOL_CHARS + 5000)},
            {"role": "tool", "tool_call_id": "call-3", "content": "kurze normale Ausgabe"},
        ]
        self.assertTrue(s.sanitize_local_messages(messages))
        self.assertEqual(messages[0]["content"], "Öffne die Seite")
        self.assertIn("[image (image/jpeg), im Chat angezeigt]", messages[1]["content"])
        self.assertIn("Titel: Startseite", messages[1]["content"])
        self.assertLess(len(messages[1]["content"]), 300)
        self.assertIn("weitere Zeichen gekürzt", messages[2]["content"])
        self.assertLessEqual(len(messages[2]["content"]), s.MAX_LOCAL_TOOL_CHARS)
        self.assertEqual(messages[3]["content"], "kurze normale Ausgabe")
        self.assertFalse(s.sanitize_local_messages(messages))

    def test_sanitize_local_messages_handles_list_tool_content(self):
        s = self.s
        messages = [
            {
                "role": "tool",
                "tool_call_id": "call-list",
                "content": [
                    {"type": "image", "data": "B" * 50_000, "mimeType": "image/png"},
                    {"type": "text", "text": "a" * (s.MAX_LOCAL_TOOL_CHARS + 1000)},
                ],
            }
        ]
        self.assertTrue(s.sanitize_local_messages(messages))
        parts = messages[0]["content"]
        self.assertEqual(parts[0]["type"], "text")
        self.assertIn("[image (image/png), im Chat angezeigt]", parts[0]["text"])
        self.assertLessEqual(len(parts[1]["text"]), s.MAX_LOCAL_TOOL_CHARS)

    def test_omlx_scheduler_defaults_enable_chunked_prefill(self):
        s = self.s
        s.OMLX_DIR.mkdir(parents=True, exist_ok=True)
        (s.OMLX_DIR / "settings.json").write_text(json.dumps({
            "scheduler": {"chunked_prefill": False, "max_concurrent_requests": 8}
        }))
        s.omlx_apply_cache_limit()
        data = json.loads((s.OMLX_DIR / "settings.json").read_text())
        self.assertTrue(data["scheduler"]["chunked_prefill"])
        self.assertEqual(data["scheduler"]["max_concurrent_requests"], 4)

    def test_forward_runtime_closes_connection_on_broken_pipe(self):
        s = self.s
        handler = object.__new__(s.Handler)
        handler.path = "/v1/chat/completions"
        handler.send_response = lambda code: None
        handler.send_header = lambda k, v: None
        handler.end_headers = lambda: None

        class BrokenWriter:
            def write(self, data):
                raise BrokenPipeError("client gone")
            def flush(self):
                pass

        handler.wfile = BrokenWriter()
        with patch.object(s.http.client, "HTTPConnection") as connection:
            resp = connection.return_value.getresponse.return_value
            resp.status = 200
            resp.getheaders.return_value = [("Content-Type", "text/event-stream")]
            resp.read1.side_effect = [b"data: {}\n\n", b""]
            with self.assertRaises(BrokenPipeError):
                handler._forward_runtime("POST", s.OMLX_PORT, b"{}")
            connection.return_value.close.assert_called_once()

    def test_json_swallows_broken_pipe(self):
        s = self.s
        handler = object.__new__(s.Handler)
        handler.send_response = lambda code: None
        handler.send_header = lambda k, v: None
        handler.end_headers = lambda: None

        class BrokenWriter:
            def write(self, data):
                raise BrokenPipeError("client gone")

        handler.wfile = BrokenWriter()
        handler._json(200, {"ok": True})

    def test_proxy_respects_client_temperature(self):
        s = self.s
        s.save_settings({"temperature": 0.6})
        captured = []

        def fake_forward(method, port, raw):
            captured.append(json.loads(raw))

        for req_body, expected_temp in [
            ({"model": str(self.model), "messages": [], "temperature": 0.1}, 0.1),
            ({"model": str(self.model), "messages": []}, 0.6),
        ]:
            handler = object.__new__(s.Handler)
            payload = json.dumps(req_body).encode()
            handler.path = "/v1/chat/completions"
            handler.headers = {"Content-Length": str(len(payload))}
            import io
            handler.rfile = io.BytesIO(payload)
            handler._forward_runtime = fake_forward
            with patch.object(s, "use_runtime") as use_rt:
                use_rt.return_value.__enter__.return_value = (s.OMLX_PORT, self.model.name)
                use_rt.return_value.__exit__.return_value = False
                handler._proxy("POST")
        self.assertEqual([c["temperature"] for c in captured], [0.1, 0.6])


class ContextTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        spec = importlib.util.spec_from_file_location("local_ai_ctx", Path(__file__).with_name("server.py"))
        self.s = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, HOME=temp.name, LOCAL_AI_MODELS_DIR=temp.name):
            spec.loader.exec_module(self.s)
        self.model = self.s.MODELS_DIR / "org__Qwen4-35B"
        self.model.mkdir(parents=True)
        (self.model / "config.json").write_text('{"text_config":{"max_position_embeddings":1048576,"num_experts":256}}')

    def test_limits_up_to_one_million(self):
        s = self.s
        saved = s.save_settings({"maxTokens": 1048576, "contextLength": 1048576})
        self.assertEqual((saved["maxTokens"], saved["contextLength"]), (1048576, 1048576))
        saved = s.save_settings({"maxTokens": 5_000_000, "contextLength": 5_000_000})
        self.assertEqual((saved["maxTokens"], saved["contextLength"]), (1048576, 1048576))
        self.assertEqual(s.load_settings()["contextLength"], 1048576)

    def test_effective_context(self):
        s = self.s
        s.save_settings({"contextLength": 0})
        self.assertEqual(s.effective_context(str(self.model)), 1048576)
        s.save_settings({"contextLength": 131072})
        self.assertEqual(s.effective_context(str(self.model)), 131072)
        self.assertEqual(s.effective_context("x.gguf"), 131072)

    def test_omlx_context_is_sent_once(self):
        s = self.s
        s.save_settings({"contextLength": 262144})
        with patch.object(s.http.client, "HTTPConnection") as connection:
            connection.return_value.getresponse.return_value.status = 200
            s.omlx_apply_context("org__Qwen4-35B")
            s.omlx_apply_context("org__Qwen4-35B")
            self.assertEqual(connection.return_value.request.call_count, 1)
            args = connection.return_value.request.call_args.args
            self.assertEqual(args[:2], ("PUT", "/admin/api/models/org__Qwen4-35B/settings"))
            self.assertEqual(args[2], '{"max_context_window": 262144}')
            s.save_settings({"contextLength": 0})
            s.omlx_apply_context("org__Qwen4-35B")
            self.assertEqual(connection.return_value.request.call_args.args[2], '{"max_context_window": null}')

    def test_model_settings(self):
        s = self.s
        info = s.omlx_model_settings(str(self.model))
        self.assertTrue(info["moe"])
        self.assertFalse(info["settings"]["moe_expert_offload_enabled"])
        s.OMLX_DIR.mkdir(parents=True, exist_ok=True)
        (s.OMLX_DIR / "model_settings.json").write_text(
            '{"version":3,"models":{"org__Qwen4-35B":{"mtp_enabled":true,"moe_expert_offload_resident_fraction":0.5}}}')
        info = s.omlx_model_settings(str(self.model))
        self.assertEqual((info["settings"]["mtp_enabled"], info["settings"]["moe_expert_offload_resident_fraction"]), (True, 0.5))
        for bad in ({"x": 1}, {"turboquant_kv_bits": 5}, {"mtp_enabled": "ja"}, {"moe_expert_offload_resident_fraction": 2}):
            with self.assertRaises(ValueError):
                s.validate_omlx_settings(bad)
        with patch.object(s, "ensure_omlx"), patch.object(s.http.client, "HTTPConnection") as connection:
            connection.return_value.getresponse.return_value.status = 200
            s.save_omlx_model_settings(str(self.model), {"moe_expert_offload_enabled": True})
            args = connection.return_value.request.call_args.args
            self.assertEqual(args[:3], ("PUT", "/admin/api/models/org__Qwen4-35B/settings", '{"moe_expert_offload_enabled": true}'))
