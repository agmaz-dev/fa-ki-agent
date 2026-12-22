"""Team routing and explicit Antigravity setup, with no external requests."""

from contextlib import contextmanager
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import shutil
import tarfile
import tempfile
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
