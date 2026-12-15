import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { setServer, setSessionToken } from "./settings";

const resources = () => path.join(process.resourcesPath, "overtchat-local");
const port = 14718;
const origin = `http://127.0.0.1:${port}`;
let backend: ChildProcess | undefined;

export function hasLocalBackend(): boolean {
  return process.platform === "darwin" && existsSync(path.join(resources(), "apps/web/server.js"));
}

// Live-Gespräch: Engine läuft als eigener Dienst, die App braucht nur den gemeinsamen Schlüssel.
function voiceEnvironment(speech: Record<string, string>): Record<string, string> {
  const token = path.join(os.homedir(), ".local", "share", "overtchat", "voice", "token");
  const agent = path.join(os.homedir(), "Library", "LaunchAgents", "de.agmaz.overtchatferi.voice.plist");
  if (!existsSync(token) || !existsSync(agent)) return speech;
  const secret = readFileSync(token, "utf8").trim();
  if (!secret) return speech;
  const installed = speech.OVERTCHAT_INSTALLED_CAPABILITIES ?? "search";
  return { ...speech, OVERTCHAT_INSTALLED_CAPABILITIES: `${installed},voice`, VOICE_SHARED_SECRET: secret };
}

/** Address and key of the Mac speech service, read from its LaunchAgent and service.json. */
function speechEnvironment(): Record<string, string> {
  const agents = path.join(os.homedir(), "Library", "LaunchAgents");
  if (!existsSync(agents)) return {};
  for (const name of readdirSync(agents)) {
    if (!/^com\.overtchat\.speech\.[a-f0-9]+\.plist$/.test(name)) continue;
    try {
      const agent = JSON.parse(execFileSync("/usr/bin/plutil", ["-convert", "json", "-o", "-", path.join(agents, name)], {
        encoding: "utf8",
        timeout: 5000,
      })) as { ProgramArguments?: string[] };
      const args = agent.ProgramArguments ?? [];
      const configPath = args[args.indexOf("--config") + 1];
      if (!configPath || !existsSync(configPath)) continue;
      const config = JSON.parse(readFileSync(configPath, "utf8")) as {
        port?: number;
        token?: string;
        capabilities?: string[];
      };
      const url = `http://127.0.0.1:${config.port ?? 5093}`;
      const capabilities = config.capabilities ?? [];
      return {
        OVERTCHAT_INSTALLED_CAPABILITIES: ["search", ...capabilities.filter((id) => id === "tts" || id === "stt")].join(","),
        OVERTCHAT_BUNDLED_STT_URL: url,
        OVERTCHAT_BUNDLED_TTS_URL: url,
        ...(capabilities.includes("stt") ? { STT_PROVIDER: "bundled" } : {}),
        ...(capabilities.includes("tts") ? { TTS_PROVIDER: "bundled" } : { TTS_PROVIDER: "disabled" }),
        ...(config.token ? { OVERTCHAT_BUNDLED_SPEECH_TOKEN: config.token } : {}),
      };
    } catch (error) {
      console.error(`Could not read speech service ${name}`, error);
    }
  }
  return {};
}

export async function startLocalBackend(userData: string): Promise<void> {
  const bundle = resources();
  const database = path.join(userData, "local-data", "chat.db");

  const node = path.join(bundle, "runtime", "bin", "node");
  const bootstrap = randomBytes(32).toString("base64url");
  // The child exits on EOF even if Electron is terminated without a quit event.
  const child = spawn(node, ["-e", "process.stdin.resume(); process.stdin.on('end', () => process.exit()); require('./apps/web/server.js')"], {
    cwd: bundle,
    stdio: ["pipe", "ignore", "inherit"],
    env: {
      ...process.env,
      ...voiceEnvironment(speechEnvironment()),
      // A Node copied from Homebrew looks for CA certificates under /opt/homebrew.
      // macOS ships its own bundle on every Mac, so HTTPS works without Homebrew.
      ...(process.env.SSL_CERT_FILE || !existsSync("/etc/ssl/cert.pem") ? {} : { SSL_CERT_FILE: "/etc/ssl/cert.pem" }),
      NODE_ENV: "production",
      HOSTNAME: "127.0.0.1",
      PORT: String(port),
      DATABASE_URL: database,
      MIGRATIONS_FOLDER: path.join(bundle, "apps/web/drizzle"),
      BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
      OVERTCHAT_DESKTOP_LOCAL: "1",
      OVERTCHAT_DESKTOP_BOOTSTRAP: bootstrap,
      FERI_LOCAL_AI_TOKEN_FILE: path.join(os.homedir(), ".local/share/overtchat/local-ai/token"),
      FERI_MAC_TOOLS_TOKEN_FILE: path.join(os.homedir(), ".local/share/overtchat/mac-tools/token"),
    },
  });
  backend = child;
  let launchError: Error | undefined;
  child.once("error", (error) => { launchError = error; });
  child.stdin?.on("error", () => {});
  try {
    for (let attempt = 0; attempt < 120; attempt++) {
      if (launchError) throw launchError;
      if (child.exitCode !== null || child.signalCode !== null) throw new Error("Der lokale Server wurde beendet.");
      const ready = await fetch(`${origin}/api/ping`, { signal: AbortSignal.timeout(1000) }).catch(() => null);
      if (ready?.ok) {
        const response = await fetch(`${origin}/api/auth/desktop-local-session`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-overtchat-desktop-bootstrap": bootstrap },
          body: "{}",
          signal: AbortSignal.timeout(5000),
          redirect: "error",
        });
        const token = response.headers.get("set-auth-token");
        if (!response.ok || !token) throw new Error(`Lokale Anmeldung fehlgeschlagen (HTTP ${response.status}).`);
        setServer(origin, origin);
        setSessionToken(token);
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    throw new Error("Der lokale Server ist nicht bereit.");
  } catch (error) {
    stopLocalBackend();
    throw error;
  }
}

export function stopLocalBackend(): void {
  backend?.stdin?.end();
  backend = undefined;
}
