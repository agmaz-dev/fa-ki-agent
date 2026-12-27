"""FA KI Agent's host-native Apple speech service. Inference stays in upstream libraries."""
from __future__ import annotations

import asyncio
import json
import io
import logging
import os
from pathlib import Path
import queue
import re
import secrets
import select
import struct
import subprocess
import tempfile
import threading
import time
import unicodedata
import wave
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

# Set before importing either runtime, including on the inference thread.
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

from german_speech import expand_abbreviations, speakable  # noqa: F401  (spoken German)

TTS_MODEL = "qwen3"
TTS_MODELS = {"qwen3"}
TTS_VOICE = "sohee"
# Qwen3-TTS 0.6B Base (Apache 2.0) on MLX speaks every voice from a short recording and its
# transcript (voice cloning). Voices are <id>.wav plus <id>.json ({"label", "text", optional
# "temperature"}): Sohee ships with the app (voices/ next to this file); own voices live in
# <speech cache>/voices on this Mac. The release includes the explicitly approved recording.
QWEN_TTS_MODEL = "mlx-community/Qwen3-TTS-12Hz-0.6B-Base-8bit"
QWEN_TTS_INTERVAL = float(os.environ.get("FA_KI_AGENT_QWEN_TTS_INTERVAL", "1.2"))  # seconds of audio per streamed chunk
QWEN_TTS_SEED = 7  # the same text always sounds the same
STT_MODEL = "parakeet-tdt-0.6b-v3"
MAX_UPLOAD = 25 * 1024 * 1024
MAX_AUDIO_SECONDS = 600
VOICE_MIN_SECONDS = 1.5
VOICE_MAX_SECONDS = 25
FORMATS = {"pcm": "audio/pcm", "wav": "audio/wav", "mp3": "audio/mpeg",
           "flac": "audio/flac", "opus": "audio/ogg", "aac": "audio/aac"}
log = logging.getLogger("fa-ki-agent.speech")


def ffmpeg() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def decode_voice_wav(blob: bytes) -> tuple[bytes, np.ndarray, float]:
    """Decode any audio file/recording into a 24 kHz 16-bit mono WAV + 16 kHz float32 waveform for STT."""
    try:
        with tempfile.TemporaryDirectory(prefix="fa-ki-agent-voice-") as directory:
            source = Path(directory) / "upload"
            source.write_bytes(blob)
            result = subprocess.run(
                [ffmpeg(), "-nostdin", "-v", "error", "-i", str(source), "-vn",
                 "-t", str(VOICE_MAX_SECONDS), "-f", "s16le", "-ac", "1", "-ar", "24000", "pipe:1"],
                capture_output=True, timeout=30,
            )
    except subprocess.TimeoutExpired as exc:
        raise ValueError("Audio-Umwandlung dauerte zu lange.") from exc
    if result.returncode:
        raise ValueError("Audiodatei konnte nicht gelesen werden (unterstützt: WAV, MP3, M4A, WebM, OGG, FLAC).")
    pcm = result.stdout
    samples = len(pcm) // 2
    duration = samples / 24000.0
    if duration < VOICE_MIN_SECONDS:
        raise ValueError(f"Aufnahme zu kurz ({duration:.1f} s) – bitte mindestens 2 Sekunden deutlich sprechen.")
    wav_buf = io.BytesIO()
    with wave.open(wav_buf, "wb") as out:
        out.setnchannels(1)
        out.setsampwidth(2)
        out.setframerate(24000)
        out.writeframes(pcm[:samples * 2])
    pcm_f32 = np.frombuffer(pcm[:samples * 2], dtype="<i2").astype(np.float32) / 32768.0
    target_len = max(1, int(round(len(pcm_f32) * 16000 / 24000)))
    waveform_16k = np.interp(
        np.linspace(0, len(pcm_f32) - 1, target_len),
        np.arange(len(pcm_f32)),
        pcm_f32,
    ).astype(np.float32)
    return wav_buf.getvalue(), waveform_16k, duration


