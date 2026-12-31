"""FA KI Agent – Mac-Werkzeuge als MCP-Server (Streamable HTTP).

Läuft nur auf 127.0.0.1 und nur mit Bearer-Token. Die App erreicht ihn
über http://127.0.0.1:5094/mcp. Gestartet und beendet
wird er von der Desktop-App (launchd-Job de.agmaz.fakiagent.mactools).
"""

from __future__ import annotations

import asyncio
import base64
import hmac
import http.client
import importlib.util
import json
import os
import re
import subprocess
import time
from pathlib import Path
from typing import Literal

import uvicorn
from mcp.server.mcpserver import Image, MCPServer
from mcp.server.transport_security import TransportSecuritySettings
from playwright.async_api import async_playwright
from pydantic import BaseModel
from starlette.responses import JSONResponse

PORT = int(os.environ.get("MAC_TOOLS_PORT", "5094"))
TOKEN = Path(os.environ["MAC_TOOLS_TOKEN_FILE"]).read_text().strip()
HOME = Path.home()
MAX_OUTPUT = 24_000
LOCAL_AI_PORT = int(os.environ.get("LOCAL_AI_PORT", "5095"))
LOCAL_AI_TOKEN_FILE = Path(os.environ.get("LOCAL_AI_TOKEN_FILE", str(HOME / ".local/share/fa-ki-agent/local-ai/token")))


def _load_shell_policy():
    here = Path(__file__).resolve().parent
    for candidate in (here / "shell_policy.py", here.parent / "shell_policy.py"):
        if candidate.is_file():
            spec = importlib.util.spec_from_file_location("fa_shell_policy", candidate)
            if spec and spec.loader:
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                return mod
    return None


SHELL_POLICY = _load_shell_policy()


def _load_code_intel():
    here = Path(__file__).resolve().parent
    for candidate in (here / "code_intel.py", here.parent / "code_intel.py"):
        if candidate.is_file():
            spec = importlib.util.spec_from_file_location("fa_code_intel", candidate)
            if spec and spec.loader:
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                return mod
    return None


CODE_INTEL = _load_code_intel()


def _load_skydive():
    here = Path(__file__).resolve().parent
    for candidate in (here / "skydive_native.py", here.parent / "skydive_native.py"):
        if candidate.is_file():
            spec = importlib.util.spec_from_file_location("fa_skydive_native", candidate)
            if spec and spec.loader:
                mod = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(mod)
                return mod
    return None


SKYDIVE = _load_skydive()

mcp = MCPServer(
    name="mac",
    title="Mac-Werkzeuge",
    instructions=(
        "Werkzeuge für den Mac des Nutzers (macOS). Befehle laufen als der Nutzer. "
        "Nutze für große Repositories dateien_suchen (Glob/Dateinamen ohne 120-Dateien-Grenze) und "
        "für Projektbefehle (git status/diff/log, Tests, Typecheck, Build, sichere Ausgabefilter wie | head) bevorzugt projekt_befehl "
        "(Sandbox + Projektregeln in .fa-ki-agent.json + Freigabe) und projekt_regeln. "
        "Nutze code_intelligenz (status, diagnose, definition, referenzen, info) für warme LSP-Typprüfung (inkl. node_modules), "
        "Gehe-zu-Definition und Referenzen in TypeScript, JavaScript, Python, Swift, Go und Rust. "
        "Für gezielte Code-Änderungen nutze stelle_ersetzen statt ganze Dateien neu zu schreiben. "
        "Für Mac-Steuerung bündele zusammengehörige Schritte bevorzugt in einem Aufruf mit skydive_batch (oder nutze skydive_click mit ziel_text). "
        "Für lokale KI-Videoproduktion (Einzelclip, Mehr-Szenen-Film oder Endlos-Serie mit LTX-2.5 / Phosphene) nutze video_auftrag, video_status und video_steuerung. "
        "Vor Löschen, Überschreiben oder Installieren den Nutzer fragen. "
        "Große Dateien nicht komplett, sondern mit zeile_von/zeile_bis oder gezielter Suche lesen. "
        "E-Mails: mail_konten, mails_suchen, mail_lesen; Antworten nur als mail_entwurf, nie selbst senden."
    ),
)


def _path(pfad: str) -> Path:
    return Path(os.path.expanduser(pfad or "~")).resolve()


def _cut(text: str) -> str:
    if len(text) <= MAX_OUTPUT:
        return text
    notice = "\n… ({omitted} weitere Zeichen gekürzt – für große Dateien gezielt zeile_von/zeile_bis oder Suche nutzen)"
    keep = max(0, MAX_OUTPUT - len(notice) - 12)
    omitted = len(text) - keep
    return text[:keep] + notice.format(omitted=omitted)


def _local_ai_call(method: str, path: str, payload: dict | None = None, timeout: int = 20) -> tuple[int, dict]:
    """Calls local-ai on 127.0.0.1:LOCAL_AI_PORT authenticated with LOCAL_AI_TOKEN_FILE."""
    try:
        tok = LOCAL_AI_TOKEN_FILE.read_text(encoding="utf-8").strip()
    except OSError:
        return 503, {"error": "Lokaler KI-Token fehlt (Dienst nicht gestartet)."}
    if not tok:
        return 503, {"error": "Lokaler KI-Token ist leer."}
    raw = json.dumps(payload or {}, ensure_ascii=False).encode("utf-8") if method == "POST" else None
    conn = http.client.HTTPConnection("127.0.0.1", LOCAL_AI_PORT, timeout=timeout)
    try:
        headers = {"Authorization": f"Bearer {tok}"}
        if raw is not None:
            headers["Content-Type"] = "application/json"
        conn.request(method, path, raw, headers)
        resp = conn.getresponse()
        data = json.loads(resp.read() or b"{}")
        return resp.status, data if isinstance(data, dict) else {"data": data}
    except OSError as exc:
        return 503, {"error": f"Lokaler KI-Dienst nicht erreichbar: {exc}"}
    except ValueError:
        return 502, {"error": "Ungültige Antwort vom lokalen KI-Dienst."}
    finally:
        conn.close()


def _request_chat_shell_approval(folder: Path, command: str, needs_write: bool, rule_command: str = "") -> str:
    """Ask the running desktop UI via local-ai's approval hub for an explicit decision."""
    status_code, body = _local_ai_call(
        "POST",
        "/api/shell/request",
        {
            "source": "chat",
            "folder": str(folder),
            "command": command,
            "ruleCommand": rule_command or command,
            "needsWrite": bool(needs_write),
        },
        timeout=190,
    )
    if status_code == 503:
        return "unavailable"
    if status_code == 200:
        return str(body.get("decision") or "deny")
    return "deny"


