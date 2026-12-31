#!/bin/bash
# FA KI Agent: baut die eigenständige Mac-App (Apple Silicon) als DMG.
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
node_bin=${FA_KI_AGENT_NODE:-$(command -v node)}
sign_identity=${FA_KI_AGENT_SIGN_IDENTITY:--}
python_version=3.12.12
model_dir=${FA_KI_AGENT_PARAKEET_MODEL_DIR:-"$build_dir/parakeet-tdt-0.6b-v3-coreml"}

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

package_args=(--arm64 --config.directories.output="$build_dir/desktop" --config.mac.minimumSystemVersion=15.0)
if [[ -n ${FA_KI_AGENT_ELECTRON_DIST:-} ]]; then
  package_args+=(--config.electronDist="$FA_KI_AGENT_ELECTRON_DIST")
fi
npm run package:mac -w apps/desktop -- "${package_args[@]}"

app="$build_dir/desktop/mac-arm64/FA KI Agent.app"
resources="$app/Contents/Resources"

# Sprachdienst mit CoreML-Diktat.
speech="$resources/fa-ki-agent-speech"
mkdir -p "$speech/parakeet"
cp speech/apple/server.py speech/apple/german_speech.py "$speech/"
ditto speech/apple/voices "$speech/voices"
cp "$build_dir/swift/release/FaKiAgentParakeet" "$speech/parakeet/"
cp "$build_dir/swift/checkouts/FluidAudio/LICENSE" "$speech/parakeet/FluidAudio-LICENSE.txt"
ditto "$model_dir" "$speech/parakeet/parakeet-tdt-0.6b-v3-coreml"
rm -rf "$speech/parakeet/parakeet-tdt-0.6b-v3-coreml/.cache"

# Eingebauter Webserver mit eigenem Node.
standalone="apps/web/.next/standalone"
backend="$resources/fa-ki-agent-local"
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
printf '%s\n%s\n' "$(git rev-parse HEAD)" "$(date +%s)" > "$resources/FA-KI-Agent-Build"
services="$resources/fa-ki-agent-services"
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
cp scripts/feri/local-ai/video_studio.py "$services/video_studio.py"
cp scripts/feri/shell_policy.py "$services/shell_policy.py"
cp scripts/feri/code_intel.py "$services/code_intel.py"
cp scripts/feri/git_worktrees.py "$services/git_worktrees.py"
cp scripts/feri/local-ai/source-map.cjs "$services/source-map.cjs"
cp node_modules/typescript/lib/typescript.js "$services/typescript.js"
cp node_modules/typescript/LICENSE.txt "$services/typescript-LICENSE.txt"
mkdir -p "$services/ts-libs"
cp node_modules/typescript/lib/lib.d.ts node_modules/typescript/lib/lib.*.d.ts "$services/ts-libs/" 2>/dev/null || true
echo '[["check.tsx","export const App = () => <div/>;"]]' | \
  "$backend/runtime/bin/node" "$services/source-map.cjs" "$services/typescript.js" | grep -q '"error":null'
echo '[["bad.ts","export const n: number = \"wrong\";"]]' | \
  "$backend/runtime/bin/node" "$services/source-map.cjs" "$services/typescript.js" --typecheck | grep -q '"code":"TS2322"'
lsp_smoke=$(mktemp -d "$build_dir/lsp-smoke.XXXXXX")
printf 'export function greet(name: string): string { return "Hi " + name; }\n' > "$lsp_smoke/util.ts"
printf 'import { greet } from "./util";\nexport const msg = greet("FA");\n' > "$lsp_smoke/app.ts"
printf '{"root":"%s","action":"definition","file":"app.ts","symbol":"greet"}\n' "$lsp_smoke" | \
  "$backend/runtime/bin/node" "$services/source-map.cjs" "$services/typescript.js" --lsp | grep -q '"file":"util.ts"'
printf '{"root":"%s","action":"definition","file":"app.ts","symbol":"greet"}\n{"action":"__shutdown__"}\n' "$lsp_smoke" | \
  "$backend/runtime/bin/node" "$services/source-map.cjs" "$services/typescript.js" --lsp-daemon | grep -q '"daemon":true'
rm -rf "$lsp_smoke"
cp scripts/feri/mac-tools/server.py "$services/mac-tools-server.py"
cp scripts/feri/mac-tools/skydive_native.py "$services/skydive_native.py"
if [[ -f scripts/feri/mac-tools/bin/FaKiComputerUse ]]; then
  cp scripts/feri/mac-tools/bin/FaKiComputerUse "$services/FaKiComputerUse"
  chmod 755 "$services/FaKiComputerUse"
fi
git rev-parse --short HEAD > "$services/VERSION" 2>/dev/null || date +%Y%m%d%H%M > "$services/VERSION"
service_python="$services/python/bin/python3.12"
env -i HOME="$HOME" "$service_python" -c \
  "import av, imageio_ffmpeg, mlx.core, mlx_lm, mlx_vlm, huggingface_hub, fastapi, uvicorn, mcp, playwright; from mlx_audio.tts.utils import load_model"
env -i HOME="$HOME" PYTHONDONTWRITEBYTECODE=1 "$service_python" -m unittest discover -s speech/apple -p 'test_*.py'

# The tools use Playwright's headless Chromium. Ship the version installed by
# the bundled Playwright so the first launch has no browser download to finish.
PLAYWRIGHT_BROWSERS_PATH="$services/browser" "$service_python" -m playwright install --only-shell chromium

