"""Shared safe project shell policy, per-project rules (.fa-ki-agent.json), and macOS sandbox runner.

Used identically by both FA KI Agent's local Team/Agent service (local-ai) and
normal Chat Mac-Tools MCP service (mac-tools) so granular shell permissions work
consistently everywhere.
"""

from __future__ import annotations

import fnmatch
import json
import os
from pathlib import Path
import re
import shlex
import shutil
import signal
import subprocess
import sys
import tempfile
import time

HOME = Path.home()
RULES_FILENAMES = (".fa-ki-agent.json", "fa-ki-agent.json")
MAX_RULES_BYTES = 64 * 1024
MAX_INSTRUCTIONS_CHARS = 4_000
DEFAULT_SHELL_TIMEOUT = 90
MAX_SHELL_OUTPUT = 12_000

# Shell chaining, piping, redirection, and subshell operators are always rejected so
# commands run strictly as argv without a shell interpreter.
FORBIDDEN_META_RE = re.compile(r"(?:&&|\|\||[;|`<>]|\$\(|\r|\n|\x00)")

# Destructive, privilege-escalation, interpreter-eval, and network exfiltration binaries
# that can NEVER be auto-allowed by any project rule.
HARD_DENY_BINS = {
    "sudo", "su", "doas", "rm", "rmdir", "mkfs", "dd", "diskutil",
    "shutdown", "reboot", "halt", "poweroff", "kill", "killall", "pkill",
    "chmod", "chown", "chflags", "launchctl", "osascript",
    "curl", "wget", "ssh", "scp", "sftp", "nc", "ncat", "telnet", "ftp",
    "sh", "bash", "zsh", "fish", "csh", "tcsh", "dash", "ksh", "eval", "exec", "env",
}

# Explicit allowlist of safe developer executables for projekt_befehl.
SAFE_SHELL_BINS = {
    "git", "npm", "npx", "pnpm", "yarn", "node", "python", "python3",
    "pytest", "uv", "tsc", "eslint", "vitest", "cargo", "go", "swift",
    "rg", "grep", "find", "wc", "ls", "cat", "head", "tail",
}

# Read-only git subcommands that never modify the repository or contact remotes.
GIT_READONLY_SUBS = {"status", "diff", "log", "branch", "show", "rev-parse", "ls-files", "shortlog", "describe", "tag"}
GIT_HARD_DENY_SUBS = {"push", "reset", "clean", "config", "remote", "gc", "filter-branch", "filter-repo", "submodule"}
GIT_NETWORK_SUBS = {"fetch", "pull", "clone", "ls-remote"}

# Package-manager subcommands that are always blocked or require network.
PKG_HARD_DENY_SUBS = {"publish", "login", "adduser", "logout", "token", "config", "exec", "dlx"}
PKG_NETWORK_SUBS = {"install", "i", "ci", "add", "update", "upgrade", "up", "audit", "outdated"}

# Read-only inspection commands auto-allowed by default unless denied by project rules.
DEFAULT_READONLY_BINS = {"ls", "wc", "rg", "grep", "head", "tail", "cat"}

# Commands that may legitimately write build outputs inside the project root when approved.
BUILD_WRITE_SIGNATURES = {
    ("npm", "run", "build"),
    ("pnpm", "run", "build"),
    ("yarn", "build"),
    ("yarn", "run", "build"),
    ("cargo", "build"),
    ("cargo", "test"),
    ("go", "build"),
    ("swift", "build"),
    ("tsc",),
}