@mcp.tool()
def projekt_regeln(ordner: str = "~") -> str:
    """Zeigt die Shell-Regeln (.fa-ki-agent.json) und Projektanweisungen (AGENTS.md) eines Projektordners."""
    root = _path(ordner)
    if not root.is_dir():
        return f"Fehler: Ordner nicht gefunden: {ordner}"
    if SHELL_POLICY is None:
        return "Projektregeln nicht verfügbar."
    rules = SHELL_POLICY.load_project_rules(root)
    instructions = SHELL_POLICY.load_project_instructions(root)
    return _cut(json.dumps({
        "folder": str(root),
        "rulesFile": rules.get("path"),
        "shell": rules.get("shell"),
        "maxSteps": rules.get("maxSteps"),
        "instructions": instructions or None,
    }, ensure_ascii=False, indent=2))


@mcp.tool()
def code_intelligenz(aktion: str = "status", ordner: str = "~", pfad: str = "", symbol: str = "",
                     zeile: int = 0, spalte: int = 0) -> str:
    """LSP-Code-Intelligenz (status, diagnose, definition, referenzen, info) für TypeScript/JS (inkl. node_modules), Python, Swift, Go und Rust."""
    root = _path(ordner)
    if not root.is_dir():
        return f"Fehler: Ordner nicht gefunden: {ordner}"
    if CODE_INTEL is None:
        return "Fehler: Code-Intelligenz-Modul ist nicht verfügbar."
    rel_file = ""
    if pfad.strip():
        raw = Path(os.path.expanduser(pfad.strip()))
        candidate = raw.resolve() if raw.is_absolute() else (root / raw).resolve()
        try:
            rel_file = str(candidate.relative_to(root))
        except ValueError:
            return f"Fehler: Datei liegt außerhalb des Projektordners: {pfad}"
        if any(part == ".git" for part in Path(rel_file).parts):
            return "Fehler: Git-Metadaten sind geschützt."
    result = CODE_INTEL.query_code_intelligence(
        root,
        aktion,
        rel_file=rel_file,
        symbol=symbol,
        line=int(zeile or 0),
        col=int(spalte or 0),
    )
    return _cut(json.dumps(result, ensure_ascii=False, indent=2))


SKIP_SEARCH_DIRS = {".git", "node_modules", ".next", "__pycache__", ".venv", "venv", "dist", "build", "coverage", ".turbo"}


@mcp.tool()
def dateien_suchen(ordner: str = "~", muster: str = "*", pfad: str = "", ab: int = 0, anzahl: int = 100) -> str:
    """Sucht Dateien in einem Projektordner per Glob- oder Dateinamenmuster (z. B. '*.tsx', 'apps/**/*.ts') mit Seitennavigation."""
    import fnmatch
    from pathlib import PurePosixPath
    import time as _time

    root = _path(ordner)
    if not root.is_dir():
        return f"Fehler: Ordner nicht gefunden: {ordner}"
    target = root
    if pfad.strip():
        cand = (root / pfad.strip()).resolve()
        try:
            rel_t = cand.relative_to(root)
        except ValueError:
            return f"Fehler: Unterordner liegt außerhalb des Projekts: {pfad}"
        if not cand.is_dir() or any(p.startswith(".") or p in SKIP_SEARCH_DIRS for p in rel_t.parts):
            return f"Fehler: Sichtbaren Projektordner wählen: {pfad}"
        target = cand

    pat = (muster or "*").strip() or "*"
    offset = max(0, int(ab or 0))
    limit = max(1, min(200, int(anzahl or 100)))
    matches: list[str] = []
    scanned = 0
    deadline = _time.monotonic() + 4.0
    stopped = False

    def match_rel(rel_posix: str, name: str) -> bool:
        if pat == "*":
            return True
        if "/" not in pat:
            return fnmatch.fnmatchcase(name, pat) or fnmatch.fnmatchcase(rel_posix, pat)
        if "**" in pat:
            try:
                if PurePosixPath(rel_posix).match(pat):
                    return True
            except ValueError:
                pass
            if fnmatch.fnmatchcase(rel_posix, pat.replace("**/", "")):
                return True
        return fnmatch.fnmatchcase(rel_posix, pat)

    for directory, dirs, files in os.walk(target):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in SKIP_SEARCH_DIRS)
        if _time.monotonic() > deadline or scanned >= 15_000:
            stopped = True
            break
        for fname in sorted(files):
            if _time.monotonic() > deadline or scanned >= 15_000:
                stopped = True
                break
            if fname.startswith(".") or fname.lower().endswith((".key", ".pem", ".p12")):
                continue
            p = Path(directory) / fname
            if p.is_symlink() or not p.is_file():
                continue
            scanned += 1
            rel = str(p.relative_to(root)).replace("\\", "/")
            if match_rel(rel, fname):
                matches.append(rel)

    if not matches:
        return f"Keine passenden Dateien gefunden (Muster: {pat}, {scanned} Dateien geprüft)."
    total = len(matches)
    page = matches[offset:offset + limit]
    if not page:
        return f"Keine weiteren Dateien ab Position {offset} (insgesamt {total} Treffer)."
    lines = [f"Gefundene Dateien ({offset + 1}-{offset + len(page)} von {total}, Muster: {pat}):", *page]
    if offset + len(page) < total:
        lines.append(f"Weitere Treffer vorhanden – mit ab={offset + len(page)} weiterblättern oder pfad/muster eingrenzen.")
    if stopped:
        lines.append(f"Hinweis: Scan bei {scanned} Dateien begrenzt.")
    return _cut("\n".join(lines))


