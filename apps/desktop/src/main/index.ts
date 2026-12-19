import { app, dialog } from "electron";
import path from "node:path";
import { configureServerAuth } from "./auth";
import { registerIpc } from "./ipc";
import { i18n } from "@fa-ki-agent/shared/i18n";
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
import { migrateLegacyProfile } from "./profile-migration";
import { startAgentSetup, stopAgentSetup } from "./agent-setup";

app.setName("FA KI Agent");
const appData = app.getPath("appData");
const userData = path.join(appData, app.isPackaged ? "FA KI Agent" : "FA KI Agent Dev");
let readyToStart = true;
if (app.isPackaged && hasLocalBackend()) {
  try {
    migrateLegacyProfile(app.getPath("home"), appData, userData);
  } catch (error) {
    readyToStart = false;
    dialog.showErrorBox("FA KI Agent", error instanceof Error ? error.message : String(error));
  }
}
app.setPath("userData", userData);
app.enableSandbox();
registerAppScheme();

if (!readyToStart || !app.requestSingleInstanceLock()) {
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
        await installBundledServices();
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
    if (local) startAgentSetup();
    if (!local) switchTunnelOffAtStart();
    watchSideBrowserRequests(getMainWindow);

    app.on("activate", () => {
      openMainWindow();
    });
  });

  app.on("before-quit", flushSettings);
  app.on("will-quit", stopSpeechService);
  app.on("will-quit", stopLocalBackend);
  app.on("will-quit", stopAgentSetup);

  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit();
  });
}