# Use the official oMLX Sequoia release for the portable engine and Python layers.
omlx_version=0.8.8
omlx_source=${FA_KI_AGENT_OMLX_SOURCE:-}
if [[ -z $omlx_source ]]; then
  omlx_sha256=4cb3db5b249fb812f899fea5bbcb99cee7193a025a2e6262a8b1b7226d9f31a5
  omlx_dmg="$build_dir/oMLX-$omlx_version-macos15-sequoia.dmg"
  curl -fsSL --retry 3 -o "$omlx_dmg" \
    "https://github.com/jundot/omlx/releases/download/v$omlx_version/oMLX-$omlx_version-macos15-sequoia.dmg"
  echo "$omlx_sha256  $omlx_dmg" | shasum -a 256 -c -
  omlx_mount=$(mktemp -d "$build_dir/omlx-mount.XXXXXX")
  hdiutil attach -nobrowse -readonly -mountpoint "$omlx_mount" "$omlx_dmg"
  trap 'hdiutil detach "$omlx_mount"' EXIT
  omlx_source="$omlx_mount/oMLX.app/Contents/Resources"
fi
omlx="$resources/fa-ki-agent-omlx"
mkdir -p "$omlx"
for part in Python omlx omlx_web; do ditto "$omlx_source/$part" "$omlx/$part"; done
if [[ -n ${omlx_mount:-} ]]; then
  hdiutil detach "$omlx_mount"
  trap - EXIT
fi
find "$omlx" -name __pycache__ -type d -prune -exec rm -rf {} +
printf 'oMLX inference engine (omlx, omlx_web) with bundled CPython 3.11 and MLX.\nLicensed under the Apache License 2.0.\n' > "$omlx/NOTICE.txt"
curl -fsSL --retry 3 -o "$omlx/LICENSE.txt" \
  "https://raw.githubusercontent.com/jundot/omlx/v$omlx_version/LICENSE"
echo "de69b4352c9952cd5f0f4b8cb4584782a07f02c9ba82aeb5d496aa2b7fe5457d  $omlx/LICENSE.txt" | shasum -a 256 -c -
env -i HOME="$HOME" PYTHONDONTWRITEBYTECODE=1 PYTHONHOME="$omlx/Python/cpython-3.11" PYTHONPATH="$omlx:$omlx/Python/framework-mlx-base/lib/python3.11/site-packages" \
  "$omlx/Python/cpython-3.11/bin/python3" -c "import omlx.cli, mlx.core"

# llama.cpp für GGUF-Modelle: offizielles Release, Prüfsumme fest, nur llama-server + Bibliotheken.
llama_version=b13574
llama_sha256=9d8341cafcb9c4c1b56ac4d80b4ad4cc0d52b0cf1c9a6745eb00bb360d777fc8
llama_download="$build_dir/llama-$llama_version"
rm -rf "$llama_download" && mkdir -p "$llama_download"
curl -fsSL -o "$llama_download/llama.tar.gz" \
  "https://github.com/ggml-org/llama.cpp/releases/download/$llama_version/llama-$llama_version-bin-macos-arm64.tar.gz"
echo "$llama_sha256  $llama_download/llama.tar.gz" | shasum -a 256 -c -
tar -xzf "$llama_download/llama.tar.gz" -C "$llama_download"
llama="$resources/fa-ki-agent-llama"
mkdir -p "$llama"
cp -P "$llama_download/llama-$llama_version/llama-server" "$llama_download/llama-$llama_version/LICENSE" \
  "$llama_download/llama-$llama_version/"*.dylib "$llama/"
printf 'llama.cpp %s (ggml-org/llama.cpp), MIT License. Only llama-server and its libraries.\n' "$llama_version" > "$llama/NOTICE.txt"
"$llama/llama-server" --version

codesign --force -s "$sign_identity" "$speech/parakeet/FaKiAgentParakeet"
if [[ -f "$services/FaKiComputerUse" ]]; then
  codesign --force -s "$sign_identity" "$services/FaKiComputerUse"
fi
codesign --force --deep -s "$sign_identity" "$app"
codesign --verify --deep --strict "$app"

# DMG mit Verknüpfung zum Programme-Ordner.
staging="$build_dir/dmg"
rm -rf "$staging" "$build_dir/FA-KI-Agent-Mac.dmg"
mkdir -p "$staging"
mv "$app" "$staging/FA KI Agent.app"
ln -s /Applications "$staging/Programme"
dmg="$build_dir/FA-KI-Agent-Mac.dmg"
for attempt in 1 2 3; do
  if output=$(LC_ALL=C hdiutil create -volname "FA KI Agent" -srcfolder "$staging" -fs APFS -format UDZO "$dmg" 2>&1); then
    printf '%s\n' "$output"
    break
  fi
  printf '%s\n' "$output" >&2
  if [[ "$attempt" -eq 3 || "$output" != *"Resource busy"* ]]; then
    exit 1
  fi
  rm -f "$dmg"
  sleep "$((attempt * 15))"
done

if [[ $(stat -f %z "$build_dir/FA-KI-Agent-Mac.dmg") -ge 2147483648 ]]; then
  echo "Die DMG überschreitet das GitHub-Release-Limit pro Datei (2 GiB)." >&2
  exit 1
fi
echo "Fertig: $build_dir/FA-KI-Agent-Mac.dmg"
