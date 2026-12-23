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

    def test_hidden_project_files_are_opt_in(self):
        (self.directory / ".gitignore").write_text("dist/")
        (self.directory / "main.js").touch()
        self.assertIn("main.js", self.tools.ordner_auflisten(str(self.directory)))
        self.assertNotIn(".gitignore", self.tools.ordner_auflisten(str(self.directory)))
        self.assertIn(".gitignore", self.tools.ordner_auflisten(str(self.directory), versteckte_dateien=True))
        self.assertIn("Fehler beim Auflisten", self.tools.ordner_auflisten(str(self.directory / "missing")))
