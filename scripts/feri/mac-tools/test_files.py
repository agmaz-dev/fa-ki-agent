"""File tools used by the bundled Mac service."""

import importlib.util
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch


class MacFilesTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        token = self.directory / "fixture-token"
        token.write_text("test-only-token")
        spec = importlib.util.spec_from_file_location("mac_tools", Path(__file__).with_name("server.py"))
        self.tools = importlib.util.module_from_spec(spec)
        with patch.dict(os.environ, MAC_TOOLS_TOKEN_FILE=str(token)):
            spec.loader.exec_module(self.tools)

    def test_file_read_passes_through_text_and_describes_missing_files(self):
        file = self.directory / "index.html"
        file.write_text("<h1>Test</h1>")
        self.assertEqual(self.tools.datei_lesen(str(file)), "<h1>Test</h1>")
        self.assertIn("Datei nicht gefunden", self.tools.datei_lesen(str(self.directory / "missing")))
        self.assertIn("ist ein Ordner", self.tools.datei_lesen(str(self.directory)))

    def test_file_read_supports_line_ranges_and_caps_large_outputs(self):
        file = self.directory / "lines.txt"
        file.write_text("\n".join(f"Zeile {i}" for i in range(1, 11)))
        self.assertEqual(
            self.tools.datei_lesen(str(file), zeile_von=2, zeile_bis=4),
            "Zeilen 2-4 von 10:\nZeile 2\nZeile 3\nZeile 4",
        )
        self.assertIn("nur 10 Zeilen", self.tools.datei_lesen(str(file), zeile_von=20))

        huge = self.directory / "huge.txt"
        huge.write_text("x" * (self.tools.MAX_OUTPUT + 5000))
        result = self.tools.datei_lesen(str(huge))
        self.assertLessEqual(self.tools.MAX_OUTPUT, 24_000)
        self.assertIn("weitere Zeichen gekürzt", result)
        self.assertLessEqual(len(result), self.tools.MAX_OUTPUT)
        self.assertEqual(self.tools._cut(result), result)

    def test_hidden_project_files_are_opt_in(self):
        (self.directory / ".gitignore").write_text("dist/")
        (self.directory / "main.js").touch()
        self.assertIn("main.js", self.tools.ordner_auflisten(str(self.directory)))
        self.assertNotIn(".gitignore", self.tools.ordner_auflisten(str(self.directory)))
        self.assertIn(".gitignore", self.tools.ordner_auflisten(str(self.directory), versteckte_dateien=True))
        self.assertIn("Fehler beim Auflisten", self.tools.ordner_auflisten(str(self.directory / "missing")))

    def test_project_shell_rules_and_safe_replace_in_normal_chat(self):
        self.assertIsNotNone(self.tools.SHELL_POLICY)
        (self.directory / "AGENTS.md").write_text("Prefer focused diffs.\n")
        self.tools.SHELL_POLICY.save_project_shell_rule(self.directory, "deny", "npm run deploy")
        self.tools.SHELL_POLICY.save_project_shell_rule(self.directory, "allow", "npm run typecheck")

        # Hard-deny and project deny protect befehl_ausfuehren in normal Chat too.
        self.assertIn("Gesperrt", self.tools.befehl_ausfuehren("rm -rf /", str(self.directory)))
        self.assertIn("Gesperrt", self.tools.befehl_ausfuehren("sudo ls", str(self.directory)))
        self.assertIn("Gesperrt", self.tools.befehl_ausfuehren("git push --force", str(self.directory)))
        self.assertIn("Gesperrt", self.tools.befehl_ausfuehren("npm run deploy", str(self.directory)))

        # projekt_regeln surfaces rules and AGENTS.md to normal Chat models.
        reg = self.tools.projekt_regeln(str(self.directory))
        self.assertIn("npm run typecheck", reg)
        self.assertIn("Prefer focused diffs.", reg)

        # projekt_befehl blocks chaining/push, auto-runs allowed rules, and asks for non-allowlisted commands.
        self.assertIn("Gesperrt", self.tools.projekt_befehl("git status && echo bad", str(self.directory)))
        self.assertIn("Gesperrt", self.tools.projekt_befehl("git push", str(self.directory)))
        with patch.object(self.tools.SHELL_POLICY, "resolve_safe_argv", return_value=["/usr/bin/true"]), \
                patch.object(self.tools.SHELL_POLICY, "run_sandboxed_command",
                             return_value={"exit": 0, "reason": None, "output": "typecheck ok"}) as run_cmd:
            res = self.tools.projekt_befehl("npm run typecheck", str(self.directory))
            self.assertIn("Exit-Code 0", res)
            self.assertIn("typecheck ok", res)
            run_cmd.assert_called_once()

        with patch.object(self.tools, "_request_chat_shell_approval", return_value="deny") as ask:
            denied = self.tools.projekt_befehl("npm test", str(self.directory))
            self.assertIn("nicht freigegeben", denied)
            ask.assert_called_once()

        # stelle_ersetzen works safely in normal Chat too.
        target = self.directory / "sample.ts"
        target.write_text("const a = 1;\nconst b = 2;\n")
        preview = self.tools.stelle_ersetzen(str(target), "const a = 1;", "const a = 42;", vorschau=True)
        self.assertIn("+const a = 42;", preview)
        self.assertIn("const a = 1;", target.read_text())
        saved = self.tools.stelle_ersetzen(str(target), "const a = 1;", "const a = 42;")
        self.assertIn("Gespeichert", saved)
        self.assertIn("const a = 42;", target.read_text())

    def test_code_intelligence_in_normal_chat(self):
        import json

        self.assertIsNotNone(self.tools.CODE_INTEL)
        (self.directory / "helper.py").write_text(
            'def compute_sum(a: int, b: int) -> int:\n'
            '    """Return sum of two integers."""\n'
            '    return a + b\n'
        )
        (self.directory / "main.py").write_text(
            'from helper import compute_sum\n'
            'val = compute_sum(2, 3)\n'
        )
        with patch.object(self.tools.CODE_INTEL, "_find_external_lsp", return_value=None):
            status = json.loads(self.tools.code_intelligenz("status", str(self.directory)))
            self.assertEqual(status["engines"]["python"], "python-ast")

            defs = json.loads(self.tools.code_intelligenz("definition", str(self.directory), "main.py", "compute_sum"))
            self.assertEqual(defs["definitions"][0]["file"], "helper.py")

            refs = json.loads(self.tools.code_intelligenz("referenzen", str(self.directory), "main.py", "compute_sum"))
            self.assertIn("main.py", {r["file"] for r in refs["references"]})

            info = json.loads(self.tools.code_intelligenz("info", str(self.directory), "main.py", "compute_sum"))
            self.assertIn("def compute_sum", info["signature"])

            diag = json.loads(self.tools.code_intelligenz("diagnose", str(self.directory), "main.py"))
            self.assertEqual(diag["diagnostics"], [])

            outside = self.tools.code_intelligenz("definition", str(self.directory), "../outside.py", "x")
            self.assertIn("außerhalb", outside)

    def test_large_repo_file_glob_and_flexible_piped_shell_in_normal_chat(self):
        # 1. dateien_suchen handles nested globs, pagination, and skips hidden/node_modules/symlinks/keys.
        (self.directory / "apps/web").mkdir(parents=True)
        (self.directory / "node_modules/pkg").mkdir(parents=True)
        (self.directory / ".git").mkdir()
        for i in range(15):
            (self.directory / f"apps/web/view_{i:02d}.tsx").write_text("export const x = 1;\n")
        (self.directory / "node_modules/pkg/ignored.tsx").write_text("x\n")
        (self.directory / ".git/ignored.tsx").write_text("x\n")
        (self.directory / "secret.pem").write_text("SECRET\n")
        (self.directory / "link.tsx").symlink_to(self.directory / "apps/web/view_00.tsx")

        page1 = self.tools.dateien_suchen(str(self.directory), muster="apps/**/*.tsx", ab=0, anzahl=10)
        self.assertIn("1-10 von 15", page1)
        self.assertIn("apps/web/view_00.tsx", page1)
        self.assertNotIn("node_modules", page1)
        self.assertNotIn("link.tsx", page1)
        self.assertIn("ab=10", page1)

        page2 = self.tools.dateien_suchen(str(self.directory), muster="*.tsx", ab=10, anzahl=10)
        self.assertIn("11-15 von 15", page2)
        self.assertIn("apps/web/view_14.tsx", page2)

        # 2. Safe read-only pipe runs via run_sandboxed_pipeline; online npm ci requests approval and enables network.
        with patch.object(self.tools.SHELL_POLICY, "resolve_safe_argv", side_effect=lambda argv, _r: [f"/usr/bin/{argv[0]}", *argv[1:]]), \
                patch.object(self.tools.SHELL_POLICY, "run_sandboxed_pipeline",
                             return_value={"exit": 0, "reason": None, "output": "commit 1\ncommit 2"}) as run_pipe:
            piped = self.tools.projekt_befehl("git log --oneline | head -n 2", str(self.directory))
            self.assertIn("Exit-Code 0", piped)
            self.assertIn("commit 1", piped)
            run_pipe.assert_called_once()

        with patch.object(self.tools, "_request_chat_shell_approval", return_value="allow_once") as ask, \
                patch.object(self.tools.SHELL_POLICY, "resolve_safe_argv", return_value=["/usr/bin/true"]), \
                patch.object(self.tools.SHELL_POLICY, "run_sandboxed_command",
                             return_value={"exit": 0, "reason": None, "output": "added 10 packages"}) as run_cmd:
            installed = self.tools.projekt_befehl("npm ci", str(self.directory))
            self.assertIn("Exit-Code 0", installed)
            ask.assert_called_once()
            self.assertTrue(run_cmd.call_args.kwargs["allow_network"])
            self.assertTrue(run_cmd.call_args.kwargs["allow_project_write"])

    def test_browser_idle_close_releases_resources(self):
        import asyncio
        events = []

        class FakePage:
            async def close(self):
                events.append("page.close")

        class FakeBrowser:
            async def close(self):
                events.append("browser.close")

        class FakePlaywright:
            async def stop(self):
                events.append("pw.stop")

        async def run():
            orig_idle = self.tools.BROWSER_IDLE_SECONDS
            self.tools.BROWSER_IDLE_SECONDS = 0.05
            try:
                self.tools._browser["page"] = FakePage()
                self.tools._browser["browser"] = FakeBrowser()
                self.tools._browser["pw"] = FakePlaywright()
                self.tools._touch_browser()
                await asyncio.sleep(0.12)
                self.assertEqual(events, ["page.close", "browser.close", "pw.stop"])
                self.assertIsNone(self.tools._browser["browser"])
                self.assertIsNone(self.tools._browser["pw"])
                self.assertIsNone(self.tools._browser["page"])
            finally:
                self.tools.BROWSER_IDLE_SECONDS = orig_idle

        asyncio.run(run())
