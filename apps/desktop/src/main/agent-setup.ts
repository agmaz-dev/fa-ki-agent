import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import os from "node:os";
import path from "node:path";

let installer: ChildProcess | undefined;

export function startAgentSetup(): void {
  if (process.env.FA_KI_AGENT_SKIP_AGENT_SETUP === "1" || installer) return;
  const script = path.join(process.resourcesPath, "fa-ki-agent-services", "install-agents.sh");
  if (!existsSync(script)) return;

  const directory = path.join(os.homedir(), ".local/share/fa-ki-agent/agents");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const log = openSync(path.join(directory, "installation.log"), "a", 0o600);
  try {
    const child = spawn("/bin/bash", [script, process.resourcesPath], {
      detached: true,
      stdio: ["ignore", log, log],
    });
    installer = child;
    child.once("error", (error) => console.error("Agenten-Einrichtung konnte nicht gestartet werden", error));
    child.once("close", (code) => {
      installer = undefined;
      if (code) console.error("Agenten-Einrichtung unvollständig. Details stehen in", path.join(directory, "installation.log"));
    });
  } finally {
    closeSync(log);
  }
}

export function stopAgentSetup(): void {
  if (!installer?.pid) return;
  try {
    process.kill(-installer.pid, "SIGTERM");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ESRCH") console.error(error);
  }
}
