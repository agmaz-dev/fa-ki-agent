import "server-only";
import { listMcpServers } from "@/lib/db/mcpServers";

const HF_MCP_URL = "https://huggingface.co/mcp";

/** FA KI Agent: the token saved with the Hugging Face connector, if any. */
export async function huggingFaceToken(): Promise<string | null> {
  const server = (await listMcpServers()).find(
    (row) => row.config.transport === "http" && row.config.url === HF_MCP_URL,
  );
  if (!server || server.config.transport !== "http") return null;
  const header = server.config.headers?.Authorization ?? "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  return token || null;
}
