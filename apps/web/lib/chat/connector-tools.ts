import "server-only";
import { tool, type ToolSet, type UIMessage } from "ai";
import { z } from "zod";
import type { McpServerRow } from "@/lib/db/mcpServers";
import type { McpToolOrigins } from "@/lib/mcp/runtime";

// General shell and write tools can control other processes on the Mac.
// Sandboxed project shell (projekt_befehl), rule inspection (projekt_regeln), file globbing (dateien_suchen), and LSP code_intelligenz run strictly offline.
const OFFLINE_MAC_TOOLS = new Set([
  "datei_lesen",
  "ordner_auflisten",
  "dateien_suchen",
  "projekt_befehl",
  "projekt_regeln",
  "code_intelligenz",
  "skydive_status",
  "skydive_scan",
  "skydive_move",
  "skydive_click",
  "skydive_type",
  "skydive_key",
  "skydive_hotkey",
  "skydive_scroll",
  "skydive_open_app",
]);
const ENABLE_MCP_TOOL_NAME = "enable_mcp_server";

export function isBundledMacTools(server: McpServerRow) {
  return server.config?.transport === "http" && server.config.url === "http://127.0.0.1:5094/mcp";
}

function previouslyEnabledConnectors(
  messages: readonly UIMessage[] | undefined,
  deferred: ReadonlyMap<string, string>,
  deferredIds: ReadonlySet<string>,
): Set<string> {
  const active = new Set<string>();
  if (!messages?.length || deferredIds.size === 0) return active;

  for (const message of messages) {
    if (message.role !== "assistant") continue;
    for (const part of message.parts) {
      const toolPart = part as {
        type: string;
        toolName?: unknown;
        state?: unknown;
        output?: unknown;
      };
      const toolName =
        toolPart.type === "dynamic-tool" && typeof toolPart.toolName === "string"
          ? toolPart.toolName
          : toolPart.type.startsWith("tool-")
            ? toolPart.type.slice(5)
            : null;
      if (!toolName) continue;

      if (toolName === ENABLE_MCP_TOOL_NAME) {
        if (toolPart.state !== "output-available") continue;
        const enabled =
          toolPart.output && typeof toolPart.output === "object"
            ? (toolPart.output as { enabled?: unknown }).enabled
            : undefined;
        if (typeof enabled === "string" && deferredIds.has(enabled)) active.add(enabled);
        continue;
      }

      const originServerId = deferred.get(toolName);
      if (originServerId && deferredIds.has(originServerId)) active.add(originServerId);
    }
  }
  return active;
}

export function desktopConnectorTools(
  servers: McpServerRow[],
  tools: ToolSet,
  origins: McpToolOrigins,
  internetAllowed: boolean,
  priorMessages?: readonly UIMessage[],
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
  // Keep enabled connectors sticky and additive across steps/turns so the active tool schema
  // does not flap and invalidate local KV prefix caches (e.g. oMLX).
  const activeServers = previouslyEnabledConnectors(priorMessages, deferred, deferredIds);
  const enableTools: ToolSet = connectors.length ? {
    [ENABLE_MCP_TOOL_NAME]: tool({
      description: "Enable the tools of a connected service for this chat. Enabled services stay active across later turns.",
      inputSchema: z.object({ id: z.string().describe("Connector ID from the available connectors list.") }),
      execute: async ({ id }) => {
        if (!connectors.some(connector => connector.id === id)) return { error: "Unknown connector." };
        activeServers.add(id);
        return { enabled: id };
      },
    }),
  } : {};
  return {
    offlineTools,
    onlineTools: { ...onlineTools, ...enableTools },
    prompt: connectors.length
      ? "Use enable_mcp_server when the user needs a connected service. Its tools will become available for the next step and stay enabled for this chat. " +
        JSON.stringify(connectors)
      : null,
    isActive: (name: string) => {
      const serverId = deferred.get(name);
      return serverId === undefined || activeServers.has(serverId);
    },
  };
}
