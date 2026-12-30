"""Unit tests for the zero-dependency native macOS Skydive helper."""

import importlib.util
from pathlib import Path
import unittest


def _load_module():
    spec = importlib.util.spec_from_file_location(
        "skydive_native", Path(__file__).with_name("skydive_native.py")
    )
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


class SkydiveNativeTest(unittest.TestCase):
    def setUp(self):
        self.sd = _load_module()

    def test_format_window_scan(self):
        text = self.sd.format_window_scan({
            "app_name": "Rechner",
            "window_title": "Rechner",
            "screen_width": 1800,
            "screen_height": 1169,
            "elements": [
                {"id": 1, "role": "AXButton", "label": "7", "value": "", "x": 0.27, "y": 0.65},
                {"id": 2, "role": "AXStaticText", "label": "12", "value": "", "x": 0.36, "y": 0.56},
            ],
        })
        self.assertIn("Aktive App: Rechner", text)
        self.assertIn('[1] Button "7"', text)
        self.assertIn('[2] StaticText "12"', text)

    def test_validation_rejects_bad_coords_keys_hotkeys_and_apps(self):
        with self.assertRaises(ValueError):
            self.sd._check_norm(1.2, "x")
        with self.assertRaises(ValueError):
            self.sd._check_norm(-0.1, "y")
        with self.assertRaises(ValueError):
            self.sd.press_key("cmd+q")
        with self.assertRaises(ValueError):
            self.sd.press_hotkey("cmd+q")
        with self.assertRaises(ValueError):
            self.sd.scroll("left", 3)
        with self.assertRaises(ValueError):
            self.sd.open_app("Safari; rm -rf /")
        with self.assertRaises(ValueError):
            self.sd.type_text("")

    def test_actions_fail_clearly_without_accessibility_permission(self):
        orig = self.sd.is_accessibility_trusted
        self.sd.is_accessibility_trusted = lambda: False
        try:
            for fn, args in (
                (self.sd.click_norm, (0.5, 0.5)),
                (self.sd.type_text, ("hi",)),
                (self.sd.press_key, ("enter",)),
                (self.sd.press_hotkey, ("cmd+t",)),
                (self.sd.scroll, ("down", 2)),
            ):
                with self.assertRaisesRegex(RuntimeError, "Gerätesteuerung und Datenzugriff"):
                    fn(*args)
        finally:
            self.sd.is_accessibility_trusted = orig

    def test_ease_in_out_bounds(self):
        self.assertEqual(self.sd._ease_in_out(-0.5), 0.0)
        self.assertEqual(self.sd._ease_in_out(0.0), 0.0)
        self.assertAlmostEqual(self.sd._ease_in_out(0.5), 0.5, places=6)
        self.assertEqual(self.sd._ease_in_out(1.0), 1.0)
        self.assertEqual(self.sd._ease_in_out(1.5), 1.0)

    def test_parse_lsappinfo_output(self):
        chrome = (
            '"Google Chrome" ASN:0x0-0x1613612:\n'
            '    bundleID="com.google.Chrome"\n'
            "    pid = 35585 !cgsConnection\n"
        )
        self.assertEqual(
            self.sd._parse_lsappinfo_output(chrome),
            ("Google Chrome", "com.google.Chrome", 35585),
        )

        faki = (
            '"FA KI Agent" ASN:0x0-0x1b9ab99: (in front)\n'
            '    bundleID="de.agmaz.fakiagent"\n'
            "    pid = 72024 !cgsConnection\n"
        )
        self.assertEqual(
            self.sd._parse_lsappinfo_output(faki),
            ("FA KI Agent", "de.agmaz.fakiagent", 72024),
        )

        self.assertEqual(
            self.sd._parse_lsappinfo_output("kaputte ausgabe"),
            ("Unbekannt", "", 0),
        )
        self.assertEqual(self.sd._parse_lsappinfo_output(""), ("Unbekannt", "", 0))

    def test_frontmost_app_uses_lsappinfo_dynamically(self):
        orig = self.sd._frontmost_app_lsappinfo
        samples = iter([
            ("Systemeinstellungen", "com.apple.systempreferences", 61491),
            ("Google Chrome", "com.google.Chrome", 35585),
        ])
        self.sd._frontmost_app_lsappinfo = lambda: next(samples)
        try:
            self.assertEqual(
                self.sd.frontmost_app(),
                ("Systemeinstellungen", "com.apple.systempreferences", 61491),
            )
            self.assertEqual(
                self.sd.frontmost_app(),
                ("Google Chrome", "com.google.Chrome", 35585),
            )
        finally:
            self.sd._frontmost_app_lsappinfo = orig
