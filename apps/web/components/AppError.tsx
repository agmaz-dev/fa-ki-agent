"use client";

import { useTranslation } from "react-i18next";
import { AuthFrame } from "@/components/auth/AuthFrame";
import { Button } from "@/components/ui/button";
import { getApiOrigin } from "@/lib/api-url";
import { desktopBridge } from "@/lib/desktop";

/** Recovery must remain available even when route guards never render the UI. */
export function AppError({ error }: { error: unknown }) {
  const { t } = useTranslation();
  const bridge = desktopBridge();
  const origin = getApiOrigin();
  return (
    <AuthFrame>
      <section className="space-y-5" aria-labelledby="app-error-title">
        <header>
          <h1 id="app-error-title" className="text-xl font-semibold tracking-tight">{t("app.error.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {t("app.error.description")}
          </p>
          {bridge && origin && <p className="mt-2 break-all text-sm text-muted-foreground">{t("app.error.server", { origin })}</p>}
        </header>
        <div className="flex flex-col gap-2">
          {/* A full reload also reruns the desktop's compatibility/connection check. */}
          <Button onClick={() => window.location.reload()}>{t("common.actions.tryAgain")}</Button>
        </div>
        {error instanceof Error && (
          <details className="text-sm text-muted-foreground">
            <summary className="cursor-pointer">{t("app.error.details")}</summary>
            <p className="mt-2 break-words whitespace-pre-wrap">{error.message}</p>
          </details>
        )}
      </section>
    </AuthFrame>
  );
}
