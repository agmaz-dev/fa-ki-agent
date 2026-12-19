import { requireFeriAdmin } from "@/lib/feri/auth";
import { readFeriSettings, writeFeriSettings } from "@/lib/feri/settings";
import { findTelegramChat, validTelegramToken } from "@/lib/feri/telegram";
import { createMcpServer, deleteMcpServer, listMcpServers, updateMcpServer } from "@/lib/db/mcpServers";
import { McpServerInputSchema } from "@/lib/mcp/schema";

/** FA KI Agent: connectors that are MCP servers behind a personal token. */
const MCP: Record<string, { name: string; url: string }> = {
  github: { name: "GitHub", url: "https://api.githubcopilot.com/mcp/" },
  cloudflare: { name: "Cloudflare", url: "https://mcp.cloudflare.com/mcp" },
  huggingface: { name: "Hugging Face", url: "https://huggingface.co/mcp" },
};

async function findServer(id: string) {
  const { url } = MCP[id];
  return (await listMcpServers()).find((row) => row.config.transport === "http" && row.config.url === url) ?? null;
}

async function status() {
  const out: Record<string, { connected: boolean; waiting?: boolean }> = {};
  for (const id of Object.keys(MCP)) out[id] = { connected: !!(await findServer(id)) };
  const tg = readFeriSettings().telegram;
  if (tg?.botToken && !tg.chatId) {
    const chatId = await findTelegramChat(tg.botToken);
    if (chatId) writeFeriSettings((s) => ({ ...s, telegram: { ...s.telegram, chatId } }));
    out.telegram = { connected: true, waiting: !chatId };
  } else {
    out.telegram = { connected: !!tg?.botToken };
  }
  return out;
}

export async function GET(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  return Response.json(await status());
}

export async function POST(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const { id, token } = (await req.json().catch(() => ({}))) as { id?: string; token?: string };
  const value = token?.trim();
  if (!id || !value) return Response.json({ error: "missing token" }, { status: 400 });
  if (id === "telegram") {
    if (!(await validTelegramToken(value))) return Response.json({ error: "invalid token" }, { status: 400 });
    writeFeriSettings((s) => ({ ...s, telegram: { botToken: value } }));
    return Response.json(await status());
  }
  if (!MCP[id]) return Response.json({ error: "unknown connector" }, { status: 400 });
  const input = McpServerInputSchema.parse({
    name: MCP[id].name,
    availability: "everyone",
    config: { transport: "http", url: MCP[id].url, headers: { Authorization: `Bearer ${value}` } },
  });
  const existing = await findServer(id);
  if (existing) await updateMcpServer(existing.id, input);
  else await createMcpServer(input);
  return Response.json(await status());
}

export async function DELETE(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const { id } = (await req.json().catch(() => ({}))) as { id?: string };
  if (id === "telegram") writeFeriSettings((s) => ({ ...s, telegram: undefined }));
  else if (id && MCP[id]) {
    const existing = await findServer(id);
    if (existing) await deleteMcpServer(existing.id);
  }
  return Response.json(await status());
}