@mcp.tool()
def projekt_befehl(befehl: str, ordner: str = "~", zeitlimit_sekunden: int = 90) -> str:
    """Führt einen sicheren Projektbefehl (z. B. git status/diff, git log | head -n 20, npm test, make, pytest, tsc) in der Sandbox mit Projektregeln aus."""
    root = _path(ordner)
    if not root.is_dir():
        return f"Fehler: Ordner nicht gefunden: {ordner}"
    if SHELL_POLICY is None:
        return "Fehler: Shell-Regelmodul nicht verfügbar."
    internet_file = HOME / ".local/share/fa-ki-agent/local-ai/internet-access"
    try:
        internet_allowed = internet_file.read_text(encoding="utf-8").strip() == "on"
    except FileNotFoundError:
        internet_allowed = True
    except OSError:
        internet_allowed = False
    rules = SHELL_POLICY.load_project_rules(root)
    verdict = SHELL_POLICY.evaluate_shell_command(befehl, root, rules, internet_allowed=internet_allowed)
    decision = verdict["decision"]
    if decision == "deny":
        return f"Gesperrt: {verdict['reason']}"
    normalized_cmd = " ".join(verdict["argv"])
    display_cmd = verdict.get("displayCommand") or normalized_cmd
    if decision == "ask":
        approval = _request_chat_shell_approval(root, display_cmd, verdict["needsWrite"], normalized_cmd)
        if approval == "unavailable":
            return (
                "Freigabe erforderlich, aber der lokale Freigabe-Dienst ist nicht erreichbar. "
                "Füge den Befehl bei Bedarf in .fa-ki-agent.json unter shell.allow hinzu."
            )
        if approval not in ("allow_once", "allow_project"):
            return "Befehl vom Nutzer nicht freigegeben."
    try:
        resolved = SHELL_POLICY.resolve_safe_argv(verdict["argv"], root)
        pipe_argv = verdict.get("pipeArgv")
        resolved_pipe = SHELL_POLICY.resolve_safe_argv(pipe_argv, root) if pipe_argv else None
        allow_net = bool(verdict.get("needsNetwork")) and internet_allowed
        timeout = max(1, min(int(zeitlimit_sekunden), 180))
        if resolved_pipe is not None:
            outcome = SHELL_POLICY.run_sandboxed_pipeline(
                resolved,
                resolved_pipe,
                root,
                allow_project_write=bool(verdict["needsWrite"]),
                allow_network=allow_net,
                timeout=timeout,
            )
        else:
            outcome = SHELL_POLICY.run_sandboxed_command(
                resolved,
                root,
                allow_project_write=bool(verdict["needsWrite"]),
                allow_network=allow_net,
                timeout=timeout,
            )
    except (ValueError, OSError, RuntimeError) as exc:
        return f"Fehler beim Ausführen: {exc}"
    header = f"Exit-Code {outcome['exit']}" + (f" ({outcome['reason']})" if outcome.get("reason") else "")
    return _cut(f"{header}\n{outcome['output']}")


@mcp.tool()
def stelle_ersetzen(pfad: str, alt: str, neu: str, vorschau: bool = False) -> str:
    """Ersetzt eine eindeutige Textstelle in einer Textdatei (mit vorschau=True nur Diff anzeigen)."""
    import difflib

    p = _path(pfad)
    if not p.is_file():
        return f"Fehler: Datei nicht gefunden: {pfad}"
    if any(part.lower() == ".git" for part in p.parts):
        return "Fehler: Git-Metadaten sind geschützt."
    text = p.read_text(encoding="utf-8", errors="replace")
    if not alt:
        return "Fehler: Suchtext 'alt' fehlt."
    if text.find(alt) < 0 or text.find(alt) != text.rfind(alt):
        return "Fehler: Textstelle fehlt oder ist mehrdeutig. Mehr Kontext angeben."
    updated = text.replace(alt, neu, 1)
    if vorschau:
        diff = "\n".join(difflib.unified_diff(alt.splitlines(), neu.splitlines(), str(p.name), str(p.name), lineterm=""))
        return _cut(f"Vorschau:\n{diff}")
    p.write_text(updated, encoding="utf-8")
    return f"Gespeichert: {p} ({len(updated)} Zeichen)"


_GUI_SHELL_RE = re.compile(
    r"(?is)\bosascript\b|system\s+events|\bcliclick\b|\bCGEvent\w*|\bCGWarp\w*|"
    r"\bCoreGraphics\b|\bQuartz\b|\bopen\s+-a\b|/tmp/mou?se"
)

_GUI_SHELL_HINWEIS = (
    "Abgelehnt: Für Maus, Tastatur und Fenster-/App-Steuerung sind ausschließlich die Skydive-Werkzeuge erlaubt – "
    "kein osascript, kein System Events, kein eigenes Maus-Skript und kein 'open -a' über die Shell. "
    "Richtig so: Bündele Schritte in EINEM schnellen Aufruf mit skydive_batch(["
    "{'action': 'open_app', 'name': 'Google Chrome'}, "
    "{'action': 'hotkey', 'combo': 'cmd+l'}, "
    "{'action': 'type', 'text': 'https://m.mobile.de'}, "
    "{'action': 'key', 'key': 'enter'}]) "
    "oder nutze skydive_click(ziel_text='Suchen') / skydive_scan(). "
    "Nutze diese Werkzeuge direkt – sie bewegen den echten Mauszeiger sichtbar und flüssig."
)


def _gui_umgehung_hinweis(befehl: str) -> str:
    """Lenkt Maus-/Tastatur-/Fenstersteuerung von der Shell auf die Skydive-Werkzeuge um."""
    return _GUI_SHELL_HINWEIS if _GUI_SHELL_RE.search(befehl or "") else ""


@mcp.tool()
def befehl_ausfuehren(befehl: str, ordner: str = "~", zeitlimit_sekunden: int = 120) -> str:
    """Führt einen Shell-Befehl (zsh) auf dem Mac aus (beachtet Sicherheits- und Projekt-Sperrregeln). NICHT für Maus-, Tastatur- oder App-/Fenstersteuerung verwenden – dafür ausschließlich die skydive_*-Werkzeuge nutzen (kein osascript/System Events/'open -a')."""
    hinweis = _gui_umgehung_hinweis(befehl)
    if hinweis:
        return hinweis
    root = _path(ordner)
    if SHELL_POLICY is not None:
        hard = SHELL_POLICY.evaluate_hard_deny(befehl)
        if hard:
            return f"Gesperrt durch Sicherheitsregel: {hard}"
        if root.is_dir():
            rules = SHELL_POLICY.load_project_rules(root)
            deny_list = (rules.get("shell") or {}).get("deny") or []
            norm = " ".join(befehl.strip().split())
            matched = SHELL_POLICY._matches_rule(norm, norm.split(), deny_list)
            if matched:
                return f"Gesperrt durch Projektregel (.fa-ki-agent.json deny: '{matched}')."
    try:
        r = subprocess.run(
            ["/bin/zsh", "-lc", befehl],
            cwd=root,
            capture_output=True,
            text=True,
            timeout=max(1, min(zeitlimit_sekunden, 600)),
        )
    except subprocess.TimeoutExpired:
        return f"Abgebrochen: Zeitlimit von {zeitlimit_sekunden} s überschritten."
    return _cut(f"Exit-Code {r.returncode}\n{r.stdout}{r.stderr}")


