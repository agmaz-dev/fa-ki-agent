import type { DesktopBridge, DesktopWindowState } from "@fa-ki-agent/shared/desktop";

/** IPC channel names shared by main and preload. */
export const IPC = {
  boot: "desktop:boot",
  macUpdateState: "desktop:mac-update-state",
  macUpdateCheck: "desktop:mac-update-check",
  macUpdateDownload: "desktop:mac-update-download",
  macUpdateInstall: "desktop:mac-update-install",
  windowState: "desktop:window-state",
  windowStateChanged: "desktop:window-state-changed",
  theme: "desktop:theme",
  language: "desktop:language",
  command: "desktop:command",
  revealWindow: "desktop:reveal-window",
  browserHome: "desktop:browser-home",
  toggleBrowser: "desktop:toggle-browser",
  systemIdle: "desktop:system-idle",
  previewHtmlInBrowser: "feri:preview-html-in-browser",
  openInBrowser: "feri:open-in-browser",
  tunnelState: "feri:tunnel-state",
  tunnelSet: "feri:tunnel-set",
} as const;

export type ColorScheme = "light" | "dark";

/**
 * Why a server could not be used, as a code the interface can put in the
 * person's language. The English `message` beside it stays for logs.
 */
export interface ConnectFailureReason {
  code:
    | "address-required"
    | "untrusted-certificate"
    | "timeout"
    | "no-answer"
    | "not-fa-ki-agent"
    | "redirected"
    | "server-outdated"
    | "app-outdated";
  host: string;
  version?: string | null;
}

/** Why the saved server can't be used right now. */
export type ServerProblem =
  | { kind: "unreachable"; message: string; reason?: ConnectFailureReason }
  /** The server's API level is older than this app's. */
  | { kind: "server-outdated"; version: string | null }
  /** The server's API level is newer than this app's. */
  | { kind: "app-outdated"; version: string | null };

export interface BootState {
  /** The saved server, or null before the first connection. */
  server: { origin: string; problem: ServerProblem | null } | null;
  /** The last selected address, to prefill the connect form. */
  lastAddress: string;
}

export type ShellWindowState = DesktopWindowState;

/** `window.faKiAgentDesktop` in the desktop app: the UI bridge plus the launcher API. */
export interface DesktopShellBridge extends DesktopBridge {
  platform: string;
  /** Checks the saved server and reports what the window should show. */
  boot(): Promise<BootState>;
}
