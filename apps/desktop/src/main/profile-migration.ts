import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readdirSync } from "node:fs";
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

export async function discardLegacyProfile(
  home: string,
  appData: string,
  trash: (file: string) => Promise<void>,
  run = commandStatus,
): Promise<void> {
  const sources = [
    path.join(appData, "overtchat-feri"),
    path.join(home, ".local/share/overtchat"),
  ].filter((source) => {
    const stat = lstatSync(source, { throwIfNoEntry: false });
    return stat?.isDirectory() || stat?.isSymbolicLink();
  });
  const launchAgents = path.join(home, "Library/LaunchAgents");
  const oldAgents = existsSync(launchAgents)
    ? readdirSync(launchAgents, { withFileTypes: true })
      .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) &&
        /^(?:com\.overtchat\.speech|de\.agmaz\.overtchatferi)\..+\.plist$/.test(entry.name))
      .map((entry) => entry.name)
    : [];
  if (!sources.length && !oldAgents.length) return;

  // A legacy desktop instance may still own its SQLite connection.
  if (run("/usr/sbin/lsof", ["-tiTCP:14718", "-sTCP:LISTEN"]) === 0) {
    throw new Error("Bitte beende die bisherige FA KI Agent App, bevor die alten Dateien entfernt werden.");
  }

  const uid = process.getuid!();
  for (const file of oldAgents) {
    for (const domain of [`gui/${uid}`, `user/${uid}`]) {
      const target = `${domain}/${file.slice(0, -".plist".length)}`;
      if (run("/bin/launchctl", ["print", target]) === 0 &&
          run("/bin/launchctl", ["bootout", target]) !== 0) {
        throw new Error(`Der frühere Dienst ${file} konnte nicht beendet werden.`);
      }
    }
    await trash(path.join(launchAgents, file));
  }

  for (const source of sources) await trash(source);
}
