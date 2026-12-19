"""Start the installed services from a fresh home and exercise public app APIs."""

from contextlib import contextmanager
import json
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import time

import httpx

HOME = Path.home()
AGENTS = HOME / "Library/LaunchAgents"
DATA = HOME / ".local/share/fa-ki-agent"
RESOURCES = Path(sys.argv[1])


@contextmanager
def service(label, port, path, status=200, token_path=None, token=None, environment=None):
    agent = plistlib.loads((AGENTS / f"{label}.plist").read_bytes())
    if token_path:
        token = token_path.read_text().strip()
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    child = subprocess.Popen(
        agent["ProgramArguments"],
        cwd=agent["WorkingDirectory"],
        env={**os.environ, **agent["EnvironmentVariables"], **(environment or {})},
    )
    try:
        base_url = f"http://127.0.0.1:{port}"
        with httpx.Client(base_url=base_url, timeout=300, headers=headers, trust_env=False) as client:
            start = time.monotonic()
            while time.monotonic() - start < 600:
                if child.poll() is not None:
                    raise RuntimeError(f"{label} exited with status {child.returncode}")
                try:
                    if client.get(path, timeout=2).status_code == status:
                        break
                except httpx.TransportError:
                    pass
                time.sleep(1)
            else:
                raise RuntimeError(f"{label} did not become ready")
            yield client
    finally:
        if child.poll() is None:
            child.terminate()
            try:
                child.wait(timeout=15)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


speech = RESOURCES / "fa-ki-agent-speech"
config = json.loads((DATA / "apple-speech/feri/service.json").read_text())
assert not (DATA / "apple-speech/models").exists()
with service("com.fa-ki-agent.speech.fe71", config["port"], "/healthz", token=config["token"],
             environment={"FA_KI_AGENT_COREML_RESOURCES": str(speech), "HF_HUB_DISABLE_IMPLICIT_TOKEN": "1"}) as client:
    voices = client.get("/v1/voices")
    voices.raise_for_status()
    assert {voice["id"] for voice in voices.json()["voices"]} == {"sohee", "eigene"}
    for voice in ("sohee", "eigene"):
        audio = client.post("/v1/audio/speech", json={
            "voice": voice, "input": "Hallo vom Installationstest.", "response_format": "mp3",
        })
        audio.raise_for_status()
        assert len(audio.content) > 4000, voice
    response = client.post("/v1/audio/transcriptions", files={
        "file": ("sample.wav", (speech / "voices/sohee.wav").read_bytes(), "audio/wav"),
    })
    response.raise_for_status()
    assert "schön" in response.json()["text"].casefold()
print("Qwen-Erstdownload, beide Stimmen und Parakeet-Diktat erfolgreich", flush=True)

token_path = DATA / "local-ai/token"
with service("de.agmaz.fakiagent.localai", 5095, "/health", token_path=token_path) as client:
    response = client.get("/v1/models")
    response.raise_for_status()
    (model,) = response.json()["data"]
    client.post("/api/settings", json={"contextLength": 2048}).raise_for_status()
    response = client.post("/v1/chat/completions", json={
        "model": model["id"], "messages": [{"role": "user", "content": "Say hello."}],
        "max_tokens": 64, "stream": False,
    })
    response.raise_for_status()
    assert response.json()["choices"]
    assert response.json()["usage"]["completion_tokens"] > 0
print("Lokales GGUF-Modell erzeugte eine Antwort über den gebündelten Dienst", flush=True)

token_path = DATA / "mac-tools/token"
with service("de.agmaz.fakiagent.mactools", 5094, "/mcp", status=401) as client:
    client.headers["Authorization"] = "Bearer " + token_path.read_text().strip()
    client.headers["Accept"] = "application/json, text/event-stream"
    protocol = "2025-11-25"
    response = client.post("/mcp", json={
        "jsonrpc": "2.0", "id": 1, "method": "initialize",
        "params": {"protocolVersion": protocol, "capabilities": {},
                   "clientInfo": {"name": "install-test", "version": "1"}},
    })
    response.raise_for_status()
    assert "serverInfo" in response.text
    client.headers["MCP-Protocol-Version"] = protocol
    if "mcp-session-id" in response.headers:
        client.headers["MCP-Session-Id"] = response.headers["mcp-session-id"]
    client.post("/mcp", json={"jsonrpc": "2.0", "method": "notifications/initialized"}).raise_for_status()
    fixture = HOME / "mac-tools-test.txt"
    fixture.write_text("FA-KI-Agent MCP Installation OK")
    response = client.post("/mcp", json={
        "jsonrpc": "2.0", "id": 2, "method": "tools/call",
        "params": {"name": "datei_lesen", "arguments": {"pfad": str(fixture)}},
    })
    response.raise_for_status()
    assert "FA-KI-Agent MCP Installation OK" in response.text
print("Mac-Werkzeuge lasen die Testdatei über MCP", flush=True)
