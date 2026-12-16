import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const agents = path.join(os.homedir(), "Library", "LaunchAgents");
const services = new Map<string, ChildProcess>();

type ServiceConfig = {
  ProgramArguments: [string, ...string[]];
  WorkingDirectory?: string;
  EnvironmentVariables?: Record<string, string>;
  StandardOutPath: string;
};

// Electron owns the write end of the pipe. EOF stops the service (and any child
// processes it spawned) even if Electron is force-quit and normal handlers don't run.
const runUntilPipeCloses = `
"$@" </dev/null &
service=$!
IFS= read -r unused
kill -TERM "$service" 2>/dev/null
pkill -TERM -P "$service" 2>/dev/null
for _ in 1 2 3 4 5 6; do
  kill -0 "$service" 2>/dev/null || break
  sleep 0.25
done
if kill -0 "$service" 2>/dev/null; then
  pkill -KILL -P "$service" 2>/dev/null
  kill -KILL "$service" 2>/dev/null
fi
wait "$service" 2>/dev/null
`;

function unloadLegacyJob(label: string): void {
  const target = `gui/${process.getuid!()}/${label}`;
  execFileSync("/bin/launchctl", ["disable", target], { stdio: "ignore", timeout: 5000 });
  try {
    execFileSync("/bin/launchctl", ["print", target], { stdio: "ignore", timeout: 5000 });
  } catch (error) {
    if ((error as { status?: number }).status === 113) return;
    throw error;
  }
  execFileSync("/bin/launchctl", ["bootout", target], { stdio: "ignore", timeout: 5000 });
}

export function startSpeechService(): void {
  if (process.platform !== "darwin" || !existsSync(agents)) return;
  for (const name of readdirSync(agents)) {
    if (!/^com\.overtchat\.speech\.[a-f0-9]+\.plist$/.test(name) &&
        name !== "de.agmaz.overtchatferi.mactools.plist" &&
        name !== "de.agmaz.overtchatferi.localai.plist" &&
        name !== "de.agmaz.overtchatferi.voice.plist") continue;

    const label = name.slice(0, -".plist".length);
    if (services.has(label)) continue;
    try {
      const config = JSON.parse(execFileSync("/usr/bin/plutil", [
        "-convert", "json", "-o", "-", path.join(agents, name),
      ], { encoding: "utf8", timeout: 5000 })) as ServiceConfig;
      const resources = path.join(process.resourcesPath, "overtchat-speech");
      const bundledServer = path.join(resources, "server.py");
      const args = [...config.ProgramArguments];
      const useBundledSpeech = name.startsWith("com.overtchat.speech.") && existsSync(bundledServer);
      if (useBundledSpeech) {
        const serverIndex = args.findIndex((argument) => path.basename(argument) === "server.py");
        if (serverIndex < 1) throw new Error("Missing speech server in LaunchAgent");
        args[serverIndex] = bundledServer;
      }

      unloadLegacyJob(label);
      const log = openSync(config.StandardOutPath, "a");
      try {
        const child = spawn("/bin/sh", ["-c", runUntilPipeCloses, label, ...args], {
          cwd: config.WorkingDirectory,
          env: {
            ...process.env,
            ...config.EnvironmentVariables,
            ...(useBundledSpeech ? { OVERTCHAT_COREML_RESOURCES: resources } : {}),
          },
          stdio: ["pipe", log, log],
        });
        services.set(label, child);
        child.once("error", (error) => console.error(`Could not start ${label}`, error));
        child.once("close", () => services.delete(label));
      } finally {
        closeSync(log);
      }
    } catch (error) {
      console.error(`Could not start ${label}`, error);
    }
  }
}

export function stopSpeechService(): void {
  for (const child of services.values()) child.stdin?.end();
}
