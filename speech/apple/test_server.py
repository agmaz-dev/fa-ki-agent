"""Contract and worker tests; no model downloads or Apple hardware required."""
import asyncio
from pathlib import Path
import subprocess
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import numpy as np
from fastapi.testclient import TestClient
import server


class FakeModels:
    threads = []
    stt_threads = []
    spoken_voices = []

    def __init__(self, enabled):
        self.threads.append(threading.get_ident())
        self.voices = {"anton": None}

    def transcribe(self, waveform, stopped=None):
        self.stt_threads.append(threading.get_ident())
        return "A real transcript"

    def speech(self, text, voice, speed):
        self.threads.append(threading.get_ident())
        self.spoken_voices.append(voice)
        yield b"\x01\x00" * 240
        yield b"\x02\x00" * 240


class SpeechTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.ffmpeg = patch.object(server, "ffmpeg", return_value="/bin/true")
        self.ffmpeg.start()
        self.addCleanup(self.ffmpeg.stop)
        FakeModels.threads = []
        FakeModels.stt_threads = []

    def client(self, capabilities=None):
        config = {"capabilities": capabilities or ["stt", "tts"], "token": "test-token",
                  "revision": "test", "cache_directory": self.directory.name}
        client = TestClient(server.create_app(config, FakeModels))
        client.headers["Authorization"] = "Bearer test-token"
        return client

    def test_private_readiness_and_disabled_capability(self):
        with self.client(["stt"]) as client:
            self.assertTrue(client.get("/healthz").json()["ready"])
            self.assertEqual(client.get("/healthz", headers={"Authorization": "Bearer wrong"}).status_code, 401)
            self.assertEqual(client.post("/v1/audio/speech", json={"input": "Hello"}).status_code, 503)

    def test_transcription_normalizes_formats_and_uses_model_thread(self):
        active_wave = np.full(8000, 0.08, dtype=np.float32)
        with self.client() as client, patch.object(server, "decode", return_value=active_wave):
            for fmt in ["json", "text"]:
                response = client.post("/v1/audio/transcriptions", files={"file": ("mobile.m4a", b"audio", "audio/mp4")}, data={"response_format": fmt})
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["text"] if fmt == "json" else response.text, "A real transcript")
            with patch.object(server, "decode", return_value=np.zeros(10, dtype=np.float32)):
                silent = client.post("/v1/audio/transcriptions", files={"file": ("silent.wav", b"audio", "audio/wav")})
                self.assertEqual(silent.status_code, 200)
                self.assertEqual(silent.json()["text"], "")
        self.assertEqual(len(set(FakeModels.stt_threads)), 1)
        self.assertNotEqual(FakeModels.stt_threads[0], threading.get_ident())
        self.assertNotEqual(FakeModels.stt_threads[0], FakeModels.threads[0])

    def test_invalid_requests_are_rejected_before_inference(self):
        with self.client() as client:
            for data in [{"model": "arbitrary/download"}, {"response_format": "unknown"}]:
                self.assertEqual(client.post("/v1/audio/transcriptions", files={"file": ("x.wav", b"x")}, data=data).status_code, 400)
            self.assertEqual(client.post("/v1/audio/transcriptions", files={"file": ("x.wav", b"")}).status_code, 400)
            with patch.object(server, "decode", side_effect=ValueError("Could not decode audio")):
                self.assertEqual(client.post("/v1/audio/transcriptions", files={"file": ("x.wav", b"bad")}).status_code, 400)
            self.assertEqual(client.post("/v1/audio/speech", json={"input": "test", "model": "other"}).status_code, 400)
            self.assertEqual(client.post("/v1/audio/speech", json={"input": "x" * 5001}).status_code, 422)

    def test_pcm_and_wav_preserve_audio_chunks(self):
        with self.client() as client:
            pcm = client.post("/v1/audio/speech", json={"input": "Hello", "response_format": "pcm"})
            wav = client.post("/v1/audio/speech", json={"input": "Hello", "response_format": "wav"})
            self.assertEqual(pcm.content, b"\x01\x00" * 240 + b"\x02\x00" * 240)
            self.assertEqual(wav.content[:4], b"RIFF")
            self.assertEqual(wav.content[44:], pcm.content)
        self.assertEqual(len(set(FakeModels.threads)), 1)

    def test_queue_limit_is_held_until_cancelled_work_really_finishes(self):
        async def run():
            worker = server.Worker()
            gate = threading.Event()
            try:
                futures = []
                for _ in range(8):
                    worker.reserve()
                    futures.append(worker.submit(gate.wait, 2))
                with self.assertRaises(server.HTTPException):
                    worker.reserve()
                # Awaiter cancellation must not cancel the worker's admission accounting.
                async def await_result():
                    await asyncio.shield(futures[0])
                task = asyncio.create_task(await_result())
                await asyncio.sleep(0)
                task.cancel()
                await asyncio.gather(task, return_exceptions=True)
                self.assertEqual(worker.pending, 8)
                gate.set()
                await asyncio.gather(*futures)
                self.assertEqual(worker.pending, 0)
            finally:
                gate.set()
                worker.executor.shutdown()
                worker.stt_executor.shutdown()
        asyncio.run(run())


