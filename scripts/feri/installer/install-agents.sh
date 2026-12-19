#!/bin/bash
# Download the vendor executables for the current macOS user.
set -u
umask 077

resources=$1
runtime="$resources/fa-ki-agent-local/runtime"
agent_home="$HOME/.local/share/fa-ki-agent/agents"
mkdir -p "$agent_home/bin" || exit 1
export PATH="$runtime/bin:$HOME/.local/bin:/usr/bin:/bin:/usr/sbin:/sbin"
export npm_config_registry=https://registry.npmjs.org/
status=0

install_npm_agent() {
  executable=$1 package=$2 prefix="$agent_home/$1"
  if [[ ! -x "$prefix/node_modules/.bin/$executable" ]]; then
    "$runtime/bin/node" "$runtime/npm/bin/npm-cli.js" install \
      --prefix "$prefix" --no-audit --no-fund --save-exact "$package" || return 1
  fi
  test -x "$prefix/node_modules/.bin/$executable"
}

install_antigravity() {
  if [[ -x "$agent_home/bin/agy" || -x "$HOME/.local/bin/agy" ]]; then
    return 0
  fi
  local stage
  stage=$(mktemp -d "$agent_home/agy.XXXXXX") || return 1
  if (
    trap 'rm -rf "$stage"' EXIT
    curl -fsSL --retry 3 -o "$stage/agy.tar.gz" \
      "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.1-5833254750781440/darwin-arm/cli_mac_arm64.tar.gz" || exit 1
    printf '%s  %s\n' d520f3b82986213f36b05220ce6fd4b249b4d41a5ac6b18de3db81631d79bbb6cf996550ebe74e7c46c638e11e9e01a3af05a9d95c375df4be956aac4c961e78 \
      "$stage/agy.tar.gz" | shasum -a 512 -c - || exit 1
    tar -xOf "$stage/agy.tar.gz" antigravity > "$stage/agy" || exit 1
    chmod 700 "$stage/agy" || exit 1
    codesign --verify --strict "$stage/agy" || exit 1
    mv "$stage/agy" "$agent_home/bin/agy"
  ); then return 0; else return 1; fi
}

ensure_git() {
  local git_home="$agent_home/git"
  if [[ ! -x "$git_home/bin/git" ]]; then
    if /usr/bin/xcode-select -p >/dev/null 2>&1; then return 0; fi
    local stage
    stage=$(mktemp -d "$agent_home/git.XXXXXX") || return 1
    (
      trap 'rm -rf "$stage"' EXIT
      curl -fsSL --retry 3 -o "$stage/git.tar.gz" \
        "https://github.com/desktop/dugite-native/releases/download/v2.56.1-1/dugite-native-v2.56.1-43cd244-macOS-arm64.tar.gz" || exit 1
      printf '%s  %s\n' 50d3cc0c2370304a137f52083912607b458fd05b2e1fed323379a8d264b5582a \
        "$stage/git.tar.gz" | shasum -a 256 -c - || exit 1
      mkdir "$stage/git" || exit 1
      tar -xzf "$stage/git.tar.gz" -C "$stage/git" || exit 1
      "$stage/git/bin/git" --version || exit 1
      mv "$stage/git" "$git_home"
    ) || return 1
  fi
  export PATH="$git_home/bin:$PATH"
}

install_hermes() {
  if [[ -x "$HOME/.local/bin/hermes" || -x "$HOME/.hermes/hermes-agent/venv/bin/hermes" ]]; then
    return 0
  fi
  ensure_git || return 1
  local installer="$agent_home/hermes-installer.sh"
  curl -fsSL --retry 3 -o "$installer" \
    "https://raw.githubusercontent.com/NousResearch/hermes-agent/98ad153988c9e506a2c05dffac9c24e4d0107b7b/scripts/install.sh" || return 1
  printf '%s  %s\n' 4ce214a9ab9b862c1c950f2fa7fc5cb7d8da4e62fae82e3f775e82ce8ed0265c "$installer" | shasum -a 256 -c - || return 1
  /bin/bash "$installer" --non-interactive --skip-browser --skip-computer-use --no-gateway-service
}

install_npm_agent claude '@anthropic-ai/claude-code@2.1.353' || status=1
install_npm_agent codex '@openai/codex@0.179.0' || status=1
install_npm_agent opencode 'opencode-ai@1.19.6' || status=1
install_antigravity || status=1
install_hermes || status=1
exit "$status"
