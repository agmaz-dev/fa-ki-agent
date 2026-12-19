import type { DesktopBridge } from "@fa-ki-agent/shared/desktop";

declare global {
  interface Window {
    /** Present when the UI runs inside the FA KI Agent desktop app. */
    faKiAgentDesktop?: DesktopBridge;
  }
}

export function desktopBridge(): DesktopBridge | undefined {
  return typeof window === "undefined" ? undefined : window.faKiAgentDesktop;
}
