"use client";

import { useTranslation } from "react-i18next";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { SettingsPage, SettingsPageHeader, SettingsRow } from "../SettingsRows";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { desktopBridge } from "@/lib/desktop";
import { localAi, post } from "@/lib/feri/client";
import { SkillsPanel } from "./SkillsPanel";
import { ConnectorsPanel } from "./connectors/ConnectorsPanel";
import { McpServersPanel } from "./McpServersPanel";
import { AvailableMcpServersPanel } from "./AvailableMcpServersPanel";

/**
 * The Mac's model internet setting is separate from individual tool connections.
 */
export function ToolsForm({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const canManageInternet = isAdmin && desktopBridge()?.localMode === true;
  const internetKey = ["feri", "local", "internet"] as const;
  const internet = useQuery({
    queryKey: internetKey,
    queryFn: () => localAi<{ enabled: boolean }>("settings/internet"),
    enabled: canManageInternet,
    retry: false,
  });
  const changeInternet = useMutation({
    mutationFn: (enabled: boolean) => post<{ enabled: boolean }>("settings/internet", { enabled }),
    onSuccess: (setting) => queryClient.setQueryData(internetKey, setting),
    onError: (error) => toast.error({ title: error.message }),
  });
  return (
    <SettingsPage>
      <SettingsPageHeader title={t("tools.page.title")} description={t("feri.tools.description")} />
      {canManageInternet && (
        <SettingsRow
          title={t("feri.tools.localInternet")}
          description={t(internet.isError ? "feri.tools.localInternetUnavailable" : "feri.tools.localInternetDescription")}
          htmlFor="local-model-internet"
          layout="toggle"
        >
          <Switch
            id="local-model-internet"
            aria-label={t("feri.tools.localInternet")}
            checked={internet.data?.enabled ?? false}
            disabled={!internet.data || changeInternet.isPending}
            onCheckedChange={(enabled) => changeInternet.mutate(enabled)}
          />
        </SettingsRow>
      )}
      <SkillsPanel />
      <ConnectorsPanel isAdmin={isAdmin} />
      {isAdmin ? <McpServersPanel /> : <AvailableMcpServersPanel />}
    </SettingsPage>
  );
}
