import "server-only";
import type { ToolSet } from "ai";
import { isLocalOnlyServer } from "@fa-ki-agent/shared/mobile-connection";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** The switch applies to model servers on the desktop host. */
export function usesLocalInternetSetting(baseUrl: string): boolean {
  if (process.env.FA_KI_AGENT_DESKTOP_LOCAL !== "1") return false;
  try {
    return isLocalOnlyServer(baseUrl);
  } catch {
    return false; // Model connection validation handles invalid endpoints.
  }
}

/** The Mac service owns this file. Read it on each turn and before outgoing tools. */
export function localModelInternetEnabled(): boolean {
  const tokenFile = process.env.FERI_LOCAL_AI_TOKEN_FILE;
  const stateDir = tokenFile
    ? dirname(tokenFile)
    : join(homedir(), ".local/share/fa-ki-agent/local-ai");
  try {
    return readFileSync(join(stateDir, "internet-access"), "utf8").trim() === "on";
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ENOENT";
  }
}

/** Also blocks the next call if the setting changes during a streamed answer. */
export function guardOnlineTools(tools: ToolSet, internetAllowed: () => boolean): ToolSet {
  return Object.fromEntries(Object.entries(tools).map(([name, entry]) => {
    const execute = entry.execute;
    if (!execute) return [name, entry];
    return [name, {
      ...entry,
      execute: (...args: Parameters<typeof execute>) => {
        if (!internetAllowed()) throw new Error("Internet access for local models is off.");
        return execute(...args);
      },
    }];
  }));
}
