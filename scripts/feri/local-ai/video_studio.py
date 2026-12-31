"""FA KI Agent – Lokales KI-Video-Studio & autonomer Regisseur (LTX-2.5 / Phosphene).

Verwaltet eine dauerhafte Video-Warteschlange unter ~/.local/share/fa-ki-agent/video-studio/
und speichert fertige MP4-Videos (bei mehreren Szenen automatisch per FFmpeg zusammengefügt)
in ~/Movies/FA-KI-Agent-Videos/.

Kernprinzipien:
- Ein gestarteter Video-Render läuft IMMER ungestört bis zum Ende durch (keine Zwischenpause,
  kein Abbruch mitten im Render).
- Während Szene N rendert, bereitet das lokale Wächter-Modell vorab den Regie-Prompt für
  Szene N+1 vor (Lookahead), sodass Szene N+1 ohne Leerlauf direkt startet.
- Figuren-Konsistenz: Hochgeladene Referenzfotos werden in Szene 1 direkt als Vorlage genutzt
  und zusammen mit dem letzten Einzelbild jeder fertigen Szene an Folgeszenen weitergereicht.
- Unterstützt sowohl direktes freies Open-Source MLX (`mlx-video` / `ltx-2-mlx`, 0 €, kein Abo)
  als auch das eingebettete MIT-GitHub-Studio Phosphene auf http://127.0.0.1:8198.
"""

from __future__ import annotations

import base64
import http.client
import json
import os
import re
import shutil
import socket
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any, Callable, Optional

HOME = Path.home()
DATA_ROOT = HOME / ".local/share/fa-ki-agent/video-studio"
JOBS_FILE = DATA_ROOT / "jobs.json"
SETTINGS_FILE = DATA_ROOT / "settings.json"
REFS_DIR = DATA_ROOT / "refs"
SCENES_DIR = DATA_ROOT / "scenes"
OUTPUT_DIR = HOME / "Movies/FA-KI-Agent-Videos"
PHOSPHENE_DIR = HOME / ".local/share/fa-ki-agent/phosphene"
PHOSPHENE_URL = "http://127.0.0.1:8198"
PHOSPHENE_PORT = 8198
PHOSPHENE_MAC_APP_SUPPORT = HOME / "Library/Application Support/Phosphene"
PHOSPHENE_DISCOVERY_DIR = HOME / ".phosphene/servers"
PHOSPHENE_MAC_APPS = (
    Path("/Applications/Phosphene.app"),
    HOME / "Applications/Phosphene.app",
)
LTX_VENV_DIR = DATA_ROOT / "venv"

DEFAULT_RESOLUTIONS = {
    "704x480": (704, 480),
    "768x512": (768, 512),
    "1280x704": (1280, 704),
    "1920x1088": (1920, 1088),
}

DEFAULT_SETTINGS = {
    "watcherModel": "",
    "resolution": "704x480",
    "durationSeconds": 5,
    "fps": 24,
    "ltxModelRepo": "mlx-community/ltx-2.5-mlx-q8",
    "preferredEngine": "auto",  # auto | mlx-video | ltx-2-mlx | phosphene
    "keepCharacterConsistent": True,
}

_lock = threading.RLock()
_jobs: list[dict[str, Any]] = []
_settings: dict[str, Any] = dict(DEFAULT_SETTINGS)
_loaded = False
_worker_thread: Optional[threading.Thread] = None
_wake_event = threading.Event()
_setup_state: dict[str, Any] = {
    "running": False,
    "target": "",
    "status": "idle",
    "log": "",
    "error": None,
}
_phosphene_proc: Optional[subprocess.Popen] = None
_local_chat_fn: Optional[Callable[[str, list[dict[str, Any]]], str]] = None
_list_models_fn: Optional[Callable[[], list[dict[str, Any]]]] = None


def configure_hooks(
    *,
    local_chat: Optional[Callable[[str, list[dict[str, Any]]], str]] = None,
    list_models: Optional[Callable[[], list[dict[str, Any]]]] = None,
) -> None:
    """Connects local-ai's model list and fast local chat helper."""
    global _local_chat_fn, _list_models_fn
    if local_chat is not None:
        _local_chat_fn = local_chat
    if list_models is not None:
        _list_models_fn = list_models


def _ensure_dirs() -> None:
    for d in (DATA_ROOT, REFS_DIR, SCENES_DIR, OUTPUT_DIR):
        d.mkdir(parents=True, exist_ok=True)


def _atomic_write_json(path: Path, payload: Any) -> None:
    _ensure_dirs()
    tmp = path.with_suffix(".tmp")
    tmp.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    tmp.replace(path)


def _load_state() -> None:
    global _loaded, _jobs, _settings
    with _lock:
        if _loaded:
            return
        _ensure_dirs()
        if SETTINGS_FILE.is_file():
            try:
                saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
                if isinstance(saved, dict):
                    _settings = {**DEFAULT_SETTINGS, **saved}
            except (OSError, ValueError):
                pass
        if JOBS_FILE.is_file():
            try:
                saved_jobs = json.loads(JOBS_FILE.read_text(encoding="utf-8"))
                if isinstance(saved_jobs, list):
                    for job in saved_jobs:
                        if isinstance(job, dict) and job.get("status") == "rendering":
                            # Recover cleanly after an app restart
                            job["status"] = "queued"
                            for sc in job.get("scenes") or []:
                                if sc.get("status") == "rendering":
                                    sc["status"] = "queued"
                    _jobs = [j for j in saved_jobs if isinstance(j, dict)]
            except (OSError, ValueError):
                pass
        _loaded = True


def _save_jobs() -> None:
    with _lock:
        _atomic_write_json(JOBS_FILE, _jobs[-100:])


def _save_settings() -> None:
    with _lock:
        _atomic_write_json(SETTINGS_FILE, _settings)


def _slug(text: str) -> str:
    clean = re.sub(r"[^a-zA-Z0-9_-]+", "_", (text or "").strip().lower()).strip("_")
    return (clean[:36] or "video")


