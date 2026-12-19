"""Launch the installed Electron app and run a real local chat in its renderer."""

import contextlib
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import time

import httpx
from playwright.sync_api import sync_playwright

app, model = (Path(arg) for arg in sys.argv[1:])
executable = app / "Contents/MacOS/FA KI Agent"

with socket.socket() as reservation:
    reservation.bind(("127.0.0.1", 0))
    debug_port = reservation.getsockname()[1]

debug_url = f"http://127.0.0.1:{debug_port}"
child = subprocess.Popen(
    [executable, f"--remote-debugging-port={debug_port}", "--remote-debugging-address=127.0.0.1"],
    env={**os.environ, "FA_KI_AGENT_SKIP_AGENT_SETUP": "1"},
)
try:
    with httpx.Client(timeout=2, trust_env=False) as http:
        for _ in range(90):
            if child.poll() is not None:
                raise RuntimeError(f"Electron exited with status {child.returncode}")
            try:
                if http.get(debug_url + "/json/version").is_success:
                    break
            except httpx.TransportError:
                pass
            time.sleep(1)
        else:
            raise RuntimeError("Electron did not start")

    with sync_playwright() as playwright:
        browser = playwright.chromium.connect_over_cdp(debug_url, timeout=60000)
        context = browser.contexts[0]
        page = context.pages[0] if context.pages else context.wait_for_event("page", timeout=90000)
        page.wait_for_function(
            "() => Boolean(window.faKiAgentDesktop?.localMode && document.body?.innerText.trim())",
            timeout=90000,
        )
        result = page.evaluate("""
          async (model) => {
            const api = "http://127.0.0.1:14718";
            async function send(path, data, accept) {
              const res = await fetch(api + path, {
                method: "POST",
                headers: { "content-type": "application/json", accept },
                body: JSON.stringify(data),
                signal: AbortSignal.timeout(240000),
              });
              if (!res.ok) throw new Error(path + ": " + res.status + " " + await res.text());
              return res;
            }
            await send("/api/feri/local-ai/settings", { contextLength: 8192 }, "application/json");
            const registration = await send("/api/feri/local-ai/register",
              { path: model, label: "QA Qwen", contextWindow: 8192 }, "application/json");
            const { id } = await registration.json();
            const chat = await send("/api/chat", {
              chatId: crypto.randomUUID(), modelConfigId: id, temporary: true,
              reasoningLevel: "off", webSearchEnabled: false,
              messages: [{
                id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: "Say hello." }],
              }],
            }, "text/event-stream");
            const transcript = await chat.text();
            return transcript.split("\\n").filter((line) => line.startsWith("data: {"))
              .map((line) => JSON.parse(line.slice(6)));
          }
        """, str(model))
        assert not any(event.get("type") == "error" for event in result), json.dumps(result)[:1000]
        assert any(event.get("type") == "text-delta" and event.get("delta", "").strip()
                   for event in result), json.dumps(result)[:1000]
        print("Installierte Electron-App gestartet. Der Chat im App-Fenster erhielt eine lokale Antwort.",
              flush=True)
finally:
    if child.poll() is None:
        child.terminate()
        with contextlib.suppress(subprocess.TimeoutExpired):
            child.wait(timeout=15)
        if child.poll() is None:
            child.kill()
            child.wait()
