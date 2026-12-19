"""OvertChat's host-native Apple speech service. Inference stays in upstream libraries."""
from __future__ import annotations

import asyncio
import json
import io
import logging
import os
from pathlib import Path
import queue
import secrets
import select
import struct
import subprocess
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager

# Set before importing either runtime, including on the inference thread.
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")

import numpy as np
from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse, PlainTextResponse, StreamingResponse
from pydantic import BaseModel, Field

TTS_MODEL = "phonon"
TTS_MODELS = {"phonon", "qwen3"}
TTS_VOICE = "anton"
QWEN_TTS_MODEL = "mlx-community/Qwen3-TTS-12Hz-0.6B-CustomVoice-8bit"
QWEN_TTS_SPEAKER = os.environ.get("OVERTCHAT_QWEN_TTS_SPEAKER", "Sohee")
QWEN_TTS_INTERVAL = 0.4  # seconds of audio per streamed chunk
STT_MODEL = "parakeet-tdt-0.6b-v3"
MAX_UPLOAD = 25 * 1024 * 1024
MAX_AUDIO_SECONDS = 600
FORMATS = {"pcm": "audio/pcm", "wav": "audio/wav", "mp3": "audio/mpeg",
           "flac": "audio/flac", "opus": "audio/ogg", "aac": "audio/aac"}
log = logging.getLogger("overtchat.speech")


def ffmpeg() -> str:
    import imageio_ffmpeg
    return imageio_ffmpeg.get_ffmpeg_exe()


def decode(blob: bytes) -> np.ndarray:
    """Decode the content, never infer codecs from an uploaded filename."""
    try:
        # M4A containers often keep their index at the end and require seeking.
        with tempfile.TemporaryDirectory(prefix="overtchat-decode-") as directory:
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

# German abbreviations are spoken in full ("z. B." -> "zum Beispiel"), also when written without spaces.
ABBREVIATIONS = [
    ("z. B.", "zum Beispiel"), ("z. T.", "zum Teil"), ("d. h.", "das heißt"), ("u. a.", "unter anderem"),
    ("u. U.", "unter Umständen"), ("v. a.", "vor allem"), ("o. Ä.", "oder Ähnliches"), ("o. ä.", "oder ähnliches"),
    ("s. o.", "siehe oben"), ("s. u.", "siehe unten"), ("i. d. R.", "in der Regel"), ("m. E.", "meines Erachtens"),
    ("bzw.", "beziehungsweise"), ("usw.", "und so weiter"), ("etc.", "et cetera"), ("ca.", "circa"),
    ("evtl.", "eventuell"), ("ggf.", "gegebenenfalls"), ("inkl.", "inklusive"), ("zzgl.", "zuzüglich"),
    ("vgl.", "vergleiche"), ("sog.", "sogenannte"), ("bspw.", "beispielsweise"), ("Nr.", "Nummer"),
    ("Dr.", "Doktor"), ("Prof.", "Professor"), ("Str.", "Straße"), ("Tel.", "Telefon"), ("Mio.", "Millionen"),
    ("Mrd.", "Milliarden"), ("gem.", "gemäß"), ("Abs.", "Absatz"), ("Jh.", "Jahrhundert"),
]


def _abbreviation_pattern(short: str) -> str:
    import re
    parts = [re.escape(p) for p in short.split(" ")]
    first = parts[0][0]
    if first.islower():
        parts[0] = f"[{first}{first.upper()}]" + parts[0][1:]
    return r"(?<![\wÄÖÜäöüß])" + r"\s*".join(parts)


def qwen_token_limit(text: str) -> int:
    """Upper bound for Qwen3-TTS codec frames (12.5 per second of audio).

    German speech needs roughly one frame per character. Without a bound the model can run
    away on very short inputs ("Ja.", "Gern!") and babble in an invented language for minutes."""
    return max(30, int(len(text) * 1.8) + 12)


def expand_abbreviations(text: str) -> str:
    import re
    for short, full in ABBREVIATIONS:
        text = re.sub(_abbreviation_pattern(short),
                      lambda m, full=full: full[0].upper() + full[1:] if m.group(0)[0].isupper() else full, text)
    return text