def _ffmpeg_bin() -> Optional[str]:
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg  # type: ignore

        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception:
        return None


def _frames_for_duration(seconds: int, fps: int = 24) -> int:
    """LTX-2.x requires frame count = 8*k + 1."""
    raw = max(25, int(round(seconds * fps)))
    k = max(3, int(round((raw - 1) / 8.0)))
    return k * 8 + 1


def parse_resolution(value: str) -> tuple[int, int]:
    key = (value or "").strip().lower()
    if key in DEFAULT_RESOLUTIONS:
        return DEFAULT_RESOLUTIONS[key]
    m = re.fullmatch(r"(\d{3,4})\s*[x×]\s*(\d{3,4})", key)
    if m:
        w = max(256, min(1920, (int(m.group(1)) // 32) * 32))
        h = max(256, min(1088, (int(m.group(2)) // 32) * 32))
        return w, h
    return 704, 480


def _port_open(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.35):
            return True
    except OSError:
        return False


def _detect_ltx_runner() -> Optional[dict[str, str]]:
    """Finds an installed local LTX-2.5 MLX runner (free open-source, zero API)."""
    candidates_py = [
        LTX_VENV_DIR / "bin/python3",
        LTX_VENV_DIR / "bin/python",
        Path(sys.executable),
    ]
    for py in candidates_py:
        if not py.is_file() or not os.access(py, os.X_OK):
            continue
        for kind, mod in (("ltx-2-mlx", "ltx_2_mlx"), ("mlx-video", "mlx_video")):
            try:
                res = subprocess.run(
                    [str(py), "-c", f"import {mod}"],
                    capture_output=True,
                    timeout=5,
                )
                if res.returncode == 0:
                    return {"kind": kind, "python": str(py)}
            except Exception:
                continue
    for cli_name in ("ltx-2-mlx", "mlx_video"):
        exe = shutil.which(cli_name)
        if exe:
            return {"kind": cli_name.replace("_", "-"), "cli": exe}
    return None


def _pid_alive(pid: Any) -> bool:
    if isinstance(pid, bool):
        return False
    try:
        pid_int = int(pid)
    except (TypeError, ValueError, OverflowError):
        return False
    if pid_int <= 0:
        return False
    try:
        os.kill(pid_int, 0)
    except (ProcessLookupError, OverflowError):
        return False
    except PermissionError:
        return True
    return True


def _probe_phosphene_url(url: str, timeout: float = 1.2) -> Optional[dict[str, Any]]:
    """Checks whether a live Phosphene studio answers at `url`."""
    import urllib.request
    base = url.rstrip("/")
    for path in ("/agents/info", "/status"):
        try:
            with urllib.request.urlopen(base + path, timeout=timeout) as resp:
                if resp.status != 200:
                    continue
                data = json.loads(resp.read().decode("utf-8", "replace") or "{}")
                if isinstance(data, dict) and (
                    data.get("app") == "phosphene"
                    or "queue" in data
                    or "history" in data
                    or "running" in data
                ):
                    return data
        except Exception:
            continue
    return None


def _discover_phosphene_server() -> Optional[dict[str, Any]]:
    """Finds a running Phosphene Mac App or MIT web studio via ~/.phosphene/servers/*.json or local ports."""
    explicit = (os.environ.get("PHOSPHENE_URL") or "").strip().rstrip("/")
    if explicit:
        info = _probe_phosphene_url(explicit)
        if info is not None:
            return {"url": explicit, "source": "env", "info": info}
    seen: set[str] = set()
    try:
        records = sorted(
            PHOSPHENE_DISCOVERY_DIR.glob("*.json"),
            key=lambda p: p.stat().st_mtime,
            reverse=True,
        )
    except OSError:
        records = []
    for rec_file in records:
        try:
            rec = json.loads(rec_file.read_text(encoding="utf-8"))
        except (OSError, ValueError):
            continue
        if not isinstance(rec, dict) or rec.get("app") != "phosphene" or not rec.get("url"):
            continue
        url = str(rec["url"]).rstrip("/")
        if url in seen or not _pid_alive(rec.get("pid")):
            continue
        seen.add(url)
        info = _probe_phosphene_url(url)
        if info is not None:
            return {"url": url, "source": "discovery", "record": rec, "info": info}
    for port in (PHOSPHENE_PORT, 8199, *range(8930, 8945)):
        url = f"http://127.0.0.1:{port}"
        if url in seen or not _port_open(port):
            continue
        seen.add(url)
        info = _probe_phosphene_url(url)
        if info is not None:
            return {"url": url, "source": "port", "info": info}
    return None


def _phosphene_mac_app() -> Optional[Path]:
    for app in PHOSPHENE_MAC_APPS:
        if app.is_dir():
            return app
    return None


def _list_phosphene_models() -> list[str]:
    models_dir = PHOSPHENE_MAC_APP_SUPPORT / "models"
    try:
        if not models_dir.is_dir():
            return []
        return sorted(
            p.name
            for p in models_dir.iterdir()
            if p.is_dir() and not p.name.startswith(".") and p.name not in ("characters", "tae")
        )
    except OSError:
        return []


def _phosphene_install_dir() -> Optional[Path]:
    for candidate in (
        PHOSPHENE_DIR,
        HOME / "pinokio/api/phosphene.git/app",
        HOME / "Applications/Phosphene.app/Contents/Resources/app",
        Path("/Applications/Phosphene.app/Contents/Resources/app"),
    ):
        if (candidate / "mlx_ltx_panel.py").is_file():
            return candidate
    app_root = PHOSPHENE_MAC_APP_SUPPORT / "app"
    try:
        if app_root.is_dir():
            versions = sorted((p for p in app_root.iterdir() if p.is_dir()), key=lambda p: p.name, reverse=True)
            for ver in versions:
                if (ver / "agents/phosphene_client.py").is_file() or (ver / "mlx_ltx_panel.py").is_file():
                    return ver
    except OSError:
        pass
    return None


def engine_status() -> dict[str, Any]:
    _load_state()
    ltx = _detect_ltx_runner()
    phosphene_dir = _phosphene_install_dir()
    phosphene_app = _phosphene_mac_app()
    phosphene_models = _list_phosphene_models()
    live_phosphene = _discover_phosphene_server()
    phosphene_running = live_phosphene is not None
    phosphene_url = live_phosphene["url"] if live_phosphene else PHOSPHENE_URL
    phosphene_mcp = (
        str(phosphene_dir / "agents/phosphene_mcp.py")
        if phosphene_dir and (phosphene_dir / "agents/phosphene_mcp.py").is_file()
        else None
    )
    ffmpeg = _ffmpeg_bin()
    phosphene_ready = phosphene_running or (phosphene_app is not None and len(phosphene_models) > 0)
    ready = bool(phosphene_ready or ltx)
    active_backend = "phosphene" if phosphene_ready else (ltx["kind"] if ltx else None)
    return {
        "ready": ready,
        "activeBackend": active_backend,
        "ltxInstalled": bool(ltx),
        "ltxBackend": ltx,
        "phospheneInstalled": bool(phosphene_dir or phosphene_app),
        "phospheneAppInstalled": bool(phosphene_app),
        "phospheneModels": phosphene_models,
        "phospheneModelsCount": len(phosphene_models),
        "phospheneDir": str(phosphene_dir) if phosphene_dir else (str(phosphene_app) if phosphene_app else None),
        "phospheneRunning": phosphene_running,
        "phospheneUrl": phosphene_url,
        "phospheneMcpPath": phosphene_mcp,
        "ffmpegAvailable": bool(ffmpeg),
        "setup": dict(_setup_state),
    }


def pick_default_watcher_model() -> str:
    """Picks the fastest installed small/A3B MLX model so watching & prompting stays < 1 s."""
    _load_state()
    configured = str(_settings.get("watcherModel") or "").strip()
    if configured:
        return configured
    if _list_models_fn is None:
        return ""
    try:
        models = _list_models_fn() or []
    except Exception:
        return ""
    if not models:
        return ""

    def _score(m: dict[str, Any]) -> tuple[int, int]:
        name = str(m.get("name") or m.get("id") or "").lower()
        size = int(m.get("sizeBytes") or 10**12)
        # Strongly prefer fast 3B-active MoE or small 4B-14B models without forced thinking
        if "qwen4-35b-a3b" in name and "4" in name or "oq4" in name:
            return (0, size)
        if "a3b" in name or "cascade-3-30b" in name:
            return (1, size)
        if "nemochonk" in name or "120b" in name or "422b" in name:
            return (5, size)
        return (2, size)

    chosen = min(models, key=_score)
    return str(chosen.get("path") or chosen.get("id") or "")


def _build_watcher_prompt(
    user_request: str,
    scene_index: int,
    target_scenes: int,
    continuous: bool,
    previous_prompts: list[str],
    has_reference_images: bool,
) -> list[dict[str, str]]:
    total_label = "endless series" if continuous else f"{target_scenes} scenes"
    char_note = (
        "CRITICAL: The user supplied a character reference photo. Explicitly preserve the EXACT face, "
        "hair, clothing, and age of the character from the reference photo in every shot."
        if has_reference_images
        else "Keep the main character's visual appearance, clothing, and setting consistent across every scene."
    )
    prev_block = (
        "\nPrevious scene prompts (continue seamlessly from the last shot):\n"
        + "\n".join(f"- Scene {idx + 1}: {p}" for idx, p in enumerate(previous_prompts[-4:]))
        if previous_prompts
        else ""
    )
    system = (
        "You are an autonomous film director for LTX-2.5 (22B audio-video model). "
        "Given the user's German or English concept, write ONE single rich English visual+audio director prompt "
        "for the requested scene (2 to 4 sentences, no bullets, no markdown, no intro, no explanations). "
        "Include: subject and exact appearance, concrete physical action, camera movement, lighting/atmosphere, "
        "and synchronized sound effects or short spoken dialogue. "
        + char_note
    )
    user = (
        f"Overall video concept: {user_request}\n"
        f"Write the director prompt for Scene {scene_index} of {total_label}.{prev_block}\n"
        "Output ONLY the final English prompt text."
    )
    return [{"role": "system", "content": system}, {"role": "user", "content": user}]


def generate_scene_prompt(
    user_request: str,
    scene_index: int,
    target_scenes: int,
    continuous: bool,
    previous_prompts: list[str],
    has_reference_images: bool,
    watcher_model: str = "",
) -> str:
    """Uses the fast local Watcher LLM (thinking OFF) to author a cinematic LTX-2.5 prompt."""
    model = watcher_model.strip() or pick_default_watcher_model()
    messages = _build_watcher_prompt(
        user_request,
        scene_index,
        target_scenes,
        continuous,
        previous_prompts,
        has_reference_images,
    )
    if _local_chat_fn is not None and model:
        try:
            reply = (_local_chat_fn(model, messages) or "").strip()
            # Strip any accidental <think> or [THINK] wrappers
            reply = re.sub(r"(?:<think>|\[THINK\])[\s\S]*?(?:</think>|\[/THINK\])", "", reply, flags=re.I).strip()
            reply = reply.strip('"\' \n')
            if len(reply) >= 15:
                return reply
        except Exception:
            pass
    # Deterministic fallback when no local LLM is available
    continuation = f" Seamless continuation shot {scene_index}." if scene_index > 1 else ""
    char_hint = " Maintaining the exact character appearance from the reference photo." if has_reference_images else ""
    return (
        f"Cinematic 24fps film shot of: {user_request}.{continuation}{char_hint} "
        "Smooth natural camera motion, realistic lighting, synchronized ambient sound."
    )


def _extract_last_frame(video_path: Path, out_image: Path) -> Optional[Path]:
    ffmpeg = _ffmpeg_bin()
    if not ffmpeg or not video_path.is_file():
        return None
    try:
        subprocess.run(
            [
                ffmpeg, "-y", "-nostdin", "-v", "error",
                "-sseof", "-0.12", "-i", str(video_path),
                "-frames:v", "1", "-q:v", "2", str(out_image),
            ],
            check=True,
            capture_output=True,
            timeout=30,
        )
        return out_image if out_image.is_file() else None
    except Exception:
        return None


def merge_scenes_ffmpeg(scene_paths: list[Path], output_path: Path) -> Path:
    """Concatenates all finished scene MP4s (video + audio) into ONE single finished MP4."""
    valid = [p for p in scene_paths if p.is_file() and p.stat().st_size > 0]
    if not valid:
        raise RuntimeError("Keine fertigen Szenen-Dateien zum Zusammenfügen vorhanden.")
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if len(valid) == 1:
        shutil.copy2(valid[0], output_path)
        return output_path
    ffmpeg = _ffmpeg_bin()
    if not ffmpeg:
        raise RuntimeError("FFmpeg fehlt zum automatischen Zusammenfügen der Szenen.")
    list_file = output_path.with_suffix(".concat.txt")
    lines = [f"file '{str(p).replace(chr(39), chr(39) + chr(92) + chr(39) + chr(39))}'" for p in valid]
    list_file.write_text("\n".join(lines) + "\n", encoding="utf-8")
    tmp_out = output_path.with_suffix(".tmp.mp4")
    try:
        # Fast lossless stream copy first
        res = subprocess.run(
            [
                ffmpeg, "-y", "-nostdin", "-v", "error",
                "-f", "concat", "-safe", "0", "-i", str(list_file),
                "-c", "copy", "-movflags", "+faststart", str(tmp_out),
            ],
            capture_output=True,
            text=True,
            timeout=180,
        )
        if res.returncode != 0 or not tmp_out.is_file() or tmp_out.stat().st_size == 0:
            # Clean re-encode fallback so mixed audio/video codecs always merge seamlessly
            subprocess.run(
                [
                    ffmpeg, "-y", "-nostdin", "-v", "error",
                    "-f", "concat", "-safe", "0", "-i", str(list_file),
                    "-c:v", "libx264", "-preset", "fast", "-crf", "18",
                    "-c:a", "aac", "-b:a", "192k",
                    "-movflags", "+faststart", str(tmp_out),
                ],
                check=True,
                capture_output=True,
                text=True,
                timeout=300,
            )
        tmp_out.replace(output_path)
        return output_path
    finally:
        list_file.unlink(missing_ok=True)
        tmp_out.unlink(missing_ok=True)


def _phosphene_upload_image(base_url: str, image_path: Path) -> str:
    import mimetypes
    import urllib.request

    boundary = "----fakiPhosphene" + uuid.uuid4().hex
    mime = mimetypes.guess_type(str(image_path))[0] or "image/png"
    raw_file = image_path.read_bytes()
    body = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="image"; filename="{image_path.name}"\r\n'
        f"Content-Type: {mime}\r\n\r\n"
    ).encode("utf-8") + raw_file + f"\r\n--{boundary}--\r\n".encode("utf-8")
    req = urllib.request.Request(
        base_url.rstrip("/") + "/upload",
        data=body,
        method="POST",
        headers={"Content-Type": f"multipart/form-data; boundary={boundary}"},
    )
    with urllib.request.urlopen(req, timeout=120) as resp:
        doc = json.loads(resp.read().decode("utf-8", "replace") or "{}")
    uploaded = doc.get("path") if isinstance(doc, dict) else None
    if not uploaded:
        raise RuntimeError(f"Phosphene hat das Referenzbild {image_path.name} nicht angenommen.")
    return str(uploaded)


def _phosphene_extract_outputs(row: dict[str, Any]) -> list[str]:
    outputs: list[str] = []
    for key in ("output", "output_path", "video_path", "path", "file"):
        val = row.get(key)
        if isinstance(val, str) and val.strip():
            outputs.append(val.strip())
    for key in ("outputs", "files"):
        val = row.get(key)
        if isinstance(val, list):
            for item in val:
                if isinstance(item, str) and item.strip():
                    outputs.append(item.strip())
                elif isinstance(item, dict) and isinstance(item.get("path"), str):
                    outputs.append(item["path"].strip())
    seen: set[str] = set()
    return [o for o in outputs if not (o in seen or seen.add(o))]


def _render_scene_via_phosphene(
    base_url: str,
    *,
    prompt: str,
    duration_seconds: int,
    output_path: Path,
    anchor_image: Optional[Path],
) -> Path:
    """Renders one complete scene through the user's installed Phosphene studio (0 GB duplicate downloads)."""
    import urllib.parse
    import urllib.request

    base = base_url.rstrip("/")
    form: dict[str, str] = {
        "prompt": prompt,
        "engine": "ltx",
        "mode": "i2v" if (anchor_image and anchor_image.is_file()) else "t2v",
        "duration": str(max(3, int(duration_seconds))),
        "open_when_done": "off",
        "preset_label": "FA KI Agent",
    }
    if anchor_image and anchor_image.is_file():
        form["image"] = _phosphene_upload_image(base, anchor_image)
    encoded = urllib.parse.urlencode(form).encode("utf-8")
    req = urllib.request.Request(
        base + "/queue/add",
        data=encoded,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(req, timeout=60) as resp:
        queued = json.loads(resp.read().decode("utf-8", "replace") or "{}")
    job_id = str((queued.get("id") if isinstance(queued, dict) else None) or ((queued.get("job") or {}).get("id") if isinstance(queued, dict) else "") or "")
    if not job_id:
        raise RuntimeError(f"Phosphene hat keine Job-ID zurückgegeben: {queued}")

    deadline = time.time() + 1800
    final_row: Optional[dict[str, Any]] = None
    while time.time() < deadline:
        with urllib.request.urlopen(base + "/status", timeout=30) as resp:
            status_doc = json.loads(resp.read().decode("utf-8", "replace") or "{}")
        row = None
        if isinstance(status_doc, dict):
            running = status_doc.get("running")
            running_list = [running] if isinstance(running, dict) else (running if isinstance(running, list) else [])
            for group in (running_list, status_doc.get("queue") or [], status_doc.get("history") or []):
                for item in group:
                    if isinstance(item, dict) and str(item.get("id") or "") == job_id:
                        row = item
                        break
                if row is not None:
                    break
        if row is not None:
            st = str(row.get("status") or "").lower()
            if st in ("done", "failed", "cancelled", "stopped", "error"):
                final_row = row
                break
        time.sleep(2.5)

    if final_row is None:
        raise RuntimeError("Zeitüberschreitung beim Warten auf Phosphene.")
    if str(final_row.get("status") or "").lower() != "done":
        raise RuntimeError(str(final_row.get("error") or f"Phosphene-Render beendet mit Status: {final_row.get('status')}"))

    outputs = _phosphene_extract_outputs(final_row)
    if not outputs:
        raise RuntimeError("Phosphene hat keine fertige Videodatei gemeldet.")
    src = outputs[0]
    src_path = Path(src)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    if src_path.is_file():
        shutil.copy2(src_path, output_path)
    else:
        with urllib.request.urlopen(base + "/file?path=" + urllib.parse.quote(src), timeout=300) as resp:
            output_path.write_bytes(resp.read())
    if not output_path.is_file() or output_path.stat().st_size == 0:
        raise RuntimeError("Die von Phosphene gelieferte MP4-Datei ist leer.")
    return output_path


def _render_single_scene(
    *,
    prompt: str,
    width: int,
    height: int,
    frames: int,
    fps: int,
    output_path: Path,
    anchor_image: Optional[Path],
    model_repo: str,
) -> Path:
    """Runs one full LTX-2.5 MLX render to completion (never interrupted mid-render)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    preferred = str(_settings.get("preferredEngine") or "auto").strip().lower()
    if preferred in ("auto", "phosphene"):
        live = _discover_phosphene_server()
        if live is None and _phosphene_mac_app() is not None and _list_phosphene_models():
            started = start_phosphene_studio()
            if started.get("running") and started.get("url"):
                live = {"url": str(started["url"])}
        if live is not None:
            duration_s = max(3, int(round(frames / max(1, fps))))
            return _render_scene_via_phosphene(
                live["url"],
                prompt=prompt,
                duration_seconds=duration_s,
                output_path=output_path,
                anchor_image=anchor_image,
            )
    runner = _detect_ltx_runner()
    if runner is None:
        raise RuntimeError(
            "Weder Phosphene noch eine lokale LTX-2.5 MLX-Engine ist bereit. Bitte öffne Phosphene "
            "oder richte im Reiter „Videos“ die Engine ein."
        )
    if runner["kind"] == "ltx-2-mlx":
        cmd = (
            [runner["cli"]]
            if "cli" in runner
            else [runner["python"], "-m", "ltx_2_mlx"]
        ) + [
            "generate",
            "--model", model_repo,
            "--prompt", prompt,
            "--distilled",
            "--width", str(width),
            "--height", str(height),
            "--frames", str(frames),
            "--frame-rate", str(fps),
            "--output", str(output_path),
        ]
        if anchor_image and anchor_image.is_file():
            cmd.extend(["--image", str(anchor_image)])
    else:
        cmd = (
            [runner["cli"]]
            if "cli" in runner
            else [runner["python"], "-m", "mlx_video.ltx_2.generate"]
        ) + [
            "--prompt", prompt,
            "-n", str(frames),
            "--width", str(width),
            "--height", str(height),
            "--output-path", str(output_path),
        ]
        if anchor_image and anchor_image.is_file():
            cmd.extend(["--image", str(anchor_image)])

    res = subprocess.run(cmd, capture_output=True, text=True, timeout=1800)
    if res.returncode != 0:
        err = (res.stderr or res.stdout or "Render fehlgeschlagen").strip()
        raise RuntimeError(err[-500:])
    if not output_path.is_file() or output_path.stat().st_size == 0:
        # Some CLIs write into output directory with a generated filename
        mp4s = sorted(output_path.parent.glob("*.mp4"), key=lambda p: p.stat().st_mtime, reverse=True)
        if mp4s:
            shutil.copy2(mp4s[0], output_path)
    if not output_path.is_file():
        raise RuntimeError("Die Video-Engine hat keine MP4-Datei erzeugt.")
    return output_path


def _process_job(job_id: str) -> None:
    while True:
        with _lock:
            job = next((j for j in _jobs if j["id"] == job_id), None)
            if not job or job["status"] in ("done", "error", "cancelled"):
                return
            scenes: list[dict[str, Any]] = job.setdefault("scenes", [])
            done_scenes = [s for s in scenes if s.get("status") == "done"]
            target = int(job.get("targetScenes") or 1)
            continuous = bool(job.get("continuous"))
            stop_after_current = bool(job.get("stopAfterCurrent"))

            if stop_after_current and len(done_scenes) > 0:
                job["status"] = "done"
                job["finishedAt"] = time.time()
                _save_jobs()
                return
            if not continuous and len(done_scenes) >= target:
                job["status"] = "done"
                job["finishedAt"] = time.time()
                _save_jobs()
                return

            scene_idx = len(done_scenes) + 1
            job["status"] = "rendering"
            job["currentSceneIndex"] = scene_idx
            job["updatedAt"] = time.time()

            # Use lookahead pre-generated prompt if already ready (0 ms pause!)
            lookahead = job.pop("lookaheadPrompt", None)
            job["lookaheadPromptReady"] = False
            user_prompt = str(job["prompt"])
            watcher_model = str(job.get("watcherModel") or "")
            refs = [Path(p) for p in (job.get("referenceImages") or []) if p]
            width, height = parse_resolution(str(job.get("resolution") or _settings["resolution"]))
            duration_s = int(job.get("durationSeconds") or _settings["durationSeconds"])
            fps = int(_settings.get("fps") or 24)
            frames = _frames_for_duration(duration_s, fps)
            model_repo = str(_settings.get("ltxModelRepo") or DEFAULT_SETTINGS["ltxModelRepo"])
            prev_prompts = [str(s.get("directorPrompt") or "") for s in done_scenes if s.get("directorPrompt")]
            last_frame_path = Path(job["lastFramePath"]) if job.get("lastFramePath") else None
            _save_jobs()

        director_prompt = lookahead or generate_scene_prompt(
            user_prompt,
            scene_idx,
            target,
            continuous,
            prev_prompts,
            bool(refs),
            watcher_model,
        )

        scene_entry = {
            "index": scene_idx,
            "status": "rendering",
            "directorPrompt": director_prompt,
            "startedAt": time.time(),
            "finishedAt": None,
            "videoPath": None,
            "error": None,
        }
        with _lock:
            job = next((j for j in _jobs if j["id"] == job_id), None)
            if not job:
                return
            job["scenes"] = [s for s in job["scenes"] if s.get("index") != scene_idx] + [scene_entry]
            _save_jobs()

        # Lookahead: while Scene N is rendering, prepare Scene N+1 prompt in parallel -> 0 s gap!
        should_lookahead = continuous or (scene_idx < target)
        lookahead_result: dict[str, Optional[str]] = {"prompt": None}
        lookahead_thread: Optional[threading.Thread] = None
        if should_lookahead:
            def _run_lookahead():
                nxt = generate_scene_prompt(
                    user_prompt,
                    scene_idx + 1,
                    target,
                    continuous,
                    [*prev_prompts, director_prompt],
                    bool(refs),
                    watcher_model,
                )
                lookahead_result["prompt"] = nxt
                with _lock:
                    j = next((item for item in _jobs if item["id"] == job_id), None)
                    if j:
                        j["lookaheadPrompt"] = nxt
                        j["lookaheadPromptReady"] = True
                        _save_jobs()

            lookahead_thread = threading.Thread(target=_run_lookahead, daemon=True)
            lookahead_thread.start()

        # Anchor frame for visual/character consistency:
        # Scene 1 uses uploaded reference photo; Scene N>1 chains last frame (or ref photo if missing)
        anchor: Optional[Path] = None
        if scene_idx == 1 and refs:
            anchor = refs[0]
        elif last_frame_path and last_frame_path.is_file():
            anchor = last_frame_path
        elif refs:
            anchor = refs[0]

        scene_dir = SCENES_DIR / job_id
        scene_out = scene_dir / f"scene_{scene_idx:03d}.mp4"
        try:
            rendered = _render_single_scene(
                prompt=director_prompt,
                width=width,
                height=height,
                frames=frames,
                fps=fps,
                output_path=scene_out,
                anchor_image=anchor,
                model_repo=model_repo,
            )
            extracted_last = _extract_last_frame(rendered, scene_dir / f"last_frame_{scene_idx:03d}.png")
            if lookahead_thread is not None:
                lookahead_thread.join(timeout=5.0)

            with _lock:
                job = next((j for j in _jobs if j["id"] == job_id), None)
                if not job:
                    return
                for sc in job["scenes"]:
                    if sc.get("index") == scene_idx:
                        sc["status"] = "done"
                        sc["videoPath"] = str(rendered)
                        sc["finishedAt"] = time.time()
                if extracted_last:
                    job["lastFramePath"] = str(extracted_last)
                if lookahead_result["prompt"]:
                    job["lookaheadPrompt"] = lookahead_result["prompt"]
                    job["lookaheadPromptReady"] = True
                done_paths = [
                    Path(sc["videoPath"])
                    for sc in sorted(job["scenes"], key=lambda s: int(s.get("index") or 0))
                    if sc.get("status") == "done" and sc.get("videoPath")
                ]
                slug = _slug(str(job.get("title") or user_prompt))
                final_target = OUTPUT_DIR / f"fertig_{slug}_{job_id[:8]}.mp4"
                finished_all = (not job.get("continuous") and len(done_paths) >= int(job.get("targetScenes") or 1)) or bool(job.get("stopAfterCurrent"))

            # Merge all finished scenes automatically into ONE finished MP4 (no manual cutting!)
            merged_path = merge_scenes_ffmpeg(done_paths, final_target)
            with _lock:
                job = next((j for j in _jobs if j["id"] == job_id), None)
                if not job:
                    return
                job["finalVideoPath"] = str(merged_path)
                job["updatedAt"] = time.time()
                if finished_all:
                    job["status"] = "done"
                    job["finishedAt"] = time.time()
                    job["lookaheadPromptReady"] = False
                _save_jobs()
                if finished_all:
                    return
        except Exception as exc:
            with _lock:
                job = next((j for j in _jobs if j["id"] == job_id), None)
                if job:
                    for sc in job["scenes"]:
                        if sc.get("index") == scene_idx:
                            sc["status"] = "error"
                            sc["error"] = str(exc)
                            sc["finishedAt"] = time.time()
                    job["status"] = "error"
                    job["error"] = str(exc)
                    job["updatedAt"] = time.time()
                    _save_jobs()
            return


def _worker_loop() -> None:
    while True:
        next_job_id: Optional[str] = None
        with _lock:
            _load_state()
            for j in _jobs:
                if j.get("status") in ("queued", "rendering"):
                    next_job_id = str(j["id"])
                    break
        if next_job_id:
            _process_job(next_job_id)
        else:
            _wake_event.wait(timeout=2.0)
            _wake_event.clear()


def _ensure_worker() -> None:
    global _worker_thread
    with _lock:
        if _worker_thread is None or not _worker_thread.is_alive():
            _worker_thread = threading.Thread(target=_worker_loop, name="fa-video-director", daemon=True)
            _worker_thread.start()
        _wake_event.set()


def enqueue_job(payload: dict[str, Any]) -> dict[str, Any]:
    _load_state()
    prompt = str(payload.get("prompt") or "").strip()
    if not prompt:
        raise ValueError("Bitte beschreibe, welches Video erstellt werden soll.")
    continuous = bool(payload.get("continuous"))
    target_scenes = max(1, min(24, int(payload.get("scenes") or 1)))
    duration_seconds = max(2, min(10, int(payload.get("durationSeconds") or _settings["durationSeconds"])))
    resolution = str(payload.get("resolution") or _settings["resolution"]).strip()
    w, h = parse_resolution(resolution)
    norm_res = f"{w}x{h}"
    watcher_model = str(payload.get("watcherModel") or "").strip() or pick_default_watcher_model()
    raw_refs = payload.get("referenceImages") or []
    refs: list[str] = []
    for item in raw_refs:
        p = Path(os.path.expanduser(str(item))).resolve()
        if p.is_file():
            refs.append(str(p))

    title = str(payload.get("title") or "").strip() or " ".join(prompt.split()[:7])[:60]
    now = time.time()
    job = {
        "id": uuid.uuid4().hex[:12],
        "title": title,
        "prompt": prompt,
        "status": "queued",
        "continuous": continuous,
        "stopAfterCurrent": False,
        "targetScenes": target_scenes,
        "durationSeconds": duration_seconds,
        "resolution": norm_res,
        "watcherModel": watcher_model,
        "referenceImages": refs,
        "scenes": [],
        "currentSceneIndex": 0,
        "lookaheadPromptReady": False,
        "finalVideoPath": None,
        "lastFramePath": None,
        "error": None,
        "createdAt": now,
        "updatedAt": now,
        "finishedAt": None,
    }
    with _lock:
        _jobs.insert(0, job)
        _save_jobs()
    _ensure_worker()
    return job


def control_job(action: str, job_id: str = "") -> dict[str, Any]:
    _load_state()
    act = (action or "").strip().lower()
    with _lock:
        target = next((j for j in _jobs if (not job_id and j.get("status") in ("rendering", "queued")) or j.get("id") == job_id), None)
        if act in ("serie_stoppen", "stop_after_current"):
            if not target:
                return {"ok": True, "message": "Kein aktiver Serien-Auftrag vorhanden."}
            if target.get("status") == "queued":
                target["status"] = "cancelled"
                target["updatedAt"] = time.time()
                _save_jobs()
                return {"ok": True, "message": f"Wartender Auftrag {target['id']} wurde entfernt."}
            # Never interrupt a currently rendering video! Let it finish cleanly.
            target["stopAfterCurrent"] = True
            target["continuous"] = False
            target["updatedAt"] = time.time()
            _save_jobs()
            return {
                "ok": True,
                "message": "Das laufende Video wird sauber bis zum Ende fertiggestellt; danach startet keine weitere Szene mehr.",
            }
        if act in ("weiter", "extend"):
            if not target:
                raise ValueError("Auftrag nicht gefunden.")
            target["targetScenes"] = int(target.get("targetScenes") or 1) + 1
            target["stopAfterCurrent"] = False
            if target.get("status") in ("done", "error", "cancelled"):
                target["status"] = "queued"
                target["error"] = None
            target["updatedAt"] = time.time()
            _save_jobs()
            _ensure_worker()
            return {"ok": True, "message": f"Weitere Szene an Auftrag {target['id']} angehängt."}
        if act == "delete":
            if not target:
                return {"ok": True, "message": "Bereits entfernt."}
            if target.get("status") == "rendering":
                raise ValueError("Laufendes Video wird erst zu Ende gerendert und kann danach gelöscht werden.")
            _jobs[:] = [j for j in _jobs if j.get("id") != target["id"]]
            _save_jobs()
            return {"ok": True, "message": "Auftrag entfernt."}
        raise ValueError(f"Unbekannte Video-Aktion: {action}")


def save_reference_image(name: str, data_bytes: bytes) -> dict[str, Any]:
    _ensure_dirs()
    if not data_bytes or len(data_bytes) > 25 * 1024 * 1024:
        raise ValueError("Referenzbild muss zwischen 1 Byte und 25 MB groß sein.")
    ext = Path(name or "figur.png").suffix.lower()
    if ext not in {".png", ".jpg", ".jpeg", ".webp"}:
        ext = ".png"
    ref_id = uuid.uuid4().hex[:12]
    dest = REFS_DIR / f"{ref_id}{ext}"
    dest.write_bytes(data_bytes)
    return {
        "id": ref_id,
        "name": Path(name or f"figur{ext}").name,
        "path": str(dest),
    }


def save_video_settings(patch: dict[str, Any]) -> dict[str, Any]:
    _load_state()
    with _lock:
        for key in ("watcherModel", "resolution", "durationSeconds", "ltxModelRepo", "preferredEngine", "keepCharacterConsistent"):
            if key in patch and patch[key] is not None:
                _settings[key] = patch[key]
        _save_settings()
        return dict(_settings)


def start_engine_setup(target: str = "ltx-2-mlx") -> dict[str, Any]:
    """Installs either free open-source `mlx-video` or clones `mrbizarro/Phosphene` (MIT) in background."""
    with _lock:
        if _setup_state["running"]:
            return dict(_setup_state)
        _setup_state.update({"running": True, "target": target, "status": "running", "log": "", "error": None})

    def _run():
        def _append(line: str) -> None:
            with _lock:
                _setup_state["log"] = (_setup_state["log"] + line + "\n")[-8000:]

        try:
            _ensure_dirs()
            if target == "phosphene":
                if not (PHOSPHENE_DIR / ".git").exists():
                    _append("Klone mrbizarro/Phosphene (MIT) von GitHub …")
                    subprocess.run(
                        ["/usr/bin/git", "clone", "--depth", "1", "https://github.com/mrbizarro/Phosphene.git", str(PHOSPHENE_DIR)],
                        check=True, capture_output=True, text=True, timeout=300,
                    )
                else:
                    _append("Phosphene-Repository bereits vorhanden – aktualisiere …")
                    subprocess.run(
                        ["/usr/bin/git", "-C", str(PHOSPHENE_DIR), "pull", "--ff-only"],
                        capture_output=True, text=True, timeout=120,
                    )
                venv_py = PHOSPHENE_DIR / ".venv/bin/python3"
                if not venv_py.is_file():
                    _append("Lege Python-Umgebung für Phosphene an …")
                    subprocess.run([sys.executable, "-m", "venv", str(PHOSPHENE_DIR / ".venv")], check=True, timeout=120)
                req = PHOSPHENE_DIR / "requirements.txt"
                if req.is_file():
                    _append("Installiere Phosphene-Abhängigkeiten …")
                    subprocess.run([str(venv_py), "-m", "pip", "install", "-q", "-r", str(req)], check=True, timeout=900)
                _append("Starte Phosphene Studio auf http://127.0.0.1:8198 …")
                start_phosphene_studio()
                with _lock:
                    _setup_state.update({"running": False, "status": "done", "error": None})
            else:
                venv_py = LTX_VENV_DIR / "bin/python3"
                if not venv_py.is_file():
                    _append("Erstelle lokale Python-Umgebung für LTX-2.5 MLX …")
                    subprocess.run([sys.executable, "-m", "venv", str(LTX_VENV_DIR)], check=True, timeout=120)
                _append("Installiere kostenlose Open-Source Engine mlx-video (LTX-2.5 MLX) …")
                subprocess.run(
                    [str(venv_py), "-m", "pip", "install", "-q", "--upgrade", "pip"],
                    check=True, timeout=180,
                )
                subprocess.run(
                    [str(venv_py), "-m", "pip", "install", "-q", "git+https://github.com/Blaizzy/mlx-video.git"],
                    check=True, timeout=900,
                )
                _append("Fertig! LTX-2.5 MLX-Engine ist startklar.")
                with _lock:
                    _setup_state.update({"running": False, "status": "done", "error": None})
        except Exception as exc:
            _append(f"Fehler: {exc}")
            with _lock:
                _setup_state.update({"running": False, "status": "error", "error": str(exc)})

    threading.Thread(target=_run, name="fa-video-setup", daemon=True).start()
    return dict(_setup_state)


def start_phosphene_studio() -> dict[str, Any]:
    """Connects to a running Phosphene Mac App, opens it if installed, or starts the MIT panel on 127.0.0.1:8198."""
    global _phosphene_proc
    live = _discover_phosphene_server()
    if live is not None:
        return {"ok": True, "running": True, "url": live["url"]}
    mac_app = _phosphene_mac_app()
    if mac_app is not None:
        try:
            subprocess.Popen(
                ["open", "-g", "-a", str(mac_app)],
                stdin=subprocess.DEVNULL,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
            )
        except Exception:
            pass
        deadline = time.time() + 20.0
        while time.time() < deadline:
            found = _discover_phosphene_server()
            if found is not None:
                return {"ok": True, "running": True, "url": found["url"]}
            time.sleep(0.5)
        return {"ok": True, "running": False, "url": PHOSPHENE_URL}
    pdir = _phosphene_install_dir()
    if pdir is None or not (pdir / "mlx_ltx_panel.py").is_file():
        return {"ok": False, "running": False, "error": "Phosphene ist noch nicht eingerichtet."}
    py = pdir / ".venv/bin/python3"
    if not py.is_file():
        py = Path(sys.executable)
    log_path = DATA_ROOT / "phosphene.log"
    _ensure_dirs()
    with _lock:
        if _phosphene_proc is None or _phosphene_proc.poll() is not None:
            logf = log_path.open("ab")
            _phosphene_proc = subprocess.Popen(
                [str(py), str(pdir / "mlx_ltx_panel.py")],
                cwd=str(pdir),
                stdin=subprocess.DEVNULL,
                stdout=logf,
                stderr=logf,
                start_new_session=True,
            )
    deadline = time.time() + 12.0
    while time.time() < deadline:
        found = _discover_phosphene_server()
        if found is not None:
            return {"ok": True, "running": True, "url": found["url"]}
        time.sleep(0.35)
    found = _discover_phosphene_server()
    return {"ok": True, "running": found is not None, "url": found["url"] if found else PHOSPHENE_URL}


def stop_phosphene_studio() -> None:
    global _phosphene_proc
    with _lock:
        proc, _phosphene_proc = _phosphene_proc, None
    if proc is not None and proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            proc.kill()


def resolve_video_file(job_id: str, ref_id: str = "") -> Optional[tuple[Path, str]]:
    _load_state()
    if ref_id:
        safe = re.sub(r"[^a-zA-Z0-9_-]", "", ref_id)
        for ext, mime in ((".png", "image/png"), (".jpg", "image/jpeg"), (".jpeg", "image/jpeg"), (".webp", "image/webp")):
            cand = REFS_DIR / f"{safe}{ext}"
            if cand.is_file():
                return cand, mime
        return None
    with _lock:
        job = next((j for j in _jobs if j.get("id") == job_id), None)
    if not job:
        return None
    fp = job.get("finalVideoPath")
    if fp and Path(fp).is_file():
        return Path(fp), "video/mp4"
    return None


def get_state() -> dict[str, Any]:
    _load_state()
    with _lock:
        jobs_copy = [dict(j) for j in _jobs]
        settings_copy = dict(_settings)
    if not settings_copy.get("watcherModel"):
        settings_copy["watcherModel"] = pick_default_watcher_model()
    return {
        "engine": engine_status(),
        "settings": settings_copy,
        "outputDir": str(OUTPUT_DIR),
        "jobs": jobs_copy,
    }
