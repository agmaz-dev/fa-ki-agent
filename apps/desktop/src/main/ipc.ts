import { ipcMain, powerMonitor, shell, type IpcMainEvent, type IpcMainInvokeEvent } from "electron";
import {
  IPC,
  type BootState,
  type ColorScheme,
} from "../shared/ipc";
import { displayHost, pingServer, serverOrigin } from "./server";
import { followInterfaceLanguage } from "./language";
import { installMenu } from "./menu";
import {
  clearServer,
  getBrowserHome,
  getLastAddress,
  setBrowserHome,
  getServerOrigin,
  setColorScheme,
  setServer,
} from "./settings";
import { exchangeSignInCode } from "./auth";
import { applyColorScheme, getMainWindow, getShellWindowState, isAppSender, restartUi, revealWindow } from "./window";
import { showHtmlInSideBrowser, showInSideBrowser, toggleSideBrowser } from "./side-browser";
import { setTunnel, tunnelState } from "./tunnel";
import { hasLocalBackend } from "./local-backend";
import { checkMacUpdate, downloadMacUpdate, installMacUpdate, macUpdateState } from "./mac-update";

function fromApp(event: IpcMainInvokeEvent | IpcMainEvent): boolean {
  return isAppSender(event.sender, event.senderFrame?.url);
}

/** Registers a handler that only the bundled UI in the main window may call. */
function handle<Args extends unknown[], Result>(
  channel: string,
  listener: (...args: Args) => Promise<Result> | Result,
): void {
  ipcMain.handle(channel, (event, ...args) => {
    if (!fromApp(event)) throw new Error(`Rejected ${channel} from an untrusted sender`);
    return listener(...(args as Args));
  });
}

async function boot(): Promise<BootState> {
  const origin = getServerOrigin();
  const lastAddress = getLastAddress();
  if (!origin) return { server: null, lastAddress };
  const result = await pingServer(origin);
  // Change Server can run from the native menu while this probe is pending.
  if (getServerOrigin() !== origin) return { server: null, lastAddress: getLastAddress() };
  if (result.ok && result.origin !== origin) {
    // Existing HTTP selections can also acquire an HTTPS redirect later.
    // setServer drops the old origin's session before the UI makes requests.
    setServer(result.origin, result.origin);
  }
  return {
    server: {
      origin: result.ok ? result.origin : origin,
      problem: result.ok ? result.problem : { kind: "unreachable", message: result.message, reason: result.reason },
    },
    lastAddress: getLastAddress(),
  };
}

export function registerIpc(): void {
  handle(IPC.boot, boot);
  handle(IPC.macUpdateState, macUpdateState);
  handle(IPC.macUpdateCheck, checkMacUpdate);
  handle(IPC.macUpdateDownload, downloadMacUpdate);
  handle(IPC.macUpdateInstall, () => installMacUpdate());
  handle(IPC.windowState, getShellWindowState);
  handle(IPC.revealWindow, revealWindow);
  handle(IPC.browserHome, (url?: unknown) => url === undefined ? getBrowserHome() : setBrowserHome(url));
  handle(IPC.toggleBrowser, () => {
    const win = getMainWindow();
    if (win) toggleSideBrowser(win);
  });
  handle(IPC.previewHtmlInBrowser, async (source: unknown) => {
    const win = getMainWindow();
    if (!win) throw new Error("No active window");
    await showHtmlInSideBrowser(win, source);
  });
  handle(IPC.openInBrowser, (url: unknown) => {
    const win = getMainWindow();
    if (!win || typeof url !== "string" || !/^https:\/\//.test(url)) return;
    showInSideBrowser(win, url);
  });
  handle(IPC.tunnelState, () => hasLocalBackend() ? { installed: false, running: false } : tunnelState());
  handle(IPC.tunnelSet, (enabled: unknown) => hasLocalBackend() ? { installed: false, running: false } : setTunnel(enabled === true));
  handle(IPC.systemIdle, () => powerMonitor.getSystemIdleTime());
  ipcMain.on(IPC.theme, (event, scheme: ColorScheme) => {
    if (!fromApp(event) || (scheme !== "light" && scheme !== "dark")) return;
    setColorScheme(scheme);
    applyColorScheme();
  });
  ipcMain.on(IPC.language, (event, language: unknown) => {
    if (fromApp(event) && followInterfaceLanguage(language)) installMenu();
  });
}
