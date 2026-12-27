"""Unified LSP & static code intelligence (Go-to-Definition, Find References, Hover, Diagnostics).

Combines:
1. Built-in TypeScript LanguageService (--lsp in source-map.cjs) reading real node_modules/.d.ts
   and tsconfig.json safely read-only (zero extra installs needed on Mac).
2. Real JSON-RPC LSP client over stdio for installed external language servers
   (pyright-langserver, basedpyright-langserver, pylsp, sourcekit-lsp, gopls, rust-analyzer).
3. Built-in zero-execution Python AST code-intelligence fallback (definitions, project-wide
   semantic references, hover signatures/docstrings) when no Python LSP server is installed.
"""

from __future__ import annotations

import ast
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

JS_EXTS = {".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"}
SKIP_DIRS = {".git", "node_modules", ".next", "__pycache__", ".venv", "venv", "dist", "build", "coverage", ".turbo"}

# External LSP server commands by language group.
LSP_CANDIDATES: dict[str, list[tuple[str, list[str]]]] = {
    "python": [
        ("pyright-langserver", ["pyright-langserver", "--stdio"]),
        ("basedpyright-langserver", ["basedpyright-langserver", "--stdio"]),
        ("pylsp", ["pylsp"]),
    ],
    "swift": [
        ("sourcekit-lsp", ["sourcekit-lsp"]),
    ],
    "go": [
        ("gopls", ["gopls"]),
    ],
    "rust": [
        ("rust-analyzer", ["rust-analyzer"]),
    ],
}

EXT_TO_LANG: dict[str, str] = {
    **{ext: "typescript" for ext in JS_EXTS},
    ".py": "python",
    ".swift": "swift",
    ".go": "go",
    ".rs": "rust",
}


def _find_compiler_tools() -> tuple[str | None, Path | None, Path | None]:
    """Locate bundled node, source-map.cjs, and typescript.js (both in repo and bundled app)."""
    env_dir = os.environ.get("FA_SOURCE_TOOLS")
    here = Path(__file__).resolve().parent
    candidates = []
    if env_dir:
        p = Path(env_dir)
        candidates.append((p / "source-map.cjs", p / "typescript.js"))
    # Repo layout (scripts/feri/code_intel.py -> local-ai/source-map.cjs + node_modules/typescript)
    candidates.append((here / "local-ai/source-map.cjs", here.parents[1] / "node_modules/typescript/lib/typescript.js"))
    # Installed layout (~/.local/share/fa-ki-agent/{local-ai,mac-tools}/code_intel.py)
    candidates.append((here / "source-map.cjs", here / "typescript.js"))
    # Bundled app resources fallback
    app_services = Path("/Applications/FA KI Agent.app/Contents/Resources/fa-ki-agent-services")
    candidates.append((app_services / "source-map.cjs", app_services / "typescript.js"))

    search_path = os.environ.get("PATH", "") + ":/Applications/FA KI Agent.app/Contents/Resources/fa-ki-agent-local/runtime/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
    node = shutil.which("node", path=search_path)
    for script, compiler in candidates:
        if script.is_file() and compiler.is_file():
            return node, script, compiler
    return node, None, None


def _find_external_lsp(lang: str, root: Path) -> tuple[str, list[str]] | None:
    search_path = ":".join(
        p for p in (
            str(root / ".venv/bin"),
            str(root / "venv/bin"),
            str(root / "node_modules/.bin"),
            os.environ.get("PATH", ""),
            "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin",
        ) if p
    )
    for name, argv in LSP_CANDIDATES.get(lang, []):
        resolved = shutil.which(argv[0], path=search_path)
        if resolved and os.path.isabs(resolved):
            return name, [resolved, *argv[1:]]
    if lang == "swift":
        xcrun = shutil.which("xcrun", path="/usr/bin:/bin")
        if xcrun:
            try:
                found = subprocess.run([xcrun, "--find", "sourcekit-lsp"], stdout=subprocess.PIPE,
                                       stderr=subprocess.DEVNULL, text=True, timeout=2)
                path_out = found.stdout.strip()
                if found.returncode == 0 and path_out and Path(path_out).is_file():
                    return "sourcekit-lsp", [path_out]
            except (subprocess.SubprocessError, OSError):
                pass
    return None


