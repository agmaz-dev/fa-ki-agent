"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DesktopTunnelState } from "@fa-ki-agent/shared/desktop";
import { Switch } from "@/components/ui/switch";
import { SettingsNotice, SettingsPage, SettingsPageHeader, SettingsRow, SettingsSection } from "@/components/settings/SettingsRows";
import { desktopBridge } from "@/lib/desktop";
import { GREEN, GREY, StatusPill } from "./parts";

const ADDRESS = "chat.dasdiesdas.de";

export function RemoteAccessPanel() {
  const { t } = useTranslation();
  const tunnel = desktopBridge()?.tunnel;
  const [state, setState] = useState<DesktopTunnelState | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!tunnel) return;
    let alive = true;
    const load = () => void tunnel.getState().then((s) => alive && setState(s));
    load();
    const timer = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [tunnel]);

  const toggle = async (enabled: boolean) => {
    if (!tunnel) return;
    setBusy(true);
    setState((s) => (s ? { ...s, running: enabled } : s));
    try {
      setState(await tunnel.setEnabled(enabled));
    } finally {
      setBusy(false);
    }
  };

  const running = !!state?.running;
  const status = busy && running ? t("feri.remote.starting") : running ? t("feri.remote.connected") : t("feri.remote.disconnected");

  return (
    <SettingsPage>
      <SettingsPageHeader title={t("feri.remote.title")} description={t("feri.remote.description")} />
      {!tunnel && <SettingsNotice>{t("feri.remote.desktopOnly")}</SettingsNotice>}
      <SettingsSection title={t("feri.remote.sectionTitle")} description={t("feri.remote.sectionDescription")}>
        <SettingsRow title={t("feri.remote.toggle")} description={t("feri.remote.toggleDescription")} layout="toggle">
          <div className="flex items-center justify-end gap-2">
            <span className="text-xs text-muted-foreground">{running ? t("feri.common.on") : t("feri.common.off")}</span>
            <Switch
              checked={running}
              disabled={!tunnel || busy || state?.installed === false}
              onCheckedChange={(v) => void toggle(v)}
              aria-label={t("feri.remote.toggle")}
            />
          </div>
        </SettingsRow>
        <SettingsRow title={t("feri.remote.address")} controlAlign="end">
          {running ? (
            <a href={`https://${ADDRESS}`} target="_blank" rel="noreferrer" className="font-mono text-xs text-muted-foreground hover:text-foreground">
              {ADDRESS}
            </a>
          ) : (
            <span className="font-mono text-xs text-muted-foreground">{ADDRESS}</span>
          )}
        </SettingsRow>
        <SettingsRow title={t("feri.remote.status")} controlAlign="end">
          <StatusPill label={status} color={running ? GREEN : GREY} />
        </SettingsRow>
      </SettingsSection>
    </SettingsPage>
  );
}
