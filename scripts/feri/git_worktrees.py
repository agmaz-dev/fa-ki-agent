"""Isolated Git worktrees for parallel FA KI Agent Team helpers.

When 2+ team helpers with write permissions run in parallel inside a Git repository,
each helper receives its own detached Git worktree (carrying forward any current
uncommitted user edits so helpers see the live workspace state without colliding).
After parallel execution, non-conflicting helper changes are cleanly merged back
into the main project folder through the persistent Diff history, while overlapping
edits are surfaced as explicit conflict diffs for the Lead instead of silently
overwriting each other.
"""

from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import shutil
import subprocess
import uuid

MAX_MERGE_BYTES = 4 * 1024 * 1024
SHARED_DEP_DIRS = ("node_modules", ".venv", "venv")
SKIP_DIRTY_PREFIXES = (".git/", "node_modules/", ".venv/", "venv/", ".next/", "dist/", "build/", "__pycache__/")


def _git_env() -> dict[str, str]:
    return {
        "PATH": os.environ.get("PATH", "") + ":/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin",
        "GIT_OPTIONAL_LOCKS": "0",
    }


def _git_bin() -> str | None:
    return shutil.which("git", path=_git_env()["PATH"])


def can_use_worktrees(root: Path) -> bool:
    """Return True if root is a Git repository root (or inside one) with a valid HEAD commit."""
    git = _git_bin()
    if not git or not root.is_dir():
        return False
    try:
        top = subprocess.run(
            [git, "-C", str(root), "rev-parse", "--show-toplevel"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=_git_env(), timeout=3, text=True,
        )
        if top.returncode != 0 or not top.stdout.strip():
            return False
        # Only use worktrees when the active folder IS the git repo root (avoids subfolder path skew).
        if Path(top.stdout.strip()).resolve() != root.resolve():
            return False
        head = subprocess.run(
            [git, "-C", str(root), "rev-parse", "--verify", "HEAD"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=_git_env(), timeout=3, text=True,
        )
        return head.returncode == 0
    except (subprocess.SubprocessError, OSError):
        return False


def _parse_porcelain_z(raw: bytes) -> list[tuple[str, str]]:
    """Parse `git status --porcelain=v1 -z` entries into [(xy, rel_path), ...]."""
    entries: list[tuple[str, str]] = []
    parts = raw.split(b"\x00")
    idx = 0
    while idx < len(parts):
        item = parts[idx]
        idx += 1
        if len(item) < 4:
            continue
        xy = item[:2].decode("ascii", errors="replace")
        rel = item[3:].decode("utf-8", errors="surrogateescape")
        # For renames/copies in -z mode, the next NUL-delimited token is the source path.
        if xy[0] in ("R", "C") or xy[1] in ("R", "C"):
            idx += 1
        rel = rel.replace("\\", "/").lstrip("/")
        if rel:
            entries.append((xy, rel))
    return entries


def _safe_rel(base: Path, rel: str) -> Path | None:
    norm = rel.replace("\\", "/").strip("/")
    if not norm or norm.startswith("..") or "/../" in norm:
        return None
    parts = Path(norm).parts
    if any(p in ("", ".", "..") or p.lower() == ".git" for p in parts):
        return None
    target = (base / norm).resolve()
    base_res = base.resolve()
    if target != base_res and base_res not in target.parents:
        return None
    return target


def create_helper_worktree(root: Path, run_id: str, helper_id: str, base_dir: Path) -> dict:
    """Create a detached Git worktree for one helper, syncing any dirty user files and recording baseline hashes."""
    git = _git_bin()
    if not git:
        raise RuntimeError("git nicht verfügbar.")
    root_res = root.resolve()
    safe_run = re.sub(r"[^a-zA-Z0-9_-]", "_", str(run_id or "run"))[:32]
    safe_helper = re.sub(r"[^a-zA-Z0-9_-]", "_", str(helper_id or "h"))[:24]
    wt_parent = base_dir / safe_run
    wt_parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    wt_path = wt_parent / f"{safe_helper}-{uuid.uuid4().hex[:6]}"

    res = subprocess.run(
        [git, "-C", str(root_res), "worktree", "add", "--detach", str(wt_path), "HEAD"],
        stdout=subprocess.PIPE, stderr=subprocess.PIPE, env=_git_env(), timeout=20, text=True,
    )
    if res.returncode != 0:
        raise RuntimeError(f"Worktree konnte nicht erstellt werden: {(res.stderr or res.stdout).strip()[:200]}")

    baseline_hashes: dict[str, str | None] = {}
    injected_links: list[str] = []

    try:
        # 1. Carry forward any current dirty working-tree files so helpers see live uncommitted edits.
        st = subprocess.run(
            [git, "-C", str(root_res), "status", "--porcelain=v1", "-z", "--untracked-files=all"],
            stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=_git_env(), timeout=5,
        )
        if st.returncode == 0 and st.stdout:
            for xy, rel in _parse_porcelain_z(st.stdout):
                if rel.startswith(SKIP_DIRTY_PREFIXES) or any(p == ".git" for p in Path(rel).parts):
                    continue
                src = _safe_rel(root_res, rel)
                dst = _safe_rel(wt_path, rel)
                if src is None or dst is None:
                    continue
                if "D" in xy and not src.exists():
                    if dst.exists() and not dst.is_symlink():
                        dst.unlink(missing_ok=True)
                    baseline_hashes[rel] = None
                elif src.is_file() and not src.is_symlink():
                    try:
                        size = src.stat().st_size
                        if size > MAX_MERGE_BYTES:
                            continue
                        data = src.read_bytes()
                        dst.parent.mkdir(parents=True, exist_ok=True)
                        dst.write_bytes(data)
                        shutil.copymode(src, dst)
                        baseline_hashes[rel] = hashlib.sha256(data).hexdigest()
                    except OSError:
                        continue

        # 2. Symlink large untracked dependency dirs (node_modules, .venv) so tests/LSP work immediately.
        for dep in SHARED_DEP_DIRS:
            src_dep = root_res / dep
            dst_dep = wt_path / dep
            if src_dep.is_dir() and not src_dep.is_symlink() and not dst_dep.exists():
                try:
                    dst_dep.symlink_to(src_dep)
                    injected_links.append(dep)
                except OSError:
                    pass
    except Exception:
        cleanup_worktree(root_res, wt_path, injected_links)
        raise

    return {
        "root": root_res,
        "path": wt_path.resolve(),
        "helperId": helper_id,
        "baseline": baseline_hashes,
        "links": injected_links,
    }


def collect_worktree_changes(wt_info: dict) -> list[dict]:
    """Return text file changes created/modified/deleted by the helper inside its worktree."""
    git = _git_bin()
    wt_path: Path = wt_info["path"]
    baseline: dict[str, str | None] = wt_info.get("baseline") or {}
    links: set[str] = set(wt_info.get("links") or [])
    if not git or not wt_path.is_dir():
        return []

    st = subprocess.run(
        [git, "-C", str(wt_path), "status", "--porcelain=v1", "-z", "--untracked-files=all"],
        stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=_git_env(), timeout=8,
    )
    if st.returncode != 0:
        return []

    changes: list[dict] = []
    seen: set[str] = set()
    for xy, rel in _parse_porcelain_z(st.stdout):
        if rel in seen:
            continue
        seen.add(rel)
        first_part = Path(rel).parts[0] if Path(rel).parts else ""
        if first_part in links or first_part == ".git" or rel.startswith(SKIP_DIRTY_PREFIXES):
            continue
        target = _safe_rel(wt_path, rel)
        if target is None or target.is_symlink():
            continue
        if not target.exists():
            # Only report deletion if it wasn't already deleted in the pre-run baseline.
            if rel in baseline and baseline[rel] is None:
                continue
            changes.append({"path": rel, "action": "delete", "bytes": b"", "text": "", "sha256": None})
            continue
        if not target.is_file():
            continue
        try:
            if target.stat().st_size > MAX_MERGE_BYTES:
                continue
            data = target.read_bytes()
        except OSError:
            continue
        digest = hashlib.sha256(data).hexdigest()
        # Skip pre-existing dirty files that the helper did NOT modify.
        if rel in baseline and baseline[rel] == digest:
            continue
        try:
            text = data.decode("utf-8")
        except UnicodeDecodeError:
            continue
        if "\0" in text:
            continue
        changes.append({
            "path": rel,
            "action": "upsert",
            "bytes": data,
            "text": text,
            "sha256": digest,
        })
    return changes


def cleanup_worktree(root: Path, wt_path: Path, injected_links: list[str] | None = None) -> None:
    """Safely remove injected dependency symlinks and prune the Git worktree."""
    for dep in (injected_links or []):
        link_path = wt_path / dep
        try:
            if link_path.is_symlink():
                link_path.unlink()
        except OSError:
            pass
    git = _git_bin()
    if git and root.is_dir():
        try:
            subprocess.run(
                [git, "-C", str(root), "worktree", "remove", "--force", str(wt_path)],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=_git_env(), timeout=10,
            )
        except (subprocess.SubprocessError, OSError):
            pass
    if wt_path.exists():
        shutil.rmtree(wt_path, ignore_errors=True)
    if git and root.is_dir():
        try:
            subprocess.run(
                [git, "-C", str(root), "worktree", "prune"],
                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, env=_git_env(), timeout=5,
            )
        except (subprocess.SubprocessError, OSError):
            pass
    # Clean up empty parent run folder if nothing remains.
    try:
        parent = wt_path.parent
        if parent.is_dir() and not any(parent.iterdir()):
            parent.rmdir()
    except OSError:
        pass