def lsp_status(root: Path) -> dict:
    node, script, compiler = _find_compiler_tools()
    ts_ready = bool(node and script and compiler)
    engines = {
        "typescript": "ts-language-service" if ts_ready else "unavailable",
        "python": (_find_external_lsp("python", root) or ("python-ast", []))[0],
        "swift": (_find_external_lsp("swift", root) or ("unavailable", []))[0],
        "go": (_find_external_lsp("go", root) or ("unavailable", []))[0],
        "rust": (_find_external_lsp("rust", root) or ("unavailable", []))[0],
    }
    return {
        "folder": str(root),
        "hasNodeModules": (root / "node_modules").is_dir(),
        "hasTsConfig": (root / "tsconfig.json").is_file(),
        "engines": engines,
    }


def _run_ts_lsp(root: Path, action: str, rel_file: str = "", symbol: str = "", line: int = 0, col: int = 0) -> dict:
    node, script, compiler = _find_compiler_tools()
    if not node or not script or not compiler:
        return {"engine": "ts-language-service", "error": "TypeScript LanguageService ist nicht verfügbar."}
    payload = {
        "root": str(root),
        "action": action,
        "file": rel_file or None,
        "symbol": symbol or "",
        "line": int(line or 0),
        "col": int(col or 0),
    }
    try:
        proc = subprocess.run(
            [node, "--max-old-space-size=512", str(script), str(compiler), "--lsp"],
            input=json.dumps(payload).encode("utf-8"),
            cwd=script.parent,
            env={"PATH": "/usr/bin:/bin"},
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=15,
            check=True,
        )
        return json.loads(proc.stdout)
    except (subprocess.SubprocessError, OSError, ValueError) as exc:
        return {"engine": "ts-language-service", "error": f"TypeScript-LSP-Abfrage abgebrochen: {exc}"}


# --- Standard JSON-RPC LSP client over stdio ------------------------------

def _lsp_send(proc: subprocess.Popen, payload: dict) -> None:
    body = json.dumps(payload).encode("utf-8")
    header = f"Content-Length: {len(body)}\r\n\r\n".encode("ascii")
    assert proc.stdin is not None
    proc.stdin.write(header + body)
    proc.stdin.flush()


def _lsp_read_message(proc: subprocess.Popen, deadline: float) -> dict | None:
    import select

    assert proc.stdout is not None
    fd = proc.stdout.fileno()
    header_buf = bytearray()
    while b"\r\n\r\n" not in header_buf:
        rem = deadline - time.monotonic()
        if rem <= 0:
            return None
        ready, _, _ = select.select([fd], [], [], min(rem, 0.25))
        if not ready:
            if proc.poll() is not None:
                return None
            continue
        ch = os.read(fd, 1)
        if not ch:
            return None
        header_buf.extend(ch)
        if len(header_buf) > 8192:
            return None
    length = 0
    for line in header_buf.decode("ascii", errors="ignore").split("\r\n"):
        if line.lower().startswith("content-length:"):
            length = int(line.split(":", 1)[1].strip())
    if length <= 0 or length > 8 * 1024 * 1024:
        return None
    body = bytearray()
    while len(body) < length:
        rem = deadline - time.monotonic()
        if rem <= 0:
            return None
        ready, _, _ = select.select([fd], [], [], min(rem, 0.25))
        if not ready:
            continue
        chunk = os.read(fd, length - len(body))
        if not chunk:
            return None
        body.extend(chunk)
    return json.loads(body.decode("utf-8"))


def _locate_symbol_in_text(text: str, symbol: str, line_hint: int = 0) -> tuple[int, int] | None:
    """Return 0-based (line, col) for symbol identifier in source text."""
    import re

    if not symbol:
        return None
    pat = re.compile(rf"(?<![A-Za-z0-9_]){re.escape(symbol)}(?![A-Za-z0-9_])")
    lines = text.splitlines()
    if line_hint > 0 and line_hint <= len(lines):
        m = pat.search(lines[line_hint - 1])
        if m:
            return line_hint - 1, m.start()
    for idx, ln in enumerate(lines):
        stripped = ln.lstrip()
        if stripped.startswith(("#", "//", "/*", "*")):
            continue
        m = pat.search(ln)
        if m:
            return idx, m.start()
    return None


