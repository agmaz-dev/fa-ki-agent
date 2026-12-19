#!/bin/sh
# FA KI Agent: richtet die mitgelieferten Dienste (lokale KI, Mac-Werkzeuge, Sprache)
# für den angemeldeten Benutzer ein. Die App ruft das bei jedem Start auf:
#   install.sh <Ordner overtchat-services in den App-Ressourcen>
# Es werden keine persönlichen Daten mitgeliefert: Schlüssel entstehen hier neu.
set -eu

P="$1"
R=$(dirname "$P")
D="$HOME/.local/share/overtchat"
A="$HOME/Library/LaunchAgents"
PY="$P/python/bin/python3.12"
[ -x "$PY" ] || exit 1
mkdir -p "$D/local-ai" "$D/mac-tools" "$D/apple-speech" "$A" || exit 1

# Neue Schlüssel nur, wenn noch keine da sind.
for service in local-ai mac-tools; do
  if [ ! -s "$D/$service/token" ]; then
    (umask 077 && openssl rand -hex 32 > "$D/$service/token") || exit 1
  fi
  chmod 600 "$D/$service/token"
done

# Dienstprogramme aus der App aktualisieren.
cp "$P/local-ai-server.py" "$D/local-ai/server.py" || exit 1
cp "$P/mac-tools-server.py" "$D/mac-tools/server.py" || exit 1
# Eingebautes llama.cpp (GGUF): Pfad in der installierten App merken.
if [ -x "$R/overtchat-llama/llama-server" ]; then
  printf '%s\n' "$R/overtchat-llama" > "$D/local-ai/llama-home"
fi

# Eingebaute oMLX-Engine: Pfad in der installierten App merken (wird nicht kopiert).
if [ -d "$R/overtchat-omlx/omlx" ]; then
  printf '%s\n' "$R/overtchat-omlx" > "$D/local-ai/omlx-home"
fi

# Eine Startdatei gehört der App, wenn sie deren Python benutzt oder ihr Python fehlt.
# Startdateien einer älteren, funktionierenden Handinstallation bleiben unverändert.
replaceable() {
  [ -f "$1" ] || return 0
  first=$(plutil -extract ProgramArguments.0 raw -o - "$1" 2>/dev/null)
  case "$first" in */overtchat-services/python/*) return 0 ;; esac
  [ -x "$first" ] && return 1
  return 0
}

xml() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

write_agent() { # Datei Label Log Umgebung(XML) Argumente...
  file=$1 label=$2 log=$3 environment=$4
  shift 4
  {
    printf '%s\n' '<?xml version="1.0" encoding="UTF-8"?>' \
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">' \
      '<plist version="1.0"><dict>'
    printf '<key>Label</key><string>%s</string>\n' "$label"
    printf '<key>ProgramArguments</key><array>\n'
    for argument in "$@"; do printf '<string>%s</string>\n' "$(xml "$argument")"; done
    printf '</array>\n'
    printf '<key>EnvironmentVariables</key><dict>%s</dict>\n' "$environment"
    printf '<key>WorkingDirectory</key><string>%s</string>\n' "$(xml "$HOME")"
    printf '<key>StandardOutPath</key><string>%s</string>\n' "$(xml "$log")"
    printf '<key>StandardErrorPath</key><string>%s</string>\n' "$(xml "$log")"
    printf '%s\n' '<key>RunAtLoad</key><false/>' \
      '<key>KeepAlive</key><dict><key>SuccessfulExit</key><false/></dict>' \
      '<key>ThrottleInterval</key><integer>10</integer>' '</dict></plist>'
  } > "$file.tmp" && mv "$file.tmp" "$file"
}

env_pair() { printf '<key>%s</key><string>%s</string>' "$1" "$(xml "$2")"; }
BASE_ENV="$(env_pair PYTHONDONTWRITEBYTECODE 1)$(env_pair PYTHONUNBUFFERED 1)$(env_pair PATH /opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin)"

agent="$A/de.agmaz.overtchatferi.localai.plist"
if replaceable "$agent"; then
  write_agent "$agent" de.agmaz.overtchatferi.localai "$D/local-ai/local-ai.log" \
    "$BASE_ENV$(env_pair LOCAL_AI_TOKEN_FILE "$D/local-ai/token")" "$PY" "$D/local-ai/server.py"
fi

agent="$A/de.agmaz.overtchatferi.mactools.plist"
if replaceable "$agent"; then
  write_agent "$agent" de.agmaz.overtchatferi.mactools "$D/mac-tools/mac-tools.log" \
    "$BASE_ENV$(env_pair PLAYWRIGHT_BROWSERS_PATH "$P/browser")$(env_pair MAC_TOOLS_TOKEN_FILE "$D/mac-tools/token")" "$PY" "$D/mac-tools/server.py"
fi

# Sprachdienst: nur einrichten, wenn es noch keinen funktionierenden gibt.
speech_ok=0
for agent in "$A"/com.overtchat.speech.*.plist; do
  [ -f "$agent" ] && ! replaceable "$agent" && speech_ok=1
done
if [ "$speech_ok" = 0 ] && [ -f "$R/overtchat-speech/server.py" ]; then
  S="$D/apple-speech/feri"
  mkdir -p "$S"
  capabilities='["tts", "stt"]'
  if [ ! -f "$S/service.json" ] || ! grep -q "$capabilities" "$S/service.json"; then
    (umask 077 && "$PY" - "$S/service.json" "$D/apple-speech" <<'PYTHON'
import json
from pathlib import Path
import secrets
import sys

config = Path(sys.argv[1])
pending = config.with_suffix(".tmp")
pending.write_text(json.dumps({
    "port": 5093, "capabilities": ["tts", "stt"], "token": secrets.token_hex(32),
    "revision": "feri", "cache_directory": sys.argv[2],
}) + "\n")
pending.replace(config)
PYTHON
    )
  fi
  chmod 600 "$S/service.json"
  for old in "$A"/com.overtchat.speech.*.plist; do
    if [ -f "$old" ] && [ "$old" != "$A/com.overtchat.speech.fe71.plist" ]; then
      rm -f "$old"
    fi
  done
  write_agent "$A/com.overtchat.speech.fe71.plist" com.overtchat.speech.fe71 "$D/apple-speech/speech.log" \
    "$BASE_ENV" "$PY" "$R/overtchat-speech/server.py" --config "$S/service.json"
fi
