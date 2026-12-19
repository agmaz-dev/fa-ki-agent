# FA KI Agent

Eine eigenständige Mac-App (Apple Silicon, ab macOS 15) für KI-Chats, lokale Modelle, Sprache und Coding-Agenten. Alles läuft auf dem eigenen Mac, ohne Docker und ohne eigenen Server.

## Was drin ist

- **Chat** mit lokalen Modellen (MLX, oMLX, GGUF) und Online-Modellen über OpenRouter.
- **Sprache:** Diktieren mit Parakeet, Vorlesen und Live-Gespräch mit Qwen3-TTS (Stimme Sohee).
- **Agenten:** Claude Code, Codex, Gemini/Antigravity, Hermes, lokale Modelle und OpenRouter, einzeln oder als Team.
- **Mac-Werkzeuge:** Dateien, Programme, Browser und E-Mail über die Mail-App.
- **Konnektoren:** GitHub, Cloudflare, Hugging Face, Telegram.

## Installation

[FA-KI-Agent-Mac.dmg herunterladen](https://github.com/agmaz-dev/fa-ki-agent/releases/latest/download/FA-KI-Agent-Mac.dmg)

1. DMG öffnen und „FA KI Agent“ in „Programme“ ziehen.
2. App öffnen. Falls macOS eine Bestätigung verlangt, findest du sie unter „Systemeinstellungen → Datenschutz & Sicherheit“.
3. Bei den gewünschten Diensten anmelden oder eigene Zugangsschlüssel in den Einstellungen eintragen.

Sohee und „Eigene Stimme“ sind in der DMG enthalten. Beim ersten Start lädt FA KI Agent das Qwen-Stimmenmodell, ein lokales Standard-Chatmodell und die externen Agentenprogramme automatisch. Die Anmeldung bei den Anbietern erfolgt anschließend mit dem eigenen Konto.

Bei einem Update werden vorhandene Chatdaten und Einstellungen in die neuen App-Ordner verschoben. Wenn am neuen Ort bereits Daten liegen, bleibt das bisherige Profil in einem Ordner „FA KI Agent Migration“ erhalten. Frühere Startdateien dieser App werden aus LaunchAgents verschoben.

KI-Modelle werden in der App unter „Lokale Modelle“ geladen und liegen in `~/KI-Modelle`.

## Entwicklung

Projektstand, Bauen und Installieren stehen in [`CLAUDE.md`](CLAUDE.md).

## Lizenz

MIT. Basiert auf [OvertChat](https://github.com/yoloyash/overtchat) von yoloyash (MIT).
