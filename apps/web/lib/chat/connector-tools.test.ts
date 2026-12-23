import { tool } from "ai";
import { z } from "zod";
import { describe, expect, it, vi } from "vitest";
import type { McpServerRow } from "@/lib/db/mcpServers";
import { desktopConnectorTools } from "./connector-tools";

vi.mock("server-only", () => ({}));

const mac = { id: "mac", name: "Mac", config: { transport: "http", url: "http://127.0.0.1:5094/mcp" } } as McpServerRow;
const github = { id: "github", name: "GitHub", config: { transport: "http", url: "https://example.com/github" } } as McpServerRow;
const cloud = { ...github, id: "cloud", name: "Cloudflare" };
const fixture = tool({ inputSchema: z.object({}) });
const tools = { mac_read: fixture, mac_shell: fixture, mac_write: fixture, github_read: fixture, cloud_read: fixture };
const origins = {
  mac_read: { serverId: "mac", toolName: "datei_lesen" },
  mac_shell: { serverId: "mac", toolName: "befehl_ausfuehren" },
  mac_write: { serverId: "mac", toolName: "datei_schreiben" },
  github_read: { serverId: "github", toolName: "datei_lesen" },
  cloud_read: { serverId: "cloud", toolName: "list_workers" },
};

describe("desktop connectors", () => {
  it("exposes only the bundled offline file tools with internet off", () => {
    const value = desktopConnectorTools([mac, github], tools, origins, false);
    expect(Object.keys(value.offlineTools)).toEqual(["mac_read"]);
    expect(value.onlineTools).toEqual({});
    expect(value.prompt).toBeNull();
  });

  it("includes remote schemas only after activating a specific connector", async () => {
    const value = desktopConnectorTools([mac, github, cloud], tools, origins, true);
    expect(Object.keys(value.onlineTools).filter(value.isActive)).toEqual(["mac_shell", "mac_write", "enable_mcp_server"]);
    const activate = value.onlineTools.enable_mcp_server.execute!;
    const context = { messages: [], toolCallId: "activate", context: undefined };
    await activate({ id: "github" }, context);
    expect(value.isActive("github_read")).toBe(true);
    expect(value.isActive("cloud_read")).toBe(false);
    await activate({ id: "cloud" }, context);
    expect(value.isActive("github_read")).toBe(false);
    expect(value.isActive("cloud_read")).toBe(true);
  });
});
