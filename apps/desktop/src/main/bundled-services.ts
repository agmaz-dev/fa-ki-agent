import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

/** Configure the helper services for this Mac using the current app bundle. */
export async function installBundledServices(): Promise<void> {
  if (process.platform !== "darwin") return;

  const payload = path.join(process.resourcesPath, "fa-ki-agent-services");
  const script = path.join(payload, "install.sh");
  if (!existsSync(script)) throw new Error("Die mitgelieferte Einrichtung der Dienste fehlt.");
  await promisify(execFile)("/bin/sh", [script, payload]);
}
