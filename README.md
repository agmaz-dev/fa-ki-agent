# FA KI Agent

Eine eigenständige Mac-App (Apple Silicon, ab macOS 15) für KI-Chats, lokale Modelle, Sprache und Coding-Agenten. Alles läuft auf dem eigenen Mac, ohne Docker und ohne eigenen Server.

## Was drin ist

- **Chat** mit lokalen Modellen (MLX, oMLX, GGUF) und Online-Modellen über OpenRouter.
- **Sprache:** Diktieren mit Parakeet, Vorlesen und Live-Gespräch mit Qwen3-TTS (Stimme Sohee).
- **Agenten:** Claude Code, Codex, Gemini/Antigravity, Hermes, lokale Modelle und OpenRouter, einzeln oder als Team.
- **Mac-Werkzeuge:** Dateien, Programme, Browser und E-Mail über die Mail-App.
- **Konnektoren:** GitHub, Cloudflare, Hugging Face, Telegram.

## Installation

1. DMG öffnen und „FA KI Agent“ in „Programme“ ziehen.
2. Beim ersten Mal per Rechtsklick → „Öffnen“ starten (die App ist nicht von Apple beglaubigt).
3. Eigene Zugänge in den Einstellungen eintragen (OpenRouter, Hugging Face usw.). Für die Agenten die jeweiligen Programme (Claude Code, Codex …) selbst anmelden.

KI-Modelle werden in der App unter „Lokale Modelle“ geladen und liegen in `~/KI-Modelle`.

## Entwicklung

Projektstand, Bauen und Installieren stehen in [`CLAUDE.md`](CLAUDE.md).

## Lizenz

MIT. Basiert auf [OvertChat](https://github.com/yoloyash/overtchat) von yoloyash (MIT).