def _run_stdio_lsp(server_name: str, argv: list[str], root: Path, lang: str, action: str,
                   rel_file: str, symbol: str = "", line: int = 0, col: int = 0, timeout: float = 10.0) -> dict:
    target = (root / rel_file).resolve()
    if not target.is_file():
        return {"engine": server_name, "error": f"Datei nicht gefunden: {rel_file}"}
    text = target.read_text(encoding="utf-8", errors="replace")
    uri = target.as_uri()
    root_uri = root.as_uri()

    if action in ("definition", "references", "hover"):
        if line > 0 and col > 0:
            pos_line, pos_col = line - 1, col - 1
        else:
            found = _locate_symbol_in_text(text, symbol, line)
            if found is None:
                return {"engine": server_name, "error": f"Symbol '{symbol}' in {rel_file} nicht gefunden."}
            pos_line, pos_col = found
    else:
        pos_line, pos_col = 0, 0

    proc = subprocess.Popen(
        argv, cwd=root, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL, start_new_session=True,
    )
    deadline = time.monotonic() + timeout
    diagnostics: list[dict] = []
    try:
        def reply_if_server_request(msg: dict) -> bool:
            """Answer server-to-client JSON-RPC requests (e.g. workspace/configuration) so real LSPs never stall."""
            if "method" in msg and "id" in msg:
                res_val = [{}] if msg.get("method") == "workspace/configuration" else None
                _lsp_send(proc, {"jsonrpc": "2.0", "id": msg["id"], "result": res_val})
                return True
            return False

        _lsp_send(proc, {
            "jsonrpc": "2.0", "id": 1, "method": "initialize",
            "params": {
                "processId": os.getpid(),
                "rootUri": root_uri,
                "workspaceFolders": [{"uri": root_uri, "name": root.name}],
                "capabilities": {
                    "workspace": {"configuration": True},
                    "textDocument": {
                        "definition": {},
                        "references": {},
                        "hover": {"contentFormat": ["plaintext", "markdown"]},
                        "publishDiagnostics": {},
                    },
                },
            },
        })
        while True:
            msg = _lsp_read_message(proc, deadline)
            if msg is None:
                return {"engine": server_name, "error": "LSP-Server hat nicht rechtzeitig geantwortet."}
            if reply_if_server_request(msg):
                continue
            if msg.get("id") == 1:
                break
        _lsp_send(proc, {"jsonrpc": "2.0", "method": "initialized", "params": {}})
        _lsp_send(proc, {
            "jsonrpc": "2.0", "method": "textDocument/didOpen",
            "params": {"textDocument": {"uri": uri, "languageId": lang, "version": 1, "text": text}},
        })

        def rel_from_uri(file_uri: str) -> str:
            from urllib.parse import unquote, urlparse
            p = Path(unquote(urlparse(file_uri).path)).resolve()
            try:
                return str(p.relative_to(root))
            except ValueError:
                return p.name

        if action == "diagnostics":
            diag_deadline = min(deadline, time.monotonic() + 3.5)
            while time.monotonic() < diag_deadline:
                msg = _lsp_read_message(proc, diag_deadline)
                if msg is None:
                    break
                if reply_if_server_request(msg):
                    continue
                if msg.get("method") == "textDocument/publishDiagnostics":
                    params = msg.get("params") or {}
                    if params.get("uri") == uri:
                        for d in (params.get("diagnostics") or [])[:40]:
                            rng = (d.get("range") or {}).get("start") or {}
                            sev = {1: "error", 2: "warning", 3: "info", 4: "hint"}.get(d.get("severity"), "error")
                            diagnostics.append({
                                "file": rel_file,
                                "line": int(rng.get("line", 0)) + 1,
                                "col": int(rng.get("character", 0)) + 1,
                                "code": str(d.get("code") or server_name.upper()),
                                "severity": sev,
                                "message": str(d.get("message") or "")[:300],
                            })
                        break
            return {"engine": server_name, "files": 1, "diagnostics": diagnostics}

        method_map = {
            "definition": "textDocument/definition",
            "references": "textDocument/references",
            "hover": "textDocument/hover",
        }
        params: dict = {"textDocument": {"uri": uri}, "position": {"line": pos_line, "character": pos_col}}
        if action == "references":
            params["context"] = {"includeDeclaration": True}
        _lsp_send(proc, {"jsonrpc": "2.0", "id": 2, "method": method_map[action], "params": params})
        result = None
        while True:
            msg = _lsp_read_message(proc, deadline)
            if msg is None:
                return {"engine": server_name, "error": "LSP-Abfrage abgelaufen."}
            if reply_if_server_request(msg):
                continue
            if msg.get("id") == 2:
                result = msg.get("result")
                break

        if action == "hover":
            contents = (result or {}).get("contents")
            if isinstance(contents, dict):
                sig = str(contents.get("value") or "")
            elif isinstance(contents, list):
                sig = "\n".join(c.get("value", "") if isinstance(c, dict) else str(c) for c in contents)
            else:
                sig = str(contents or "")
            return {"engine": server_name, "signature": sig[:600] or None, "documentation": None}

        items = result if isinstance(result, list) else ([result] if isinstance(result, dict) else [])
        out = []
        for item in items[:40]:
            target_uri = item.get("targetUri") or item.get("uri") or ""
            rng = (item.get("targetSelectionRange") or item.get("range") or {}).get("start") or {}
            out.append({
                "file": rel_from_uri(target_uri),
                "line": int(rng.get("line", 0)) + 1,
                "col": int(rng.get("character", 0)) + 1,
            })
        key = "definitions" if action == "definition" else "references"
        return {"engine": server_name, key: out}
    finally:
        try:
            _lsp_send(proc, {"jsonrpc": "2.0", "id": 99, "method": "shutdown", "params": None})
            _lsp_send(proc, {"jsonrpc": "2.0", "method": "exit", "params": None})
        except Exception:
            pass
        for stream in (proc.stdin, proc.stdout):
            if stream is not None:
                try:
                    stream.close()
                except Exception:
                    pass
        try:
            proc.terminate()
            proc.wait(timeout=1)
        except Exception:
            try:
                proc.kill()
                proc.wait(timeout=1)
            except Exception:
                pass


