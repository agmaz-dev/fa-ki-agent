#!/bin/bash
# Check the signed, mounted release as a user with no previous FA KI Agent setup.
set -euo pipefail

work=$(mktemp -d)
mount="$work/mount"
mkdir "$mount"
cleanup() {
  hdiutil detach "$mount" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
hdiutil attach -nobrowse -readonly -mountpoint "$mount" "${1:?DMG path required}"

export HOME="$work/New Mac & User"
mkdir -p "$HOME/Applications"
app="$HOME/Applications/FA KI Agent.app"
ditto "$mount/FA KI Agent.app" "$app"
hdiutil detach "$mount"
resources="$app/Contents/Resources"
services="$resources/fa-ki-agent-services"
python="$services/python/bin/python3.12"
export PYTHONDONTWRITEBYTECODE=1
codesign --verify --deep --strict "$app"
test ! -e "$resources/chat-vorlage.db"
test ! -e "$services/install-agents.sh"

# Run twice to verify that an upgrade or relaunch keeps the generated tokens.
"$services/install.sh" "$services"
export PLAYWRIGHT_BROWSERS_PATH="$services/browser"
"$python" - "$resources" <<'PYTHON'
import json
from pathlib import Path
import plistlib
import subprocess
import sys

from playwright.sync_api import sync_playwright

resources = Path(sys.argv[1])
payload = resources / "fa-ki-agent-services"
home = Path.home()
data = home / ".local/share/fa-ki-agent"
config = data / "apple-speech/feri/service.json"
secrets = [data / "local-ai/token", data / "mac-tools/token", config]
before = [p.read_bytes() for p in secrets]
assert all(p.stat().st_mode & 0o077 == 0 for p in secrets)
subprocess.run([payload / "install.sh", payload], check=True)
assert [p.read_bytes() for p in secrets] == before
assert json.loads(config.read_text())["cache_directory"] == str(data / "apple-speech")

for name in ("de.agmaz.fakiagent.localai", "de.agmaz.fakiagent.mactools",
             "com.fa-ki-agent.speech.fe71"):
    agent = plistlib.loads((home / "Library/LaunchAgents" / f"{name}.plist").read_bytes())
    executable, script, *_ = agent["ProgramArguments"]
    assert Path(executable) == Path(sys.executable)
    assert Path(script).is_file()
    assert agent["WorkingDirectory"] == str(home)

with sync_playwright() as playwright:
    browser = playwright.chromium.launch()
    try:
        page = browser.new_page()
        page.goto("data:text/html,<title>FA KI Agent</title>")
        assert page.title() == "FA KI Agent"
    finally:
        browser.close()
PYTHON
"$python" -c 'import av, imageio_ffmpeg; from mlx_audio.tts.utils import load_model; print("Sprachabhängigkeiten verfügbar")'
"$resources/fa-ki-agent-llama/llama-server" --version

gguf="$work/Qwen3-0.6B-Q4_0.gguf"
curl -fsSL --retry 3 -o "$gguf" \
  "https://huggingface.co/ggml-org/Qwen3-0.6B-GGUF/resolve/a41486f/Qwen3-0.6B-Q4_0.gguf"
echo "da2572f16c06133561ce56accaa822216f2391ef4d37fba427801cd6736417d4  $gguf" | shasum -a 256 -c -
test_model_dir="$HOME/KI-Modelle/Modelle/CI-Qwen3"
mkdir -p "$test_model_dir"
ln -s "$gguf" "$test_model_dir/$(basename "$gguf")"
"$python" -m unittest discover -s "$(dirname "$0")/mac-tools"
"$python" "$(dirname "$0")/check-mac-services.py" "$resources"
unlink "$test_model_dir/$(basename "$gguf")"
rmdir "$test_model_dir" "$HOME/KI-Modelle/Modelle" "$HOME/KI-Modelle"

"$python" "$(dirname "$0")/check-mac-app.py" "$app" "$gguf"
