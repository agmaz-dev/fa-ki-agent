import { app, autoUpdater, BrowserWindow, nativeTheme, screen, shell, type WebContents } from "electron";
import { hasLocalBackend } from "./local-backend";
import path from "node:path";
import type { DesktopCommand } from "@overtchat/shared/desktop";
import { IPC, type ShellWindowState } from "../shared/ipc";
import { clearBadge } from "./badge";
import { attachContextMenu } from "./context-menu";
import { APP_ORIGIN, APP_URL, originOf } from "./protocol";
import {
  getColorScheme,
  getServerOrigin,
  getWindowBounds,
  getZoomLevel,
  setWindowBounds,
  setZoomLevel,
} from "./settings";
import { showInSideBrowser } from "./side-browser";

/** Height of the UI's header row, which the traffic lights center within. */
const TITLEBAR_HEIGHT = 48;
const TRAFFIC_LIGHTS_X = 18;
const TRAFFIC_LIGHTS_HEIGHT = 14;
const ZOOM_LEVELS = [-3, -2, -1, -0.5, 0, 0.5, 1, 1.5, 2, 3];

/** The theme's `--background` in each scheme, shown before the UI paints. */
const BACKGROUND = { light: "#fcfdfa", dark: "#0f1009" } as const;

const isMac = process.platform === "darwin";

let mainWindow: BrowserWindow | null = null;
let quitting = false;

app.on("before-quit", () => {
  quitting = true;
});
// Allow the updater to close windows before Electron emits before-quit.
autoUpdater.on("before-quit-for-update", () => {
  quitting = true;
});

function hasOrigin(url: string, origin: string | null): boolean {
  return !!origin && originOf(url) === origin;
}

/** Whether an IPC sender is the main window showing the bundled UI. */
export function isAppSender(sender: WebContents, frameUrl: string | undefined): boolean {
  return sender === getMainWindow()?.webContents && !!frameUrl && hasOrigin(frameUrl, APP_ORIGIN);
}

export function getMainWindow(): BrowserWindow | null {
  return mainWindow && !mainWindow.isDestroyed() ? mainWindow : null;
}

export function getShellWindowState(): ShellWindowState {
  const win = getMainWindow();
  return { maximized: win?.isMaximized() ?? false, fullscreen: win?.isFullScreen() ?? false };
}

function opaqueBackground(): string {
  return BACKGROUND[getColorScheme() ?? (nativeTheme.shouldUseDarkColors ? "dark" : "light")];
}

function backgroundColor(): string {
  // Fully transparent on macOS so the vibrancy (glass sidebar) shows through.
  if (isMac) return "#00000000";
  return BACKGROUND[getColorScheme() ?? (nativeTheme.shouldUseDarkColors ? "dark" : "light")];
}

export function applyColorScheme(): void {
  getMainWindow()?.setBackgroundColor(backgroundColor());
}

function openExternal(url: string): void {
  try {
    const { protocol } = new URL(url);
    if (protocol === "http:" || protocol === "https:" || protocol === "mailto:") {
      void shell.openExternal(url);
    }
  } catch {
    // Ignore malformed URLs from page content.
  }
}

function restoredBounds(): Electron.Rectangle & { maximized: boolean } {
  const saved = getWindowBounds();
  const area = screen.getPrimaryDisplay().workArea;
  const width = Math.min(saved?.width ?? 1240, area.width);
  const height = Math.min(saved?.height ?? 820, area.height);
  if (saved?.x !== undefined && saved.y !== undefined) {
    const candidate = { x: saved.x, y: saved.y, width, height };
    const visible = screen.getDisplayMatching(candidate).workArea;
    const overlaps =
      candidate.x < visible.x + visible.width - 80 &&
      candidate.x + width > visible.x + 80 &&
      candidate.y >= visible.y - 10 &&
      candidate.y < visible.y + visible.height - 80;
    if (overlaps) return { ...candidate, maximized: saved.maximized };
  }
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
    maximized: saved?.maximized ?? false,
  };
}

function saveBounds(win: BrowserWindow): void {
  if (win.isDestroyed() || win.isFullScreen() || win !== mainWindow) return;
  const { x, y, width, height } = win.getNormalBounds();
  setWindowBounds({ x, y, width, height, maximized: win.isMaximized() });
}

/** Keeps the traffic lights vertically centered in the UI's header at any zoom. */
function syncTrafficLights(win: BrowserWindow): void {
  if (!isMac || win.isDestroyed()) return;
  const zoom = win.webContents.getZoomFactor();
  const y = Math.round((TITLEBAR_HEIGHT * zoom - TRAFFIC_LIGHTS_HEIGHT) / 2);
  win.setWindowButtonPosition({ x: TRAFFIC_LIGHTS_X, y });
}

function secureWebPreferences(preload: boolean): Electron.WebPreferences {
  return {
    ...(preload ? { preload: path.join(import.meta.dirname, "../preload/index.cjs") } : {}),
    additionalArguments: preload && hasLocalBackend() ? ["--overtchat-local-mode"] : [],
    sandbox: true,
    contextIsolation: true,
    nodeIntegration: false,
    webviewTag: false,
    spellcheck: true,
  };
}

/**
 * The main window stays on the bundled UI. Server pages it opens, like an
 * uploaded image, get their own window, signed in like the UI. Everything
 * else opens in the default browser.
 */
