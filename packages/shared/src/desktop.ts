/**
 * What the FA KI Agent desktop app (`apps/desktop`) exposes to the UI it bundles.
 * The UI reads it from `window.faKiAgentDesktop`; it is absent on the web.
 */

/** Present on `<html>` when the UI draws under the desktop window's titlebar. */
export const DESKTOP_SHELL_ATTRIBUTE = "data-desktop-shell";

/** CSS length the window controls occupy at the titlebar's leading edge. */
export const DESKTOP_TITLEBAR_INSET_PROPERTY = "--desktop-titlebar-inset";

/** Commands the desktop menus send to the UI. */
export const DESKTOP_COMMANDS = [
  "new-chat",
  "search-chats",
  "open-settings",
  "toggle-sidebar",
] as const;

export type DesktopCommand = (typeof DESKTOP_COMMANDS)[number];

export interface DesktopWindowState {
  maximized: boolean;
  fullscreen: boolean;
}

/** How a sign-in through the system browser ended; `error` is a server code. */
export type DesktopSignInResult = { ok: true } | { ok: false; error: string };

export type DesktopUpdateState =
  | { phase: "unavailable" | "idle" | "checking" | "current" | "ready" | "installing" | "error" }
  | { phase: "available"; size: number }
  | { phase: "downloading"; percent: number };

export interface DesktopBridge {
  macUpdate?: {
    getState(): Promise<DesktopUpdateState>;
    check(): Promise<DesktopUpdateState>;
    download?(): Promise<DesktopUpdateState>;
    install(): Promise<DesktopUpdateState>;
  };
  readonly localMode?: boolean;
  /** Subscribes to menu commands and returns an unsubscribe function. */
  onCommand(listener: (command: DesktopCommand) => void): () => void;
  /** Forgets the active server and its sign-in, then shows the connect screen. */
  /** Counts what needs the user on the app icon. Absent in older apps. */
  /** Brings the window to the front, as when a notification is clicked. */
  revealWindow?(): Promise<void>;
  /** Opens or closes the browser panel beside the chat. Absent in older apps. */
  toggleBrowser?(): Promise<void>;
  /** Reads the start page or saves a new one. Null indicates an invalid address. */
  browserHome?(url?: string): Promise<string | null>;
  /** Seconds since the user last touched the computer. */
  getSystemIdleSeconds?(): Promise<number>;
  /**
   * Signs in with the server's identity provider in the system browser, which
   * has the user's passkeys and provider session, and keeps the session for
   * the app. Settles when the browser hands back or the user starts over.
   */
  signInWithProvider?(): Promise<DesktopSignInResult>;
  /** FA KI Agent: opens an address in the browser panel beside the chat. */
  openInBrowser?(url: string): Promise<void>;
  /** Shows generated HTML inside the isolated side-browser preview. */
  previewHtmlInBrowser?(source: string): Promise<void>;
  /** FA KI Agent: the Cloudflare tunnel for remote access. Off at every start. */
  tunnel?: {
    getState(): Promise<DesktopTunnelState>;
    setEnabled(enabled: boolean): Promise<DesktopTunnelState>;
  };
}

/** FA KI Agent: whether the remote access tunnel runs. */
export interface DesktopTunnelState {
  installed: boolean;
  running: boolean;
}
