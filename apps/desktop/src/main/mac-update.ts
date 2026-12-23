import { app } from "electron";
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { access, mkdir, mkdtemp, readFile, rename, rm } from "node:fs/promises";
import { constants } from "node:fs";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { promisify } from "node:util";
import type { DesktopUpdateState } from "@fa-ki-agent/shared/desktop";

const run = promisify(execFile);
const repository = "agmaz-dev/fa-ki-agent";
const assetName = "FA-KI-Agent-Mac.dmg";
const releaseApi = `https://api.github.com/repos/${repository}/releases/latest`;

type Build = { commit: string; builtAt: number };
type Release = { commit: string; digest: string; size: number };

let state: DesktopUpdateState = { phase: "idle" };
let available: Release | undefined;
let ready: Release | undefined;
let task: Promise<void> | undefined;
let installation: Promise<DesktopUpdateState> | undefined;
let quittingForUpdate = false;

export function macUpdateState(): DesktopUpdateState {
  return app.isPackaged && process.platform === "darwin" && process.arch === "arm64"
    ? state
    : { phase: "unavailable" };
}

function cacheFile() {
  return path.join(app.getPath("userData"), "mac-update.dmg");
}

async function readBuild(resources: string): Promise<Build> {
  const [commit, timestamp] = (await readFile(path.join(resources, "FA-KI-Agent-Build"), "utf8")).trim().split("\n");
  const builtAt = Number(timestamp);
  if (!/^[a-f0-9]{40}$/.test(commit) || !Number.isSafeInteger(builtAt) || builtAt <= 0) {
    throw new Error("Invalid Mac build metadata");
  }
  return { commit, builtAt };
}

async function latestRelease(current: Build): Promise<Release | undefined> {
  const response = await fetch(releaseApi, { signal: AbortSignal.timeout(20_000), redirect: "error" });
  if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}`);
  const data = await response.json() as {
    tag_name: string; draft: boolean; prerelease: boolean;
    assets: { name: string; size: number; digest: string; created_at: string }[];
  };
  const commit = /^mac-([a-f0-9]{40})$/.exec(data.tag_name)?.[1];
  if (!commit || data.draft || data.prerelease) {
    throw new Error("Invalid Mac release metadata");
  }
  if (commit === current.commit) return;
  const asset = data.assets.find(({ name }) => name === assetName);
  if (!asset || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) ||
      !Number.isSafeInteger(asset.size) || asset.size <= 0 || asset.size >= 2 ** 31) {
    throw new Error("Invalid Mac release asset");
  }
  // The workflow reuses the release entry but uploads a fresh asset for every build.
  const uploadedAt = Date.parse(asset.created_at);
  if (!Number.isFinite(uploadedAt)) throw new Error("Missing Mac update creation date");
  if (uploadedAt <= current.builtAt * 1000) return;
  return { commit, size: asset.size, digest: asset.digest.slice(7) };
}

async function matchesRelease(file: string, release: Release): Promise<boolean> {
  try {
    let size = 0;
    const hash = createHash("sha256");
    for await (const buffer of createReadStream(file)) {
      size += buffer.length;
      if (size > release.size) return false;
      hash.update(buffer);
    }
    return size === release.size && hash.digest("hex") === release.digest;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return false;
    throw error;
  }
}

async function download(release: Release, destination: string): Promise<void> {
  const url = `https://github.com/${repository}/releases/download/mac-${release.commit}/${assetName}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(60 * 60_000) });
  const finalUrl = new URL(response.url);
  if (!response.ok || !response.body || finalUrl.protocol !== "https:" ||
      !["github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"].includes(finalUrl.hostname)) {
    throw new Error(`Mac update download failed (HTTP ${response.status})`);
  }

  const part = `${destination}.part`;
  await rm(part, { force: true });
  let received = 0;
  const hash = createHash("sha256");
  const meter = new Transform({
    transform(chunk: Buffer, _encoding, callback) {
      received += chunk.length;
      if (received > release.size) return callback(new Error("Mac update exceeded the expected size"));
      hash.update(chunk);
      state = { phase: "downloading", percent: Math.floor(received / release.size * 100) };
      callback(null, chunk);
    },
  });
  const reader = response.body.getReader();
  async function* chunks() {
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return;
        yield value;
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  try {
    await pipeline(chunks(), meter, createWriteStream(part, { flags: "wx", mode: 0o600 }));
    if (received !== release.size || hash.digest("hex") !== release.digest) {
      throw new Error("Mac update checksum mismatch");
    }
    await rename(part, destination);
  } finally {
    await rm(part, { force: true });
  }
}

function runUpdateTask(work: () => Promise<void>): DesktopUpdateState {
  task = work().catch((error: unknown) => {
    console.error("Mac update failed", error);
    state = { phase: "error" };
  }).finally(() => { task = undefined; });
  return state;
}

