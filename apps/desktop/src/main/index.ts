import { app, dialog } from "electron";
import path from "node:path";
import { configureServerAuth } from "./auth";
import { registerIpc } from "./ipc";
import { i18n } from "@overtchat/shared/i18n";
import { applyStoredLanguage } from "./language";
import { installMenu } from "./menu";
import { configurePermissions, requestNotificationAccess } from "./permissions";
import { handleAppScheme, registerAppScheme } from "./protocol";
import { flushSettings, loadSettings } from "./settings";
import { getMainWindow, openMainWindow } from "./window";
import { startSpeechService, stopSpeechService } from "./speech";
import { installBundledServices } from "./bundled-services";
import { switchTunnelOffAtStart } from "./tunnel";
import { hasLocalBackend, startLocalBackend, stopLocalBackend } from "./local-backend";
import { watchSideBrowserRequests } from "./side-browser";

app.setName("FA KI Agent");
// Development builds keep their own server, sign-in, and window state.
app.setPath(
  "userData",
  path.join(app.getPath("appData"), app.isPackaged ? "overtchat-feri" : "overtchat-feri-dev"),
);
app.enableSandbox();
registerAppScheme();

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => {
    const win = getMainWindow();
    if (!win) return openMainWindow();
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  });

  app.on("web-contents-created", (_event, contents) => {
    contents.on("will-attach-webview", (event) => event.preventDefault());
  });

  void app.whenReady().then(async () => {
    const local = hasLocalBackend();
    loadSettings(!local);
    if (local) {
      try {
        await installBundledServices(app.getPath("userData"));
        await startLocalBackend(app.getPath("userData"));
      } catch (error) {
        dialog.showErrorBox("FA KI Agent", error instanceof Error ? error.message : String(error));
        app.quit();
        return;
      }
    }
    applyStoredLanguage();
    app.setAboutPanelOptions({
      applicationName: "FA KI Agent",
      applicationVersion: app.getVersion(),
      copyright: i18n.t("app.desktopNative.aboutTagline"),
    });
    handleAppScheme();
    configureServerAuth();
    configurePermissions();
    registerIpc();
    installMenu();
    openMainWindow();
    requestNotificationAccess();
    startSpeechService();
    if (!local) switchTunnelOffAtStart();
    watchSideBrowserRequests(getMainWindow);

    app.on("activate", () => {
      openMainWindow();
    });
  });

  app.on("before-quit", flushSettings);
  app.on("will-quit", stopSpeechService);
  app.on("will-quit", stopLocalBackend);

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
