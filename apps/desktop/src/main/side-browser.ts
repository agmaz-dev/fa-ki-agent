// FA KI Agent: a browser panel on the right side of the main window. Links
// from the chat open here, and the Mac tools MCP server asks for pages by
// writing their address to `browser-open` in its folder.
import { htmlPreviewDocument, MAX_PREVIEW_LENGTH } from "@fa-ki-agent/shared";
import { app, shell, WebContentsView, type BrowserWindow } from "electron";
import { existsSync, mkdtempSync, readFileSync, rmSync, watch, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

import { attachContextMenu } from "./context-menu";
import { getBrowserHome } from "./settings";

const BAR_HEIGHT = 48;
const HANDLE_WIDTH = 8;
const TOOLS_DIR = path.join(os.homedir(), ".local", "share", "fa-ki-agent", "mac-tools");
const REQUEST = path.join(TOOLS_DIR, "browser-open");
/** Tells the MCP server that this app shows pages itself. */
const MARKER = path.join(TOOLS_DIR, "browser-panel");

const HANDLE_HTML = `<!doctype html><meta charset="utf-8"><style>
html,body{margin:0;height:100%;overflow:hidden;background:transparent;cursor:col-resize;user-select:none}
#g{position:fixed;inset:0;display:flex;align-items:center;justify-content:center}
#l{width:2px;height:100%;background:rgba(128,128,128,0.28);transition:background .15s,width .15s}
#g:hover #l,#g.a #l{width:4px;background:rgba(16,185,129,0.85)}
</style><div id="g" title="Ziehen zum Anpassen (Doppelklick zum Zurücksetzen)"><div id="l"></div></div><script>
const g=document.getElementById("g");let active=false,raf=0,lastX=0;
g.addEventListener("pointerdown",e=>{active=true;g.classList.add("a");g.setPointerCapture(e.pointerId);console.log("FERI_DRAG_START:"+e.screenX);});
g.addEventListener("pointermove",e=>{if(!active)return;lastX=e.screenX;if(!raf)raf=requestAnimationFrame(()=>{raf=0;console.log("FERI_DRAG:"+lastX);});});
const end=()=>{if(!active)return;active=false;g.classList.remove("a");};
g.addEventListener("pointerup",end);g.addEventListener("pointercancel",end);
g.addEventListener("dblclick",()=>console.log("FERI_DRAG_RESET"));
</script>`;

const BAR_HTML = `<!doctype html><meta charset="utf-8"><style>
:root{color-scheme:light dark}
body{margin:0;height:${BAR_HEIGHT}px;display:flex;gap:6px;align-items:center;padding:0 8px;
box-sizing:border-box;font:13px system-ui;background:Canvas;color:CanvasText;
border-left:1px solid GrayText;border-bottom:1px solid GrayText}
a{color:inherit;text-decoration:none;padding:4px 8px;border-radius:6px}
a:hover{background:#8883}
form{flex:1;display:flex}
input{flex:1;min-width:0;padding:5px 10px;border-radius:8px;border:1px solid #8886;background:transparent;color:inherit}
</style>
<a href="feri:back" title="Zurück">←</a><a href="feri:reload" title="Neu laden">↻</a>
<form action="feri:go"><input name="u" id="u" spellcheck="false"></form>
<a href="feri:external" title="Im Browser öffnen">↗</a><a href="feri:close" title="Schließen">✕</a>`;

interface Panel {
  win: BrowserWindow;
  bar: WebContentsView;
  page: WebContentsView;
  handle: WebContentsView;
  cssKey: string | null;
  preview: boolean;
  previewDocument?: string;
  layout: () => void;
}

let panel: Panel | null = null;
let panelRatio = 0.46;
let previewExportDirectory: string | undefined;
let previewExportCount = 0;

const secure = { sandbox: true, contextIsolation: true, nodeIntegration: false } as const;

function panelWidth(win: BrowserWindow): number {
  const total = win.getContentBounds().width;
  return Math.max(240, Math.min(total - 280, Math.round(total * panelRatio)));
}

/** Narrows the chat so the panel sits beside it instead of covering it. */
async function narrowChat(current: Panel): Promise<void> {
  const contents = current.win.webContents;
  const width = Math.ceil(panelWidth(current.win) / contents.getZoomFactor());
  // The transform makes body the containing block for fixed overlays too.
  const key = await contents.insertCSS(
    `body{width:calc(100vw - ${width}px)!important;height:100vh!important;overflow:hidden;transform:translateZ(0)}`,
  );
  // The panel may have closed, or a later layout may have run, while this
  // CSS was being inserted: only the newest rule of an open panel stays.
  if (panel !== current || current.win.isDestroyed()) {
    if (!contents.isDestroyed()) await contents.removeInsertedCSS(key).catch(() => undefined);
    return;
  }
  const previous = current.cssKey;
  current.cssKey = key;
  if (previous) await contents.removeInsertedCSS(previous).catch(() => undefined);
}

function close(): void {
  const current = panel;
  if (!current) return;
  panel = null;
  if (current.win.isDestroyed()) return;
  current.win.off("resize", current.layout);
  current.win.contentView.removeChildView(current.handle);
  current.win.contentView.removeChildView(current.bar);
  current.win.contentView.removeChildView(current.page);
  current.handle.webContents.close();
  current.bar.webContents.close();
  current.page.webContents.close();
  if (current.cssKey) void current.win.webContents.removeInsertedCSS(current.cssKey).catch(() => undefined);
  current.cssKey = null;
}

function barCommand(current: Panel, url: URL): void {
  const contents = current.page.webContents;
  if (url.pathname === "close") close();
  if (url.pathname === "reload") contents.reload();
  if (url.pathname === "back" && contents.navigationHistory.canGoBack()) contents.navigationHistory.goBack();
  if (url.pathname === "external") {
    if (current.previewDocument) {
      try {
        if (!previewExportDirectory) {
          previewExportDirectory = mkdtempSync(path.join(app.getPath("temp"), "fa-ki-preview-"));
          const directory = previewExportDirectory;
          app.once("will-quit", () => rmSync(directory, { recursive: true, force: true }));
        }
        const file = path.join(previewExportDirectory, `preview-${++previewExportCount}.html`);
        writeFileSync(file, current.previewDocument, { mode: 0o600 });
        void shell.openPath(file).then(error => {
          if (error) console.error("Could not open external preview", error);
        }).catch(console.error);
      } catch (error) {
        console.error("Could not export HTML preview", error);
      }
      return;
    }
    const address = contents.getURL();
    if (/^(https?|file):/.test(address)) void shell.openExternal(address);
  }
  if (url.pathname === "go") {
    const typed = (url.searchParams.get("u") ?? "").trim();
    if (!typed) return;
    const address = /^https?:\/\//i.test(typed) ? typed : `https://${typed}`;
    showInSideBrowser(current.win, address);
  }
}

function create(win: BrowserWindow, preview = false): Panel {
  const bar = new WebContentsView({ webPreferences: { ...secure, partition: "feri-bar" } });
  const handle = new WebContentsView({ webPreferences: { ...secure, partition: "feri-handle" } });
  handle.setBackgroundColor("#00000000");
  // Its own session: pages never see the sign-in for the FA KI Agent server.
  const page = new WebContentsView({
    webPreferences: { ...secure, partition: preview ? "feri-html-preview" : "persist:feri-browser" },
  });
  for (const { webContents } of [bar, page]) {
    attachContextMenu(webContents);
    webContents.on("before-input-event", (event, input) => {
      if (process.platform !== "darwin" || input.type !== "keyDown" ||
          !input.meta || input.control || input.alt || input.shift) return;
      const key = input.key.toLowerCase();
      if (key !== "c" && key !== "v" && key !== "x" && key !== "a") return;
      event.preventDefault();
      switch (key) {
        case "c": webContents.copy(); break;
        case "v": webContents.paste(); break;
        case "x": webContents.cut(); break;
        case "a": webContents.selectAll(); break;
      }
    });
  }
  page.setBackgroundColor(preview ? "#0f1419" : "#ffffff");
  page.webContents.session.setPermissionRequestHandler((_contents, _permission, done) => done(false));
  if (preview) {
    // The preview has no browser cookies and cannot make network requests,
    // including navigation from inside its sandboxed frame.
    page.webContents.session.webRequest.onBeforeRequest(({ url }, callback) => {
      callback({ cancel: !/^(data:|blob:|about:srcdoc$)/.test(url) });
    });
    page.webContents.on("will-frame-navigate", (event) => {
      if (event.url !== "about:srcdoc") event.preventDefault();
    });
  }
  page.webContents.setWindowOpenHandler(({ url }) => {
    if (!preview && /^https?:/.test(url)) void page.webContents.loadURL(url).catch(() => undefined);
    return { action: "deny" };
  });

  const current: Panel = {
    win,
    bar,
    page,
    handle,
    cssKey: null,
    preview,
    layout: () => {
      const { width, height } = win.getContentBounds();
      const w = panelWidth(win);
      handle.setBounds({ x: width - w - Math.floor(HANDLE_WIDTH / 2), y: 0, width: HANDLE_WIDTH, height });
      bar.setBounds({ x: width - w, y: 0, width: w, height: BAR_HEIGHT });
      page.setBounds({ x: width - w, y: BAR_HEIGHT, width: w, height: height - BAR_HEIGHT });
      void narrowChat(current);
    },
  };

  let dragStartX = 0;
  let dragStartRatio = panelRatio;
  handle.webContents.on("console-message", (event) => {
    const msg = event.message;
    if (msg === "FERI_DRAG_RESET") {
      panelRatio = 0.46;
      current.layout();
      return;
    }
    if (msg.startsWith("FERI_DRAG_START:")) {
      dragStartX = Number(msg.slice("FERI_DRAG_START:".length));
      dragStartRatio = panelRatio;
      return;
    }
    if (msg.startsWith("FERI_DRAG:")) {
      const sx = Number(msg.slice("FERI_DRAG:".length));
      const total = win.getContentBounds().width;
      if (!Number.isFinite(sx) || total <= 0) return;
      panelRatio = Math.max(0.24, Math.min(0.76, dragStartRatio + (dragStartX - sx) / total));
      current.layout();
    }
  });
  void handle.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(HANDLE_HTML)}`);

  bar.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    if (url.startsWith("feri:")) barCommand(current, new URL(url));
  });
  const showAddress = () => {
    const address = JSON.stringify(preview ? "" : page.webContents.getURL());
    void bar.webContents.executeJavaScript(
      `document.getElementById("u").value=${address};document.getElementById("u").placeholder=${JSON.stringify(preview ? "HTML-Vorschau" : "")}`,
    ).catch(() => undefined);
  };
  page.webContents.on("did-navigate", showAddress);
  page.webContents.on("did-navigate-in-page", showAddress);
  bar.webContents.on("did-finish-load", showAddress);
  void bar.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(BAR_HTML)}`);

  win.contentView.addChildView(bar);
  win.contentView.addChildView(page);
  win.contentView.addChildView(handle);
  win.on("resize", current.layout);
  win.webContents.once("did-navigate", close);
  win.once("closed", () => {
    if (panel === current) panel = null;
  });
  current.layout();
  return current;
}