def _voice_slug(label: str, reserved: set[str], existing: set[str]) -> str:
    clean = label.strip().lower().translate(str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"}))
    clean = "".join(ch for ch in unicodedata.normalize("NFKD", clean) if not unicodedata.combining(ch))
    slug = re.sub(r"[^a-z0-9]+", "-", clean).strip("-")[:32] or "stimme"
    base = slug
    idx = 2
    while slug in reserved or slug in existing:
        slug = f"{base[:28]}-{idx}"
        idx += 1
    return slug


def builtin_voice_ids() -> set[str]:
    builtin_dir = voice_directories()[0]
    if not builtin_dir.is_dir():
        return {TTS_VOICE}
    ids = {TTS_VOICE}
    for meta in builtin_dir.glob("*.json"):
        if meta.with_suffix(".wav").is_file():
            ids.add(meta.stem.lower())
    return ids


def custom_voice_ids() -> list[str]:
    own_dir = voice_directories()[1]
    if not own_dir.is_dir():
        return []
    builtins = builtin_voice_ids()
    found = []
    for meta in sorted(own_dir.glob("*.json")):
        key = meta.stem.lower()
        if key not in builtins and meta.with_suffix(".wav").is_file():
            try:
                data = json.loads(meta.read_text())
            except (OSError, ValueError):
                continue
            if isinstance(data.get("text"), str) and data["text"].strip():
                found.append(key)
    return found


def decode(blob: bytes) -> np.ndarray:
    """Decode the content, never infer codecs from an uploaded filename."""
    try:
        # M4A containers often keep their index at the end and require seeking.
        with tempfile.TemporaryDirectory(prefix="fa-ki-agent-decode-") as directory:
            source = Path(directory) / "upload"
            source.write_bytes(blob)
            result = subprocess.run(
                [ffmpeg(), "-nostdin", "-v", "error", "-i", str(source), "-t",
                 str(MAX_AUDIO_SECONDS + 1), "-f", "f32le", "-ac", "1", "-ar", "16000", "pipe:1"],
                capture_output=True, timeout=30,
            )
    except subprocess.TimeoutExpired as exc:
        raise ValueError("Audio decoding timed out") from exc
    if result.returncode:
        raise ValueError("Could not decode audio")
    audio = np.frombuffer(result.stdout, dtype="<f4")
    if not audio.size:
        raise ValueError("Audio is empty")
    if audio.size > MAX_AUDIO_SECONDS * 16000:
        raise ValueError("Audio exceeds ten minutes")
    return audio


class AudioBuffer(io.RawIOBase):
    """A non-seekable output, so muxers produce streaming headers and trailers."""
    def __init__(self):
        self.data = bytearray()

    def writable(self):
        return True

    def write(self, data):
        self.data.extend(data)
        return len(data)


class AudioEncoder:
    """One codec context per response, for streaming audio."""
    def __init__(self, fmt: str):
        import av
        self.av = av
        self.buffer = AudioBuffer()
        self.samples = 0
        container = "ogg" if fmt == "opus" else "adts" if fmt == "aac" else fmt
        codec = {"mp3": "libmp3lame", "flac": "flac", "opus": "libopus", "aac": "aac"}[fmt]
        self.output = av.open(self.buffer, mode="w", format=container,
                              options={"write_xing": "0", "id3v2_version": "0"} if fmt == "mp3" else {})
        self.stream = self.output.add_stream(codec, rate=24000, layout="mono")
        if fmt in {"mp3", "opus", "aac"}:
            self.stream.bit_rate = 128000

    def drain(self) -> bytes:
        data = bytes(self.buffer.data)
        self.buffer.data.clear()
        return data

    def write(self, pcm: bytes) -> bytes:
        frame = self.av.AudioFrame.from_ndarray(np.frombuffer(pcm, dtype="<i2").reshape(1, -1),
                                                format="s16", layout="mono")
        frame.sample_rate = 24000
        frame.pts = self.samples
        self.samples += frame.samples
        for packet in self.stream.encode(frame):
            self.output.mux(packet)
        return self.drain()

    def finish(self) -> bytes:
        for packet in self.stream.encode(None):
            self.output.mux(packet)
        # Container trailers (notably Ogg's final page) are emitted on close.
        self.output.close()
        return self.drain()

    def close(self):
        self.output.close()
        self.buffer.close()


def wav_header() -> bytes:
    # Streaming WAV has an unknown length until synthesis finishes.
    return struct.pack("<4sI4s4sIHHIIHH4sI", b"RIFF", 0xFFFFFFFF, b"WAVE", b"fmt ",
                       16, 1, 1, 24000, 48000, 2, 16, b"data", 0xFFFFFFFF)


STT_IDLE_SECONDS = 120

def qwen_token_limit(text: str) -> int:
    """Upper bound for Qwen3-TTS codec frames (12.5 per second of audio).

    German speech needs roughly one frame per character. Without a bound the model can run
    away on very short inputs ("Ja.", "Gern!") and babble in an invented language for minutes."""
    return max(30, int(len(text) * 1.8) + 12)


def voice_directories() -> list[Path]:
    own = Path(os.environ.get("FA_KI_AGENT_SPEECH_CACHE", Path.home() / ".local/share/fa-ki-agent/apple-speech")) / "voices"
    return [Path(__file__).resolve().parent / "voices", own]


def available_voices() -> dict[str, dict]:
    """Voices that can be spoken: id -> {label, text, audio, temperature}. Own voices win."""
    voices = {}
    for directory in voice_directories():
        if not directory.is_dir():
            continue
        for meta in sorted(directory.glob("*.json")):
            audio = meta.with_suffix(".wav")
            try:
                data = json.loads(meta.read_text())
            except (OSError, ValueError):
                continue
            if audio.is_file() and isinstance(data.get("text"), str) and data["text"].strip():
                temperature = data.get("temperature")
                voices[meta.stem.lower()] = {
                    "label": str(data.get("label") or meta.stem), "text": data["text"].strip(), "audio": str(audio),
                    "temperature": float(temperature) if isinstance(temperature, (int, float)) else None,
                }
    return voices


class Models:
    """Construct, warm, and use all runtime state on the same worker thread."""
    def __init__(self, enabled: list[str]):
        self.tts = self.stt = None
        self.pipelines = {}
        self.qwen = None
        if "tts" in enabled:
            if TTS_VOICE not in available_voices():
                raise RuntimeError("The Sohee voice recording is missing from the app")
            from mlx_audio.tts.utils import load_model
            self.qwen = load_model(os.environ.get("FA_KI_AGENT_QWEN_TTS_MODEL", QWEN_TTS_MODEL))
            self.tts = "qwen3"
            list(self.speech("Sprache ist bereit.", TTS_VOICE, 1.0))
        self.stt_used = 0.0
        if "stt" in enabled:
            resources = os.environ.get("FA_KI_AGENT_COREML_RESOURCES")
            if not resources:
                raise RuntimeError("Start the speech service from the FA KI Agent Mac app")
            self.stt_root = Path(resources) / "parakeet"
            self.stt_binary = self.stt_root / "FaKiAgentParakeet"
            self.stt_model = self.stt_root / "parakeet-tdt-0.6b-v3-coreml"
            if not os.access(self.stt_binary, os.X_OK) or not self.stt_model.is_dir():
                raise RuntimeError("The bundled Parakeet executable or model is missing")

    def close(self):
        process, self.stt = self.stt, None
        if process is not None:
            process.kill()
            process.communicate()

    def unload_idle(self):
        if self.stt is not None and time.monotonic() - self.stt_used >= STT_IDLE_SECONDS:
            self.close()

    def speech(self, text: str, voice: str, speed: float):
        """Speak sentence by sentence so playback starts before the whole answer is ready."""
        text = speakable(text)
        voices = available_voices()
        yield from self.qwen_speech(text, voices.get((voice or "").lower()) or voices[TTS_VOICE])

    def qwen_speech(self, text: str, voice: dict):
        """Qwen3-TTS streaming: yields 24 kHz mono 16-bit PCM as soon as each chunk is decoded."""
        import mlx.core as mx
        rate = getattr(self.qwen, "sample_rate", 24000)
        mx.random.seed(QWEN_TTS_SEED)
        options = {"temperature": voice["temperature"]} if voice.get("temperature") is not None else {}
        for result in self.qwen.generate(text=text, ref_audio=voice["audio"], ref_text=voice["text"],
                                         lang_code="German", stream=True, streaming_interval=QWEN_TTS_INTERVAL,
                                         max_tokens=qwen_token_limit(text), **options):
            audio = np.asarray(result.audio, dtype=np.float32).reshape(-1)
            if rate != 24000:
                audio = np.interp(np.arange(0, len(audio), rate / 24000), np.arange(len(audio)), audio)
            yield (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()

    def transcribe(self, waveform: np.ndarray, stopped: threading.Event | None = None) -> str:
        # Feed the model a WAV with known encoding. No lossy intermediate re-encode.
        import wave
        with tempfile.TemporaryDirectory(prefix="fa-ki-agent-stt-") as directory:
            path = Path(directory) / "audio.wav"
            with wave.open(str(path), "wb") as output:
                output.setnchannels(1)
                output.setsampwidth(2)
                output.setframerate(16000)
                output.writeframes((np.clip(waveform, -1, 1) * 32767).astype("<i2").tobytes())
            try:
                if stopped is not None and stopped.is_set():
                    raise InterruptedError("Transcription cancelled")
                if self.stt is None or self.stt.poll() is not None:
                    self.close()
                    self.stt = subprocess.Popen(
                        [str(self.stt_binary), str(self.stt_model)],
                        stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                    )
                process = self.stt
                process.stdin.write(json.dumps({"audioPath": str(path)}).encode() + b"\n")
                process.stdin.flush()
                deadline = time.monotonic() + 180
                while True:
                    if stopped is not None and stopped.is_set():
                        raise InterruptedError("Transcription cancelled")
                    if time.monotonic() >= deadline:
                        raise TimeoutError("Parakeet transcription timed out")
                    if select.select([process.stdout], [], [], 0.1)[0]:
                        response = json.loads(process.stdout.readline())
                        if "error" in response:
                            raise RuntimeError(response["error"])
                        return response["text"].strip()
            except Exception:
                self.close()
                raise
            finally:
                self.stt_used = time.monotonic()


class Worker:
    def __init__(self):
        self.executor = ThreadPoolExecutor(max_workers=1, thread_name_prefix="apple-speech")
        self.models = None
        self.pending = 0

    def reserve(self):
        if self.pending >= 8:
            raise HTTPException(503, "Speech is busy; retry shortly")
        self.pending += 1

    def submit(self, function, *args):
        future = asyncio.get_running_loop().run_in_executor(self.executor, function, *args)
        # Shield callers so disconnects cannot release the admission slot while work is running.
        future.add_done_callback(lambda _: setattr(self, "pending", self.pending - 1))
        return future


class Speech(BaseModel):
    model: str = TTS_MODEL
    input: str = Field(min_length=1, max_length=5000)
    voice: str = TTS_VOICE
    response_format: str = "mp3"
    speed: float = Field(default=1, ge=0.25, le=4)
    stream: bool = True


def create_app(config: dict, model_factory=Models) -> FastAPI:
    enabled = config["capabilities"]
    token = config["token"]
    if not token or not enabled or set(enabled) - {"tts", "stt"}:
        raise ValueError("Speech requires a token and selected capabilities")
    worker = Worker()
    ready = False

    @asynccontextmanager
    async def lifespan(app):
        nonlocal ready
        try:
            worker.models = await asyncio.get_running_loop().run_in_executor(worker.executor, model_factory, enabled)
            ready = True

            async def unload_loop():
                while True:
                    await asyncio.sleep(5)
                    if worker.pending == 0 and hasattr(worker.models, "unload_idle"):
                        await asyncio.get_running_loop().run_in_executor(worker.executor, worker.models.unload_idle)

            unloader = asyncio.create_task(unload_loop())
            yield
            unloader.cancel()
        finally:
            ready = False
            await asyncio.to_thread(worker.executor.shutdown, wait=True, cancel_futures=True)
            if hasattr(worker.models, "close"):
                worker.models.close()

    app = FastAPI(title="FA KI Agent Apple Speech", lifespan=lifespan, docs_url=None, redoc_url=None)

    @app.middleware("http")
    async def authorize(request: Request, call_next):
        if not secrets.compare_digest(request.headers.get("authorization", ""), f"Bearer {token}"):
            return JSONResponse({"error": "unauthorized"}, status_code=401)
        try:
            length = int(request.headers.get("content-length", "0"))
        except ValueError:
            return JSONResponse({"error": "invalid content length"}, status_code=400)
        if length > MAX_UPLOAD + 65536:
            return JSONResponse({"error": "upload too large"}, status_code=413)
        return await call_next(request)

    @app.get("/health")
    @app.get("/healthz")
    async def health():
        return JSONResponse({"name": "fa-ki-agent-speech", "ready": ready,
                             "revision": config["revision"], "capabilities": enabled,
                             "backend": "apple"}, status_code=200 if ready else 503)

    @app.get("/v1/voices")
    async def voices():
        voices = available_voices()
        listed = [{"id": key, "label": value["label"]} for key, value in voices.items()]
        listed.sort(key=lambda voice: (voice["id"] != TTS_VOICE, voice["id"] != "eigene", voice["label"].casefold()))
        return {"default": TTS_VOICE, "voices": listed, "custom": custom_voice_ids()}

    @app.post("/v1/voices")
    async def create_voice(request: Request, file: UploadFile = File(...),
                           label: str = Form(...), text: str = Form("")):
        if "tts" not in enabled:
            raise HTTPException(503, "TTS is disabled")
        clean_label = " ".join(label.strip().split())[:40]
        if not clean_label:
            raise HTTPException(400, "Bitte einen Namen für die Stimme angeben.")
        blob = await file.read(MAX_UPLOAD + 1)
        await file.close()
        if len(blob) > MAX_UPLOAD:
            raise HTTPException(413, "Upload too large")
        if not blob:
            raise HTTPException(400, "Leere Audiodatei.")
        try:
            wav_bytes, waveform_16k, duration = decode_voice_wav(blob)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc

        transcript = " ".join(text.strip().split())[:1000]
        if not transcript:
            if "stt" not in enabled:
                raise HTTPException(400, "Bitte den gesprochenen Text angeben (Spracherkennung ist deaktiviert).")
            worker.reserve()
            stopped = threading.Event()

            def run_stt():
                return "" if stopped.is_set() else worker.models.transcribe(waveform_16k, stopped)

            future = worker.submit(run_stt)
            try:
                while not future.done():
                    if await request.is_disconnected():
                        stopped.set()
                        return JSONResponse({"error": "disconnected"}, status_code=499)
                    await asyncio.sleep(0.05)
                transcript = " ".join((await asyncio.shield(future) or "").strip().split())[:1000]
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc
            finally:
                stopped.set()
                future.add_done_callback(lambda done: done.exception() if not done.cancelled() else None)
            if not transcript:
                raise HTTPException(400, "Kein gesprochener Text erkannt – bitte klarer sprechen oder den Text kurz eingeben.")

        own_dir = voice_directories()[1]
        own_dir.mkdir(parents=True, exist_ok=True)
        existing = set(available_voices().keys())
        slug = _voice_slug(clean_label, builtin_voice_ids(), existing)
        wav_path = own_dir / f"{slug}.wav"
        meta_path = own_dir / f"{slug}.json"
        wav_tmp = own_dir / f"{slug}.wav.tmp"
        meta_tmp = own_dir / f"{slug}.json.tmp"
        wav_tmp.write_bytes(wav_bytes)
        wav_tmp.replace(wav_path)
        meta_payload = {"label": clean_label, "text": transcript, "temperature": 0.6}
        meta_tmp.write_text(json.dumps(meta_payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        meta_tmp.replace(meta_path)
        return JSONResponse({
            "id": slug,
            "label": clean_label,
            "text": transcript,
            "durationSeconds": round(duration, 1),
            "custom": True,
        }, status_code=201)

    @app.delete("/v1/voices/{voice_id}")
    async def delete_voice(voice_id: str):
        key = voice_id.strip().lower()
        if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,40}", key):
            raise HTTPException(400, "Ungültige Stimmen-ID.")
        if key in builtin_voice_ids():
            raise HTTPException(400, "Eingebaute Stimmen können nicht gelöscht werden.")
        own_dir = voice_directories()[1]
        wav_path = own_dir / f"{key}.wav"
        meta_path = own_dir / f"{key}.json"
        if not wav_path.is_file() and not meta_path.is_file():
            raise HTTPException(404, "Stimme nicht gefunden.")
        wav_path.unlink(missing_ok=True)
        meta_path.unlink(missing_ok=True)
        return {"deleted": key}

    @app.post("/v1/audio/transcriptions")
    async def transcription(request: Request, file: UploadFile = File(...),
                            model: str = Form(STT_MODEL), response_format: str = Form("json")):
        if "stt" not in enabled:
            raise HTTPException(503, "STT is disabled")
        if model not in {STT_MODEL, "whisper-1"} or response_format not in {"json", "text"}:
            raise HTTPException(400, "Unsupported model or response format")
        blob = await file.read(MAX_UPLOAD + 1)
        await file.close()
        if len(blob) > MAX_UPLOAD:
            raise HTTPException(413, "Upload too large")
        if not blob:
            raise HTTPException(400, "Empty audio")
        worker.reserve()
        stopped = threading.Event()

        def run():
            if stopped.is_set():
                return ""
            waveform = decode(blob)
            return "" if stopped.is_set() else worker.models.transcribe(waveform, stopped)

        future = worker.submit(run)
        try:
            while not future.done():
                if await request.is_disconnected():
                    stopped.set()
                    return JSONResponse({"error": "disconnected"}, status_code=499)
                await asyncio.sleep(0.05)
            text = await asyncio.shield(future)
        except ValueError as exc:
            raise HTTPException(400, str(exc)) from exc
        finally:
            stopped.set()
            future.add_done_callback(lambda done: done.exception() if not done.cancelled() else None)
        return PlainTextResponse(text) if response_format == "text" else JSONResponse({"text": text})

    @app.post("/v1/audio/speech")
    async def speech(body: Speech):
        if "tts" not in enabled:
            raise HTTPException(503, "TTS is disabled")
        if body.model not in TTS_MODELS or body.response_format not in FORMATS:
            raise HTTPException(400, "Unsupported model or response format")
        if not body.input.strip():
            raise HTTPException(400, "Empty text")
        # Sohee, or one of the recorded voices on this Mac; anything else is spoken by Sohee.
        body.voice = body.voice.lower() if body.voice.lower() in available_voices() else TTS_VOICE
        worker.reserve()
        stopped = threading.Event()
        chunks = queue.Queue(maxsize=16)

        def emit(value):
            while not stopped.is_set():
                try:
                    chunks.put(value, timeout=0.1)
                    return
                except queue.Full:
                    continue

        def run():
            encoder = None
            try:
                fmt = body.response_format
                if fmt not in {"pcm", "wav"}:
                    encoder = AudioEncoder(fmt)
                for pcm in worker.models.speech(body.input, body.voice, body.speed):
                    if stopped.is_set():
                        break
                    data = encoder.write(pcm) if encoder else pcm
                    if data:
                        emit(data)
                if encoder and not stopped.is_set():
                    emit(encoder.finish())
            except Exception as exc:
                emit(exc)
            finally:
                try:
                    if encoder:
                        encoder.close()
                except Exception as exc:
                    emit(exc)
                finally:
                    emit(None)

        future = worker.submit(run)

        async def stream():
            try:
                if body.response_format == "wav":
                    yield wav_header()
                while True:
                    try:
                        chunk = chunks.get_nowait()
                    except queue.Empty:
                        await asyncio.sleep(0.01)
                        continue
                    if chunk is None:
                        break
                    if isinstance(chunk, Exception):
                        raise chunk
                    yield chunk
            finally:
                stopped.set()
                # Observe failures; the inference slot remains held until the worker exits.
                future.add_done_callback(lambda done: done.exception() if not done.cancelled() else None)

        return StreamingResponse(stream(), media_type=FORMATS[body.response_format])

    return app


if __name__ == "__main__":
    import argparse
    import uvicorn
    parser = argparse.ArgumentParser()
    parser.add_argument("--config", required=True)
    args = parser.parse_args()
    config = json.loads(Path(args.config).read_text())
    os.environ["HF_HOME"] = str(Path(config["cache_directory"]) / "models")
    os.environ["FA_KI_AGENT_SPEECH_CACHE"] = config["cache_directory"]
    logging.basicConfig(level=logging.INFO)
    uvicorn.run(create_app(config), host="127.0.0.1", port=config["port"], access_log=False)