export function checkMacUpdate(): DesktopUpdateState {
  if (macUpdateState().phase === "unavailable" || task || ready || installation) return macUpdateState();
  state = { phase: "checking" };
  return runUpdateTask(async () => {
    available = await latestRelease(await readBuild(process.resourcesPath));
    const destination = cacheFile();
    if (!available) {
      await rm(destination, { force: true });
      state = { phase: "current" };
      return;
    }
    if (await matchesRelease(destination, available)) {
      ready = available;
      state = { phase: "ready" };
      return;
    }
    state = { phase: "available", size: available.size };
  });
}

export function downloadMacUpdate(): DesktopUpdateState {
  const release = available;
  if (!release || state.phase !== "available" || task || installation) return macUpdateState();
  state = { phase: "downloading", percent: 0 };
  return runUpdateTask(async () => {
    const destination = cacheFile();
    await mkdir(path.dirname(destination), { recursive: true });
    if (!await matchesRelease(destination, release)) await download(release, destination);
    ready = release;
    state = { phase: "ready" };
  });
}

export function startMacUpdates(): void {
  if (macUpdateState().phase === "unavailable") return;
  app.on("before-quit", (event) => {
    if (quittingForUpdate || (!ready && !installation)) return;
    event.preventDefault();
    void (installation ?? installMacUpdate(false)).then(() => {
      if (!quittingForUpdate) app.quit();
    });
  });
  setTimeout(checkMacUpdate, 15_000).unref();
  setInterval(checkMacUpdate, 6 * 60 * 60_000).unref();
}

// Wait for Electron to release the bundle before replacing it on the same volume.
const installer = `
for ((i=0; i<120; i++)); do
  kill -0 "$1" 2>/dev/null || break
  sleep 1
done
if kill -0 "$1" 2>/dev/null; then exit 1; fi
if /bin/mv "$2" "$4"; then
  if /bin/mv "$3" "$2"; then
    if [[ "$5" == no ]] || /usr/bin/open -a "$2"; then
      /bin/rm -rf -- "$4"
      /bin/rmdir "\${4%/*}/mount" "\${4%/*}" 2>/dev/null || true
      exit 0
    fi
    /bin/mv "$2" "$3" || exit 1
  fi
  /bin/mv "$4" "$2" || exit 1
fi
[[ "$5" == no ]] || /usr/bin/open -a "$2"
`;

export function installMacUpdate(restart = true): Promise<DesktopUpdateState> {
  if (installation) return installation;
  if (!ready || state.phase !== "ready") return Promise.resolve(macUpdateState());
  installation = stageAndInstall(ready, restart).finally(() => { installation = undefined; });
  return installation;
}

async function stageAndInstall(release: Release, restart: boolean): Promise<DesktopUpdateState> {
  state = { phase: "installing" };
  let staging: string | undefined;
  let mount: string | undefined;
  try {
    const installedApp = path.resolve(process.resourcesPath, "../..");
    if (path.basename(installedApp) !== "FA KI Agent.app") throw new Error("Unexpected Mac app bundle");
    await access(path.dirname(installedApp), constants.W_OK);
    if (!await matchesRelease(cacheFile(), release)) throw new Error("Mac update checksum mismatch");
    staging = await mkdtemp(path.join(path.dirname(installedApp), ".fa-ki-agent-update-"));
    await mkdir(path.join(staging, "mount"));
    await run("/usr/bin/hdiutil", ["attach", "-readonly", "-nobrowse", "-mountpoint", path.join(staging, "mount"), cacheFile()]);
    mount = path.join(staging, "mount");
    const replacement = path.join(staging, "FA KI Agent.app");
    await run("/usr/bin/ditto", [path.join(mount, "FA KI Agent.app"), replacement]);
    await run("/usr/bin/hdiutil", ["detach", mount]);
    mount = undefined;
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", replacement]);
    const { stdout } = await run("/usr/libexec/PlistBuddy", [
      "-c", "Print CFBundleIdentifier", path.join(replacement, "Contents/Info.plist"),
    ]);
    if (stdout.trim() !== "de.agmaz.fakiagent" ||
        (await readBuild(path.join(replacement, "Contents/Resources"))).commit !== release.commit) {
      throw new Error("Mac update does not match the published build");
    }

    const helper = spawn("/bin/bash", ["-c", installer, "fa-ki-agent-update", String(process.pid),
      installedApp, replacement, path.join(staging, "previous.app"), restart ? "yes" : "no"],
    { detached: true, stdio: "ignore" });
    await new Promise<void>((resolve, reject) => {
      helper.once("spawn", resolve);
      helper.once("error", reject);
    });
    helper.unref();
    quittingForUpdate = true;
    app.quit();
  } catch (error) {
    console.error("Mac update installation failed", error);
    if (mount) await run("/usr/bin/hdiutil", ["detach", mount]).then(() => { mount = undefined; }).catch(() => {});
    if (staging && !mount) await rm(staging, { recursive: true, force: true }).catch(() => {});
    ready = undefined;
    state = { phase: "error" };
  }
  return state;
}