/** Opens the panel with a start page, or closes it when it is open. */
export function toggleSideBrowser(win: BrowserWindow): void {
  if (panel) close();
  else showInSideBrowser(win, getBrowserHome());
}

/** Opens an http(s) or local page in the panel of this window. */
export function showInSideBrowser(win: BrowserWindow, url: string): void {
  if (!/^(https?|file):/i.test(url)) return;
  if (panel && (panel.win !== win || panel.preview)) close();
  panel ??= create(win);
  void panel.page.webContents.loadURL(url).catch(() => undefined);
}

export async function showHtmlInSideBrowser(win: BrowserWindow, source: unknown): Promise<void> {
  if (typeof source !== "string" || source.length > MAX_PREVIEW_LENGTH) {
    throw new Error("Invalid HTML preview");
  }
  if (panel && (panel.win !== win || !panel.preview)) close();
  panel ??= create(win, true);

  const document = htmlPreviewDocument(source)
    .replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  const frame = '<!doctype html><meta charset="utf-8">' +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; img-src data: blob:; font-src data:; frame-src about: data:">` +
    '<style>body{margin:0}iframe{display:block;width:100vw;height:100vh;border:0}</style>' +
    `<iframe title="HTML" sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${document}"></iframe>`;
  panel.previewDocument = frame;
  await panel.page.webContents.loadURL(`data:text/html;base64,${Buffer.from(frame).toString("base64")}`);
}

/** Shows the pages the Mac tools server asks for. */
export function watchSideBrowserRequests(window: () => BrowserWindow | null): void {
  if (process.platform !== "darwin" || !existsSync(TOOLS_DIR)) return;
  writeFileSync(MARKER, String(process.pid));
  app.on("will-quit", () => rmSync(MARKER, { force: true }));
  rmSync(REQUEST, { force: true });
  watch(TOOLS_DIR, (_event, name) => {
    if (name !== path.basename(REQUEST) || !existsSync(REQUEST)) return;
    const url = readFileSync(REQUEST, "utf8").trim();
    rmSync(REQUEST, { force: true });
    const win = window();
    if (!win) return;
    win.show();
    showInSideBrowser(win, url);
  });
}
