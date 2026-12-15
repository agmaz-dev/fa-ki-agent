#!/bin/sh
# OvertChat Feri: richtet die mitgelieferten Dienste (lokale KI, Stimme, Mac-Werkzeuge) beim Start ein.
# Aufruf durch die App: install-services.sh <Ordner overtchat-services in den App-Ressourcen>
P="$1"
D="$HOME/.local/share/overtchat"
A="$HOME/Library/LaunchAgents"
V=$(cat "$P/VERSION") || exit 1
[ "$(cat "$D/.feri-dienste" 2>/dev/null)" = "$V" ] && exit 0

if [ ! -f "$D/local-ai/server.py" ]; then
  osascript -e 'display notification "Die Dienste werden eingerichtet, das dauert ein bis zwei Minuten." with title "OvertChat Feri"' >/dev/null 2>&1
  mkdir -p "$A" "$D" || exit 1
  tar -xzf "$P/dienste.tar.gz" -C "$HOME" || exit 1
  OLD=$(cat "$P/ORIGINAL_HOME")
  if [ "$OLD" != "$HOME" ]; then
    find "$D" "$A" -type l | while IFS= read -r link; do
      target=$(readlink "$link")
      case "$target" in "$OLD"/*) ln -sfn "$HOME${target#"$OLD"}" "$link" ;; esac
    done
    for plist in "$A"/de.agmaz.overtchatferi.*.plist "$A"/com.overtchat.speech.*.plist; do
      [ -f "$plist" ] && plutil -convert xml1 "$plist"
    done
    find "$D" "$A" -type f \( -name pyvenv.cfg -o -name service.json -o -name '*.plist' -o -path '*/.venv/bin/*' \) | while IFS= read -r file; do
      grep -qI "$OLD" "$file" 2>/dev/null && sed -i '' "s|$OLD|$HOME|g" "$file"
    done
  fi
  chmod 600 "$D"/local-ai/token "$D"/mac-tools/token 2>/dev/null
fi

cp "$P/local-ai-server.py" "$D/local-ai/server.py" || exit 1
cp "$P/mac-tools-server.py" "$D/mac-tools/server.py" || exit 1
echo "$V" > "$D/.feri-dienste"
