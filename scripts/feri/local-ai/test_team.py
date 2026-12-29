"""Team routing and explicit Antigravity setup, with no external requests."""

from contextlib import contextmanager
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import sys
import tarfile
import tempfile
import threading
import unittest
from unittest.mock import patch


class TeamTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.home = Path(temporary.name)
        spec = importlib.util.spec_from_file_location("local_ai", Path(__file__).with_name("server.py"))
        self.service = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, HOME=temporary.name, LOCAL_AI_MODELS_DIR=temporary.name):
            spec.loader.exec_module(self.service)

    def coding(self, name, **args):
        if not hasattr(self, "session"):
            self.session = {}
        return self.service._exec_folder_tool(str(self.home), name, args, None, self.session)

    def test_large_source_preview_edit_and_undo(self):
        path = self.home / "large.py"
        original = b"# unmodified\r\n" * 3000 + b"x = 1\r\ny = 2\r\n"
        path.write_bytes(original)
        path.chmod(0o755)
        self.assertIn("Ausschnitt", self.coding("datei_lesen", pfad=path.name))
        self.assertIn("Fehler", self.coding("datei_schreiben", pfad=path.name, inhalt="lost"))
        self.assertIn("x = 1", self.coding("datei_lesen", pfad=path.name, ab_zeile=3001))
        args = dict(pfad=path.name, alt="x = 1\ny = 2", neu="x = 2\ny = 3")
        self.assertIn("+x = 2", self.coding("stelle_ersetzen", **args, vorschau=True))
        self.assertEqual(path.read_bytes(), original)
        self.assertIn("Syntax OK", self.coding("stelle_ersetzen", **args))
        self.assertEqual(path.read_bytes(), original.replace(b"x = 1\r\ny = 2", b"x = 2\r\ny = 3"))
        self.assertEqual(path.stat().st_mode & 0o777, 0o755)
        self.assertIn("Gespeichert", self.coding("aenderung_zurueck", pfad=path.name))
        self.assertEqual(path.read_bytes(), original)

    def test_conflicts_and_duplicate_matches(self):
        path = self.home / "app.txt"
        path.write_text("aaa")
        self.coding("datei_lesen", pfad=path.name)
        self.assertIn("mehrdeutig", self.coding("stelle_ersetzen", pfad=path.name, alt="aa", neu="b"))
        other = {}
        call = self.service._exec_folder_tool
        call(str(self.home), "datei_lesen", {"pfad": path.name}, None, other)
        self.assertIn("Gespeichert", self.coding("stelle_ersetzen", pfad=path.name, alt="aaa", neu="bbb"))
        self.assertIn("Fehler", call(str(self.home), "datei_schreiben",
                                     {"pfad": path.name, "inhalt": "stale"}, None, other))
        path.write_text("manual edit")
        self.assertIn("Fehler", self.coding("aenderung_zurueck", pfad=path.name))
        self.assertEqual(path.read_text(), "manual edit")

    def test_project_search_skips_hidden_files_links_and_dependencies(self):
        for directory in ("src", ".git", "node_modules"):
            target = self.home / directory / "code.py"
            target.parent.mkdir()
            target.write_text("# file\nmarker = 1")
        (self.home / "link.py").symlink_to(target)
        (self.home / ".env").write_text("marker")
        self.assertEqual(self.coding("projekt_suchen", text="marker"), "src/code.py:2: marker = 1")
        self.assertIn("Keine Treffer", self.coding("projekt_suchen", text="marker", muster="*.ts"))
        self.assertIn("Fehler", self.coding("datei_schreiben", pfad="../outside.txt", inhalt="bad"))

    def test_syntax_feedback_without_execution(self):
        self.assertIn("Syntaxfehler", self.coding("datei_schreiben", pfad="src/data.json", inhalt="{"))
        self.assertIn("Syntaxfehler", self.coding("syntax_pruefen", pfad="src/data.json"))
        self.assertIn("Syntax OK", self.coding("datei_schreiben", pfad="src/code.py", inhalt="raise Exception()"))
        self.assertIn("Fehler", self.coding("datei_schreiben", pfad="src/code.py"))

    def test_plan_rejects_writes_even_when_model_requests_them(self):
        service = self.service
        message = {"tool_calls": [{"id": "bad", "function": {"name": "datei_schreiben",
                   "arguments": json.dumps({"pfad": "bad.txt", "inhalt": "bad"})}}]}
        with patch.object(service, "_http_chat_raw", side_effect=[message, {"content": "Plan"}]) as chat:
            service._http_chat_with_folder("localhost", 5099, "/", {"messages": []}, {}, str(self.home),
                                           {"task": "/plan review"}, local_model=True)
        self.assertFalse((self.home / "bad.txt").exists())
        names = {t["function"]["name"] for t in chat.call_args_list[0].args[3]["tools"]}
        self.assertEqual(names, service.READ_ONLY_TOOLS)
        with self.assertRaisesRegex(RuntimeError, "/plan"):
            service.team_start({"mode": "team", "task": "/plan review", "members": [{"id": "cc", "role": "l"}]})

    def test_project_test_approval_is_single_use_and_scoped(self):
        service = self.service
        member = {"id": "lo"}
        run = {"id": "run", "members": [member]}
        results = []
        with patch.object(service, "_test_process", return_value={"exit": 1, "reason": None, "output": "failed"}) as process:
            for allow in (True, False):
                thread = threading.Thread(target=lambda: results.append(
                    service._request_project_test(run, member, "python", str(self.home))))
                thread.start()
                self.addCleanup(thread.join, 2)
                for _ in range(100):
                    if "testRequest" in member:
                        break
                    threading.Event().wait(0.01)
                request = member["testRequest"]["request"]
                self.assertEqual(process.call_count, 0 if allow else 1)
                with self.assertRaises(ValueError):
                    service.decide_project_test({"request": request, "id": "wrong", "allow": True})
                with self.assertRaises(ValueError):
                    service.decide_project_test({"request": request, "id": "run", "allow": "false"})
                body = {"request": request, "id": "run", "allow": allow}
                service.decide_project_test(body)
                with self.assertRaises(ValueError):
                    service.decide_project_test(body)
                thread.join(2)
                self.assertFalse(thread.is_alive())
                self.assertNotIn("testRequest", member)
            process.assert_called_once()
            self.assertEqual(json.loads(results[0])["exit"], 1)
            self.assertIn("nicht freigegeben", results[1])
            self.assertEqual(len(member["testResults"]), 1)
            self.assertNotIn("_testDenied", service.team_public(run)["members"][0])

    def test_project_test_limits_and_stop(self):
        service = self.service
        with patch.object(service, "_test_process") as process, patch.object(service, "TEST_APPROVAL_TIMEOUT", 0):
            for run in ({"_testCount": 3}, {}):
                service._request_project_test(run, {}, "python", str(self.home))
            with self.assertRaises(RuntimeError):
                service._request_project_test({"stopped": True}, {}, "python", str(self.home))
            with self.assertRaises(ValueError):
                service._request_project_test({}, {}, "python -c anything", str(self.home))
            self.assertFalse(service._pending_tests)
            process.assert_not_called()

    def test_project_test_tool_local_only(self):
        service = self.service
        for local, task, ids, allowed in ((True, "test", ["lo"], True), (True, "/plan test", ["lo"], False),
                                          (False, "test", ["or"], False), (True, "test", ["lo", "cc"], False)):
            run = {"id": "id", "task": task, "members": [{"id": i} for i in ids]}
            with patch.object(service, "_http_chat_raw", return_value={"content": "OK"}) as chat:
                service._http_chat_with_folder("localhost", 5099, "/", {"messages": []}, {}, str(self.home),
                                               run, member=run["members"][0], local_model=local)
            self.assertEqual("projekt_testen" in {t["function"]["name"] for t in chat.call_args.args[3]["tools"]},
                             allowed)

    @unittest.skipUnless(Path("/usr/bin/sandbox-exec").is_file(), "macOS only")
    def test_mac_project_runner(self):
        service = self.service
        test = self.home / "test_sample.py"
        test.write_text("import unittest\nclass Test(unittest.TestCase):\n def test_sum(self): self.assertEqual(2+2,4)\n")
        command = service._test_command("python")
        result = service._test_process(command, self.home, {})
        self.assertEqual(result["exit"], 0, result)
        self.assertIn("Ran 1 test", result["output"])
        test.write_text("print('x'*12000)\nraise AssertionError('failed')\n")
        result = service._test_process(command, self.home, {})
        self.assertNotEqual(result["exit"], 0)
        self.assertIn("failed", result["output"])
        self.assertLessEqual(len(result["output"]), 6000)
        if shutil.which("node"):
            (self.home / "sample.test.cjs").write_text("require('node:test')('addition', () => {});")
            result = service._test_process(service._test_command("node"), self.home, {})
            self.assertEqual(result["exit"], 0, result)
            self.assertIn("addition", result["output"])
        with patch.object(service, "TEST_TIMEOUT", 0):
            self.assertTrue(service._test_process(command, self.home, {})["reason"])

    def test_project_map_includes_symbols_and_imports_without_execution(self):
        src = self.home / "src"
        src.mkdir()
        (src / "example.py").write_text("import json\nfrom .tools import read\nclass Example: pass\n"
                                       "async def compute(): pass\nraise RuntimeError('must never run')\n")
        (src / "broken.py").write_text("class :")
        (src / "link.py").symlink_to(src / "example.py")
        (src / ".hidden.py").write_text("class Secret: pass")
        result = self.coding("projekt_uebersicht", pfad="src", muster="*.py")
        self.assertIn('[3, "Example"]', result)
        self.assertIn('[4, "compute"]', result)
        self.assertIn('"json", ".tools"', result)
        self.assertIn("broken.py", result)
        self.assertNotIn("link.py", result)
        self.assertNotIn("Secret", result)
        self.assertIn("Fehler", self.coding("projekt_uebersicht", pfad=".."))

    def test_typescript_parser_when_dependencies_installed(self):
        if not (Path(__file__).resolve().parents[3] / "node_modules/typescript/lib/typescript.js").is_file():
            self.skipTest("Run after npm ci")
        (self.home / "App.tsx").write_text("import React from 'react';\nexport const App = () => <main/>;\n"
                                          "throw new Error('never execute');")
        result = self.coding("projekt_uebersicht", muster="*.tsx")
        self.assertIn('[2, "App"]', result)
        self.assertIn('"react"', result)
        self.assertIn("Syntax OK", self.coding("syntax_pruefen", pfad="App.tsx"))
        (self.home / "bad.ts").write_text("const x: number = ;")
        self.assertIn("Syntaxfehler", self.coding("syntax_pruefen", pfad="bad.ts"))

    def run_team(self, body):
        service = self.service
        with patch.object(service.threading, "Thread") as start, patch.object(service, "agent_pick", return_value={}):
            service.team_start({**body, "folder": str(self.home / "work")})
        run = start.call_args.kwargs["args"][0]

        @contextmanager
        def runtime(model):
            yield service.OMLX_PORT, model

        def response(_host, _port, _path, request, _headers, _folder, _run, **_kwargs):
            prompt = request["messages"][0]["content"]
            if prompt.startswith("Du bist der Leiter"):
                return json.dumps({"aufgaben": [
                    {"helfer": "lo", "aufgabe": "Formular"},
                    {"helfer": "lo3", "aufgabe": "Validierung"},
                ]})
            if prompt.startswith("Nachricht des Nutzers:"):
                self.assertIn("Muse: Formular", prompt)
                self.assertIn("Qwen: Validierung", prompt)
                return f"Final by {request['model']}"
            return f"{request['model']}: {prompt.splitlines()[0]}"

        with patch.object(service, "use_runtime", side_effect=runtime), \
                patch.object(service, "runtime_headers", return_value={}), \
                patch.object(service, "_http_chat_with_folder", side_effect=response):
            service._team_flow(run)
        return {member["id"]: member["result"] for member in run["members"]}

    def test_local_leader_and_two_local_helpers_keep_their_models(self):
        self.assertEqual(self.run_team({
            "mode": "team", "task": "Website",
            "members": [{"id": "lo2", "role": "l"}, {"id": "lo3", "role": "h"}, {"id": "lo", "role": "h"}],
            "localModels": {"lo": "Muse", "lo2": "Coordinator", "lo3": "Qwen"},
        }), {"lo2": "Final by Coordinator", "lo3": "Qwen: Validierung", "lo": "Muse: Formular"})

    def test_independent_tasks_and_legacy_first_slot(self):
        self.assertEqual(self.run_team({
            "mode": "single",
            "members": [{"id": "lo", "task": "A"}, {"id": "lo2", "task": "B"}, {"id": "lo3", "task": "C"}],
            "localModel": "Legacy", "localModels": {"lo2": "Second", "lo3": "Third"},
        }), {"lo": "Legacy: A", "lo2": "Second: B", "lo3": "Third: C"})

    def test_internet_switch_persists_and_wraps_local_inference(self):
        service = self.service
        self.assertTrue(service.local_internet_enabled())
        self.assertEqual(service.set_local_internet_enabled(False), {"enabled": False})
        self.assertFalse(service.local_internet_enabled())
        with patch.object(service.Path, "is_file", return_value=True), \
                patch.object(service.subprocess, "Popen") as launch:
            service.start_local_inference(["python3", "model.py"], None, env={"EXAMPLE": "kept"})
            self.assertEqual(launch.call_args.args[0][0], "/usr/bin/sandbox-exec")
            self.assertIn("deny network-outbound", launch.call_args.args[0][2])
            self.assertEqual(launch.call_args.kwargs["env"]["HF_HUB_OFFLINE"], "1")
            self.assertEqual(launch.call_args.kwargs["env"]["EXAMPLE"], "kept")
            service.set_local_internet_enabled(True)
            service.start_local_inference(["python3", "model.py"], None)
            self.assertEqual(launch.call_args.args[0], ["python3", "model.py"])

    def test_offline_local_agent_rejects_browser_tools_and_cloud_delegation(self):
        service = self.service
        service.set_local_internet_enabled(False)
        with self.assertRaisesRegex(RuntimeError, "nur lokale Helfer"):
            service.team_start({"mode": "team", "task": "Plan", "members": [
                {"id": "lo", "role": "l"}, {"id": "ag", "role": "h"},
            ]})

        message = {"tool_calls": [{"id": "call", "function": {"name": "vorschau_zeigen", "arguments": "{}"}}]}
        with patch.object(service, "_http_chat_raw", side_effect=[message, {"content": "Erledigt."}]) as chat, \
                patch.object(service, "_exec_folder_tool") as tool:
            result = service._http_chat_with_folder("127.0.0.1", 5099, "/v1/chat/completions", {"messages": []},
                                                    {}, str(self.home), {}, local_model=True)
        self.assertEqual(result, "Erledigt.")
        tool.assert_not_called()
        offered = chat.call_args_list[0].args[3]["tools"]
        self.assertNotIn("vorschau_zeigen", {item["function"]["name"] for item in offered})
        self.assertIn("datei_lesen", {item["function"]["name"] for item in offered})

    def test_local_team_reads_imported_skill_references_offline(self):
        service = self.service
        service.set_local_internet_enabled(False)
        packages = [{
            "enabled": True,
            "skills": [{"id": "worker-review", "name": "Worker review", "description": "Review Workers.",
                        "entry": "skills/worker/SKILL.md"}],
            "files": {"skills/worker/SKILL.md": "Review the Worker carefully.", "tools/limits.md": "Read limits."},
        }]
        message = {"tool_calls": [{"id": "call", "function": {
            "name": "read_imported_skill",
            "arguments": json.dumps({"id": "worker-review", "reference": "../../tools/limits.md"}),
        }}]}
        body = {"messages": [{"role": "user", "content": "Use worker-review"}]}
        with patch.object(service, "_http_chat_raw", side_effect=[message, {"content": "Reviewed."}]) as chat:
            result = service._http_chat_with_folder(
                "127.0.0.1", 5099, "/v1/chat/completions", body,
                {}, str(self.home), {"importedSkills": packages}, local_model=True,
            )
        self.assertEqual(result, "Reviewed.")
        first_request = chat.call_args_list[0].args[3]
        self.assertIn("read_imported_skill", {item["function"]["name"] for item in first_request["tools"]})
        self.assertNotIn("vorschau_zeigen", {item["function"]["name"] for item in first_request["tools"]})
        self.assertIn("Read limits.", chat.call_args_list[-1].args[3]["messages"][-1]["content"])
        self.assertIn("Review the Worker carefully.", service._team_skill_fallback(packages, "Use worker-review"))

    def test_plan_respects_model_settings_and_empty_result_is_an_error(self):
        service = self.service
        body = {"mode": "team", "task": "Website", "think": "off",
                "members": [{"id": "lo", "role": "l"}, {"id": "lo2", "role": "h"}],
                "localModels": {"lo": "Thinking", "lo2": "Writer"}}
        with patch.object(service.threading, "Thread") as start, patch.object(service, "agent_pick", return_value={}):
            service.team_start({**body, "folder": str(self.home / "work")})
        run = start.call_args.kwargs["args"][0]
        self.assertEqual(run["members"][0]["model"], "Thinking")

        @contextmanager
        def runtime(_model):
            yield service.OMLX_PORT, "Thinking"

        with patch.object(service, "use_runtime", side_effect=runtime), \
                patch.object(service, "runtime_headers", return_value={}), \
                patch.object(service, "load_settings", return_value={"maxTokens": 16384, "engine": "omlx"}), \
                patch.object(service, "effective_context", return_value=32768), \
                patch.object(service, "model_thinking", return_value=(True, ())), \
                patch.object(service, "_http_chat_raw", return_value={"content": ""}) as chat:
            service._team_flow(run)

        request = chat.call_args.args[3]
        self.assertEqual(request["max_tokens"], 16384)
        self.assertEqual(request["chat_template_kwargs"], {"enable_thinking": False})
        self.assertNotIn("datei_schreiben", [item["function"]["name"] for item in request["tools"]])
        self.assertEqual(run["status"], "error")
        self.assertEqual(run["members"][1]["status"], "skipped")
        self.assertIn("keine sichtbare Antwort", run["members"][0]["error"])
        result = service._plan_json('{"note":"example"}\n```json\n{"aufgaben":[],"antwort":"OK"}\n```')
        self.assertEqual(result["antwort"], "OK")

    def test_stop_disconnects_the_running_model_stream(self):
        service = self.service
        connected, cleanup = threading.Event(), threading.Event()

        class SlowModel(BaseHTTPRequestHandler):
            def do_POST(self):
                self.rfile.read(int(self.headers["Content-Length"]))
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                self.wfile.write(b'data: {"choices":[{"delta":{"content":"Anfang"}}]}\n\n')
                self.wfile.flush()
                connected.set()
                cleanup.wait(15)

            def log_message(self, *_):
                pass

        with ThreadingHTTPServer(("127.0.0.1", 0), SlowModel) as server:
            listener = threading.Thread(target=server.serve_forever, daemon=True)
            listener.start()
            member = {"id": "lo", "role": "h", "task": "", "status": "waiting"}
            run = {"id": "stop-test", "mode": "single", "task": "Test", "status": "running", "members": [member]}
            service.team_runs[run["id"]] = run

            def answer(run, member, _prompt):
                return service._http_chat_with_folder(
                    "127.0.0.1", server.server_port, "/v1/chat/completions", {"messages": []},
                    {}, str(self.home), run, member=member,
                )

            with patch.object(service, "team_ask", side_effect=answer):
                work = threading.Thread(target=service._team_flow, args=(run,), daemon=True)
                work.start()
                try:
                    self.assertTrue(connected.wait(3))
                    service.team_stop(run["id"])
                    work.join(2)
                    self.assertFalse(work.is_alive())
                    self.assertEqual(run["status"], "stopped")
                    self.assertEqual(member["error"], "Gestoppt.")
                finally:
                    cleanup.set()
                    server.shutdown()
                    listener.join(2)
                    work.join(2)

    def test_team_stream_merges_tool_arguments_and_usage(self):
        service = self.service
        chunks = [
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "id": "call", "function": {
                "name": "datei_lesen", "arguments": '{"pfad":'
            }}]}}]},
            {"choices": [{"delta": {"tool_calls": [{"index": 0, "function": {"arguments": '"x.txt"}'}}]},
                           "finish_reason": "tool_calls"}]},
            {"choices": [], "usage": {"prompt_tokens": 10, "completion_tokens": 5}},
        ]
        reply = service._streamed_team_reply([("data: " + json.dumps(chunk)).encode() for chunk in chunks])
        call = reply["choices"][0]["message"]["tool_calls"][0]
        self.assertEqual(json.loads(call["function"]["arguments"]), {"pfad": "x.txt"})
        self.assertEqual(reply["usage"]["completion_tokens"], 5)

    def test_tool_error_after_execution_is_not_replayed_as_a_plain_chat(self):
        service = self.service
        call = {"tool_calls": [{"id": "tool", "function": {"name": "datei_schreiben", "arguments": "{}"}}]}
        with patch.object(service, "_http_chat_raw", side_effect=[call, service.TeamHttpError(400, "Invalid tool call")]) as chat, \
                patch.object(service, "_exec_folder_tool", return_value="Saved") as execute:
            with self.assertRaisesRegex(service.TeamHttpError, "Invalid tool call"):
                service._http_chat_with_folder("127.0.0.1", 5096, "/v1/chat/completions", {"messages": []},
                                               {}, str(self.home), {})
        self.assertEqual(chat.call_count, 2)
        execute.assert_called_once()

    def test_omlx_start_retries_and_cleans_up_its_own_processes(self):
        service = self.service
        with patch.object(service, "port_open", return_value=False), \
                patch.object(service, "omlx_home", return_value=self.home), \
                patch.object(service, "omlx_take_over_settings"), patch.object(service, "omlx_apply_cache_limit"), \
                patch.object(service, "start_local_inference") as launch, \
                patch.object(service, "omlx_ready", return_value=False) as ready:
            launch.return_value.poll.return_value = None
            with self.assertRaisesRegex(RuntimeError, "auch nach einem Neustart"):
                service.ensure_omlx()
        self.assertEqual(launch.call_count, 2)
        self.assertEqual(launch.return_value.terminate.call_count, 2)
        self.assertEqual([attempt.args for attempt in ready.call_args_list], [(90,), (90,)])
        self.assertNotIn("omlx", service.runtimes)

    def test_cli_can_read_imported_skill_files_and_the_copy_is_removed(self):
        service = self.service
        body = {"mode": "single", "task": "Use the coding skill", "members": [{"id": "cx"}],
                "importedSkills": [{"enabled": True, "skills": [{
                    "id": "coding", "name": "Coding", "description": "Review code",
                    "entry": "skills/coding/SKILL.md",
                }], "files": {"skills/coding/SKILL.md": "Test before changing code."}}]}
        with patch.object(service.threading, "Thread") as start, patch.object(service, "agent_pick", return_value={}):
            service.team_start({**body, "folder": str(self.home / "work")})
        run = start.call_args.kwargs["args"][0]
        observed = []

        def cli(run, _member, command, folder, **_kwargs):
            index = Path(run["skillsIndex"])
            entry = Path(json.loads(index.read_text())[0]["instructions"])
            self.assertIn(str(index), command[-1])
            self.assertEqual(entry.read_text(), "Test before changing code.")
            self.assertEqual(entry.stat().st_mode & 0o777, 0o400)
            observed.append(index.parent)
            Path(command[command.index("-o") + 1]).write_text("OK")
            return ""

        with patch.object(service, "_agent_path", return_value="/test/codex"), \
                patch.object(service, "_run_cli", side_effect=cli):
            service._team_flow(run)
        self.assertEqual(run["status"], "done")
        self.assertFalse(observed[0].exists())
        self.assertNotIn("skillsIndex", service.team_public(run))

    def test_claude_allows_project_tests_without_enabling_unrestricted_bash(self):
        service = self.service
        run = {"folder": str(self.home), "think": "off"}
        with patch.object(service, "_agent_path", return_value="/test/claude"), \
                patch.object(service, "_run_cli", return_value='{"result":"Tests passed"}') as launch:
            result = service.team_ask(run, {"id": "cc"}, "Run the existing Node tests.")
        self.assertEqual(result, "Tests passed")
        command = launch.call_args.args[2]
        permissions = command[command.index("--allowedTools") + 1:]
        self.assertIn("Bash(node --test *)", permissions)
        self.assertNotIn("Bash", permissions)
        self.assertNotIn("--dangerously-skip-permissions", command)

    def test_antigravity_only_installs_on_request_and_reuses_the_existing_cli(self):
        service = self.service
        archive = self.home / "fixture.tar.gz"
        fixture = b"test Antigravity binary"
        with tarfile.open(archive, "w:gz") as packaged:
            member = tarfile.TarInfo("antigravity")
            member.size = len(fixture)
            packaged.addfile(member, io.BytesIO(fixture))
        installed = service.STATE_DIR.parent / "agents/bin/agy"

        def command(args, **_kwargs):
            if args[0] == "/usr/bin/curl":
                shutil.copyfile(archive, args[args.index("--output") + 1])
            return service.subprocess.CompletedProcess(args, 0, stdout="1.6.1", stderr="")

        with patch.object(service, "_agent_paths", return_value=[("ag", "Antigravity", [str(installed)])]), \
                patch.object(service, "antigravity_desktop_installed", return_value=True), \
                patch.object(service.subprocess, "run", side_effect=command) as commands:
            self.assertTrue(service.list_agents()[0]["canSetUp"])
            commands.assert_not_called()
            with self.assertRaisesRegex(RuntimeError, "Prüfsumme"):
                service.set_up_antigravity()
            self.assertFalse(installed.exists())
            commands.reset_mock()
            with patch.object(service, "ANTIGRAVITY_ARCHIVE_SHA512", hashlib.sha512(archive.read_bytes()).hexdigest()):
                agent = service.set_up_antigravity()[0]
            self.assertEqual(agent["path"], str(installed))
            self.assertFalse(agent["canSetUp"])
            self.assertEqual(installed.read_bytes(), fixture)
            self.assertEqual(installed.stat().st_mode & 0o777, 0o700)
            self.assertTrue(any(call.args[0][0] == "/usr/bin/codesign" for call in commands.call_args_list))
            commands.reset_mock()
            self.assertEqual(service.set_up_antigravity()[0]["path"], str(installed))
            self.assertFalse(any(call.args[0][0] == "/usr/bin/curl" for call in commands.call_args_list))

    def test_python_semantic_typecheck_catches_scope_import_and_call_errors(self):
        pkg = self.home / "pkg"
        pkg.mkdir()
        (pkg / "__init__.py").write_text("")
        (pkg / "mathlib.py").write_text(
            "def add(a: int, b: int = 1) -> int:\n    return a + b\n"
            "raise RuntimeError('must never execute')\n"
        )
        ok_report = self.coding("typen_pruefen", pfad="pkg/mathlib.py")
        self.assertIn("Typprüfung OK", ok_report)

        (pkg / "broken.py").write_text(
            "from .mathlib import add, missing_sym\n"
            "def calc(x):\n"
            "    total = add(x, 2, 3)\n"
            "    return totl\n"
            "def calc(y):\n"
            "    return await y\n"
        )
        report = self.coding("typen_pruefen", pfad="pkg")
        self.assertIn("PY_IMPORT", report)
        self.assertIn("missing_sym", report)
        self.assertIn("PY_CALL", report)
        self.assertIn("PY_UNDEFINED", report)
        self.assertIn("totl", report)
        self.assertIn("PY_DUPLICATE", report)
        self.assertIn("PY_CONTROL", report)

    def test_typescript_semantic_typecheck_when_dependencies_installed(self):
        if not (Path(__file__).resolve().parents[3] / "node_modules/typescript/lib/typescript.js").is_file():
            self.skipTest("Run after npm ci")
        src = self.home / "tsproj"
        src.mkdir()
        (src / "helper.ts").write_text("export function double(n: number): number { return n * 2; }\n")
        (src / "ok.ts").write_text("import { double } from './helper';\nexport const v: number = double(21);\n")
        self.assertIn("Typprüfung OK", self.coding("typen_pruefen", pfad="tsproj"))

        (src / "bad.ts").write_text(
            "import React from 'react';\n"
            "import { double } from './helper';\n"
            "import { nope } from './does-not-exist';\n"
            "export const wrong: number = 'text';\n"
            "export const badCall = double('x');\n"
        )
        report = self.coding("typen_pruefen", pfad="tsproj")
        self.assertIn("TS2322", report)
        self.assertIn("TS2345", report)
        self.assertIn("TS2307", report)
        self.assertIn("./does-not-exist", report)
        self.assertNotIn("Cannot find module 'react'", report)

    def test_persistent_change_history_selective_accept_revert_and_foreign_edit_protection(self):
        service = self.service
        proj = self.home / "proj"
        proj.mkdir()
        orig = proj / "app.py"
        orig.write_text("value = 1\n")

        # Initialize a real git repo if git is available to verify git status awareness.
        git = shutil.which("git")
        if git:
            service.subprocess.run([git, "-C", str(proj), "init", "-q"], check=False)
            service.subprocess.run([git, "-C", str(proj), "config", "user.email", "test@example.com"], check=False)
            service.subprocess.run([git, "-C", str(proj), "config", "user.name", "Test"], check=False)
            service.subprocess.run([git, "-C", str(proj), "add", "app.py"], check=False)
            service.subprocess.run([git, "-C", str(proj), "commit", "-q", "-m", "init"], check=False)
            (proj / "foreign.txt").write_text("untracked foreign work\n")
            git_st = service._git_workspace_status(proj)
            self.assertTrue(git_st["isGitRepo"])
            self.assertGreaterEqual(git_st["dirtyCount"], 1)

        member = {"id": "lo", "name": "Lokales Modell", "workRole": "dev"}
        run = {"id": "runhist01", "chatId": "chat1", "folder": str(proj), "members": [member]}
        service.team_runs[run["id"]] = run
        session = {"run": run, "member": member}

        service._exec_folder_tool(str(proj), "datei_lesen", {"pfad": "app.py"}, member, session)
        res1 = service._exec_folder_tool(str(proj), "stelle_ersetzen",
                                         {"pfad": "app.py", "alt": "value = 1", "neu": "value = 2"}, member, session)
        self.assertIn("Gespeichert", res1)
        res2 = service._exec_folder_tool(str(proj), "datei_schreiben",
                                         {"pfad": "new_mod.py", "inhalt": "created = True\n"}, member, session)
        self.assertIn("Gespeichert", res2)
        self.assertEqual(len(run["changes"]), 2)
        store_file = service._change_store_path(run["id"])
        self.assertTrue(store_file.is_file())
        self.assertEqual(store_file.stat().st_mode & 0o077, 0)

        # Simulate cross-chat / post-restart retrieval after clearing in-memory runs.
        service.team_runs.clear()
        fetched = service.get_run_changes(run["id"])
        self.assertEqual(len(fetched["changes"]), 2)
        self.assertIn("+value = 2", fetched["changes"][0]["diff"])
        self.assertFalse(fetched["changes"][1]["existedBefore"])

        # Selectively accept the existing-file edit and revert the newly created file.
        c_edit, c_new = fetched["changes"][0]["id"], fetched["changes"][1]["id"]
        acc = service.decide_run_changes({"runId": run["id"], "action": "accept", "changeId": c_edit})
        self.assertEqual(acc["accepted"], [c_edit])
        with self.assertRaisesRegex(ValueError, "bereits übernommen"):
            service.decide_run_changes({"runId": run["id"], "action": "revert", "changeId": c_edit})

        rev = service.decide_run_changes({"runId": run["id"], "action": "revert", "changeId": c_new})
        self.assertEqual(rev["reverted"], [c_new])
        self.assertFalse((proj / "new_mod.py").exists())
        self.assertEqual(orig.read_text(), "value = 2\n")

        # Second run: foreign external modification must be protected against revert.
        run2 = {"id": "runhist02", "chatId": "chat2", "folder": str(proj), "members": [member]}
        s2 = {"run": run2, "member": member}
        service._exec_folder_tool(str(proj), "datei_lesen", {"pfad": "app.py"}, member, s2)
        service._exec_folder_tool(str(proj), "stelle_ersetzen",
                                  {"pfad": "app.py", "alt": "value = 2", "neu": "value = 3"}, member, s2)
        service._exec_folder_tool(str(proj), "datei_schreiben",
                                  {"pfad": "clean.py", "inhalt": "ok = 1\n"}, member, s2)
        # External user edits app.py directly!
        orig.write_text("value = 999 # user edit\n")
        c_conflict = run2["changes"][0]["id"]
        with self.assertRaisesRegex(ValueError, "Fremde Änderung"):
            service.decide_run_changes({"runId": run2["id"], "action": "revert", "changeId": c_conflict})
        self.assertEqual(orig.read_text(), "value = 999 # user edit\n")

        # revert_all reverts clean.py while protecting app.py and reporting the conflict.
        bulk = service.decide_run_changes({"runId": run2["id"], "action": "revert_all"})
        self.assertEqual(len(bulk["reverted"]), 1)
        self.assertEqual(len(bulk["conflicts"]), 1)
        self.assertFalse((proj / "clean.py").exists())
        self.assertEqual(orig.read_text(), "value = 999 # user edit\n")

    def test_work_roles_enforce_permissions_and_coordinate_concurrent_writes(self):
        service = self.service
        proj = self.home / "roles_proj"
        proj.mkdir()
        (proj / "src").mkdir()
        (proj / "src" / "calc.py").write_text("def inc(x):\n    return x + 1\n")

        # 1. Review and Plan roles are strictly read-only.
        for role_id in ("plan", "review"):
            member = {"id": "lo", "name": "Lokales Modell", "workRole": role_id}
            run = {"id": f"r-{role_id}", "task": "Prüfe Code", "members": [member]}
            with patch.object(service, "_http_chat_raw", return_value={"content": "OK"}) as chat:
                service._http_chat_with_folder("localhost", 5099, "/", {"messages": []}, {}, str(proj),
                                               run, member=member, local_model=True)
            offered = {t["function"]["name"] for t in chat.call_args.args[3]["tools"]}
            self.assertEqual(offered, service.READ_ONLY_TOOLS)
            err = service._exec_folder_tool(str(proj), "datei_schreiben",
                                            {"pfad": "src/new.py", "inhalt": "x = 1\n"},
                                            member, {"run": run, "member": member})
            self.assertIn("kein Schreibrecht", err)
            self.assertFalse((proj / "src" / "new.py").exists())

        # 2. Test role can write test files and request tests, but cannot edit production source files.
        tester = {"id": "lo2", "name": "Lokales Modell 2", "workRole": "test"}
        run_t = {"id": "r-test", "task": "Schreibe Tests", "members": [tester]}
        with patch.object(service, "_http_chat_raw", return_value={"content": "OK"}) as chat:
            service._http_chat_with_folder("localhost", 5099, "/", {"messages": []}, {}, str(proj),
                                           run_t, member=tester, local_model=True)
        offered_t = {t["function"]["name"] for t in chat.call_args.args[3]["tools"]}
        self.assertIn("projekt_testen", offered_t)
        self.assertNotIn("vorschau_zeigen", offered_t)
        s_t = {"run": run_t, "member": tester}
        service._exec_folder_tool(str(proj), "datei_lesen", {"pfad": "src/calc.py"}, tester, s_t)
        blocked = service._exec_folder_tool(str(proj), "stelle_ersetzen",
                                            {"pfad": "src/calc.py", "alt": "x + 1", "neu": "x + 2"}, tester, s_t)
        self.assertIn("nur Testdateien", blocked)
        allowed = service._exec_folder_tool(str(proj), "datei_schreiben",
                                            {"pfad": "tests/test_calc.py", "inhalt": "import unittest\n"}, tester, s_t)
        self.assertIn("Gespeichert", allowed)

        # 3. Design role gets preview (when online) but not projekt_testen.
        designer = {"id": "lo3", "name": "Lokales Modell 3", "workRole": "design"}
        run_d = {"id": "r-design", "task": "Design", "members": [designer]}
        with patch.object(service, "_http_chat_raw", return_value={"content": "OK"}) as chat:
            service._http_chat_with_folder("localhost", 5099, "/", {"messages": []}, {}, str(proj),
                                           run_d, member=designer, local_model=True)
        offered_d = {t["function"]["name"] for t in chat.call_args.args[3]["tools"]}
        self.assertIn("vorschau_zeigen", offered_d)
        self.assertNotIn("projekt_testen", offered_d)

        # 4. Concurrent write coordination prevents two helpers from colliding on the same file.
        dev_a = {"id": "lo", "name": "Dev A", "workRole": "dev"}
        dev_b = {"id": "lo2", "name": "Dev B", "workRole": "dev"}
        run_c = {"id": "r-coord", "task": "Parallel", "members": [dev_a, dev_b]}
        sa = {"run": run_c, "member": dev_a}
        sb = {"run": run_c, "member": dev_b}
        service._exec_folder_tool(str(proj), "datei_lesen", {"pfad": "src/calc.py"}, dev_a, sa)
        service._exec_folder_tool(str(proj), "datei_lesen", {"pfad": "src/calc.py"}, dev_b, sb)
        self.assertIn("Gespeichert", service._exec_folder_tool(
            str(proj), "stelle_ersetzen", {"pfad": "src/calc.py", "alt": "x + 1", "neu": "x + 10"}, dev_a, sa))
        collision = service._exec_folder_tool(
            str(proj), "stelle_ersetzen", {"pfad": "src/calc.py", "alt": "x + 1", "neu": "x + 99"}, dev_b, sb)
        self.assertIn("Konflikt verhindert", collision)
        self.assertNotIn("_fileClaims", service.team_public(run_c))
        # After Dev A releases its claims, Dev B can re-read and update cleanly.
        service._release_member_claims(run_c, dev_a)
        service._exec_folder_tool(str(proj), "datei_lesen", {"pfad": "src/calc.py"}, dev_b, sb)
        self.assertIn("Gespeichert", service._exec_folder_tool(
            str(proj), "stelle_ersetzen", {"pfad": "src/calc.py", "alt": "x + 10", "neu": "x + 20"}, dev_b, sb))
        self.assertIn("x + 20", (proj / "src" / "calc.py").read_text())

    def test_shell_policy_enforces_hard_deny_readonly_and_project_rules(self):
        service = self.service
        policy = service.SHELL_POLICY
        self.assertIsNotNone(policy)
        proj = self.home / "shell_proj"
        proj.mkdir()
        (proj / "AGENTS.md").write_text("Always keep changes minimal.\n")

        # Hard-denied commands and shell chaining are always blocked.
        for bad in (
            "git status && rm -rf /",
            "git status | cat",
            "sudo ls",
            "git push origin main",
            "git reset --hard HEAD",
            "python -c 'print(1)'",
            "node -e 'process.exit(0)'",
            "rm -rf /tmp/x",
        ):
            self.assertEqual(policy.evaluate_shell_command(bad, proj)["decision"], "deny", bad)

        # Read-only inspection commands auto-allow; build/test commands ask by default.
        self.assertEqual(policy.evaluate_shell_command("git status", proj)["decision"], "allow")
        self.assertEqual(policy.evaluate_shell_command("git diff --stat", proj)["decision"], "allow")
        self.assertEqual(policy.evaluate_shell_command("npm test", proj)["decision"], "ask")
        self.assertEqual(policy.evaluate_shell_command("npm run build", proj)["decision"], "ask")
        self.assertTrue(policy.evaluate_shell_command("npm run build", proj)["needsWrite"])
        self.assertFalse(policy.evaluate_shell_command("tsc --noEmit", proj)["needsWrite"])

        # Persisting project rules into .fa-ki-agent.json changes subsequent decisions.
        with self.assertRaises(ValueError):
            policy.save_project_shell_rule(proj, "allow", "sudo ls")
        policy.save_project_shell_rule(proj, "allow", "npm run typecheck")
        policy.save_project_shell_rule(proj, "deny", "npm run build")
        self.assertEqual(policy.evaluate_shell_command("npm run typecheck", proj)["decision"], "allow")
        self.assertEqual(policy.evaluate_shell_command("npm run build", proj)["decision"], "deny")

        # Global chat approval hub (used by normal Chat Mac-Tools MCP) unblocks and persists rules.
        chat_decision = []
        t = threading.Thread(target=lambda: chat_decision.append(
            service.request_shell_approval({"source": "chat", "folder": str(proj), "command": "pytest", "needsWrite": False})
        ))
        t.start()
        self.addCleanup(t.join, 2)
        pending = []
        for _ in range(100):
            pending = service.list_pending_shell()
            if pending:
                break
            threading.Event().wait(0.01)
        self.assertEqual(len(pending), 1)
        self.assertEqual(pending[0]["command"], "pytest")
        service.decide_shell_approval({"request": pending[0]["request"], "decision": "allow_project"})
        t.join(2)
        self.assertEqual(chat_decision[0]["decision"], "allow_project")
        self.assertEqual(policy.evaluate_shell_command("pytest", proj)["decision"], "allow")

        # Team _request_project_shell runs auto-allowed commands and honors remember="allow" on ask.
        member = {"id": "lo", "name": "Lokales Modell", "workRole": "dev"}
        run = {"id": "rshell01", "task": "Prüfe Projekt", "members": [member]}
        with patch.object(policy, "resolve_safe_argv", return_value=["/usr/bin/true"]), \
                patch.object(policy, "run_sandboxed_command", return_value={"exit": 0, "reason": None, "output": "ok"}) as runner:
            out_ro = service._request_project_shell(run, member, "git status", str(proj))
            self.assertEqual(json.loads(out_ro)["exit"], 0)
            self.assertEqual(runner.call_count, 1)
            out_deny = service._request_project_shell(run, member, "git push", str(proj))
            self.assertIn("Gesperrt", out_deny)
            self.assertEqual(runner.call_count, 1)

            ask_out = []
            t2 = threading.Thread(target=lambda: ask_out.append(
                service._request_project_shell(run, member, "npm test", str(proj))
            ))
            t2.start()
            self.addCleanup(t2.join, 2)
            for _ in range(100):
                if "testRequest" in member:
                    break
                threading.Event().wait(0.01)
            req_id = member["testRequest"]["request"]
            self.assertEqual(member["testRequest"]["kind"], "shell")
            service.decide_project_test({"id": run["id"], "request": req_id, "allow": True, "remember": "allow"})
            t2.join(2)
            self.assertEqual(json.loads(ask_out[0])["exit"], 0)
            self.assertEqual(policy.evaluate_shell_command("npm test", proj)["decision"], "allow")

        # AGENTS.md is automatically loaded into local team prompts and projekt_befehl is offered to dev.
        with patch.object(service, "_http_chat_raw", return_value={"content": "OK"}) as chat:
            service._http_chat_with_folder("localhost", 5099, "/", {"messages": []}, {}, str(proj),
                                           run, member=member, local_model=True)
        sys_prompt = chat.call_args.args[3]["messages"][0]["content"]
        self.assertIn("Always keep changes minimal.", sys_prompt)
        offered = {tool["function"]["name"] for tool in chat.call_args.args[3]["tools"]}
        self.assertIn("projekt_befehl", offered)
        self.assertIn("code_intelligenz", offered)

    def test_code_intelligence_python_ast_and_stdio_jsonrpc_lsp(self):
        service = self.service
        self.assertIsNotNone(service.CODE_INTEL)
        self.assertIn("code_intelligenz", service.READ_ONLY_TOOLS)
        proj = self.home / "lsp-py"
        proj.mkdir()
        (proj / "calc.py").write_text(
            'def add_tax(price: float, rate: float = 0.19) -> float:\n'
            '    """Add VAT to net price."""\n'
            '    return price * (1.0 + rate)\n'
        )
        (proj / "app.py").write_text(
            'from calc import add_tax\n'
            '# add_tax in a comment should not be a semantic reference\n'
            'LABEL = "add_tax"\n'
            'total = add_tax(100.0)\n'
            'broken = unknown_var + total\n'
        )

        # Status, definition, references, hover, and semantic diagnostics via _exec_folder_tool.
        with patch.object(service.CODE_INTEL, "_find_external_lsp", return_value=None):
            status = json.loads(service._exec_folder_tool(str(proj), "code_intelligenz", {"aktion": "status"}, None))
            self.assertEqual(status["engines"]["python"], "python-ast")

            defs = json.loads(service._exec_folder_tool(
                str(proj), "code_intelligenz", {"aktion": "definition", "pfad": "app.py", "symbol": "add_tax"}, None,
            ))
            self.assertEqual(defs["engine"], "python-ast")
            self.assertEqual(defs["definitions"][0]["file"], "calc.py")
            self.assertEqual(defs["definitions"][0]["line"], 1)

            hover = json.loads(service._exec_folder_tool(
                str(proj), "code_intelligenz", {"aktion": "info", "pfad": "app.py", "symbol": "add_tax"}, None,
            ))
            self.assertIn("def add_tax(price: float, rate: float=0.19) -> float", hover["signature"])
            self.assertIn("Add VAT", hover["documentation"])

            refs = json.loads(service._exec_folder_tool(
                str(proj), "code_intelligenz", {"aktion": "referenzen", "pfad": "app.py", "symbol": "add_tax"}, None,
            ))
            ref_lines = {(r["file"], r["line"]) for r in refs["references"]}
            self.assertIn(("calc.py", 1), ref_lines)
            self.assertIn(("app.py", 1), ref_lines)
            self.assertIn(("app.py", 4), ref_lines)
            self.assertNotIn(("app.py", 2), ref_lines)  # comment excluded
            self.assertNotIn(("app.py", 3), ref_lines)  # string literal excluded

            diag = json.loads(service._exec_folder_tool(
                str(proj), "code_intelligenz", {"aktion": "diagnose", "pfad": "app.py"}, None,
            ))
            codes = {d["code"] for d in diag["diagnostics"]}
            self.assertIn("PY_UNDEFINED", codes)

        # End-to-end JSON-RPC over stdio LSP client test using a tiny real mock server.
        mock_lsp = proj / "_mock_lsp.py"
        mock_lsp.write_text(
            "import json, sys\n"
            "def read_msg():\n"
            "    hdr = b''\n"
            "    while b'\\r\\n\\r\\n' not in hdr:\n"
            "        ch = sys.stdin.buffer.read(1)\n"
            "        if not ch: return None\n"
            "        hdr += ch\n"
            "    n = 0\n"
            "    for ln in hdr.decode('ascii').split('\\r\\n'):\n"
            "        if ln.lower().startswith('content-length:'): n = int(ln.split(':',1)[1])\n"
            "    return json.loads(sys.stdin.buffer.read(n).decode('utf-8'))\n"
            "def send(obj):\n"
            "    b = json.dumps(obj).encode('utf-8')\n"
            "    sys.stdout.buffer.write(f'Content-Length: {len(b)}\\r\\n\\r\\n'.encode('ascii') + b)\n"
            "    sys.stdout.buffer.flush()\n"
            "while True:\n"
            "    msg = read_msg()\n"
            "    if msg is None: break\n"
            "    m = msg.get('method')\n"
            "    if m == 'initialize':\n"
            "        send({'jsonrpc':'2.0','id':900,'method':'workspace/configuration','params':{'items':[{}]}})\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':{'capabilities':{}}})\n"
            "    elif m == 'textDocument/didOpen':\n"
            "        uri = msg['params']['textDocument']['uri']\n"
            "        send({'jsonrpc':'2.0','method':'textDocument/publishDiagnostics','params':{'uri':uri,'diagnostics':[{'range':{'start':{'line':4,'character':9}},'severity':1,'code':'reportUndefinedVariable','message':'unknown_var is not defined'}]}})\n"
            "    elif m == 'textDocument/definition':\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':[{'uri':(msg['params']['textDocument']['uri'].rsplit('/',1)[0]+'/calc.py'),'range':{'start':{'line':0,'character':4}}}]})\n"
            "    elif m == 'textDocument/references':\n"
            "        uri = msg['params']['textDocument']['uri']\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':[{'uri':uri,'range':{'start':{'line':3,'character':8}}}]})\n"
            "    elif m == 'textDocument/hover':\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':{'contents':{'kind':'markdown','value':'(function) add_tax(price: float) -> float'}}})\n"
            "    elif m == 'shutdown':\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':None})\n"
            "    elif m == 'exit':\n"
            "        break\n"
        )
        argv = [sys.executable, "-u", str(mock_lsp)]
        with patch.object(service.CODE_INTEL, "_find_external_lsp", return_value=("mock-pyright", argv)):
            res_diag = service.CODE_INTEL.query_code_intelligence(proj, "diagnose", "app.py")
            self.assertEqual(res_diag["engine"], "mock-pyright")
            self.assertEqual(res_diag["diagnostics"][0]["code"], "reportUndefinedVariable")

            res_def = service.CODE_INTEL.query_code_intelligence(proj, "definition", "app.py", symbol="add_tax")
            self.assertEqual(res_def["engine"], "mock-pyright")
            self.assertEqual(res_def["definitions"][0]["file"], "calc.py")

            res_ref = service.CODE_INTEL.query_code_intelligence(proj, "referenzen", "app.py", symbol="add_tax")
            self.assertEqual(res_ref["references"][0]["line"], 4)

            res_hov = service.CODE_INTEL.query_code_intelligence(proj, "info", "app.py", symbol="add_tax")
            self.assertIn("add_tax(price: float)", res_hov["signature"])

    def test_code_intelligence_typescript_lsp_when_dependencies_installed(self):
        service = self.service
        compiler = Path(__file__).resolve().parents[3] / "node_modules/typescript/lib/typescript.js"
        if not compiler.is_file() or not shutil.which("node"):
            self.skipTest("Run after npm ci to test the bundled TypeScript LanguageService")
        proj = self.home / "lsp-ts"
        (proj / "src").mkdir(parents=True)
        (proj / "node_modules/fake-lib").mkdir(parents=True)
        (proj / "tsconfig.json").write_text(json.dumps({
            "compilerOptions": {
                "strict": True,
                "plugins": [{"name": "nonexistent-plugin-must-be-stripped"}],
            }
        }))
        (proj / "node_modules/fake-lib/package.json").write_text(json.dumps({
            "name": "fake-lib", "types": "index.d.ts",
        }))
        (proj / "node_modules/fake-lib/index.d.ts").write_text(
            "/** Formats an amount in EUR. */\n"
            "export declare function formatEuro(amount: number): string;\n"
        )
        (proj / "src/util.ts").write_text(
            "/** Doubles the given number. */\n"
            "export function doubleValue(n: number): number { return n * 2; }\n"
        )
        (proj / "src/app.ts").write_text(
            'import { formatEuro } from "fake-lib";\n'
            'import { doubleValue } from "./util";\n'
            'export const doubled = doubleValue(21);\n'
            'export const bad = formatEuro("not-a-number");\n'
        )

        # Go-to-definition resolves both local TS modules and node_modules .d.ts declarations.
        d_local = json.loads(service._exec_folder_tool(
            str(proj), "code_intelligenz", {"aktion": "definition", "pfad": "src/app.ts", "symbol": "doubleValue"}, None,
        ))
        self.assertEqual(d_local["definitions"][0]["file"], "src/util.ts")

        d_pkg = json.loads(service._exec_folder_tool(
            str(proj), "code_intelligenz", {"aktion": "definition", "pfad": "src/app.ts", "symbol": "formatEuro"}, None,
        ))
        self.assertEqual(d_pkg["definitions"][0]["file"], "node_modules/fake-lib/index.d.ts")

        # Find references & hover signature + JSDoc.
        refs = json.loads(service._exec_folder_tool(
            str(proj), "code_intelligenz", {"aktion": "referenzen", "pfad": "src/util.ts", "symbol": "doubleValue"}, None,
        ))
        self.assertIn("src/app.ts", {r["file"] for r in refs["references"]})

        hov = json.loads(service._exec_folder_tool(
            str(proj), "code_intelligenz", {"aktion": "info", "pfad": "src/app.ts", "symbol": "formatEuro"}, None,
        ))
        self.assertIn("amount: number", hov["signature"])
        self.assertIn("Formats an amount", hov["documentation"])

        # Diagnostics & typen_pruefen catch wrong argument type against node_modules/fake-lib/index.d.ts!
        diag = json.loads(service._exec_folder_tool(
            str(proj), "code_intelligenz", {"aktion": "diagnose", "pfad": "src/app.ts"}, None,
        ))
        self.assertIn("TS2345", {d["code"] for d in diag["diagnostics"]})
        tc = service._exec_folder_tool(str(proj), "typen_pruefen", {"pfad": "src/app.ts"}, None)
        self.assertIn("TS2345", tc)
        self.assertIn("TypeScript LSP", tc)

    def test_stream_loop_guard_live_activity_and_leader_takeover(self):
        service = self.service

        # Normal varied code must not trigger false-positive loop detection.
        normal_code = "\n".join(f"export const item_{i}: number = computeValue({i}, 'label-{i}');" for i in range(40))
        self.assertIsNone(service._detect_stream_loop(normal_code, is_reasoning=False))

        # Back-to-back repeated thinking loop is caught immediately.
        loop_phrase = "Let me check the file again because maybe it changed in the folder. "
        self.assertIsNotNone(service._detect_stream_loop(loop_phrase * 12, is_reasoning=True))

        # Repeated identical lines in reasoning are caught immediately.
        line_loop = "\n".join(["Wait, let me double check the exact path inside the folder."] * 10 + ["x" * 200])
        self.assertIsNotNone(service._detect_stream_loop(line_loop, is_reasoning=True))

        # Live streaming populates liveText/activity cleanly during normal SSE replies.
        def sse_lines(events):
            for ev in events:
                yield f"data: {json.dumps(ev)}\n".encode("utf-8")
            yield b"data: [DONE]\n"

        member = {"id": "lo2", "name": "Lokales Modell 2", "role": "h", "output": "", "activity": []}
        run = {"id": "rlive01", "mode": "team", "stopped": False}
        ok_stream = sse_lines([
            {"choices": [{"index": 0, "delta": {"reasoning_content": "Prüfe src/pricing.ts zuerst."}}]},
            {"choices": [{"index": 0, "delta": {"content": "Fertig geprüft."}}]},
            {"choices": [{"index": 0, "delta": {}, "finish_reason": "stop"}]},
        ])
        parsed = service._streamed_team_reply(ok_stream, member=member, run=run)
        self.assertEqual(parsed["choices"][0]["message"]["content"], "Fertig geprüft.")
        self.assertTrue(any(ev["kind"] == "think" and "pricing.ts" in ev["detail"] for ev in member["activity"]))

        # Runaway repetition loop in SSE stream raises StreamLoopError immediately.
        bad_stream = sse_lines([
            {"choices": [{"index": 0, "delta": {"reasoning_content": loop_phrase}}]}
            for _ in range(20)
        ])
        with self.assertRaises(service.StreamLoopError):
            service._streamed_team_reply(bad_stream, member=member, run=run)

        # Unclosed <think> runaway exceeding helper budget raises StreamLoopError.
        with patch.object(service, "STREAM_REASONING_CHAR_LIMIT_HELPER", 800):
            unclosed_think = sse_lines([
                {"choices": [{"index": 0, "delta": {"content": "<think>" + ("abcde12345 " * 30)}}]}
                for _ in range(5)
            ])
            with self.assertRaises(service.StreamLoopError):
                service._streamed_team_reply(unclosed_think, member=member, run=run)

        # Tool calls in _http_chat_with_folder record structured activity entries.
        proj = self.home / "live_act_proj"
        proj.mkdir()
        (proj / "hello.py").write_text("x = 1\n")
        tool_member = {"id": "lo", "name": "Lokales Modell", "role": "l", "workRole": "dev", "output": "", "activity": []}
        tool_run = {"id": "rlive02", "mode": "single", "task": "Liste Dateien", "members": [tool_member], "stopped": False}
        replies = iter([
            {"content": "", "tool_calls": [{"id": "c1", "type": "function", "function": {"name": "ordner_auflisten", "arguments": '{"pfad":"."}'}}]},
            {"content": "Gefunden: hello.py"},
        ])
        with patch.object(service, "_http_chat_raw", side_effect=lambda *a, **k: next(replies)):
            ans = service._http_chat_with_folder("localhost", 5099, "/", {"messages": []}, {}, str(proj), tool_run, member=tool_member, local_model=True)
        self.assertIn("hello.py", ans)
        self.assertTrue(any(ev["kind"] == "tool" and "ordner_auflisten" in ev["title"] and "hello.py" in ev["detail"] for ev in tool_member["activity"]))

        # When a helper aborts with StreamLoopError in _team_flow, the lead logs a guard takeover and finishes the task.
        lead = {"id": "lo", "name": "Lokales Modell", "role": "l", "workRole": "auto", "status": "waiting", "output": "", "activity": [], "result": None, "error": None}
        helper = {"id": "lo2", "name": "Lokales Modell 2", "role": "h", "workRole": "dev", "status": "waiting", "output": "", "activity": [], "result": None, "error": None}
        team_run = {
            "id": "rlive03", "mode": "team", "task": "Erstelle preview.html", "status": "running",
            "folder": str(proj), "members": [lead, helper], "models": {"lo": "big", "lo2": "small"},
            "changes": [], "chatId": "",
        }
        seen_lead_prompts = []

        def fake_team_ask(r, m, prompt):
            if m["id"] == "lo" and m.get("phase") == "plan":
                return json.dumps({"aufgaben": [{"helfer": "lo2", "aufgabe": "Baue preview.html"}], "antwort": ""})
            if m["id"] == "lo2":
                raise service.StreamLoopError("Endlosschleifen-Schutz im Denkvorgang: Wiederholte Textschleife.")
            seen_lead_prompts.append(prompt)
            return "Leiter hat übernommen und preview.html fertiggestellt."

        with patch.object(service, "team_ask", side_effect=fake_team_ask), \
                patch.object(service, "_save_team_chats"):
            service._team_flow(team_run)

        self.assertEqual(helper["status"], "error")
        self.assertIn("Endlosschleifen-Schutz", helper["error"])
        self.assertEqual(lead["status"], "done")
        self.assertEqual(team_run["status"], "done")
        self.assertTrue(any(ev["kind"] == "guard" and "Übernimmt" in ev["title"] for ev in lead["activity"]))
        self.assertTrue(seen_lead_prompts and "WICHTIG: Mindestens ein Helfer wurde wegen einer Endlosschleife" in seen_lead_prompts[0])

    def test_large_repo_file_glob_paginated_search_outline_overflow_and_compaction(self):
        service = self.service
        proj = self.home / "big_repo"
        (proj / "apps/web").mkdir(parents=True)
        (proj / "services/api").mkdir(parents=True)
        (proj / "node_modules/dep").mkdir(parents=True)
        (proj / ".git").mkdir()

        # Create 255 source files (exceeding the 240 direct-outline cap) to test large-repo behavior.
        for i in range(255):
            folder = proj / ("apps/web" if i < 180 else "services/api")
            (folder / f"mod_{i:03d}.py").write_text(f"def fn_{i}():\n    return 'needle_token_{i}'\n")
        (proj / "node_modules/dep/skip.py").write_text("needle_token_skip\n")
        (proj / ".git/skip.py").write_text("needle_token_git\n")
        (proj / "secret.key").write_text("needle_token_key\n")
        (proj / "symlink.py").symlink_to(proj / "apps/web/mod_000.py")

        # 1. dateien_suchen scans all 255 files with pagination and globbing (no 120-file ceiling).
        self.assertIn("dateien_suchen", service.READ_ONLY_TOOLS)
        p1 = service._exec_folder_tool(str(proj), "dateien_suchen", {"muster": "*.py", "ab": 0, "anzahl": 50}, None)
        self.assertIn("1-50 von 255", p1)
        self.assertIn("ab=50", p1)
        self.assertNotIn("node_modules", p1)
        self.assertNotIn("symlink.py", p1)
        p_sub = service._exec_folder_tool(str(proj), "dateien_suchen", {"muster": "services/**/*.py"}, None)
        self.assertIn("1-75 von 75", p_sub)
        self.assertIn("services/api/mod_254.py", p_sub)

        # 2. projekt_suchen paginates cleanly with both rg (if present) and pure Python fallback.
        s1 = service._exec_folder_tool(str(proj), "projekt_suchen", {"text": "needle_token_", "ab_treffer": 0, "anzahl": 25}, None)
        self.assertIn("Trefferlimit erreicht (zeige 1-25)", s1)
        self.assertIn("ab_treffer=25", s1)
        self.assertNotIn("needle_token_skip", s1)
        self.assertNotIn("needle_token_key", s1)
        with patch.object(service, "_search_project_rg", return_value=None):
            s_py = service._exec_folder_tool(str(proj), "projekt_suchen", {
                "text": "needle_token_", "pfad": "services/api", "ab_treffer": 70, "anzahl": 10,
            }, None)
            self.assertIn("services/api/mod_254.py", s_py)
            self.assertNotIn("Trefferlimit erreicht", s_py)

        # 3. projekt_uebersicht maps up to 240 files and appends subfolder summary for the remaining 15.
        outline = service._exec_folder_tool(str(proj), "projekt_uebersicht", {}, None)
        self.assertIn("Weitere 15 nicht direkt kartierte Code-Dateien", outline)
        self.assertIn("services/api: 15 Dateien", outline)

        # 4. Default maxSteps raised to 64 (configurable up to 100 in .fa-ki-agent.json).
        self.assertEqual(service.SHELL_POLICY.load_project_rules(proj)["maxSteps"], 64)
        (proj / ".fa-ki-agent.json").write_text(json.dumps({"maxSteps": 96}))
        self.assertEqual(service.SHELL_POLICY.load_project_rules(proj)["maxSteps"], 96)
        (proj / ".fa-ki-agent.json").write_text(json.dumps({"maxSteps": 999}))
        self.assertEqual(service.SHELL_POLICY.load_project_rules(proj)["maxSteps"], 100)

        # 5. High-water-mark context compaction leaves small conversations untouched and compacts bulky history once.
        small_msgs = [
            {"role": "system", "content": "sys"},
            {"role": "user", "content": "task"},
            {"role": "tool", "tool_call_id": "t1", "content": "short result"},
        ]
        self.assertEqual(service._compact_agent_messages(small_msgs), 0)
        self.assertEqual(small_msgs[2]["content"], "short result")

        bulky_msgs = [{"role": "system", "content": "sys"}, {"role": "user", "content": "big task"}]
        for i in range(10):
            bulky_msgs.append({"role": "assistant", "content": f"step {i}"})
            bulky_msgs.append({"role": "tool", "tool_call_id": f"t{i}", "content": f"BEGIN_{i}_" + ("x" * 8000) + f"_END_{i}"})
        compacted_count = service._compact_agent_messages(bulky_msgs)
        self.assertGreater(compacted_count, 0)
        self.assertTrue(bulky_msgs[3]["content"].startswith("[Kompaktiert"))
        self.assertIn("BEGIN_0_", bulky_msgs[3]["content"])
        self.assertIn("_END_0", bulky_msgs[3]["content"])
        # Recent tail messages stay intact verbatim.
        self.assertFalse(bulky_msgs[-1]["content"].startswith("[Kompaktiert"))
        # Calling again immediately does not mutate already-compacted messages.
        self.assertEqual(service._compact_agent_messages(bulky_msgs), 0)

    def test_persistent_warm_lsp_daemons_reuse_process_sync_edits_and_evict_idle(self):
        service = self.service
        ci = service.CODE_INTEL
        self.addCleanup(ci.shutdown_all_lsp_daemons)
        proj = self.home / "warm-lsp"
        proj.mkdir()
        app_py = proj / "app.py"
        app_py.write_text("value = broken_var\n")

        # Mock JSON-RPC server tracking initialize count and handling both didOpen and didChange!
        init_log = proj / "init_count.txt"
        mock_lsp = proj / "_warm_mock_lsp.py"
        mock_lsp.write_text(
            "import json, os, sys\n"
            f"INIT_LOG = {str(init_log)!r}\n"
            "def read_msg():\n"
            "    hdr = b''\n"
            "    while b'\\r\\n\\r\\n' not in hdr:\n"
            "        ch = sys.stdin.buffer.read(1)\n"
            "        if not ch: return None\n"
            "        hdr += ch\n"
            "    n = 0\n"
            "    for ln in hdr.decode('ascii').split('\\r\\n'):\n"
            "        if ln.lower().startswith('content-length:'): n = int(ln.split(':', 1)[1])\n"
            "    return json.loads(sys.stdin.buffer.read(n).decode('utf-8'))\n"
            "def send(obj):\n"
            "    b = json.dumps(obj).encode('utf-8')\n"
            "    sys.stdout.buffer.write(f'Content-Length: {len(b)}\\r\\n\\r\\n'.encode('ascii') + b)\n"
            "    sys.stdout.buffer.flush()\n"
            "def publish(uri, text):\n"
            "    diags = []\n"
            "    if 'broken_var' in text:\n"
            "        diags.append({'range':{'start':{'line':0,'character':8}},'severity':1,'code':'E_BROKEN','message':'broken_var undefined'})\n"
            "    send({'jsonrpc':'2.0','method':'textDocument/publishDiagnostics','params':{'uri':uri,'diagnostics':diags}})\n"
            "while True:\n"
            "    msg = read_msg()\n"
            "    if msg is None: break\n"
            "    m = msg.get('method')\n"
            "    if m == 'initialize':\n"
            "        with open(INIT_LOG, 'a') as f: f.write(f'{os.getpid()}\\n')\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':{'capabilities':{}}})\n"
            "    elif m == 'textDocument/didOpen':\n"
            "        td = msg['params']['textDocument']\n"
            "        publish(td['uri'], td['text'])\n"
            "    elif m == 'textDocument/didChange':\n"
            "        uri = msg['params']['textDocument']['uri']\n"
            "        text = msg['params']['contentChanges'][0]['text']\n"
            "        publish(uri, text)\n"
            "    elif m == 'textDocument/hover':\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':{'contents':{'kind':'plaintext','value':f'pid={os.getpid()}'}}})\n"
            "    elif m == 'shutdown':\n"
            "        send({'jsonrpc':'2.0','id':msg['id'],'result':None})\n"
            "    elif m == 'exit':\n"
            "        break\n"
        )
        argv = [sys.executable, "-u", str(mock_lsp)]
        with patch.object(ci, "_find_external_lsp", return_value=("mock-warm-py", argv)):
            d1 = ci.query_code_intelligence(proj, "diagnose", "app.py")
            self.assertTrue(d1.get("daemon"))
            pid1 = d1["daemonPid"]
            self.assertEqual(d1["diagnostics"][0]["code"], "E_BROKEN")

            # Second query reuses the EXACT SAME warm daemon PID (initialize called only ONCE!).
            h1 = ci.query_code_intelligence(proj, "info", "app.py", symbol="value")
            self.assertEqual(h1["daemonPid"], pid1)
            self.assertEqual(len(init_log.read_text().splitlines()), 1)

            # Editing the file on disk syncs via textDocument/didChange and clears diagnostics immediately.
            app_py.write_text("value = 42\n")
            d2 = ci.query_code_intelligence(proj, "diagnose", "app.py")
            self.assertEqual(d2["daemonPid"], pid1)
            self.assertEqual(d2["diagnostics"], [])

            # lsp_status reports the active warm daemon.
            st = ci.lsp_status(proj)
            self.assertTrue(st["persistent"])
            self.assertTrue(any(item["engine"] == "mock-warm-py" and item["pid"] == pid1 for item in st["activeDaemons"]))

            # Idle eviction cleanly terminates warm daemons.
            evicted = ci.close_idle_lsp_daemons(max_idle=0.0)
            self.assertGreaterEqual(evicted, 1)
            self.assertEqual(ci.lsp_status(proj)["activeDaemons"], [])

        # Also test persistent TypeScript --lsp-daemon when node + typescript.js are available.
        node, script, compiler = ci._find_compiler_tools()
        if node and script and compiler:
            ts_proj = self.home / "warm-ts"
            ts_proj.mkdir()
            (ts_proj / "util.ts").write_text("export function add(a: number, b: number): number { return a + b; }\n")
            (ts_proj / "main.ts").write_text('import { add } from "./util";\nexport const bad: number = add("x", 1);\n')
            r1 = ci.query_code_intelligence(ts_proj, "diagnose", "main.ts")
            self.assertTrue(r1.get("daemon"), r1)
            self.assertIn("TS2345", {d["code"] for d in r1["diagnostics"]})
            ts_pid = r1["daemonPid"]
            # Fix the TS file on disk and re-query the SAME warm daemon immediately.
            (ts_proj / "main.ts").write_text('import { add } from "./util";\nexport const ok: number = add(2, 3);\n')
            r2 = ci.query_code_intelligence(ts_proj, "diagnose", "main.ts")
            self.assertEqual(r2["daemonPid"], ts_pid)
            self.assertEqual(r2["diagnostics"], [])
            ci.shutdown_all_lsp_daemons()

    def test_parallel_helpers_use_isolated_git_worktrees_merge_and_detect_conflicts(self):
        service = self.service
        git = shutil.which("git")
        if not git or service.GIT_WORKTREES is None:
            self.skipTest("git not available")
        repo = self.home / "wt_repo"
        repo.mkdir()
        git_env = {**os.environ, "GIT_AUTHOR_NAME": "Test", "GIT_AUTHOR_EMAIL": "t@example.com",
                   "GIT_COMMITTER_NAME": "Test", "GIT_COMMITTER_EMAIL": "t@example.com"}
        for cmd in (
            [git, "init"],
            [git, "config", "user.email", "t@example.com"],
            [git, "config", "user.name", "Test"],
        ):
            service.subprocess.run(cmd, cwd=repo, env=git_env, check=True, stdout=service.subprocess.DEVNULL, stderr=service.subprocess.DEVNULL)
        (repo / "a.py").write_text("A = 1\n")
        (repo / "b.py").write_text("B = 1\n")
        (repo / "shared.py").write_text("SHARED = 0\n")
        service.subprocess.run([git, "add", "."], cwd=repo, env=git_env, check=True, stdout=service.subprocess.DEVNULL)
        service.subprocess.run([git, "commit", "-m", "init"], cwd=repo, env=git_env, check=True, stdout=service.subprocess.DEVNULL)
        # Pre-existing uncommitted user WIP file must be visible to helpers and untouched after merge.
        (repo / "wip.txt").write_text("user uncommitted draft\n")

        lead = {"id": "lo", "name": "Leiter", "role": "l", "workRole": "auto", "status": "waiting", "output": "", "activity": [], "result": None, "error": None}
        h1 = {"id": "lo2", "name": "Helfer 1", "role": "h", "workRole": "dev", "status": "waiting", "output": "", "activity": [], "result": None, "error": None}
        h2 = {"id": "lo3", "name": "Helfer 2", "role": "h", "workRole": "dev", "status": "waiting", "output": "", "activity": [], "result": None, "error": None}
        run = {
            "id": "rwt001", "mode": "team", "task": "Bearbeite a.py und b.py parallel",
            "status": "running", "folder": str(repo), "members": [lead, h1, h2],
            "models": {"lo": "m1", "lo2": "m2", "lo3": "m3"}, "changes": [], "chatId": "", "projectPolicy": {},
        }
        seen_folders = {}
        seen_final_prompt = []

        def fake_team_ask(r, m, prompt):
            if m["id"] == "lo" and m.get("phase") == "plan":
                return json.dumps({
                    "aufgaben": [
                        {"helfer": "lo2", "aufgabe": "Aktualisiere a.py"},
                        {"helfer": "lo3", "aufgabe": "Aktualisiere b.py"},
                    ],
                    "antwort": "",
                })
            if m["id"] in ("lo2", "lo3"):
                wt = Path(m.get("_worktree") or r["folder"])
                seen_folders[m["id"]] = wt
                # Each helper sees the uncommitted user WIP file inside its isolated worktree!
                self.assertEqual((wt / "wip.txt").read_text(), "user uncommitted draft\n")
                if m["id"] == "lo2":
                    (wt / "a.py").write_text("A = 100\n")
                    (wt / "shared.py").write_text("SHARED = 200\n")
                else:
                    (wt / "b.py").write_text("B = 300\n")
                    (wt / "shared.py").write_text("SHARED = 400\n")
                return f"{m['id']} erledigt"
            seen_final_prompt.append(prompt)
            return "Leiter zusammengeführt"

        with patch.object(service, "team_ask", side_effect=fake_team_ask), \
                patch.object(service, "_save_team_chats"):
            service._team_flow(run)

        self.assertEqual(run["status"], "done")
        self.assertEqual(run["projectPolicy"].get("worktreesUsed"), 2)
        # Both helpers ran in distinct isolated worktrees outside the main repo folder.
        self.assertNotEqual(seen_folders["lo2"], repo.resolve())
        self.assertNotEqual(seen_folders["lo3"], repo.resolve())
        self.assertNotEqual(seen_folders["lo2"], seen_folders["lo3"])
        # Worktrees were cleanly removed after completion and _worktree is not leaked publicly.
        self.assertFalse(seen_folders["lo2"].exists())
        self.assertFalse(seen_folders["lo3"].exists())
        for pub_m in service.team_public(run)["members"]:
            self.assertNotIn("_worktree", pub_m)

        # Non-conflicting edits merged into main repo and recorded in persistent Diff history!
        self.assertEqual((repo / "a.py").read_text(), "A = 100\n")
        self.assertEqual((repo / "b.py").read_text(), "B = 300\n")
        self.assertEqual((repo / "wip.txt").read_text(), "user uncommitted draft\n")
        changed_paths = {c["path"] for c in run["changes"]}
        self.assertEqual(changed_paths, {"a.py", "b.py"})
        # Conflicting shared.py was NOT blindly overwritten and was surfaced cleanly to Lead!
        self.assertEqual((repo / "shared.py").read_text(), "SHARED = 0\n")
        self.assertTrue(any(ev["kind"] == "guard" and "Worktree-Konflikt" in ev["title"] for ev in lead["activity"]))
        self.assertTrue(seen_final_prompt and "WORKTREE-KONFLIKTE:" in seen_final_prompt[0] and "shared.py" in seen_final_prompt[0])

    def test_flexible_shell_policy_allows_approved_dev_commands_and_safe_pipes(self):
        service = self.service
        policy = service.SHELL_POLICY
        proj = self.home / "flex_shell"
        proj.mkdir()

        # New developer commands require explicit approval (decision="ask"), never auto-run.
        for cmd, want_write, want_net in (
            ("make build", True, False),
            ("git add src/app.ts", True, False),
            ("git commit -m 'fix pricing'", True, False),
            ("git switch -c feat/test", True, False),
            ("git stash push", True, False),
            ("npm ci", True, True),
            ("npm install", True, True),
            ("uv sync", True, True),
        ):
            v = policy.evaluate_shell_command(cmd, proj, internet_allowed=True)
            self.assertEqual(v["decision"], "ask", cmd)
            self.assertEqual(v["needsWrite"], want_write, cmd)
            self.assertEqual(v["needsNetwork"], want_net, cmd)

        # Package installs are strictly denied when internet is OFF!
        for net_cmd in ("npm ci", "npm install", "pnpm add zod", "uv sync"):
            self.assertEqual(policy.evaluate_shell_command(net_cmd, proj, internet_allowed=False)["decision"], "deny", net_cmd)

        # Safe single-stage read-only output pipes work cleanly (no shell interpreter).
        v_ro_pipe = policy.evaluate_shell_command("git log --oneline | head -n 5", proj)
        self.assertEqual(v_ro_pipe["decision"], "allow")
        self.assertEqual(v_ro_pipe["argv"], ["git", "log", "--oneline"])
        self.assertEqual(v_ro_pipe["pipeArgv"], ["head", "-n", "5"])

        v_ask_pipe = policy.evaluate_shell_command("npm test | tail -n 20", proj)
        self.assertEqual(v_ask_pipe["decision"], "ask")
        self.assertEqual(v_ask_pipe["pipeArgv"], ["tail", "-n", "20"])

        # Dangerous pipes, multi-pipes, destructive git flags, and hard-denies remain strictly blocked!
        for bad in (
            "git status | sh",
            "git status | bash",
            "git status | cat",
            "git status | sort -o leak.txt",
            "git log --oneline | head -n 5 | wc -l",
            "git checkout --force HEAD",
            "git switch -f main",
            "git stash drop",
            "git push origin main",
            "npm publish",
            "sudo make",
            "make && rm -rf /",
        ):
            self.assertEqual(policy.evaluate_shell_command(bad, proj, internet_allowed=True)["decision"], "deny", bad)

        # Chat approval hub persists clean ruleCommand (without pipe filter) on allow_project.
        out = []
        t = threading.Thread(target=lambda: out.append(
            service.request_shell_approval({
                "source": "chat", "folder": str(proj),
                "command": "npm test | tail -n 20", "ruleCommand": "npm test", "needsWrite": False,
            })
        ))
        t.start()
        self.addCleanup(t.join, 2)
        pending = []
        for _ in range(100):
            pending = service.list_pending_shell()
            if pending:
                break
            threading.Event().wait(0.01)
        service.decide_shell_approval({"request": pending[0]["request"], "decision": "allow_project"})
        t.join(2)
        self.assertEqual(policy.evaluate_shell_command("npm test | tail -n 20", proj)["decision"], "allow")
