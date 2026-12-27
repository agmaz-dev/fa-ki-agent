"use client";

import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import { localAi, post, type PendingShellRequest } from "@/lib/feri/client";

/**
 * Live approval banner for sandboxed project shell commands requested from normal Chat
 * (via Mac-Tools MCP `projekt_befehl`). Polls only while the chat is actively streaming.
 */
export function ShellApprovalBanner({ active }: { active: boolean }) {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);

  const pending = useQuery({
    queryKey: ["feri", "shell", "pending"],
    enabled: active,
    queryFn: () => localAi<{ requests: PendingShellRequest[] }>("shell/pending"),
    retry: false,
    refetchInterval: active ? 1000 : false,
  });

  const requests = pending.data?.requests ?? [];
  if (!requests.length) return null;

  const decide = async (
    request: string,
    decision: "allow_once" | "allow_project" | "deny" | "deny_project",
  ) => {
    setBusyId(request);
    try {
      await post("shell/decision", { request, decision });
      void client.invalidateQueries({ queryKey: ["feri", "shell", "pending"] });
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mb-2 space-y-2">
      {requests.map((item) => {
        const disabled = busyId === item.request;
        return (
          <section
            key={item.request}
            className="space-y-2 rounded-xl border bg-background p-3.5 text-sm shadow-xs"
            aria-live="polite"
          >
            <strong className="block">{t("feri.agents.chatShellRequest")}</strong>
            <div className="rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap break-all">
              <bdi>{item.folder}</bdi>
              <div>{item.command}</div>
            </div>
            <p className="text-xs text-muted-foreground">
              {item.needsWrite ? t("feri.agents.shellSandboxWriteNote") : t("feri.agents.testWarning")}{" "}
              {t("feri.agents.shellRulesHint")}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => void decide(item.request, "deny")}
              >
                {t("feri.agents.denyTest")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => void decide(item.request, "deny_project")}
              >
                {t("feri.agents.denyProjectShell")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={disabled}
                onClick={() => void decide(item.request, "allow_once")}
              >
                {t("feri.agents.allowTest")}
              </Button>
              <Button
                type="button"
                size="sm"
                disabled={disabled}
                onClick={() => void decide(item.request, "allow_project")}
              >
                {t("feri.agents.allowProjectShell")}
              </Button>
            </div>
          </section>
        );
      })}
    </div>
  );
}
