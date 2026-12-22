"use client";

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { DesktopUpdateState } from "@fa-ki-agent/shared/desktop";
import { Button } from "@/components/ui/button";
import { desktopBridge } from "@/lib/desktop";

export function MacEngineUpdates() {
  const { t } = useTranslation();
  const desktop = desktopBridge();
  const updater = desktop?.localMode ? desktop.macUpdate : undefined;
  const [state, setState] = useState<DesktopUpdateState>({ phase: "unavailable" });

  useEffect(() => {
    if (!updater) return;
    let active = true;
    const refresh = () => {
      void updater.getState().then((next) => {
        if (active) setState(next);
      }).catch(() => {
        if (active) setState({ phase: "error" });
      });
    };
    refresh();
    const timer = window.setInterval(refresh, 1500);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [updater]);

  if (!updater || state.phase === "unavailable") return null;
  const install = state.phase === "ready";
  const busy = state.phase === "checking" || state.phase === "downloading" || state.phase === "installing";

  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
      <div className="min-w-0">
        <div className="text-sm font-medium text-foreground">{t("feri.local.engineUpdateTitle")}</div>
        <div className="text-xs text-muted-foreground" role="status">
          {t(`feri.local.engineUpdateStatus.${state.phase}`, {
            percent: state.phase === "downloading" ? state.percent : undefined,
          })}
        </div>
      </div>
      <Button
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => {
          if (install) setState({ phase: "installing" });
          void (install ? updater.install() : updater.check())
            .then(setState).catch(() => setState({ phase: "error" }));
        }}
      >
        {t(install ? "feri.local.engineUpdateInstall" : "feri.local.engineUpdateCheck")}
      </Button>
    </div>
  );
}