# --- Built-in zero-execution Python AST Code Intelligence -----------------

def _collect_py_files(root: Path, limit: int = 120) -> dict[str, str]:
    out: dict[str, str] = {}
    remaining = 2 * 1024 * 1024
    for directory, dirs, files in os.walk(root):
        dirs[:] = sorted(d for d in dirs if not d.startswith(".") and d not in SKIP_DIRS)
        if len(out) >= limit or remaining <= 0:
            break
        for name in sorted(files):
            if len(out) >= limit or remaining <= 0:
                break
            if name.startswith(".") or not name.endswith(".py"):
                continue
            p = Path(directory) / name
            if p.is_symlink() or not p.is_file():
                continue
            try:
                sz = p.stat().st_size
                if sz > 512 * 1024:
                    continue
                remaining -= sz
                if remaining < 0:
                    break
                out[str(p.relative_to(root))] = p.read_text(encoding="utf-8")
            except (OSError, UnicodeError):
                continue
    return out


def _py_symbol_at(tree: ast.AST, line: int, col: int) -> str | None:
    best: tuple[int, str] | None = None
    for node in ast.walk(tree):
        ln = getattr(node, "lineno", None)
        co = getattr(node, "col_offset", None)
        if ln != line or co is None:
            continue
        name = None
        if isinstance(node, ast.Name):
            name = node.id
        elif isinstance(node, ast.Attribute):
            name = node.attr
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
            name = node.name
        if name:
            dist = abs((co + 1) - col)
            if best is None or dist < best[0]:
                best = (dist, name)
    return best[1] if best else None


def _python_ast_diagnostics(sources: dict[str, str], target_rel: str = "") -> dict:
    """Lightweight zero-execution Python AST diagnostics fallback when no external Python LSP is installed."""
    diagnostics: list[dict] = []
    check_items = [(target_rel, sources[target_rel])] if (target_rel and target_rel in sources) else sorted(sources.items())
    known_mods = {Path(rel).with_suffix("").as_posix().replace("/", ".") for rel in sources}
    for rel, text in check_items:
        if len(diagnostics) >= 40:
            break
        try:
            tree = ast.parse(text, filename=rel)
        except SyntaxError as exc:
            diagnostics.append({
                "file": rel, "line": int(exc.lineno or 1), "col": int(exc.offset or 1),
                "code": "PY_SYNTAX", "severity": "error", "message": str(exc.msg or "Syntaxfehler")[:300],
            })
            continue
        seen_defs: dict[str, int] = {}
        pkg_parts = list(Path(rel).parent.parts)
        for node in tree.body:
            if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)):
                if node.name in seen_defs:
                    diagnostics.append({
                        "file": rel, "line": node.lineno, "col": node.col_offset + 1,
                        "code": "PY_DUPLICATE", "severity": "warning",
                        "message": f"Doppelte Definition '{node.name}' (zuvor in Zeile {seen_defs[node.name]}).",
                    })
                seen_defs[node.name] = node.lineno
            elif isinstance(node, ast.ImportFrom) and node.level > 0:
                base = pkg_parts[:max(0, len(pkg_parts) - (node.level - 1))]
                mod = ".".join([*base, *(node.module.split(".") if node.module else [])])
                if mod and mod not in known_mods and f"{mod}.__init__" not in known_mods:
                    diagnostics.append({
                        "file": rel, "line": node.lineno, "col": node.col_offset + 1,
                        "code": "PY_IMPORT", "severity": "error",
                        "message": f"Relativer Import '{'.' * node.level}{node.module or ''}' nicht im Projekt gefunden.",
                    })
    return {"engine": "python-ast", "files": len(check_items), "diagnostics": diagnostics[:40]}


