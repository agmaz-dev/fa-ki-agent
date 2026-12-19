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
  --security-path "$build_dir/swift-security" -c release -j 4
  # FluidAudio 0.9.0 does not compile under the stricter Swift 6 checks of newer Xcode.
  -Xswiftc -swift-version -Xswiftc 5)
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

# Eingebaute oMLX-Engine (Apache 2.0): Python, omlx und omlx_web unverändert übernehmen.
# Quelle: OVERTCHAT_OMLX_SOURCE, sonst die installierte OvertChat-App, sonst oMLX.app.
omlx_source=${OVERTCHAT_OMLX_SOURCE:-}
for candidate in "/Applications/OvertChat Feri.app/Contents/Resources/overtchat-omlx" /Applications/oMLX.app/Contents/Resources; do
  [[ -z $omlx_source && -d "$candidate/omlx" ]] && omlx_source=$candidate
done
test -d "${omlx_source:?Quelle der oMLX-Engine fehlt (OVERTCHAT_OMLX_SOURCE)}/omlx"
omlx="$resources/overtchat-omlx"
mkdir -p "$omlx"
for part in Python omlx omlx_web; do ditto "$omlx_source/$part" "$omlx/$part"; done
find "$omlx" -name __pycache__ -type d -prune -exec rm -rf {} +
printf 'oMLX inference engine (omlx, omlx_web) with bundled CPython 3.11 and MLX.\nLicensed under the Apache License 2.0.\n' > "$omlx/NOTICE.txt"
env -i HOME="$HOME" PYTHONHOME="$omlx/Python/cpython-3.11" PYTHONPATH="$omlx:$omlx/Python/framework-mlx-base/lib/python3.11/site-packages" \
  "$omlx/Python/cpython-3.11/bin/python3" -c "import omlx.cli, mlx.core"

# Live-Gespräch: gleiche Engine wie das Docker-Bild voice/, aber direkt auf dem Mac.
voice="$resources/overtchat-voice"
mkdir -p "$voice/models/torch/hub" "$voice/models/nltk/tokenizers" "$voice/speech-to-speech"
ditto "$python_home" "$voice/python"
uv pip install --python "$voice/python/bin/python3.12" --break-system-packages \
  torch==2.11.0 torchaudio==2.11.0 -r voice/requirements.txt
s2s="$build_dir/speech-to-speech"
rm -rf "$s2s"
git clone -q --filter=blob:none --no-checkout https://github.com/huggingface/speech-to-speech.git "$s2s"
git -C "$s2s" checkout -q --detach 3986f453012a131632eee4731995474046846794
ditto "$s2s/src" "$voice/speech-to-speech/src"
cp "$s2s/LICENSE" "$voice/speech-to-speech/LICENSE"
vad="$voice/models/torch/hub/snakers4_silero-vad_master"
git clone -q --filter=blob:none --no-checkout https://github.com/snakers4/silero-vad.git "$vad"
git -C "$vad" checkout -q --detach 867c2aa692646a1f1de3e94a15c9dd9f614c0acb
rm -rf "$vad/.git"
cp voice/overtchat_runtime.py scripts/feri/voice/server.py "$voice/"
cp voice/THIRD_PARTY_NOTICES.md "$voice/"
env -i HOME="$HOME" NLTK_DATA="$voice/models/nltk" TORCH_HOME="$voice/models/torch" HF_HOME="$build_dir/hf" \
  PYTHONPATH="$voice/speech-to-speech/src" "$voice/python/bin/python3.12" -c "
import nltk, shutil, torch
from huggingface_hub import hf_hub_download
for name in ('punkt_tab', 'averaged_perceptron_tagger_eng'):
    nltk.download(name, download_dir='$voice/models/nltk', raise_on_error=True)
torch.hub.load('snakers4/silero-vad:master', 'silero_vad', trust_repo=True, skip_validation=True)
shutil.copy(hf_hub_download(repo_id='pipecat-ai/smart-turn-v3', filename='smart-turn-v3.2-cpu.onnx',
    revision='f766f81d3cfdf7737ac64aad813d91bbfd56bf93'), '$voice/models/smart-turn-v3.2-cpu.onnx')
from speech_to_speech.api.openai_realtime.websocket_router import create_app
from speech_to_speech.VAD.smart_turn import SmartTurnAnalyzer
"
ln -sfn ../taggers/averaged_perceptron_tagger_eng "$voice/models/nltk/tokenizers/averaged_perceptron_tagger_eng"
find "$voice" -name __pycache__ -type d -prune -exec rm -rf {} +
# Die Web-App leitet /api/voice/realtime an die Engine weiter (beim Bau festgelegte Adresse).
for manifest in routes-manifest.json required-server-files.json; do
  sed -i '' 's#http://voice:8765#http://127.0.0.1:8765#g' "$backend/apps/web/.next/$manifest"
done
grep -q "127.0.0.1:8765" "$backend/apps/web/.next/routes-manifest.json"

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