class Models:
    """Construct, warm, and use all runtime state on the same worker thread."""
    def __init__(self, enabled: list[str]):
        self.tts = self.stt = None
        self.pipelines = {}
        self.voices: dict[str, Path] = {}
        self.qwen = None
        if "tts" in enabled and os.environ.get("OVERTCHAT_TTS_ENGINE", "qwen3") == "qwen3":
            try:
                # Qwen3-TTS 0.6B CustomVoice (Apache 2.0) on MLX, streamed chunk by chunk.
                from mlx_audio.tts.utils import load_model
                self.qwen = load_model(os.environ.get("OVERTCHAT_QWEN_TTS_MODEL", QWEN_TTS_MODEL))
                self.tts = "qwen3"
                self.voices = {TTS_VOICE: Path(QWEN_TTS_MODEL)}
                list(self.speech("Sprache ist bereit.", TTS_VOICE, 1.0))
            except Exception:
                logging.exception("Qwen3-TTS unavailable, falling back to Phonon")
                self.qwen = None
        if "tts" in enabled and self.qwen is None:
            # Phonon (Gradium) via its native ptts program, as in Jan Deutsch: German voice "Anton".
            self.phonon = Path(os.environ["OVERTCHAT_SPEECH_CACHE"]) / "phonon"
            self.ptts = self.phonon / "ptts"
            self.phonon_model = self.phonon / "phonon-40m-multilingual"
            self.phonon_voice = self.phonon / "anton.safetensors"
            if not (self.ptts.is_file() and (self.phonon_model / "model.q8.gguf").is_file()
                    and self.phonon_voice.is_file()):
                raise RuntimeError(f"Phonon is not installed in {self.phonon}")
            self.tts = "phonon"
            self.voices = {TTS_VOICE: self.phonon_voice}
            list(self.speech("Sprache ist bereit.", TTS_VOICE, 1.0))
        self.stt_used = 0.0
        if "stt" in enabled:
            resources = os.environ.get("OVERTCHAT_COREML_RESOURCES")
            if not resources:
                raise RuntimeError("Start the speech service from the OvertChat Feri Mac app")
            self.stt_root = Path(resources) / "parakeet"
            self.stt_binary = self.stt_root / "OvertChatParakeet"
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
        text = expand_abbreviations(text)
        if self.qwen is not None:
            yield from self.qwen_speech(text)
            return
        import re
        import wave
        parts = [p.strip() for p in re.split(r"\n+|(?<=[.!?:;])\s+", text) if p.strip()]
        threads = str(max(2, min(8, (os.cpu_count() or 4) // 2)))
        environment = {**os.environ, "HF_HUB_OFFLINE": "1", "NO_COLOR": "1"}
        environment.pop("HF_TOKEN", None)
        with tempfile.TemporaryDirectory(prefix="overtchat-phonon-") as directory:
            for index, part in enumerate(parts):
                output = Path(directory) / f"{index}.wav"
                result = subprocess.run(
                    [str(self.ptts), "--model", str(self.phonon_model), "--lang", "de", "--quant", "q8",
                     "--voice", str(self.phonon_voice), "--threads", threads,
                     "-o", str(output), "--", part],
                    capture_output=True, timeout=125, env=environment, stdin=subprocess.DEVNULL,
                )
                if result.returncode or not output.is_file():
                    message = result.stderr.decode(errors="replace").strip().splitlines()
                    raise RuntimeError(message[-1] if message else "Phonon failed")
                with wave.open(str(output), "rb") as audio:
                    if audio.getframerate() != 24000 or audio.getnchannels() != 1 or audio.getsampwidth() != 2:
                        raise RuntimeError("Phonon returned an unexpected audio format")
                    yield audio.readframes(audio.getnframes())

    def qwen_speech(self, text: str):
        """Qwen3-TTS streaming: yields 24 kHz mono 16-bit PCM as soon as each chunk is decoded."""
        rate = getattr(self.qwen, "sample_rate", 24000)
        for result in self.qwen.generate(text=text, voice=QWEN_TTS_SPEAKER, lang_code="German",
                                         stream=True, streaming_interval=QWEN_TTS_INTERVAL,
                                         max_tokens=qwen_token_limit(text)):
            audio = np.asarray(result.audio, dtype=np.float32).reshape(-1)
            if rate != 24000:
                audio = np.interp(np.arange(0, len(audio), rate / 24000), np.arange(len(audio)), audio)
            yield (np.clip(audio, -1, 1) * 32767).astype("<i2").tobytes()

    def transcribe(self, waveform: np.ndarray, stopped: threading.Event | None = None) -> str:
        # Feed the model a WAV with known encoding. No lossy intermediate re-encode.
        import wave
        with tempfile.TemporaryDirectory(prefix="overtchat-stt-") as directory:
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

    app = FastAPI(title="OvertChat Apple Speech", lifespan=lifespan, docs_url=None, redoc_url=None)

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
        return JSONResponse({"name": "overtchat-speech", "ready": ready,
                             "revision": config["revision"], "capabilities": enabled,
                             "backend": "apple"}, status_code=200 if ready else 503)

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
        # Every requested voice is spoken by Anton.
        body.voice = TTS_VOICE
        worker.reserve()
        stopped = threading.Event()
        chunks = queue.Queue(maxsize=4)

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
    os.environ["OVERTCHAT_SPEECH_CACHE"] = config["cache_directory"]
    logging.basicConfig(level=logging.INFO)
    uvicorn.run(create_app(config), host="127.0.0.1", port=config["port"], access_log=False)
