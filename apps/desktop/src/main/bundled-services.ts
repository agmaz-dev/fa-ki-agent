import { spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";

/**
 * Self-contained installs: the DMG carries the helper services (local AI, speech,
 * Mac tools) and a template database. On first start they are set up for this user.
 */
export async function installBundledServices(userData: string): Promise<void> {
  if (process.platform !== "darwin") return;

  const database = path.join(userData, "local-data", "chat.db");
  const template = path.join(process.resourcesPath, "chat-vorlage.db");
  if (!existsSync(database) && existsSync(template)) {
    mkdirSync(path.dirname(database), { recursive: true });
    copyFileSync(template, database);
  }

  const payload = path.join(process.resourcesPath, "overtchat-services");
  const script = path.join(payload, "install.sh");
  if (!existsSync(script)) return;
  await new Promise<void>((resolve) => {
    const child = spawn("/bin/sh", [script, payload], { stdio: "inherit" });
    child.once("error", (error) => {
      console.error("Could not set up the bundled services", error);
      resolve();
    });
    child.once("close", (code) => {
      if (code) console.error(`Setting up the bundled services failed (exit ${code})`);
      resolve();
    });
  });
}
