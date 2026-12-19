import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync } from "node:fs";
import path from "node:path";

function commandStatus(program: string, args: string[]): number {
  try {
    execFileSync(program, args, { stdio: "ignore", timeout: 5000 });
    return 0;
  } catch (error) {
    const status = (error as { status?: number }).status;
    if (typeof status === "number") return status;
    throw error;
  }
}

export function migrateLegacyProfile(
  home: string,
  appData: string,
  userData: string,
  run = commandStatus,
): void {
  const sources = [
    [path.join(appData, "overtchat-feri"), userData, "App-Daten"],
    [path.join(home, ".local/share/overtchat"), path.join(home, ".local/share/fa-ki-agent"), "Dienst-Daten"],
  ];
  const launchAgents = path.join(home, "Library/LaunchAgents");
  const oldAgents = existsSync(launchAgents) ? readdirSync(launchAgents).filter((file) =>
    /^com\.overtchat\.speech\.[a-f0-9]+\.plist$/.test(file) ||
    /^de\.agmaz\.overtchatferi\.(?:localai|mactools|voice)\.plist$/.test(file),
  ) : [];
  if (!sources.some(([source]) => existsSync(source)) && !oldAgents.length) return;

  // A legacy desktop instance owns its SQLite connection and service ports.
  if (run("/usr/sbin/lsof", ["-tiTCP:14718", "-sTCP:LISTEN"]) === 0) {
    throw new Error("Bitte beende die bisherige FA KI Agent App, bevor die Daten übernommen werden.");
  }

  let backup: string | undefined;
  function backupPath(name: string) {
    backup ??= mkdtempSync(path.join(appData, "FA KI Agent Migration-"));
    return path.join(backup, name);
  }

  const domain = `gui/${process.getuid!()}`;
  for (const file of oldAgents) {
    const target = `${domain}/${file.slice(0, -".plist".length)}`;
    if (run("/bin/launchctl", ["print", target]) === 0 &&
        run("/bin/launchctl", ["bootout", target]) !== 0) {
      throw new Error(`Der frühere Dienst ${file} konnte nicht beendet werden.`);
    }
    renameSync(path.join(launchAgents, file), backupPath(file));
  }

  for (const [source, target, label] of sources) {
    if (!existsSync(source)) continue;
    if (lstatSync(source).isDirectory() && !existsSync(target)) {
      mkdirSync(path.dirname(target), { recursive: true });
      renameSync(source, target);
    } else {
      renameSync(source, backupPath(label));
    }
  }
}
