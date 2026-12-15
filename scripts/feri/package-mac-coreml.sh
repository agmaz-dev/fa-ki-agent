#!/bin/bash
# OvertChat Feri: baut die eigenständige Mac-App (Apple Silicon) als DMG.
# Läuft auf GitHub (feri-desktop.yml) und lokal gleich. Nichts darf vom Bau-Mac abhängen:
# - Node ist das offizielle Node (nodejs.org / actions/setup-node), nicht Homebrew.
# - Python für die Dienste ist ein eigenständiges CPython (uv) mit festen Paketversionen.
# - Es werden keine Schlüssel, Chats oder Einstellungen des Bau-Macs mitgeliefert.
# Voraussetzung: Web-App gebaut (apps/web/.next/standalone), node 22, uv, Xcode-Werkzeuge.
set -euo pipefail

root=$(cd "$(dirname "$0")/../.." && pwd)
cd "$root"
build_dir=${1:?Temporären Ausgabeordner außerhalb des Schreibtischs angeben}
mkdir -p "$build_dir"
build_dir=$(cd "$build_dir" && pwd)
node_bin=${OVERTCHAT_NODE:-$(command -v node)}
sign_identity=${OVERTCHAT_SIGN_IDENTITY:--}
python_version=3.12.12
model_dir=${OVERTCHAT_PARAKEET_MODEL_DIR:-"$build_dir/parakeet-tdt-0.6b-v3-coreml"}

case "$(file -b "$node_bin")" in *arm64*) ;; *) echo "Node muss arm64 sein: $node_bin" >&2; exit 1 ;; esac
if otool -L "$node_bin" | grep -q /opt/homebrew; then
  echo "Bitte das offizielle Node verwenden, nicht Homebrew: $node_bin" >&2
  exit 1
fi

# Diktat-Modell (Parakeet TDT 0.6B v3, CoreML) von Hugging Face.
if [[ ! -f "$model_dir/parakeet_vocab.json" ]]; then
  uvx --from "huggingface_hub[cli]" hf download FluidInference/parakeet-tdt-0.6b-v3-coreml \
    --include "Decoder.mlmodelc/*" --include "Encoder_v2.mlmodelc/*" --include "JointDecisionv3.mlmodelc/*" \
    --include "Preprocessor.mlmodelc/*" --include "parakeet_vocab.json" --local-dir "$model_dir"
fi
for part in Decoder.mlmodelc Encoder_v2.mlmodelc JointDecisionv3.mlmodelc Preprocessor.mlmodelc parakeet_vocab.json; do
  test -e "$model_dir/$part"
done

export CLANG_MODULE_CACHE_PATH="$build_dir/modules"
swift_args=(--package-path speech/apple/coreml --scratch-path "$build_dir/swift"
  --cache-path "$build_dir/swift-cache" --config-path "$build_dir/swift-config"
  --security-path "$build_dir/swift-security" -c release -j 4)
swift build --build-system native "${swift_args[@]}" || swift build "${swift_args[@]}"

package_args=(--arm64 --config.directories.output="$build_dir/desktop" --config.mac.minimumSystemVersion=14.0)
if [[ -n ${OVERTCHAT_ELECTRON_DIST:-} ]]; then
  package_args+=(--config.electronDist="$OVERTCHAT_ELECTRON_DIST")
fi
npm run package:mac -w apps/desktop -- "${package_args[@]}"

app="$build_dir/desktop/mac-arm64/OvertChat Feri.app"
resources="$app/Contents/Resources"

# Sprachdienst mit CoreML-Diktat.
speech="$resources/overtchat-speech"
mkdir -p "$speech/parakeet"
cp speech/apple/server.py "$speech/"
cp "$build_dir/swift/release/OvertChatParakeet" "$speech/parakeet/"
cp "$build_dir/swift/checkouts/FluidAudio/LICENSE" "$speech/parakeet/FluidAudio-LICENSE.txt"
ditto "$model_dir" "$speech/parakeet/parakeet-tdt-0.6b-v3-coreml"
rm -rf "$speech/parakeet/parakeet-tdt-0.6b-v3-coreml/.cache"

# Eingebauter Webserver mit eigenem Node.
standalone="apps/web/.next/standalone"
backend="$resources/overtchat-local"
test -f "$standalone/apps/web/server.js"
ditto "$standalone" "$backend"
ditto apps/web/.next/static "$backend/apps/web/.next/static"
ditto apps/web/public "$backend/apps/web/public"
test -f "$backend/apps/web/drizzle/meta/_journal.json"
python3 scripts/feri/bundle-local-node.py "$node_bin" "$backend/runtime"
env -i HOME="$HOME" PATH=/usr/bin:/bin "$backend/runtime/bin/node" -e '
  const root = require("node:path").resolve(process.argv[1]);
  const Database = require(require.resolve("better-sqlite3", { paths: [root] }));
  new Database(":memory:").prepare("SELECT 1").get();
  fetch("https://huggingface.co/api/models?limit=1").then((r) => { if (!r.ok) process.exit(1); })
    .catch((e) => { console.error("HTTPS-Test fehlgeschlagen", e.cause ?? e); process.exit(1); });
' "$backend/apps/web"

# Dienste: lokale KI, Mac-Werkzeuge, Python für den Sprachdienst.
services="$resources/overtchat-services"
mkdir -p "$services"
uv python install "$python_version"
python_bin=$(uv python find --managed-python "$python_version")
python_home=$(cd "$(dirname "$python_bin")/.." && pwd -P)
ditto "$python_home" "$services/python"
uv pip install --python "$services/python/bin/python3.12" --break-system-packages \
  -r scripts/feri/services/requirements.txt
find "$services/python" -name __pycache__ -type d -prune -exec rm -rf {} +
cp scripts/feri/installer/install-services.sh "$services/install.sh"
chmod 755 "$services/install.sh"
cp scripts/feri/local-ai/server.py "$services/local-ai-server.py"
cp scripts/feri/mac-tools/server.py "$services/mac-tools-server.py"
git rev-parse --short HEAD > "$services/VERSION" 2>/dev/null || date +%Y%m%d%H%M > "$services/VERSION"
if [[ -n ${OVERTCHAT_PHONON_DIR:-} ]]; then
  ditto "$OVERTCHAT_PHONON_DIR" "$services/phonon"
fi
env -i HOME="$HOME" "$services/python/bin/python3.12" -c "import mlx.core, mlx_lm, mlx_vlm, huggingface_hub, fastapi, uvicorn, mcp, playwright"

codesign --force -s "$sign_identity" "$speech/parakeet/OvertChatParakeet"
codesign --force --deep -s "$sign_identity" "$app"
codesign --verify --deep --strict "$app"

# DMG mit Verknüpfung zum Programme-Ordner.
staging="$build_dir/dmg"
rm -rf "$staging" "$build_dir/OvertChat-Feri-Mac.dmg"
mkdir -p "$staging"
ditto "$app" "$staging/OvertChat Feri.app"
ln -s /Applications "$staging/Programme"
hdiutil create -volname "OvertChat Feri" -srcfolder "$staging" -fs APFS -format ULMO \
  "$build_dir/OvertChat-Feri-Mac.dmg"
echo "Fertig: $build_dir/OvertChat-Feri-Mac.dmg"