def load_project_rules(root: Path) -> dict:
    """Load optional per-project rules from .fa-ki-agent.json (read-only, skips symlinks)."""
    defaults = {"path": None, "shell": {"allow": [], "ask": [], "deny": []}, "maxSteps": 24}
    if not root.is_dir():
        return defaults
    for filename in RULES_FILENAMES:
        candidate = root / filename
        if not candidate.exists() or candidate.is_symlink() or not candidate.is_file():
            continue
        try:
            if candidate.stat().st_size > MAX_RULES_BYTES:
                return defaults
            raw = json.loads(candidate.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            return defaults
        if not isinstance(raw, dict):
            return defaults
        shell_raw = raw.get("shell") if isinstance(raw.get("shell"), dict) else {}
        shell = {}
        for key in ("allow", "ask", "deny"):
            items = shell_raw.get(key)
            shell[key] = [
                str(x).strip()[:200] for x in (items if isinstance(items, list) else [])
                if isinstance(x, str) and x.strip()
            ][:50]
        max_steps = raw.get("maxSteps", 24)
        try:
            max_steps = max(12, min(40, int(max_steps)))
        except (TypeError, ValueError):
            max_steps = 24
        return {"path": str(candidate), "shell": shell, "maxSteps": max_steps}
    return defaults


def save_project_shell_rule(root: Path, bucket: str, command: str) -> dict:
    """Persist an allow or deny command rule into <project>/.fa-ki-agent.json."""
    if bucket not in ("allow", "deny"):
        raise ValueError("Regeltyp muss 'allow' oder 'deny' sein.")
    clean = " ".join(command.strip().split())
    if not clean or len(clean) > 200 or FORBIDDEN_META_RE.search(clean):
        raise ValueError("Ungültiges Befehlsmuster für Projektregel.")
    if bucket == "allow":
        check = evaluate_hard_deny(clean)
        if check:
            raise ValueError(f"Sicherheitsregel blockiert dauerhafte Freigabe: {check}")
    target = root / ".fa-ki-agent.json"
    if target.is_symlink():
        raise ValueError(".fa-ki-agent.json darf kein Symlink sein.")
    current: dict = {}
    if target.is_file():
        try:
            parsed = json.loads(target.read_text(encoding="utf-8"))
            if isinstance(parsed, dict):
                current = parsed
        except (OSError, ValueError):
            current = {}
    shell = current.setdefault("shell", {})
    if not isinstance(shell, dict):
        shell = {}
        current["shell"] = shell
    for key in ("allow", "ask", "deny"):
        vals = shell.get(key)
        shell[key] = [x for x in vals if isinstance(x, str)] if isinstance(vals, list) else []
    other = "deny" if bucket == "allow" else "allow"
    shell[other] = [x for x in shell[other] if x != clean]
    if clean not in shell[bucket]:
        shell[bucket].append(clean)
    tmp = target.with_suffix(".faki.tmp")
    try:
        tmp.write_text(json.dumps(current, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        tmp.replace(target)
    finally:
        tmp.unlink(missing_ok=True)
    return load_project_rules(root)


def load_project_instructions(root: Path, max_chars: int = MAX_INSTRUCTIONS_CHARS) -> str:
    """Read optional AGENTS.md or CLAUDE.md from the project root (skips symlinks)."""
    for name in ("AGENTS.md", "CLAUDE.md"):
        candidate = root / name
        if candidate.is_file() and not candidate.is_symlink():
            try:
                text = candidate.read_text(encoding="utf-8", errors="replace").strip()
            except OSError:
                continue
            if text:
                if len(text) > max_chars:
                    text = text[:max_chars] + "\n… (gekürzt)"
                return f"Projektanweisungen ({name}):\n{text}"
    return ""


def _matches_rule(command: str, argv: list[str], patterns: list[str]) -> str | None:
    normalized = " ".join(argv)
    for raw in patterns:
        pat = " ".join(raw.strip().split())
        if not pat:
            continue
        if pat == normalized or pat == command:
            return pat
        if any(ch in pat for ch in ("*", "?")):
            if fnmatch.fnmatchcase(normalized, pat):
                return pat
        elif normalized.startswith(pat + " "):
            return pat
    return None


def evaluate_hard_deny(command: str) -> str | None:
    """Check if a raw shell command violates non-overridable destructive/injection safety rules."""
    if not isinstance(command, str) or not command.strip():
        return "Befehl fehlt."
    lowered = command.strip().lower()
    # Patterns blocked even inside general Mac shell commands.
    for needle, msg in (
        ("rm -rf /", "Destruktiver Löschbefehl gesperrt."),
        ("rm -fr /", "Destruktiver Löschbefehl gesperrt."),
        ("rm -rf ~", "Löschen des Benutzerordners gesperrt."),
        ("rm -fr ~", "Löschen des Benutzerordners gesperrt."),
        ("sudo ", "Administrator-Befehle (sudo) sind gesperrt."),
        ("mkfs", "Dateisystem-Formatierung ist gesperrt."),
        ("diskutil erase", "Festplatten-Löschung ist gesperrt."),
        ("dd if=", "Roher Block-Schreibbefehl (dd) ist gesperrt."),
        ("git push --force", "Erzwungener Git-Push ist gesperrt."),
        ("git push -f", "Erzwungener Git-Push ist gesperrt."),
        ("git reset --hard", "Hartes Git-Reset ist gesperrt."),
        ("chmod -r 777", "Unsichere Rechteänderung (chmod 777) ist gesperrt."),
    ):
        if needle in lowered:
            return msg
    return None


def _check_argv_hard_deny(argv: list[str], internet_allowed: bool) -> str | None:
    if not argv:
        return "Befehl fehlt."
    exe = Path(argv[0]).name.lower()
    if "/" in argv[0] or "\\" in argv[0]:
        return "Nur Befehlsnamen ohne Pfad angeben (z. B. 'git status', 'npm test', 'pytest')."
    if exe in HARD_DENY_BINS:
        return f"Befehl '{exe}' ist durch Sicherheitsregeln gesperrt."
    if exe not in SAFE_SHELL_BINS:
        return f"Befehl '{exe}' ist für projekt_befehl nicht freigegeben."

    rest = argv[1:]
    if exe in ("python", "python3"):
        if any(a in ("-c", "--command") or a.startswith("-c") for a in rest):
            return "Direkte Python-Codeausführung (-c) ist gesperrt. Nutze z. B. 'python -m unittest' oder 'pytest'."
        if not rest or rest[0] != "-m" or len(rest) < 2 or rest[1] not in ("unittest", "pytest", "py_compile", "compileall", "mypy", "ruff", "flake8"):
            return "Für Python sind nur Prüf-/Testmodule erlaubt (z. B. 'python -m unittest', 'python -m pytest')."

    if exe == "node":
        if any(a in ("-e", "--eval", "-p", "--print") for a in rest):
            return "Direkte Node-Codeausführung (-e/--eval) ist gesperrt. Nutze z. B. 'node --test'."
        if not rest or rest[0] not in ("--test", "--check", "--version"):
            return "Für Node sind nur '--test', '--check' und '--version' erlaubt."

    if exe == "git":
        sub = rest[0].lower() if rest else ""
        if sub in GIT_HARD_DENY_SUBS:
            return f"'git {sub}' ist durch Sicherheitsregeln gesperrt."
        if sub == "branch" and any(a in ("-d", "-D", "--delete", "-m", "-M") for a in rest[1:]):
            return "Ändernde git-branch-Befehle sind gesperrt."
        if sub == "tag" and any(a in ("-d", "--delete", "-a", "-f") for a in rest[1:]):
            return "Ändernde git-tag-Befehle sind gesperrt."
        if sub in GIT_NETWORK_SUBS and not internet_allowed:
            return f"'git {sub}' ist im Offline-Modus gesperrt."
        if sub not in GIT_READONLY_SUBS | GIT_NETWORK_SUBS:
            return f"'git {sub or '?'}' ist für projekt_befehl nicht freigegeben (nur lesende Git-Befehle)."

    if exe in ("npm", "pnpm", "yarn"):
        sub = rest[0].lower() if rest else ""
        if sub in PKG_HARD_DENY_SUBS:
            return f"'{exe} {sub}' ist durch Sicherheitsregeln gesperrt."
        if sub in PKG_NETWORK_SUBS:
            return f"Paketinstallation ('{exe} {sub}') ist in der Offline-Sandbox gesperrt."
        if sub not in ("test", "run", "build", "lint", "typecheck", "check", "exec-none", "--version"):
            return f"'{exe} {sub or '?'}' ist nicht freigegeben (erlaubt: test, run <script>, build, lint, typecheck)."

    if exe == "npx":
        cleaned = [a for a in rest if a != "--no-install"]
        tool = cleaned[0].lower() if cleaned else ""
        if tool not in ("tsc", "vitest", "eslint", "jest", "prettier", "tsx", "biome"):
            return f"'npx {tool or '?'}' ist nicht freigegeben (erlaubt: tsc, vitest, eslint, jest, prettier, biome)."

    if exe == "find":
        if any(a in ("-exec", "-execdir", "-ok", "-okdir", "-delete") for a in rest):
            return "'find' mit -exec oder -delete ist gesperrt."

    if exe == "uv":
        if not rest or rest[0] != "run":
            return "Für uv ist nur 'uv run' mit lokalen Prüf-/Testbefehlen erlaubt."
        if any(a.startswith("--with") for a in rest):
            return "Netzwerk-Downloads über uv --with sind in der Sandbox gesperrt."

    return None


def _is_readonly_argv(argv: list[str]) -> bool:
    exe = Path(argv[0]).name.lower()
    if exe in DEFAULT_READONLY_BINS:
        return True
    if exe == "find":
        return True
    if exe == "git" and len(argv) >= 2 and argv[1].lower() in GIT_READONLY_SUBS:
        return True
    if exe == "node" and len(argv) >= 2 and argv[1] in ("--check", "--version"):
        return True
    return False


def _needs_project_write(argv: list[str]) -> bool:
    exe = Path(argv[0]).name.lower()
    sig3 = tuple(a.lower() for a in argv[:3])
    sig2 = tuple(a.lower() for a in argv[:2])
    if exe == "tsc" and "--noEmit" in argv:
        return False
    if sig3 in BUILD_WRITE_SIGNATURES or sig2 in BUILD_WRITE_SIGNATURES or (exe,) in BUILD_WRITE_SIGNATURES:
        return True
    if exe in ("npm", "pnpm", "yarn") and len(argv) >= 3 and argv[1] == "run" and "build" in argv[2].lower():
        return True
    return False


def evaluate_shell_command(command: str, root: Path, rules: dict | None = None, *,
                           internet_allowed: bool = True) -> dict:
    """Evaluate a project shell command against hard safety walls and .fa-ki-agent.json rules."""
    if not isinstance(command, str) or not command.strip():
        return {"decision": "deny", "reason": "Befehl fehlt.", "argv": [], "readonly": False, "needsWrite": False}
    if FORBIDDEN_META_RE.search(command):
        return {
            "decision": "deny",
            "reason": "Shell-Verkettungen, Pipes oder Umleitungen (;, &&, ||, |, >, <, $()) sind aus Sicherheitsgründen gesperrt. Führe jeden Befehl einzeln aus.",
            "argv": [], "readonly": False, "needsWrite": False,
        }
    hard_raw = evaluate_hard_deny(command)
    if hard_raw:
        return {"decision": "deny", "reason": hard_raw, "argv": [], "readonly": False, "needsWrite": False}
    try:
        argv = shlex.split(command)
    except ValueError as exc:
        return {"decision": "deny", "reason": f"Ungültige Befehls-Syntax: {exc}", "argv": [], "readonly": False, "needsWrite": False}
    hard_argv = _check_argv_hard_deny(argv, internet_allowed=internet_allowed)
    if hard_argv:
        return {"decision": "deny", "reason": hard_argv, "argv": argv, "readonly": False, "needsWrite": False}

    active_rules = rules if rules is not None else load_project_rules(root)
    shell_rules = active_rules.get("shell") or {}
    normalized = " ".join(argv)
    readonly = _is_readonly_argv(argv)
    needs_write = _needs_project_write(argv)

    matched_deny = _matches_rule(normalized, argv, shell_rules.get("deny") or [])
    if matched_deny:
        return {
            "decision": "deny",
            "reason": f"Durch Projektregel gesperrt (.fa-ki-agent.json deny: '{matched_deny}').",
            "argv": argv, "readonly": readonly, "needsWrite": needs_write, "matchedRule": matched_deny,
        }

    matched_allow = _matches_rule(normalized, argv, shell_rules.get("allow") or [])
    if matched_allow:
        return {
            "decision": "allow",
            "reason": f"Durch Projektregel freigegeben (.fa-ki-agent.json allow: '{matched_allow}').",
            "argv": argv, "readonly": readonly, "needsWrite": needs_write, "matchedRule": matched_allow,
        }

    matched_ask = _matches_rule(normalized, argv, shell_rules.get("ask") or [])
    if matched_ask:
        return {
            "decision": "ask",
            "reason": f"Freigabe erforderlich (.fa-ki-agent.json ask: '{matched_ask}').",
            "argv": argv, "readonly": readonly, "needsWrite": needs_write, "matchedRule": matched_ask,
        }

    if readonly:
        return {
            "decision": "allow",
            "reason": "Lesender Projektbefehl automatisch in der Sandbox erlaubt.",
            "argv": argv, "readonly": True, "needsWrite": False, "matchedRule": None,
        }

    return {
        "decision": "ask",
        "reason": "Einzelfreigabe durch Nutzer erforderlich.",
        "argv": argv, "readonly": False, "needsWrite": needs_write, "matchedRule": None,
    }


def resolve_safe_argv(argv: list[str], root: Path) -> list[str]:
    """Resolve executable cleanly (preferring project .venv / node_modules/.bin / bundled runtimes)."""
    exe = argv[0]
    rest = argv[1:]
    if exe in ("python", "python3"):
        for cand in (root / ".venv/bin/python", root / "venv/bin/python"):
            if cand.is_file() and os.access(cand, os.X_OK):
                return [str(cand), "-u", *rest]
        return [sys.executable, "-I", "-B", "-u", *rest]
    if exe == "pytest":
        for cand in (root / ".venv/bin/pytest", root / "venv/bin/pytest"):
            if cand.is_file() and os.access(cand, os.X_OK):
                return [str(cand), *rest]
    if exe in ("tsc", "vitest", "eslint", "jest", "prettier", "biome"):
        local_bin = root / "node_modules/.bin" / exe
        if local_bin.is_file() and os.access(local_bin, os.X_OK):
            return [str(local_bin), *rest]
    if exe == "npx" and "--no-install" not in rest:
        rest = ["--no-install", *rest]
    search_path = os.environ.get("PATH", "") + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin"
    found = shutil.which(exe, path=search_path)
    if not found or not os.path.isabs(found):
        raise ValueError(f"Werkzeug '{exe}' ist auf diesem Mac nicht installiert.")
    return [found, *rest]


def run_sandboxed_command(argv: list[str], folder: Path, *, allow_project_write: bool = False,
                          timeout: int = DEFAULT_SHELL_TIMEOUT, stop_check=None) -> dict:
    """Run argv inside macOS sandbox-exec (offline, private app data hidden, writes strictly scoped)."""
    root = folder.resolve(strict=True)
    with tempfile.TemporaryDirectory(prefix="faki-shell-") as tmp:
        tmp_resolved = str(Path(tmp).resolve())
        write_clause = (
            '(allow file-write* (subpath (param "TEMP")) (subpath (param "PROJECT")) (literal "/dev/null"))'
            if allow_project_write else
            '(allow file-write* (subpath (param "TEMP")) (literal "/dev/null"))'
        )
        policy = (
            '(version 1)(allow default)(deny network*)(deny file-write*)'
            f'{write_clause}'
            '(deny file-read* (subpath (param "PRIVATE")))'
        )
        path_dirs = [
            str(root / "node_modules/.bin"),
            str(root / ".venv/bin"),
            os.path.dirname(sys.executable),
            os.environ.get("PATH", ""),
            "/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "/bin", "/usr/sbin", "/sbin",
        ]
        env = {
            "HOME": tmp_resolved,
            "TMPDIR": tmp_resolved,
            "PATH": ":".join(d for d in path_dirs if d),
            "LANG": "en_US.UTF-8",
            "CI": "1",
            "GIT_OPTIONAL_LOCKS": "0",
            "PYTHONUNBUFFERED": "1",
        }
        cmd = [
            "/usr/bin/sandbox-exec",
            "-D", f"TEMP={tmp_resolved}",
            "-D", f"PROJECT={root}",
            "-D", f"PRIVATE={HOME / '.local/share/fa-ki-agent'}",
            "-p", policy,
            *argv,
        ]
        if stop_check and stop_check():
            raise RuntimeError("Gestoppt.")
        with subprocess.Popen(cmd, cwd=root, env=env, stdin=subprocess.DEVNULL,
                              stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True) as proc:
            deadline = time.monotonic() + max(1, min(int(timeout), 180))
            tail = bytearray()
            reason = None
            try:
                os.set_blocking(proc.stdout.fileno(), False)
                while True:
                    if (stop_check and stop_check()) or time.monotonic() >= deadline:
                        reason = "Gestoppt." if (stop_check and stop_check()) else "Zeitlimit erreicht."
                        break
                    data = proc.stdout.read(65536)
                    if data:
                        tail.extend(data)
                        del tail[:-MAX_SHELL_OUTPUT]
                    elif proc.poll() is not None:
                        break
                    else:
                        time.sleep(0.05)
            finally:
                try:
                    os.killpg(proc.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                proc.wait()
            output = tail.decode("utf-8", errors="replace").replace("\0", "")
            return {"exit": proc.returncode, "reason": reason, "output": output}
