"""OvertChat Feri – Mac-Werkzeuge als MCP-Server (Streamable HTTP).

Läuft nur auf 127.0.0.1 und nur mit Bearer-Token. Die App erreicht ihn
über http://127.0.0.1:5094/mcp. Gestartet und beendet
wird er von der Desktop-App (launchd-Job de.agmaz.overtchatferi.mactools).
"""

from __future__ import annotations

import hmac
import os
import subprocess
from pathlib import Path

import uvicorn
from mcp.server.mcpserver import Image, MCPServer
from playwright.async_api import async_playwright
from mcp.server.transport_security import TransportSecuritySettings
from starlette.responses import JSONResponse

PORT = int(os.environ.get("MAC_TOOLS_PORT", "5094"))
TOKEN = Path(os.environ["MAC_TOOLS_TOKEN_FILE"]).read_text().strip()
HOME = Path.home()
MAX_OUTPUT = 100_000

mcp = MCPServer(
    name="mac",
    title="Mac-Werkzeuge",
    instructions=(
        "Werkzeuge für den Mac des Nutzers (macOS). Befehle laufen als der Nutzer. "
        "Vor Löschen, Überschreiben oder Installieren den Nutzer fragen."
    ),
)


def _path(pfad: str) -> Path:
    return Path(os.path.expanduser(pfad or "~")).resolve()


def _cut(text: str) -> str:
    return text if len(text) <= MAX_OUTPUT else text[:MAX_OUTPUT] + "\n… (gekürzt)"


@mcp.tool()
def befehl_ausfuehren(befehl: str, ordner: str = "~", zeitlimit_sekunden: int = 120) -> str:
    """Führt einen Shell-Befehl (zsh) auf dem Mac aus und gibt Ausgabe und Exit-Code zurück."""
    try:
        r = subprocess.run(
            ["/bin/zsh", "-lc", befehl],
            cwd=_path(ordner),
            capture_output=True,
            text=True,
            timeout=max(1, min(zeitlimit_sekunden, 600)),
        )
    except subprocess.TimeoutExpired:
        return f"Abgebrochen: Zeitlimit von {zeitlimit_sekunden} s überschritten."
    return _cut(f"Exit-Code {r.returncode}\n{r.stdout}{r.stderr}")


@mcp.tool()
def datei_lesen(pfad: str) -> str:
    """Liest eine Textdatei auf dem Mac."""
    return _cut(_path(pfad).read_text(errors="replace"))


@mcp.tool()
def datei_schreiben(pfad: str, inhalt: str) -> str:
    """Schreibt (oder überschreibt) eine Textdatei auf dem Mac."""
    p = _path(pfad)
    p.parent.mkdir(parents=True, exist_ok=True)
    p.write_text(inhalt)
    return f"Gespeichert: {p} ({len(inhalt)} Zeichen)"


@mcp.tool()
def ordner_auflisten(pfad: str = "~") -> str:
    """Listet den Inhalt eines Ordners auf dem Mac."""
    p = _path(pfad)
    rows = []
    for e in sorted(p.iterdir(), key=lambda x: x.name.lower()):
        if e.name.startswith("."):
            continue
        rows.append(f"{'📁' if e.is_dir() else '📄'} {e.name}")
    return _cut(f"{p}\n" + "\n".join(rows))


@mcp.tool()
def app_oeffnen(name: str) -> str:
    """Öffnet ein Programm auf dem Mac, z. B. „Safari“ oder „Notizen“."""
    r = subprocess.run(["/usr/bin/open", "-a", name], capture_output=True, text=True)
    return "Geöffnet." if r.returncode == 0 else f"Fehler: {r.stderr.strip()}"


@mcp.tool()
def applescript(skript: str) -> str:
    """Führt AppleScript aus, um Programme auf dem Mac zu steuern."""
    r = subprocess.run(["/usr/bin/osascript", "-e", skript], capture_output=True, text=True, timeout=120)
    return _cut(r.stdout if r.returncode == 0 else f"Fehler: {r.stderr}")


# --- Browser -------------------------------------------------------------
# A headless Chromium the model can look at and operate; pages it builds are
# also opened in the user's own browser so they see them.

PAGES = HOME / "OvertChat-Seiten"
_browser = {"pw": None, "browser": None, "page": None}


async def _page():
    if _browser["page"] is None or _browser["page"].is_closed():
        if _browser["browser"] is None:
            _browser["pw"] = await async_playwright().start()
            _browser["browser"] = await _browser["pw"].chromium.launch()
        _browser["page"] = await _browser["browser"].new_page(
            viewport={"width": 1280, "height": 800}, locale="de-DE"
        )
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


def build_app():
    app = mcp.streamable_http_app(
        stateless_http=True,
        transport_security=TransportSecuritySettings(
            allowed_hosts=[f"127.0.0.1:{PORT}", f"localhost:{PORT}"],
        ),
    )
    inner = app

    async def guarded(scope, receive, send):
        if scope["type"] == "http":
            auth = dict(scope.get("headers") or []).get(b"authorization", b"").decode()
            if not hmac.compare_digest(auth, f"Bearer {TOKEN}"):
                await JSONResponse({"error": "unauthorized"}, status_code=401)(scope, receive, send)
                return
        await inner(scope, receive, send)

    return guarded


if __name__ == "__main__":
    uvicorn.run(build_app(), host="127.0.0.1", port=PORT, access_log=False)