function guardContents(contents: WebContents, home: string): void {
  // FA KI Agent: web links open in the panel beside the chat.
  const openLink = (url: string) => {
    const win = getMainWindow();
    if (win && contents === win.webContents && /^https?:/i.test(url)) showInSideBrowser(win, url);
    else openExternal(url);
  };
  contents.on("will-navigate", (event, url) => {
    if (hasOrigin(url, home)) return;
    event.preventDefault();
    openLink(url);
  });
  contents.setWindowOpenHandler(({ url }) => {
    if (hasOrigin(url, getServerOrigin())) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          width: 1000,
          height: 760,
          minWidth: 420,
          minHeight: 320,
          backgroundColor: opaqueBackground(),
          webPreferences: secureWebPreferences(false),
        },
      };
    }
    openLink(url);
    return { action: "deny" };
  });
  contents.on("did-create-window", (child, { url }) => {
    guardContents(child.webContents, originOf(url) ?? "");
    attachContextMenu(child.webContents);
  });
  attachContextMenu(contents);
}

function createWindow(): BrowserWindow {
  const bounds = restoredBounds();
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    minWidth: 420,
    minHeight: 480,
    show: false,
    title: app.name,
    backgroundColor: backgroundColor(),
    ...(isMac
      ? {
          titleBarStyle: "hidden" as const,
          vibrancy: "sidebar" as const,
          visualEffectState: "active" as const,
          trafficLightPosition: {
            x: TRAFFIC_LIGHTS_X,
            y: Math.round((TITLEBAR_HEIGHT - TRAFFIC_LIGHTS_HEIGHT) / 2),
          },
        }
      : process.platform === "win32" ? { frame: false, autoHideMenuBar: true } : {}),
    webPreferences: secureWebPreferences(true),
  });
  if (bounds.maximized) win.maximize();
  win.once("ready-to-show", () => win.show());

  win.on("close", (event) => {
    if (quitting || !isMac || win !== mainWindow) return;
    event.preventDefault();
    queueMicrotask(() => app.quit());
  });
  win.on("closed", () => {
    if (mainWindow === win) mainWindow = null;
  });
  win.on("resize", () => saveBounds(win));
  win.on("move", () => saveBounds(win));
  win.on("maximize", () => saveBounds(win));
  win.on("unmaximize", () => saveBounds(win));
  const notifyWindowState = () => win.webContents.send(IPC.windowStateChanged, getShellWindowState());
  win.on("maximize", notifyWindowState);
  win.on("unmaximize", notifyWindowState);
  // On Windows the event can precede isFullScreen() reflecting the new state.
  win.on("enter-full-screen", () => win.webContents.send(IPC.windowStateChanged, { ...getShellWindowState(), fullscreen: true }));
  win.on("leave-full-screen", () => win.webContents.send(IPC.windowStateChanged, { ...getShellWindowState(), fullscreen: false }));
  win.on("swipe", (_event, direction) => {
    if (direction === "right") navigateHistory("back");
    if (direction === "left") navigateHistory("forward");
  });

  const contents = win.webContents;
  guardContents(contents, APP_ORIGIN);
  contents.setVisualZoomLevelLimits(1, 1).catch(() => undefined);
  contents.on("did-navigate", () => {
    contents.setZoomLevel(getZoomLevel());
    syncTrafficLights(win);
  });
  contents.on("render-process-gone", (_event, details) => {
    if (details.reason !== "clean-exit") contents.reload();
  });

  void win.loadURL(APP_URL);
  return win;
}

/** Shows the main window, creating it if needed. */
export function openMainWindow(): void {
  const existing = getMainWindow();
  if (existing) {
    existing.show();
    return;
  }
  mainWindow = createWindow();
}

/** Starts the UI over, e.g. after the server changes. */
export function restartUi(): void {
  clearBadge();
  getMainWindow()?.loadURL(APP_URL);
}

/** Brings the window to the front, creating it if needed. */
export function revealWindow(): void {
  openMainWindow();
  const win = getMainWindow();
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

/** Sends a menu command to the UI. */
export function sendCommand(command: DesktopCommand): void {
  const win = getMainWindow();
  if (!win) {
    openMainWindow();
    return;
  }
  win.show();
  win.webContents.send(IPC.command, command);
}

export function navigateHistory(direction: "back" | "forward"): void {
  const history = getMainWindow()?.webContents.navigationHistory;
  if (!history) return;
  if (direction === "back" && history.canGoBack()) history.goBack();
  if (direction === "forward" && history.canGoForward()) history.goForward();
}

export function reloadPage(ignoreCache = false): void {
  const contents = getMainWindow()?.webContents;
  if (!contents) return;
  if (ignoreCache) contents.reloadIgnoringCache();
  else contents.reload();
}

export function changeZoom(step: -1 | 0 | 1): void {
  const win = getMainWindow();
  if (!win) return;
  const current = win.webContents.getZoomLevel();
  let next = 0;
  if (step === 1) next = ZOOM_LEVELS.find((level) => level > current + 0.01) ?? current;
  if (step === -1) next = [...ZOOM_LEVELS].reverse().find((level) => level < current - 0.01) ?? current;
  win.webContents.setZoomLevel(next);
  setZoomLevel(next);
  syncTrafficLights(win);
}