@mcp.tool()
def datei_lesen(pfad: str, zeile_von: int = 0, zeile_bis: int = 0) -> str:
    """Liest eine Textdatei auf dem Mac (optional nur den 1-basierten Zeilenbereich zeile_von..zeile_bis)."""
    try:
        text = _path(pfad).read_text(errors="replace")
    except FileNotFoundError:
        return f"Fehler: Datei nicht gefunden: {pfad}"
    except IsADirectoryError:
        return f"Fehler: Der Pfad ist ein Ordner: {pfad}"
    except OSError as error:
        return f"Fehler beim Lesen von {pfad}: {error.strerror or error}"
    if zeile_von > 0 or zeile_bis > 0:
        lines = text.splitlines()
        total = len(lines)
        start = max(1, int(zeile_von))
        end = min(total, int(zeile_bis)) if zeile_bis > 0 else total
        if start > total:
            return f"Datei hat nur {total} Zeilen (angefragt ab Zeile {start})."
        if end < start:
            end = start
        return _cut(f"Zeilen {start}-{end} von {total}:\n" + "\n".join(lines[start - 1:end]))
    return _cut(text)


@mcp.tool()
def datei_schreiben(pfad: str, inhalt: str) -> str:
    """Schreibt (oder überschreibt) eine Textdatei auf dem Mac."""
    p = _path(pfad)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(inhalt)
    return f"Gespeichert: {p} ({len(inhalt)} Zeichen)"


@mcp.tool()
def ordner_auflisten(pfad: str = "~", versteckte_dateien: bool = False) -> str:
    """Listet einen Ordner auf. Mit versteckte_dateien auch Einträge wie .gitignore."""
    p = _path(pfad)
    try:
        entries = sorted(p.iterdir(), key=lambda entry: entry.name.casefold())
    except OSError as error:
        return f"Fehler beim Auflisten von {pfad}: {error.strerror or error}"
    rows = [f"{'📁' if entry.is_dir() else '📄'} {entry.name}" for entry in entries
            if versteckte_dateien or not entry.name.startswith(".")]
    return _cut(f"{p}\n" + "\n".join(rows))


@mcp.tool()
def app_oeffnen(name: str) -> str:
    """Öffnet ein Programm auf dem Mac, z. B. „Safari“ oder „Notizen“."""
    r = subprocess.run(["/usr/bin/open", "-a", name], capture_output=True, text=True)
    return "Geöffnet." if r.returncode == 0 else f"Fehler: {r.stderr.strip()}"


@mcp.tool()
def applescript(skript: str) -> str:
    """Führt AppleScript aus, um Programme auf dem Mac zu steuern. Nicht für Mausbewegung, Klicks, Tippen oder Tastenkürzel verwenden – dafür ausschließlich die skydive_*-Werkzeuge nutzen."""
    r = subprocess.run(["/usr/bin/osascript", "-e", skript], capture_output=True, text=True, timeout=120)
    return _cut(r.stdout if r.returncode == 0 else f"Fehler: {r.stderr}")


# --- E-Mail über die Mail-App ---------------------------------------------

MAIL_JXA = r"""
function run(argv) {
  const req = JSON.parse(argv[0]);
  const Mail = Application('Mail');
  const inboxName = /^(inbox|posteingang|eingang)$/i;
  const accounts = Mail.accounts().filter(a => {
    try { return a.enabled(); } catch (e) { return true; }
  });
  const pick = req.konto ? accounts.filter(a => {
    const k = req.konto.toLowerCase();
    return a.name().toLowerCase().includes(k) ||
      a.emailAddresses().some(x => x.toLowerCase().includes(k));
  }) : accounts;
  function boxes(acc) {
    const all = acc.mailboxes();
    if (!req.postfach) return all.filter(b => inboxName.test(b.name()));
    const want = req.postfach.toLowerCase();
    return all.filter(b => b.name().toLowerCase().includes(want));
  }
  if (req.aktion === 'konten') {
    return JSON.stringify(accounts.map(a => ({
      name: a.name(), adressen: a.emailAddresses(),
      postfaecher: a.mailboxes().map(b => b.name()),
    })));
  }
  if (req.aktion === 'suchen') {
    const since = new Date(Date.now() - req.tage * 86400000);
    const conds = [{dateReceived: {'>': since}}];
    if (req.nur_ungelesen) conds.push({readStatus: false});
    if (req.suchbegriff) conds.push({_or: [
      {subject: {_contains: req.suchbegriff}}, {sender: {_contains: req.suchbegriff}},
    ]});
    const out = [];
    for (const acc of pick) {
      for (const box of boxes(acc)) {
        const found = box.messages.whose(conds.length > 1 ? {_and: conds} : conds[0]);
        const ids = found.id(), subj = found.subject(), from = found.sender(),
              when = found.dateReceived(), read = found.readStatus();
        for (let i = 0; i < ids.length; i++) {
          out.push({id: [acc.name(), box.name(), ids[i]].join('|'), konto: acc.name(),
                    postfach: box.name(), von: from[i], betreff: subj[i],
                    datum: when[i].toISOString(), gelesen: read[i]});
        }
      }
    }
    out.sort((a, b) => b.datum.localeCompare(a.datum));
    return JSON.stringify(out.slice(0, req.anzahl));
  }
  if (req.aktion === 'lesen') {
    const [accName, boxName, rawId] = req.id.split('|');
    const acc = accounts.find(a => a.name() === accName);
    if (!acc) throw new Error('Konto nicht gefunden: ' + accName);
    const box = acc.mailboxes().find(b => b.name() === boxName);
    if (!box) throw new Error('Postfach nicht gefunden: ' + boxName);
    const m = box.messages.whose({id: Number(rawId)})();
    if (!m.length) throw new Error('Mail nicht gefunden.');
    const msg = m[0];
    return JSON.stringify({
      von: msg.sender(), an: msg.toRecipients().map(r => r.address()),
      kopie: msg.ccRecipients().map(r => r.address()), betreff: msg.subject(),
      datum: msg.dateReceived().toISOString(), text: msg.content(),
      anhaenge: msg.mailAttachments().map(a => a.name()),
    });
  }
  if (req.aktion === 'entwurf') {
    const msg = Mail.OutgoingMessage({subject: req.betreff, content: req.text, visible: true});
    Mail.outgoingMessages.push(msg);
    for (const addr of req.an) msg.toRecipients.push(Mail.Recipient({address: addr}));
    if (req.konto) {
      const acc = pick[0];
      if (!acc) throw new Error('Konto nicht gefunden: ' + req.konto);
      msg.sender = acc.emailAddresses()[0];
    }
    Mail.activate();
    return JSON.stringify({ok: true});
  }
  throw new Error('Unbekannte Aktion');
}
"""


