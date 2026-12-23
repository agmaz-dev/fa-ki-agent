import "server-only";
import { tool, type ToolSet } from "ai";
import { z } from "zod";
import type { McpServerRow } from "@/lib/db/mcpServers";
import type { McpToolOrigins } from "@/lib/mcp/runtime";

// General shell and write tools can control other processes on the Mac.
const OFFLINE_MAC_TOOLS = new Set(["datei_lesen", "ordner_auflisten"]);

export function isBundledMacTools(server: McpServerRow) {
  return server.config?.transport === "http" && server.config.url === "http://127.0.0.1:5094/mcp";
}

export function desktopConnectorTools(
  servers: McpServerRow[],
  tools: ToolSet,
  origins: McpToolOrigins,
  internetAllowed: boolean,
) {
  const localIds = new Set(servers.filter(isBundledMacTools).map(server => server.id));
  const offlineTools: ToolSet = {};
  const onlineTools: ToolSet = {};
  const deferred = new Map<string, string>();

  for (const [name, entry] of Object.entries(tools)) {
    const origin = origins[name];
    if (origin && localIds.has(origin.serverId) && OFFLINE_MAC_TOOLS.has(origin.toolName)) {
      offlineTools[name] = entry;
    } else if (internetAllowed) {
      onlineTools[name] = entry;
      if (origin && !localIds.has(origin.serverId)) deferred.set(name, origin.serverId);
    }
  }

  const deferredIds = new Set(deferred.values());
  const connectors = servers.filter(server => deferredIds.has(server.id))
    .map(({ id, name }) => ({ id, name }));
  let activeServer: string | undefined;
  const enableTools: ToolSet = connectors.length ? {
    enable_mcp_server: tool({
      description: "Enable the tools of one connected service for this answer. Use it when the task needs the service.",
      inputSchema: z.object({ id: z.string().describe("Connector ID from the available connectors list.") }),
      execute: async ({ id }) => {
        if (!connectors.some(connector => connector.id === id)) return { error: "Unknown connector." };
        activeServer = id;
        return { enabled: id };
      },
    }),
  } : {};
  return {
    offlineTools,
    onlineTools: { ...onlineTools, ...enableTools },
    prompt: connectors.length
      ? "Use enable_mcp_server when the user needs a connected service. Its tools will become available for the next step. " +
        JSON.stringify(connectors)
      : null,
    isActive: (name: string) => !deferred.has(name) || deferred.get(name) === activeServer,
  };
}
