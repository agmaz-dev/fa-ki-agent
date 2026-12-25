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