def _mail(request: dict, timeout: int = 90):
    """Spricht die Mail-App per JavaScript for Automation an (Daten als Argument, kein Einbau in Code)."""
    try:
        r = subprocess.run(["/usr/bin/osascript", "-l", "JavaScript", "-e", MAIL_JXA, json.dumps(request)],
                           capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        raise RuntimeError("Die Mail-App hat nicht rechtzeitig geantwortet. Weniger Tage oder ein Konto wählen.")
    if r.returncode != 0:
        err = r.stderr.strip()
        if "-1743" in err or "nicht berechtigt" in err.lower() or "not authorized" in err.lower():
            raise RuntimeError("Kein Zugriff auf Mail. Bitte unter Systemeinstellungen → Datenschutz & Sicherheit "
                               "→ Automation FA KI Agent den Zugriff auf Mail erlauben.")
        raise RuntimeError(f"Mail-App: {err[-500:]}")
    return json.loads(r.stdout or "null")


@mcp.tool()
def mail_konten() -> str:
    """Listet die in der Mail-App eingerichteten E-Mail-Konten mit Adressen und Postfächern."""
    return _cut(json.dumps(_mail({"aktion": "konten"}), ensure_ascii=False, indent=1))


@mcp.tool()
def mails_suchen(suchbegriff: str = "", konto: str = "", postfach: str = "", nur_ungelesen: bool = False,
                 tage: int = 14, anzahl: int = 20) -> str:
    """Sucht Mails (Betreff oder Absender) in der Mail-App, neueste zuerst.

    konto: Name oder Adresse (leer = alle Konten). postfach: leer = Posteingang, sonst z. B. "Gesendet".
    Gibt je Mail eine id zurück, die mail_lesen versteht."""
    found = _mail({"aktion": "suchen", "suchbegriff": suchbegriff.strip(), "konto": konto.strip(),
                   "postfach": postfach.strip(), "nur_ungelesen": bool(nur_ungelesen),
                   "tage": max(1, min(int(tage), 365)), "anzahl": max(1, min(int(anzahl), 100))}, timeout=120)
    return _cut(json.dumps(found, ensure_ascii=False, indent=1)) if found else "Keine passenden Mails gefunden."


@mcp.tool()
def mail_lesen(id: str) -> str:
    """Liest eine Mail vollständig (Absender, Empfänger, Text, Anhänge). id stammt aus mails_suchen."""
    if id.count("|") != 2:
        return "Ungültige id. Bitte zuerst mails_suchen verwenden."
    return _cut(json.dumps(_mail({"aktion": "lesen", "id": id}), ensure_ascii=False, indent=1))


@mcp.tool()
def mail_entwurf(an: list[str], betreff: str, text: str, konto: str = "") -> str:
    """Öffnet in der Mail-App einen fertigen Entwurf. Gesendet wird NICHT – der Nutzer prüft und sendet selbst.

    konto: Absenderkonto (Name oder Adresse), leer = Standardkonto."""
    adressen = [a.strip() for a in an if a and "@" in a]
    if not adressen:
        return "Mindestens eine gültige Empfängeradresse angeben."
    _mail({"aktion": "entwurf", "an": adressen, "betreff": betreff, "text": text, "konto": konto.strip()})
    return "Entwurf ist in der Mail-App geöffnet. Bitte prüfen und selbst senden."


# --- Browser -------------------------------------------------------------

PAGES = HOME / "FA-KI-Agent-Seiten"
BROWSER_IDLE_SECONDS = int(os.environ.get("MAC_TOOLS_BROWSER_IDLE_SECONDS", "300"))
_browser = {"pw": None, "browser": None, "page": None, "last_used": 0.0, "idle_task": None}


async def _close_browser() -> None:
    task = _browser.get("idle_task")
    _browser["idle_task"] = None
    if task is not None and task is not asyncio.current_task() and not task.done():
        task.cancel()
    page, browser, pw = _browser["page"], _browser["browser"], _browser["pw"]
    _browser["page"] = _browser["browser"] = _browser["pw"] = None
    for obj, method in ((page, "close"), (browser, "close"), (pw, "stop")):
        if obj is not None:
            try:
                await getattr(obj, method)()
            except Exception:
                pass


async def _watch_browser_idle() -> None:
    try:
        while _browser["browser"] is not None or _browser["pw"] is not None:
            remaining = BROWSER_IDLE_SECONDS - (time.monotonic() - _browser["last_used"])
            if remaining <= 0:
                await _close_browser()
                return
            await asyncio.sleep(min(remaining, 30.0))
    except asyncio.CancelledError:
        return


def _touch_browser() -> None:
    _browser["last_used"] = time.monotonic()
    if BROWSER_IDLE_SECONDS <= 0:
        return
    task = _browser.get("idle_task")
    if task is None or task.done():
        _browser["idle_task"] = asyncio.create_task(_watch_browser_idle())


async def _page():
    _touch_browser()
    if _browser["page"] is None or _browser["page"].is_closed():
        if _browser["browser"] is None:
            _browser["pw"] = await async_playwright().start()
            _browser["browser"] = await _browser["pw"].chromium.launch()
        _browser["page"] = await _browser["browser"].new_page(
            viewport={"width": 1280, "height": 800}, locale="de-DE"
        )
    _touch_browser()
    return _browser["page"]


def _show(url: str) -> None:
    """Shows a page to the user: in the app's side panel, else in their browser."""
    tools = Path(os.environ["MAC_TOOLS_TOKEN_FILE"]).parent
    marker = tools / "browser-panel"
    try:
        os.kill(int(marker.read_text()), 0)
    except (OSError, ValueError):
        subprocess.run(["/usr/bin/open", url], capture_output=True)
        return
    draft = tools / "browser-open.tmp"
    draft.write_text(url)
    draft.replace(tools / "browser-open")


def _url(adresse: str) -> str:
    if adresse.startswith(("http://", "https://", "file://")):
        return adresse
    p = _path(adresse)
    if p.exists():
        return p.as_uri()
    return "https://" + adresse


async def _shot(page) -> list:
    png = await page.screenshot(type="jpeg", quality=70)
    text = (await page.inner_text("body"))[:3000] if await page.query_selector("body") else ""
    return [Image(data=png, format="jpeg"), f"Titel: {await page.title()}\nAdresse: {page.url}\n\nSichtbarer Text:\n{text}"]


@mcp.tool()
async def seite_oeffnen(adresse: str) -> list:
    """Öffnet einen Link oder eine lokale HTML-Datei rechts im Fenster (sonst im Browser des Nutzers) und zeigt ein Bildschirmfoto davon."""
    url = _url(adresse)
    _show(url)
    page = await _page()
    await page.goto(url, wait_until="load", timeout=30000)
    return await _shot(page)


@mcp.tool()
async def seite_ansehen(adresse: str = "") -> list:
    """Macht ein Bildschirmfoto einer Webseite (ohne Adresse: die aktuell geladene Seite) und liefert den sichtbaren Text."""
    page = await _page()
    if adresse:
        await page.goto(_url(adresse), wait_until="load", timeout=30000)
    return await _shot(page)


@mcp.tool()
async def html_zeigen(html: str, name: str = "seite") -> list:
    """Speichert selbst erstelltes HTML als Datei, zeigt es rechts im Fenster und zeigt ein Bildschirmfoto. Ideal, um gebaute Webseiten vorzuführen."""
    PAGES.mkdir(exist_ok=True)
    safe = "".join(c for c in name if c.isalnum() or c in "-_") or "seite"
    p = PAGES / f"{safe}.html"
    p.write_text(html)
    return await seite_oeffnen(str(p))


@mcp.tool()
async def seite_klicken(ziel: str) -> list:
    """Klickt auf der aktuellen Seite auf ein Element: sichtbarer Text (z. B. „Anmelden“) oder CSS-Selektor."""
    page = await _page()
    loc = page.get_by_text(ziel, exact=False).first
    if await loc.count() == 0:
        loc = page.locator(ziel).first
    await loc.click(timeout=10000)
    await page.wait_for_load_state("load")
    _show(page.url)
    return await _shot(page)


@mcp.tool()
async def seite_ausfuellen(feld: str, wert: str) -> list:
    """Füllt auf der aktuellen Seite ein Eingabefeld aus. feld = Beschriftung, Platzhalter oder CSS-Selektor."""
    page = await _page()
    for loc in (page.get_by_label(feld), page.get_by_placeholder(feld), page.locator(feld)):
        try:
            if await loc.count():
                await loc.first.fill(wert, timeout=10000)
                return await _shot(page)
        except Exception:
            continue
    return ["Feld nicht gefunden: " + feld]


# --------------------------------------------------------------------------- Skydive (native macOS UI control)

# Merkt sich den letzten Fenster-Scan (PID/App), damit skydive_click(element_id=...)
# nicht versehentlich in einem inzwischen gewechselten Vordergrund-Fenster klickt.
_LAST_SCAN = {}


def _remember_scan(snap: dict) -> None:
    _LAST_SCAN.clear()
    _LAST_SCAN.update({
        "pid": snap.get("pid"),
        "app_name": snap.get("app_name") or "Unbekannt",
        "window_title": snap.get("window_title") or "",
    })


@mcp.tool()
def skydive_status() -> str:
    """Prüft die macOS-Berechtigungen (Gerätesteuerung, Bildschirmaufnahme), Bildschirmgröße und aktive App für Skydive."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    return json.dumps(SKYDIVE.status(), ensure_ascii=False, indent=2)


@mcp.tool()
def skydive_scan() -> str:
    """Liest das aktuell aktive macOS-Fenster via Bedienungshilfen aus und liefert die wichtigsten Buttons, Felder und Texte mit [ID] und normalisierten Koordinaten (0.00–1.00). Für Maus/Tastatur immer Skydive nutzen (kein osascript/Shell)."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    snap = SKYDIVE.scan_active_window()
    _remember_scan(snap)
    return SKYDIVE.format_window_scan(snap)


@mcp.tool()
def skydive_move(x: float, y: float) -> str:
    """Bewegt den echten Mauszeiger sichtbar und flüssig (sanfte Gleitbewegung) zu den normalisierten Koordinaten x, y (0.00–0.999). Nur dieses Werkzeug für Mausbewegung nutzen – kein osascript/Shell/eigenes Skript."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        px, py = SKYDIVE.smooth_move_norm(x, y)
        return f"Mauszeiger bewegt zu ({px}, {py}) [x={x:.3f}, y={y:.3f}]."
    except Exception as exc:
        return f"Fehler bei skydive_move: {exc}"


@mcp.tool()
def skydive_click(
    x: float = -1.0,
    y: float = -1.0,
    element_id: int = 0,
    ziel_text: str = "",
    doppelklick: bool = False,
    rechtsklick: bool = False,
) -> str:
    """Bewegt den Mauszeiger sichtbar zum Ziel und klickt. Unterstützt ziel_text (1-Schritt-Klick per Beschriftung ohne vorherigen Scan!), element_id aus skydive_scan oder normalisierte Koordinaten x, y (0.00–0.999)."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        label = ""
        if ziel_text and ziel_text.strip() and (not element_id or element_id <= 0):
            snap = SKYDIVE.scan_active_window()
            _remember_scan(snap)
            el = SKYDIVE.find_element_by_text(snap, ziel_text.strip())
            if el is None:
                return (
                    f"Kein UI-Element mit Text {ziel_text.strip()!r} im aktiven Fenster "
                    f"({snap.get('app_name') or 'Unbekannt'}) gefunden. Bitte skydive_scan aufrufen."
                )
            x, y = float(el["x"]), float(el["y"])
            label = f' [{el["id"]}] {str(el["role"]).removeprefix("AX")} "{el.get("label") or "?"}"'
        elif element_id and element_id > 0:
            snap = SKYDIVE.scan_active_window()
            if _LAST_SCAN and _LAST_SCAN.get("pid") != snap.get("pid"):
                return (
                    "Abgebrochen – es wurde nichts geklickt: Die aktive App hat sich seit dem letzten skydive_scan geändert "
                    f"(vorher: {_LAST_SCAN.get('app_name')} / {_LAST_SCAN.get('window_title') or 'ohne Titel'}, "
                    f"jetzt: {snap.get('app_name') or 'Unbekannt'} / {snap.get('window_title') or 'ohne Titel'}). "
                    "Bitte die Ziel-App mit skydive_open_app in den Vordergrund holen, erneut skydive_scan aufrufen und dann klicken."
                )
            el = next((item for item in (snap.get("elements") or []) if item["id"] == element_id), None)
            if el is None:
                return f"UI-Element #{element_id} im aktuellen Fenster nicht gefunden. Bitte skydive_scan erneut aufrufen."
            x, y = float(el["x"]), float(el["y"])
            label = f' [{el["id"]}] {str(el["role"]).removeprefix("AX")} "{el.get("label") or "?"}"'
        px, py = SKYDIVE.click_norm(x, y, double_click=doppelklick, right_click=rechtsklick)
        art = "Doppelklick" if doppelklick else ("Rechtsklick" if rechtsklick else "Klick")
        return f"{art}{label} bei ({px}, {py}) ausgeführt."
    except Exception as exc:
        return f"Fehler bei skydive_click: {exc}"


@mcp.tool()
def skydive_batch(aktionen: list[dict]) -> str:
    """Führt mehrere Skydive-Aktionen in EINEM einzigen schnellen Aufruf nacheinander aus (ohne mehrere Runden) und liefert danach direkt den neuen Fenster-Scan.

    Jede Aktion ist ein Objekt mit 'action' ('open_app', 'move', 'click', 'click_text', 'type', 'key', 'hotkey', 'scroll', 'wait'), z. B.:
    [{'action': 'open_app', 'name': 'Google Chrome'}, {'action': 'hotkey', 'combo': 'cmd+l'}, {'action': 'type', 'text': 'https://mobile.de'}, {'action': 'key', 'key': 'enter'}]"""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        res = SKYDIVE.execute_batch(aktionen)
        snap = res.get("scan") or {}
        if snap:
            _remember_scan(snap)
        lines = ["Ausgeführte Schritte:"] + [f"  {step}" for step in (res.get("completed") or ["(keine)"])]
        if res.get("error"):
            lines.append(f"Fehler: {res['error']}")
        if snap:
            lines.append("")
            lines.append(SKYDIVE.format_window_scan(snap))
        return "\n".join(lines)
    except Exception as exc:
        return f"Fehler bei skydive_batch: {exc}"


@mcp.tool()
def skydive_type(text: str) -> str:
    """Tippt Unicode-Text (inkl. deutscher Umlaute) direkt über die virtuelle macOS-Tastatur in das fokussierte Feld. Nur dieses Werkzeug zum Tippen nutzen – kein osascript/Shell."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        SKYDIVE.type_text(text)
        return f"Text eingegeben ({len(text)} Zeichen)."
    except Exception as exc:
        return f"Fehler bei skydive_type: {exc}"


@mcp.tool()
def skydive_key(taste: str) -> str:
    """Drückt eine erlaubte Einzeltaste (enter, tab, escape, space, backspace, delete, up, down, left, right). Nur dieses Werkzeug für Tasten nutzen – kein osascript/Shell."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        SKYDIVE.press_key(taste)
        return f"Taste gedrückt: {taste}"
    except Exception as exc:
        return f"Fehler bei skydive_key: {exc}"


@mcp.tool()
def skydive_hotkey(kombination: str) -> str:
    """Führt eine erlaubte Tastenkombination aus: cmd+l (Adressleiste), cmd+t (neuer Tab), cmd+tab (App wechseln), cmd+w (Tab schließen), cmd+a (alles markieren), cmd+c (kopieren), cmd+v (einfügen), cmd+z (rückgängig), cmd+space (Spotlight). Nur dieses Werkzeug für Tastenkürzel nutzen – kein osascript/Shell."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        SKYDIVE.press_hotkey(kombination)
        return f"Tastenkombination ausgeführt: {kombination}"
    except Exception as exc:
        return f"Fehler bei skydive_hotkey: {exc}"


@mcp.tool()
def skydive_scroll(richtung: str = "down", schritte: int = 3) -> str:
    """Scrollt vertikal nach 'up' oder 'down' (1–10 Schritte). Nur dieses Werkzeug zum Scrollen nutzen – kein osascript/Shell."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        SKYDIVE.scroll(richtung, schritte)
        return f"Gescrollt: {richtung} ({schritte})"
    except Exception as exc:
        return f"Fehler bei skydive_scroll: {exc}"


@mcp.tool()
def skydive_open_app(programm: str) -> str:
    """Öffnet ein macOS-Programm nach Name (z. B. Safari, Google Chrome, Rechner), holt es in den Vordergrund und liefert direkt den Fenster-Scan. Damit Apps öffnen statt 'open -a' in der Shell oder osascript."""
    if SKYDIVE is None:
        return "Skydive-Modul fehlt in dieser Installation."
    try:
        app_name, _, _ = SKYDIVE.open_app(programm)
        snap = SKYDIVE.scan_active_window()
        _remember_scan(snap)
        return f"Programm geöffnet: {programm} (im Vordergrund: {app_name}).\n{SKYDIVE.format_window_scan(snap)}"
    except Exception as exc:
        return f"Fehler bei skydive_open_app: {exc}"


class ComputerAction(BaseModel):
    type: Literal["open_app", "move", "click", "double_click", "right_click", "click_element", "type", "key", "hotkey", "scroll", "wait"]
    name: str | None = None
    x: float | None = None
    y: float | None = None
    text: str | None = None
    key: str | None = None
    label: str | None = None
    role: str | None = None
    lines: int | None = None
    milliseconds: int | None = None


_computer_lock = asyncio.Lock()
_computer_process: asyncio.subprocess.Process | None = None


def _computer_use_binary() -> Path | None:
    here = Path(__file__).resolve().parent
    for candidate in (
        here / "FaKiComputerUse",
        here / "bin" / "FaKiComputerUse",
        here.parent / "FaKiComputerUse",
    ):
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate
    return None


@mcp.tool()
async def computer_use(actions: list[dict], bundle_id: str | None = None,
                       view: str = "text") -> list:
    """Steuert den sichtbaren Mac. Für den ersten Zustand actions=[].

    Standardmäßig werden nur beschriftete UI-Elemente als Text gelesen.
    click_element verwendet label und optional role aus diesem Ergebnis.
    Nur wenn Text nicht reicht, view=image oder both für ein Bildschirmbild
    anfordern. Danach bundle_id angeben und zusammengehörige Aktionen bündeln.
    Koordinaten beziehen sich auf das Bild und liegen zwischen 0 und 1.
    open_app verwendet name, type verwendet text, key/hotkey verwenden key
    (z. B. cmd+l), scroll verwendet lines (negativ für unten).
    Nach jeder Ausführung wird der gewählte Zustand geliefert. Bei einem Fehler
    completed beachten und den Zustand prüfen, bevor Aktionen wiederholt werden.
    """
    global _computer_process
    if len(actions) > 12:
        return ["Fehler: Höchstens 12 Aktionen pro Aufruf."]
    if view not in ("text", "image", "both"):
        return ["Fehler: view muss 'text', 'image' oder 'both' sein."]
    binary = _computer_use_binary()
    if binary is None:
        return ["Computer Use ist nicht installiert. Bitte die aktuelle Mac-App installieren."]
    try:
        validated = [
            (action if isinstance(action, ComputerAction) else ComputerAction.model_validate(action)).model_dump(exclude_none=True)
            for action in actions
        ]
    except Exception as exc:
        return [f"Fehler in Aktionsliste: {exc}"]
    request = {
        "actions": validated,
        "bundle_id": bundle_id,
        "view": view,
    }
    async with _computer_lock:
        try:
            if _computer_process is None or _computer_process.returncode is not None:
                _computer_process = await asyncio.create_subprocess_exec(
                    str(binary), stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
                    stderr=asyncio.subprocess.DEVNULL, limit=8 * 1024 * 1024,
                )
            process = _computer_process
            assert process.stdin and process.stdout
            process.stdin.write((json.dumps(request) + "\n").encode())
            await process.stdin.drain()
            line = await asyncio.wait_for(process.stdout.readline(), timeout=60)
            if not line:
                raise RuntimeError("Computer Use wurde beendet. Ausführung kann teilweise erfolgt sein.")
            result = json.loads(line)
        except (OSError, ValueError, RuntimeError, TimeoutError, asyncio.CancelledError) as exc:
            if _computer_process is not None:
                if _computer_process.returncode is None:
                    _computer_process.kill()
                await _computer_process.wait()
                _computer_process = None
            if isinstance(exc, asyncio.CancelledError):
                raise
            return [f"Fehler: {exc} Zustand vor einem neuen Versuch prüfen."]
    info = {key: value for key, value in result.items() if key != "image"}
    if result.get("image"):
        return [Image(data=base64.b64decode(result["image"]), format="jpeg"), json.dumps(info, ensure_ascii=False)]
    return [json.dumps(info, ensure_ascii=False)]


# --------------------------------------------------------------------------- Video-Studio & KI-Regisseur (LTX-2.5 / Phosphene)

@mcp.tool()
def video_auftrag(
    beschreibung: str,
    referenz_bilder: list[str] = [],
    szenen: int = 1,
    dauer_sekunden: int = 5,
    aufloesung: str = "704x480",
    endlos: bool = False,
    waechter_modell: str = "",
) -> str:
    """Reiht einen lokalen KI-Videoauftrag (Einzelvideo, Mehr-Szenen-Film oder Endlos-Serie mit LTX-2.5 / Phosphene) sofort in die Hintergrund-Produktion ein, ohne den Chat zu blockieren.

    Der lokale KI-Regisseur & Wächter schreibt die Kamera-/Ton-Prompts vorab (0 s Pause zwischen Szenen), hält Figuren über referenz_bilder + Endbild-Verkettung konsistent und fügt Mehr-Szenen-Filme automatisch per FFmpeg zu einer fertigen MP4-Datei mit Ton zusammen."""
    clean = (beschreibung or "").strip()
    if not clean:
        return "Fehler: Bitte eine Videobeschreibung angeben."
    refs = [str(_path(p)) for p in (referenz_bilder or []) if str(p).strip()]
    status_code, body = _local_ai_call(
        "POST",
        "/api/video/enqueue",
        {
            "prompt": clean,
            "referenceImages": refs,
            "scenes": max(1, min(24, int(szenen or 1))),
            "durationSeconds": max(2, min(10, int(dauer_sekunden or 5))),
            "resolution": (aufloesung or "704x480").strip(),
            "continuous": bool(endlos),
            "watcherModel": (waechter_modell or "").strip(),
        },
    )
    if status_code != 200:
        return f"Fehler beim Einreihen des Videoauftrags ({status_code}): {body.get('error') or body}"
    job = body.get("job") or body
    mode_text = "Endlos-Serie" if job.get("continuous") else f"{job.get('targetScenes', szenen)} Szene(n)"
    return (
        f"Videoauftrag eingereiht (ID: {job.get('id')}, Modus: {mode_text}, Auflösung: {job.get('resolution')}). "
        f"Der KI-Regisseur produziert im Hintergrund weiter – Fortschritt jederzeit im Reiter „Videos“ oder per video_status() abrufbar."
    )


@mcp.tool()
def video_status() -> str:
    """Zeigt den aktuellen Produktionsstatus des lokalen Video-Studios (laufender Render, Vorab-Prompt des Wächters, Warteschlange und fertige zusammengefügte MP4-Filme)."""
    status_code, body = _local_ai_call("GET", "/api/video/state")
    if status_code != 200:
        return f"Fehler beim Abrufen des Videostatus ({status_code}): {body.get('error') or body}"
    jobs = body.get("jobs") or []
    engine = body.get("engine") or {}
    lines = [
        f"Video-Engine bereit: {'Ja' if engine.get('ready') else 'Nein – 1-Klick-Einrichtung im Reiter Videos verfügbar'} "
        f"(Ausgabeordner: {body.get('outputDir') or '~/Movies/FA-KI-Agent-Videos'})"
    ]
    if not jobs:
        lines.append("Keine Videoaufträge vorhanden.")
        return "\n".join(lines)
    for job in jobs[:10]:
        st = job.get("status")
        done_scenes = sum(1 for s in (job.get("scenes") or []) if s.get("status") == "done")
        target = "∞" if job.get("continuous") else str(job.get("targetScenes") or 1)
        lookahead = " · Vorab-Prompt bereit (0 s Pause)" if job.get("lookaheadPromptReady") else ""
        final_mp4 = f" → {job['finalVideoPath']}" if job.get("finalVideoPath") else ""
        err = f" (Hinweis: {job['error']})" if job.get("error") else ""
        lines.append(f"- [{job.get('id')}] {job.get('title') or job.get('prompt', '')[:50]}: {st} ({done_scenes}/{target} Szenen){lookahead}{final_mp4}{err}")
    return _cut("\n".join(lines))


@mcp.tool()
def video_steuerung(aktion: str, job_id: str = "") -> str:
    """Steuert die laufende Videoproduktion: 'weiter' (hängt eine weitere Szene an) oder 'serie_stoppen' (beendet die Endlos-Serie sauber NACH dem aktuell rendernden Clip – ein laufender Clip wird niemals mitten im Render abgebrochen!)."""
    status_code, body = _local_ai_call(
        "POST",
        "/api/video/control",
        {"action": (aktion or "").strip(), "jobId": (job_id or "").strip()},
    )
    if status_code != 200:
        return f"Fehler bei video_steuerung ({status_code}): {body.get('error') or body}"
    return str(body.get("message") or json.dumps(body, ensure_ascii=False))


def build_app():
    app = mcp.streamable_http_app(
        stateless_http=True,
        transport_security=TransportSecuritySettings(
            allowed_hosts=[f"127.0.0.1:{PORT}", f"localhost:{PORT}"],
        ),
    )
    inner = app

    async def guarded(scope, receive, send):
        if scope["type"] == "lifespan":
            async def on_receive():
                msg = await receive()
                if msg.get("type") == "lifespan.shutdown":
                    await _close_browser()
                return msg
            await inner(scope, on_receive, send)
            return
        if scope["type"] == "http":
            auth = dict(scope.get("headers") or []).get(b"authorization", b"").decode()
            if not hmac.compare_digest(auth, f"Bearer {TOKEN}"):
                await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
                return
        await inner(scope, receive, send)

    return guarded


if __name__ == "__main__":
    uvicorn.run(build_app(), host="127.0.0.1", port=PORT, access_log=False)