class CodecTests(unittest.TestCase):
    def test_streaming_codecs_preserve_duration_across_chunks(self):
        pcm = (np.sin(np.arange(24000) * 2 * np.pi * 440 / 24000) * 16000).astype("<i2").tobytes()
        for fmt in ["mp3", "opus", "aac", "flac"]:
            with self.subTest(format=fmt):
                encoder = server.AudioEncoder(fmt)
                try:
                    parts = [encoder.write(pcm) for _ in range(20)]
                    self.assertTrue(any(parts), "audio must stream before finalization")
                    blob = b"".join(parts) + encoder.finish()
                finally:
                    encoder.close()
                decoded = server.decode(blob)
                self.assertAlmostEqual(len(decoded) / 16000, 20, delta=0.15)

    def test_coreml_helper_is_reused_and_unloaded(self):
        models = server.Models.__new__(server.Models)
        models.stt = None
        models.stt_binary = Path("FaKiAgentParakeet")
        models.stt_model = Path("parakeet")
        helper = """
import json
from pathlib import Path
import sys
import wave

for line in sys.stdin:
    with wave.open(str(Path(json.loads(line)["audioPath"])), "rb") as audio:
        assert (audio.getframerate(), audio.getnchannels(), audio.getsampwidth()) == (16000, 1, 2)
    print(json.dumps({"text": " transcript "}), flush=True)
"""
        popen = subprocess.Popen
        with patch.object(server.subprocess, "Popen", side_effect=lambda _, **kwargs:
                          popen([sys.executable, "-c", helper], **kwargs)) as start:
            self.addCleanup(models.close)
            self.assertEqual(models.transcribe(np.zeros(16000)), "transcript")
            self.assertEqual(models.transcribe(np.zeros(16000)), "transcript")
            start.assert_called_once()
            process = models.stt
            models.stt_used -= server.STT_IDLE_SECONDS
            models.unload_idle()
            self.assertIsNone(models.stt)
            self.assertIsNotNone(process.poll())
            stop = threading.Event()
            stop.set()
            with self.assertRaises(InterruptedError):
                models.transcribe(np.zeros(16000), stop)
            start.assert_called_once()

    def test_mobile_m4a_with_trailing_index_is_decoded(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "recording.m4a"
            subprocess.run([server.ffmpeg(), "-v", "error", "-f", "lavfi", "-i",
                            "sine=frequency=440:duration=1", "-c:a", "aac", str(path)], check=True)
            waveform = server.decode(path.read_bytes())
            self.assertGreaterEqual(len(waveform), 16000)
            self.assertLess(len(waveform), 18000)
            self.assertGreater(np.max(np.abs(waveform)), 0.01)


if __name__ == "__main__":
    unittest.main()


class QwenTtsTests(unittest.TestCase):
    def test_qwen_chunks_become_streamed_pcm(self):
        class Result:
            def __init__(self, audio):
                self.audio = audio

        class FakeQwen:
            sample_rate = 24000
            calls = []

            def generate(self, **kwargs):
                self.calls.append(kwargs)
                yield Result(np.array([0.5, -2.0], dtype=np.float32))
                yield Result(np.array([0.0], dtype=np.float32))

        models = server.Models.__new__(server.Models)
        models.qwen = FakeQwen()
        chunks = list(models.speech("Hallo Feri.", "anton", 1.0))
        self.assertEqual(chunks, [np.array([16383, -32767], "<i2").tobytes(), np.array([0], "<i2").tobytes()])
        call = FakeQwen.calls[0]
        self.assertEqual((call["lang_code"], call["stream"], call["text"]), ("German", True, "Hallo Feri."))
        self.assertEqual(call["max_tokens"], server.qwen_token_limit("Hallo Feri."))
        self.assertTrue(call["ref_audio"].endswith("sohee.wav"))
        self.assertIn("Schön, dass du da bist", call["ref_text"])

    def test_qwen_model_is_accepted(self):
        self.assertIn("qwen3", server.TTS_MODELS)


class AbbreviationTests(unittest.TestCase):
    def test_abbreviations_are_spoken_in_full(self):
        self.assertEqual(server.expand_abbreviations("Obst, z. B. Äpfel, d.h. gesund usw."),
                         "Obst, zum Beispiel Äpfel, das heißt gesund und so weiter.")
        self.assertEqual(server.expand_abbreviations("Ca. 5 Mio. Euro"), "Circa 5 Millionen Euro")
        self.assertEqual(server.expand_abbreviations("Das Herz. Bald"), "Das Herz. Bald")

    def test_speech_input_is_expanded(self):
        class FakeQwen:
            sample_rate = 24000
            texts = []

            def generate(self, **kwargs):
                self.texts.append(kwargs["text"])
                return iter(())

        models = server.Models.__new__(server.Models)
        models.qwen = FakeQwen()
        list(models.speech("Etwa z. B. so.", "anton", 1.0))
        self.assertEqual(FakeQwen.texts, ["Etwa zum Beispiel so."])


class TokenLimitTests(unittest.TestCase):
    def test_short_text_gets_a_tight_but_safe_limit(self):
        self.assertEqual(server.qwen_token_limit("Ja."), 30)
        long = "Das ist ein ganz normaler deutscher Satz mit etwas mehr Inhalt als üblich."
        self.assertGreater(server.qwen_token_limit(long), len(long) * 1.5)


class OwnVoiceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        voices = Path(self.directory.name) / "voices"
        voices.mkdir()
        (voices / "eigene.wav").write_bytes(b"RIFF")
        (voices / "eigene.json").write_text('{"label": "Eigene Stimme", "text": "Ein gesprochener Satz."}')
        (voices / "kaputt.json").write_text("{nicht json")
        env = patch.dict(server.os.environ, {"FA_KI_AGENT_SPEECH_CACHE": self.directory.name})
        env.start()
        self.addCleanup(env.stop)
        FakeModels.spoken_voices = []

    def client(self):
        config = {"capabilities": ["tts"], "token": "t", "revision": "test", "cache_directory": self.directory.name}
        client = TestClient(server.create_app(config, FakeModels))
        client.headers["Authorization"] = "Bearer t"
        return client

    def test_recorded_voices_are_listed_beside_sohee(self):
        with self.client() as client:
            body = client.get("/v1/voices").json()
        self.assertEqual(body["default"], "sohee")
        self.assertEqual(body["voices"], [{"id": "sohee", "label": "Sohee"}, {"id": "eigene", "label": "Eigene Stimme"}])

    def test_own_voice_is_spoken_from_its_recording(self):
        class Result:
            def __init__(self, audio):
                self.audio = audio

        class FakeQwen:
            calls = []

            def generate(self, **kwargs):
                self.calls.append(kwargs)
                yield Result(np.zeros(4, dtype=np.float32))

        models = server.Models.__new__(server.Models)
        models.qwen = FakeQwen()
        list(models.speech("Hallo.", "eigene", 1.0))
        call = FakeQwen.calls[0]
        self.assertTrue(call["ref_audio"].endswith("eigene.wav"))
        self.assertEqual(call["ref_text"], "Ein gesprochener Satz.")

    def test_requested_voice_is_used_and_unknown_falls_back_to_sohee(self):
        with self.client() as client:
            for voice in ["Eigene", "anton"]:
                response = client.post("/v1/audio/speech", json={"input": "Hallo", "voice": voice, "response_format": "pcm"})
                self.assertEqual(response.status_code, 200)
        self.assertEqual(FakeModels.spoken_voices, ["eigene", "sohee"])

    def test_create_voice_auto_transcribes_converts_and_deletes_custom_voice(self):
        import wave
        # Build a real 2-second MP3 clip so ffmpeg conversion to 24 kHz mono WAV is tested end-to-end.
        pcm = (np.sin(np.arange(24000 * 2) * 2 * np.pi * 220 / 24000) * 12000).astype("<i2").tobytes()
        encoder = server.AudioEncoder("mp3")
        try:
            mp3_blob = encoder.write(pcm) + encoder.finish()
        finally:
            encoder.close()

        config = {"capabilities": ["tts", "stt"], "token": "t", "revision": "test", "cache_directory": self.directory.name}
        client = TestClient(server.create_app(config, FakeModels))
        client.headers["Authorization"] = "Bearer t"
        with client:
            # Upload MP3 without text -> auto-transcribes via STT and stores 24 kHz mono WAV.
            created = client.post(
                "/v1/voices",
                files={"file": ("probe.mp3", mp3_blob, "audio/mpeg")},
                data={"label": "Dritte Stimme"},
            )
            self.assertEqual(created.status_code, 201, created.text)
            body = created.json()
            self.assertEqual(body["id"], "dritte-stimme")
            self.assertEqual(body["label"], "Dritte Stimme")
            self.assertEqual(body["text"], "A real transcript")
            self.assertGreaterEqual(body["durationSeconds"], 1.9)

            wav_file = Path(self.directory.name) / "voices" / "dritte-stimme.wav"
            self.assertTrue(wav_file.is_file())
            with wave.open(str(wav_file), "rb") as audio:
                self.assertEqual((audio.getframerate(), audio.getnchannels(), audio.getsampwidth()), (24000, 1, 2))

            listed = client.get("/v1/voices").json()
            self.assertIn({"id": "dritte-stimme", "label": "Dritte Stimme"}, listed["voices"])
            self.assertIn("dritte-stimme", listed["custom"])
            self.assertNotIn("sohee", listed["custom"])

            # Too-short clip is rejected cleanly.
            short_pcm = (np.sin(np.arange(12000) * 2 * np.pi * 220 / 24000) * 12000).astype("<i2").tobytes()
            short_enc = server.AudioEncoder("mp3")
            try:
                short_blob = short_enc.write(short_pcm) + short_enc.finish()
            finally:
                short_enc.close()
            too_short = client.post(
                "/v1/voices",
                files={"file": ("short.mp3", short_blob, "audio/mpeg")},
                data={"label": "Kurz", "text": "Hi"},
            )
            self.assertEqual(too_short.status_code, 400)

            # Built-in voices cannot be deleted; custom voices can.
            self.assertEqual(client.delete("/v1/voices/sohee").status_code, 400)
            deleted = client.delete("/v1/voices/dritte-stimme")
            self.assertEqual(deleted.status_code, 200)
            self.assertFalse(wav_file.exists())
            self.assertNotIn("dritte-stimme", client.get("/v1/voices").json()["custom"])


class SpokenGermanTests(unittest.TestCase):
    def test_numbers_money_dates_and_law_are_spoken(self):
        from german_speech import speakable
        cases = {
            "Das kostet 1.250 Euro.": "Das kostet eintausendzweihundertfünfzig Euro.",
            "Nur 12,50 € inkl. MwSt.": "Nur zwölf Euro fünfzig inklusive Mehrwertsteuer.",
            "Laut § 5 Abs. 2 S. 1 BGB.": "Laut Paragraf fünf Absatz zwei Satz eins BGB.",
            "Am 19.12.2026 um 14:30 Uhr.": "Am neunzehnten Dezember zweitausendsechsundzwanzig um vierzehn Uhr dreißig.",
            "Im Jahr 1985 waren es 3,5 %.": "Im Jahr neunzehnhundertfünfundachtzig waren es drei Komma fünf Prozent.",
            "Er kam nach 1 Woche auf den 2. Platz.": "Er kam nach einer Woche auf den zweiten Platz.",
            "Version 3.5.1": "Version drei Punkt fünf Punkt eins",
            "Es hat -5 °C.": "Es hat minus fünf Grad Celsius.",
        }
        for written, said in cases.items():
            self.assertEqual(speakable(written), said)

    def test_speech_uses_spoken_german(self):
        class FakeQwen:
            calls = []

            def generate(self, **kwargs):
                self.calls.append(kwargs)
                return iter(())

        models = server.Models.__new__(server.Models)
        models.qwen = FakeQwen()
        list(models.speech("Es sind 2 Tage.", "sohee", 1.0))
        self.assertEqual(FakeQwen.calls[0]["text"], "Es sind zwei Tage.")
