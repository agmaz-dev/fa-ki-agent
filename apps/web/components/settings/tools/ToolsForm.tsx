"use client";

import { useTranslation } from "react-i18next";
import { SettingsPage, SettingsPageHeader } from "../SettingsRows";
import { ConnectorsPanel } from "./connectors/ConnectorsPanel";
import { McpServersPanel } from "./McpServersPanel";
import { AvailableMcpServersPanel } from "./AvailableMcpServersPanel";

/**
 * FA KI Agent: only connectors and one MCP list. Web search lives under
 * Services, interactive answers are always on.
 */
export function ToolsForm({ isAdmin }: { isAdmin: boolean }) {
  const { t } = useTranslation();
  return (
    <SettingsPage>
      <SettingsPageHeader title={t("tools.page.title")} description={t("feri.tools.description")} />
      <ConnectorsPanel isAdmin={isAdmin} />
      {isAdmin ? <McpServersPanel /> : <AvailableMcpServersPanel />}
    </SettingsPage>
  );
}
