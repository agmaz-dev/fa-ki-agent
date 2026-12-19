// FA KI Agent: remote access through the Cloudflare tunnel. The tunnel is a
// launchd job (com.cloudflare.cloudflared). The app switches it off at every
// start; the person turns it on in Settings → Remote access when needed.
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { DesktopTunnelState } from "@fa-ki-agent/shared/desktop";

const LABEL = "com.cloudflare.cloudflared";
const PLIST = path.join(os.homedir(), "Library", "LaunchAgents", `${LABEL}.plist`);
const domain = () => `gui/${process.getuid?.() ?? 501}`;

function launchctl(args: string[]): Promise<{ ok: boolean; out: string }> {
  return new Promise((resolve) => {
    execFile("launchctl", args, { timeout: 8000 }, (error, stdout) => resolve({ ok: !error, out: String(stdout) }));
  });
}

export async function tunnelState(): Promise<DesktopTunnelState> {
  if (process.platform !== "darwin" || !existsSync(PLIST)) return { installed: false, running: false };
  const result = await launchctl(["print", `${domain()}/${LABEL}`]);
  return { installed: true, running: result.ok && /state = running/.test(result.out) };
}

export async function setTunnel(enabled: boolean): Promise<DesktopTunnelState> {
  if (process.platform !== "darwin" || !existsSync(PLIST)) return { installed: false, running: false };
  if (enabled) {
    await launchctl(["bootstrap", domain(), PLIST]);
    await launchctl(["kickstart", `${domain()}/${LABEL}`]);
    for (let i = 0; i < 10; i++) {
      const state = await tunnelState();
      if (state.running) return state;
      await new Promise((r) => setTimeout(r, 500));
    }
  } else {
    await launchctl(["bootout", `${domain()}/${LABEL}`]);
  }
  return tunnelState();
}

/** Called once when the app starts: remote access is off until switched on. */
export function switchTunnelOffAtStart(): void {
  void setTunnel(false);
}
