#!/bin/sh
# FA KI Agent: richtet die mitgelieferten Dienste (lokale KI, Mac-Werkzeuge, Sprache)
# für den angemeldeten Benutzer ein. Die App ruft das bei jedem Start auf:
#   install.sh <Ordner fa-ki-agent-services in den App-Ressourcen>
# Es werden keine persönlichen Daten mitgeliefert: Schlüssel entstehen hier neu.
set -eu

P="$1"
R=$(dirname "$P")
D="$HOME/.local/share/fa-ki-agent"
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
if [ -f "$P/shell_policy.py" ]; then
  cp "$P/shell_policy.py" "$D/local-ai/shell_policy.py" || exit 1
  cp "$P/shell_policy.py" "$D/mac-tools/shell_policy.py" || exit 1
fi
if [ -f "$P/code_intel.py" ]; then
  cp "$P/code_intel.py" "$D/local-ai/code_intel.py" || exit 1
  cp "$P/code_intel.py" "$D/mac-tools/code_intel.py" || exit 1
fi
if [ -f "$P/skydive_native.py" ]; then
  cp "$P/skydive_native.py" "$D/mac-tools/skydive_native.py" || exit 1
fi
if [ -f "$P/FaKiComputerUse" ]; then
  cp "$P/FaKiComputerUse" "$D/mac-tools/FaKiComputerUse" || exit 1
  chmod 755 "$D/mac-tools/FaKiComputerUse" || exit 1
fi
if [ -f "$P/video_studio.py" ]; then
  cp "$P/video_studio.py" "$D/local-ai/video_studio.py" || exit 1
fi
if [ -f "$P/git_worktrees.py" ]; then
  cp "$P/git_worktrees.py" "$D/local-ai/git_worktrees.py" || exit 1
fi
# Eingebautes llama.cpp (GGUF): Pfad in der installierten App merken.
if [ -x "$R/fa-ki-agent-llama/llama-server" ]; then
  printf '%s\n' "$R/fa-ki-agent-llama" > "$D/local-ai/llama-home"
fi

# Eingebaute oMLX-Engine: Pfad in der installierten App merken (wird nicht kopiert).
if [ -d "$R/fa-ki-agent-omlx/omlx" ]; then
  printf '%s\n' "$R/fa-ki-agent-omlx" > "$D/local-ai/omlx-home"
fi

# Eine Startdatei gehört der App, wenn sie deren Python benutzt oder ihr Python fehlt.
# Startdateien einer älteren, funktionierenden Handinstallation bleiben unverändert.
replaceable() {
  [ -f "$1" ] || return 0
  first=$(plutil -extract ProgramArguments.0 raw -o - "$1" 2>/dev/null)
  case "$first" in */fa-ki-agent-services/python/*) return 0 ;; esac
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
BASE_ENV="$(env_pair PYTHONDONTWRITEBYTECODE 1)$(env_pair PYTHONUNBUFFERED 1)$(env_pair PATH "$HOME/.local/bin:$R/fa-ki-agent-local/runtime/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin")"

agent="$A/de.agmaz.fakiagent.localai.plist"
if replaceable "$agent"; then
  write_agent "$agent" de.agmaz.fakiagent.localai "$D/local-ai/local-ai.log" \
    "$BASE_ENV$(env_pair FA_SOURCE_TOOLS "$P")$(env_pair LOCAL_AI_TOKEN_FILE "$D/local-ai/token")" "$PY" "$D/local-ai/server.py"
fi

agent="$A/de.agmaz.fakiagent.mactools.plist"
if replaceable "$agent"; then
  write_agent "$agent" de.agmaz.fakiagent.mactools "$D/mac-tools/mac-tools.log" \
    "$BASE_ENV$(env_pair FA_SOURCE_TOOLS "$P")$(env_pair PLAYWRIGHT_BROWSERS_PATH "$P/browser")$(env_pair MAC_TOOLS_TOKEN_FILE "$D/mac-tools/token")" "$PY" "$D/mac-tools/server.py"
fi

# Aktualisiere auch die Pfade aus alten Benutzerprofilen und behalte gültige Schlüssel.
S="$D/apple-speech/feri"
mkdir -p "$S"
(umask 077 && "$PY" - "$S/service.json" "$D/apple-speech" <<'PYTHON'
import json
from pathlib import Path
import secrets
import sys

config = Path(sys.argv[1])
try:
    previous = json.loads(config.read_text())
except (OSError, ValueError):
    previous = {}
token = previous.get("token") if isinstance(previous, dict) else None
settings = {
    "port": 5093, "capabilities": ["tts", "stt"],
    "token": token if isinstance(token, str) and token else secrets.token_hex(32),
    "revision": "feri", "cache_directory": sys.argv[2],
}
if settings != previous:
    pending = config.with_suffix(".tmp")
    pending.write_text(json.dumps(settings) + "\n")
    pending.replace(config)
PYTHON
)
chmod 600 "$S/service.json"
write_agent "$A/com.fa-ki-agent.speech.fe71.plist" com.fa-ki-agent.speech.fe71 "$D/apple-speech/speech.log" \
  "$BASE_ENV" "$PY" "$R/fa-ki-agent-speech/server.py" --config "$S/service.json"