def _python_ast_intel(root: Path, action: str, rel_file: str, symbol: str = "", line: int = 0, col: int = 0,
                      py_diagnostics_fn=None) -> dict:
    sources = _collect_py_files(root)
    if rel_file and rel_file not in sources:
        candidate = (root / rel_file).resolve()
        try:
            candidate.relative_to(root.resolve())
        except ValueError:
            return {"engine": "python-ast", "error": f"Ungültiger Pfad außerhalb des Ordners: {rel_file}"}
        if candidate.is_file() and not candidate.is_symlink():
            sources[rel_file] = candidate.read_text(encoding="utf-8", errors="replace")

    if action == "diagnostics":
        if rel_file and rel_file not in sources:
            return {"engine": "python-ast", "error": f"Python-Datei nicht gefunden: {rel_file}"}
        if not sources:
            return {"engine": "python-ast", "files": 0, "diagnostics": []}
        if py_diagnostics_fn is not None:
            subset = {rel_file: sources[rel_file]} if rel_file else sources
            # Pass all sources for cross-file resolution, filter to target file if requested.
            all_diags = py_diagnostics_fn(sources)
            diags = [d for d in all_diags if not rel_file or d.get("file") == rel_file]
            return {"engine": "python-ast-semantic", "files": len(subset), "diagnostics": diags[:40]}
        return _python_ast_diagnostics(sources, rel_file)

    if rel_file not in sources:
        return {"engine": "python-ast", "error": f"Python-Datei nicht gefunden: {rel_file}"}

    target_text = sources[rel_file]
    try:
        target_tree = ast.parse(target_text, filename=rel_file)
    except SyntaxError as exc:
        return {"engine": "python-ast", "error": f"Syntaxfehler in {rel_file}:{exc.lineno}: {exc.msg}"}

    sym = symbol.strip()
    if not sym and line > 0:
        sym = _py_symbol_at(target_tree, line, col or 1) or ""
    if not sym:
        return {"engine": "python-ast", "error": "Bitte symbol oder gültige zeile/spalte angeben."}

    if action == "definition" or action == "hover":
        defs = []
        for rel, text in sorted(sources.items()):
            try:
                tree = ast.parse(text, filename=rel)
            except SyntaxError:
                continue
            lines = text.splitlines()
            for node in ast.walk(tree):
                if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)) and node.name == sym:
                    sig = f"{'async ' if isinstance(node, ast.AsyncFunctionDef) else ''}def {node.name}({ast.unparse(node.args)})"
                    if node.returns is not None:
                        sig += f" -> {ast.unparse(node.returns)}"
                    defs.append({
                        "file": rel, "line": node.lineno, "col": node.col_offset + 1,
                        "kind": "function", "name": node.name, "signature": sig,
                        "documentation": (ast.get_docstring(node) or "")[:400] or None,
                        "preview": lines[node.lineno - 1].strip()[:180],
                    })
                elif isinstance(node, ast.ClassDef) and node.name == sym:
                    bases = ", ".join(ast.unparse(b) for b in node.bases)
                    sig = f"class {node.name}({bases})" if bases else f"class {node.name}"
                    defs.append({
                        "file": rel, "line": node.lineno, "col": node.col_offset + 1,
                        "kind": "class", "name": node.name, "signature": sig,
                        "documentation": (ast.get_docstring(node) or "")[:400] or None,
                        "preview": lines[node.lineno - 1].strip()[:180],
                    })
        # Prefer definitions inside the target file first.
        defs.sort(key=lambda d: (0 if d["file"] == rel_file else 1, d["file"], d["line"]))
        if action == "hover":
            top = defs[0] if defs else None
            return {
                "engine": "python-ast",
                "signature": top["signature"] if top else None,
                "documentation": top["documentation"] if top else None,
                "kind": top["kind"] if top else None,
            }
        return {"engine": "python-ast", "definitions": defs[:20]}

    if action == "references":
        refs = []
        for rel, text in sorted(sources.items()):
            try:
                tree = ast.parse(text, filename=rel)
            except SyntaxError:
                continue
            lines = text.splitlines()
            for node in ast.walk(tree):
                hit = None
                is_write = False
                if isinstance(node, ast.Name) and node.id == sym:
                    hit = (node.lineno, node.col_offset + 1)
                    is_write = isinstance(node.ctx, ast.Store)
                elif isinstance(node, ast.Attribute) and node.attr == sym:
                    hit = (node.lineno, node.col_offset + 1)
                    is_write = isinstance(node.ctx, ast.Store)
                elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)) and node.name == sym:
                    hit = (node.lineno, node.col_offset + 1)
                    is_write = True
                elif isinstance(node, ast.ImportFrom) and any(a.name == sym or a.asname == sym for a in node.names):
                    hit = (node.lineno, node.col_offset + 1)
                if hit:
                    refs.append({
                        "file": rel, "line": hit[0], "col": hit[1],
                        "isWrite": is_write,
                        "preview": lines[hit[0] - 1].strip()[:180],
                    })
        return {"engine": "python-ast", "references": refs[:50]}

    return {"engine": "python-ast", "error": f"Unbekannte Aktion: {action}"}


