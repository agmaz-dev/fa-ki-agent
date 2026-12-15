"""OvertChat Feri: Live-Gespräch (speech-to-speech) direkt auf dem Mac, ohne Docker.

Gleiche Engine und Einstellungen wie voice/entrypoint.py im Docker-Bild, aber:
- lauscht nur auf 127.0.0.1,
- spricht mit dem eingebauten Webserver der App,
- Vorlesen über Anton (phonon) statt Kokoro.
Pfade kommen aus OVERTCHAT_VOICE_HOME (Engine, Modelle) und dem Schlüssel in
~/.local/share/overtchat/voice/token.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

HOME = Path(os.environ["OVERTCHAT_VOICE_HOME"])
TOKEN = Path.home() / ".local/share/overtchat/voice/token"

os.environ.setdefault("HF_HUB_OFFLINE", "1")
os.environ.setdefault("TOKENIZERS_PARALLELISM", "false")
os.environ["NLTK_DATA"] = str(HOME / "models/nltk")
os.environ["TORCH_HOME"] = str(HOME / "models/torch")
os.environ["HF_HOME"] = str(HOME / "models/huggingface")
sys.path[:0] = [str(HOME / "speech-to-speech/src"), str(HOME)]

from overtchat_runtime import install_runtime_hooks  # noqa: E402


def main() -> None:
    secret = TOKEN.read_text().strip()
    if not secret:
        raise SystemExit(f"Leerer Schlüssel: {TOKEN}")
    app_url = os.getenv("OVERTCHAT_VOICE_APP_URL", "http://127.0.0.1:14718").rstrip("/")
    bridge = f"{app_url}/api/internal/voice/v1"
    arguments = [
        "serve", "--host", "127.0.0.1", "--port", os.getenv("OVERTCHAT_VOICE_PORT", "8765"),
        "--num_pipelines", "1", "--log_level", "info",
        "--stt", "openai", "--openai_stt_base_url", bridge,
        "--openai_stt_model", "parakeet-tdt-0.6b-v3", "--openai_stt_api_key", secret,
        "--openai_stt_response_format", "json",
        "--llm_backend", "chat-completions", "--responses_api_base_url", bridge,
        "--responses_api_api_key", secret, "--model_name", "overtchat",
        "--tts", "openai", "--openai_tts_base_url", bridge,
        "--openai_tts_model", "phonon", "--openai_tts_voice", "anton",
        "--openai_tts_api_key", secret, "--openai_tts_response_format", "pcm",
        "--openai_tts_sample_rate", "24000",
        "--smart_turn_model_path", str(HOME / "models/smart-turn-v3.2-cpu.onnx"),
    ]
    install_runtime_hooks(secret)
    sys.argv = ["speech-to-speech", *arguments]
    from speech_to_speech.cli import main as cli_main

    cli_main()


def supervise() -> None:
    """Neu starten, bis App und Sprachdienst bereit sind (die Engine prüft sie beim Start)."""
    import signal
    import subprocess
    import time

    child: subprocess.Popen | None = None

    def stop(*_: object) -> None:
        if child and child.poll() is None:
            child.terminate()
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGINT, stop)
    while True:
        child = subprocess.Popen([sys.executable, __file__], env={**os.environ, "OVERTCHAT_VOICE_CHILD": "1"})
        if child.wait() == 0:
            return
        time.sleep(5)


if __name__ == "__main__":
    if os.environ.get("OVERTCHAT_VOICE_CHILD"):
        main()
    else:
        supervise()
