"""Launch the installed Electron app and run a real local chat in its renderer."""

import contextlib
import io
import json
from pathlib import Path
import re
import socket
import subprocess
import sys
import time
import zipfile

import httpx
from playwright.sync_api import sync_playwright

app, model_fixture = (Path(arg) for arg in sys.argv[1:])
home = Path.home()
model_root = home / "KI-Modelle"
agent_paths = [home / p for p in (".local/share/fa-ki-agent/agents", ".hermes", ".local/bin",
                                 ".gemini", ".opencode")]
executable = app / "Contents/MacOS/FA KI Agent"

with socket.socket() as reservation:
    reservation.bind(("127.0.0.1", 0))
    debug_port = reservation.getsockname()[1]

debug_url = f"http://127.0.0.1:{debug_port}"
child = subprocess.Popen(
    [executable, f"--remote-debugging-port={debug_port}", "--remote-debugging-address=127.0.0.1"],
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
        api = "http://127.0.0.1:14718/api/feri/local-ai"
        page.wait_for_function(
            "async url => { try { return (await fetch(url + '/models')).ok; } catch { return false; } }",
            arg=api, timeout=60000,
        )
        initial = page.evaluate("async url => (await fetch(url + '/models')).json()", api)
        assert not initial["models"] and not initial["downloads"], initial
        assert not model_root.exists(), "The app created the user's model directory at startup"
        assert not any(path.exists() for path in agent_paths), "Agent setup started automatically"
        print("Erststart ohne Chatmodell-Download oder Agenteninstallation.", flush=True)

        claude = home / ".local/bin/claude"
        claude.parent.mkdir(parents=True)
        claude.write_text("#!/bin/sh\nprintf 'Claude Code 9.8.7\\n'\n")
        claude.chmod(0o700)
        agents = page.evaluate("async url => (await fetch(url + '/agents?fresh=1')).json()", api)
        found = next(agent for agent in agents["agents"] if agent["id"] == "cc")
        assert Path(found["path"]).resolve() == claude.resolve() and found["version"] == "9.8.7", found
        print("Selbst installiertes Agentenprogramm wurde erkannt.", flush=True)

        model = model_root / "Modelle/CI-Qwen3" / model_fixture.name
        model.parent.mkdir(parents=True)
        model.symlink_to(model_fixture)
        chat_hash = page.evaluate("window.location.hash")
        page.evaluate("window.location.hash = '/settings/tools'")
        skill_zip = io.BytesIO()
        with zipfile.ZipFile(skill_zip, "w") as archive:
            archive.writestr(
                "skills/audit/SKILL.md",
                "---\nname: Prüfung Qualität\ndescription: Check the Mac build\n---\nRead the audit reference.",
            )
            archive.writestr("skills/audit/references/check.md", "FA_MAC_AUDIT_REFERENCE")
        page.get_by_role("button", name=re.compile(r"^(Skill hinzufügen|Add skill)$")).click()
        page.locator('input[type="file"][accept*="zip"]').set_input_files({
            "name": "mac-audit.zip", "mimeType": "application/zip", "buffer": skill_zip.getvalue(),
        })
        page.get_by_role("button", name=re.compile(r"^(Importieren|Import)$")).click()
        page.get_by_role("switch", name=re.compile(r"^Prüfung Qualität (aktiv|enabled)$")).wait_for(state="visible")
        saved_skills = page.evaluate("""
          async () => {
            const response = await fetch("http://127.0.0.1:14718/api/feri/skills");
            const { packages } = await response.json();
            const value = packages.find(p => p.skills.some(s => s.id === "pruefung-qualitaet"));
            if (!value?.enabled) return false;
            const remove = await fetch("http://127.0.0.1:14718/api/feri/skills", {
              method: "PATCH", headers: { "content-type": "application/json" },
              body: JSON.stringify({ id: value.id, enabled: null }),
            });
            return remove.ok;
          }
        """)
        assert saved_skills, "The ZIP skill was not saved and removed in the isolated test profile"
        print("Skill-ZIP mit deutschem Namen im installierten App-Fenster importiert.", flush=True)
        internet_label = re.compile(r"^(Internetzugang für lokale Modelle|Internet access for local models)$")
        page.get_by_role("switch", name=internet_label, checked=True).click()
        page.get_by_role("switch", name=internet_label, checked=False).wait_for(state="visible")
        page.evaluate("hash => { window.location.hash = hash; }", chat_hash)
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
            const setting = await fetch(api + "/api/feri/local-ai/settings/internet");
            if (!setting.ok || (await setting.json()).enabled !== false) throw new Error("Offline setting was not saved");
            const registration = await send("/api/feri/local-ai/register",
              { path: model, label: "QA Qwen", contextWindow: 8192 }, "application/json");
            const { id } = await registration.json();
            const chat = await send("/api/chat", {
              chatId: crypto.randomUUID(), modelConfigId: id, temporary: true,
              webSearchEnabled: true,
              messages: [{
                id: crypto.randomUUID(), role: "user", parts: [{ type: "text", text: "Reply with only the word Hello." }],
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
        assert any((event.get("messageMetadata") or {}).get("internetRestricted")
                   for event in result), json.dumps(result)[:1000]
        assert not any(event.get("toolName") in ("web_search", "fetch_url") for event in result), result
        print("Installierte Electron-App gestartet. Der Chat im App-Fenster erhielt eine lokale Antwort ohne Internet.",
              flush=True)

        page.get_by_role("button", name=re.compile(r"^(Agenten|Agents)$")).click()
        for slot in ("", " 2", " 3"):
            name = re.compile(rf"^(Lokales Modell|Local model){slot}$")
            page.get_by_role("combobox", name=name).wait_for(state="visible")
            group = page.get_by_role("radiogroup", name=name)
            group.get_by_role("radio", name=re.compile(r"^(Leiter|Lead)$")).wait_for(state="visible")
            group.get_by_role("radio", name=re.compile(r"^(Helfer|Helper)$")).wait_for(state="visible")
        page.get_by_role("radio", name=re.compile(r"^(Einzeln|Individually)$")).click()
        for slot in ("", " 2", " 3"):
            name = re.compile(rf"^(Lokales Modell|Local model){slot}$")
            page.get_by_role("combobox", name=name).wait_for(state="visible")
            page.get_by_role("radiogroup", name=name).get_by_role(
                "radio", name=re.compile(r"^(An|On)$"),
            ).click()
        print("Drei lokale Modellplätze in Team und Einzeln erreichbar.", flush=True)
finally:
    if child.poll() is None:
        child.terminate()
        with contextlib.suppress(subprocess.TimeoutExpired):
            child.wait(timeout=15)
        if child.poll() is None:
            child.kill()
            child.wait()