def _has_files_with_ext(root: Path, exts: set[str]) -> bool:
    for directory, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if not d.startswith(".") and d not in SKIP_DIRS]
        for name in files:
            if not name.startswith(".") and Path(name).suffix.lower() in exts:
                return True
    return False


def query_code_intelligence(root: Path, action: str, rel_file: str = "", symbol: str = "",
                            line: int = 0, col: int = 0, py_diagnostics_fn=None) -> dict:
    """Unified entry point for status, diagnose, definition, referenzen, and info."""
    act = (action or "status").strip().lower()
    if act in ("diagnose", "diagnostics"):
        act = "diagnostics"
    elif act in ("referenzen", "references", "refs"):
        act = "references"
    elif act in ("info", "hover"):
        act = "hover"
    elif act in ("def", "definition"):
        act = "definition"
    elif act != "status":
        return {"error": "Ungültige Aktion. Erlaubt: status, diagnose, definition, referenzen, info."}

    if act == "status":
        return lsp_status(root)

    rel = rel_file.strip().lstrip("/")
    ext = Path(rel).suffix.lower() if rel else ""
    lang = EXT_TO_LANG.get(ext)

    if act == "diagnostics" and not lang:
        # Project-wide diagnostics: run TS LanguageService and/or Python diagnostics based on files present.
        engines: list[str] = []
        diagnostics: list[dict] = []
        files_checked = 0
        if _has_files_with_ext(root, JS_EXTS):
            ts_res = _run_ts_lsp(root, "diagnostics")
            if not ts_res.get("error"):
                engines.append(str(ts_res.get("engine") or "ts-language-service"))
                files_checked += int(ts_res.get("files") or 0)
                diagnostics.extend(ts_res.get("diagnostics") or [])
        if _has_files_with_ext(root, {".py"}):
            py_res = _python_ast_intel(root, "diagnostics", "", py_diagnostics_fn=py_diagnostics_fn)
            if not py_res.get("error"):
                engines.append(str(py_res.get("engine") or "python-ast"))
                files_checked += int(py_res.get("files") or 0)
                diagnostics.extend(py_res.get("diagnostics") or [])
        return {
            "engine": "+".join(engines) if engines else "none",
            "files": files_checked,
            "diagnostics": diagnostics[:40],
        }

    if lang == "typescript":
        return _run_ts_lsp(root, act, rel, symbol, line, col)

    if lang in ("python", "swift", "go", "rust"):
        ext_lsp = _find_external_lsp(lang, root)
        if ext_lsp:
            srv_name, argv = ext_lsp
            res = _run_stdio_lsp(srv_name, argv, root, lang, act, rel, symbol, line, col)
            if not res.get("error") or lang != "python":
                return res
        if lang == "python":
            return _python_ast_intel(root, act, rel, symbol, line, col, py_diagnostics_fn=py_diagnostics_fn)
        return {
            "engine": "unavailable",
            "error": f"Kein LSP-Server für {lang} installiert (erwartet z. B. {', '.join(n for n, _ in LSP_CANDIDATES.get(lang, []))}).",
        }

    return {"error": f"Dateityp '{ext or '?'}' wird von code_intelligenz noch nicht unterstützt (TS/JS/Python/Swift/Go/Rust)."}
