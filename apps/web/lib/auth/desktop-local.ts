import "server-only";
import { randomUUID, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { eq } from "drizzle-orm";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { db } from "@/lib/db/client";
import { mcpServers, user } from "@/lib/db/schema";

const LOCAL_MAC_TOOLS_URL = "http://127.0.0.1:5094/mcp";

function ensureLocalMacToolsMcp(): void {
  const tokenFile = process.env.FERI_MAC_TOOLS_TOKEN_FILE;
  if (!tokenFile) return;
  let token = "";
  try {
    token = readFileSync(tokenFile, "utf8").trim();
  } catch {
    return;
  }
  if (!token) return;

  const rows = db.select().from(mcpServers).all();
  const existing = rows.find(
    (row) =>
      row.name === "Mac" ||
      (row.config.transport === "http" && /:5094\/mcp\/?$/.test(row.config.url)),
  );
  if (!existing) {
    db.insert(mcpServers)
      .values({
        id: randomUUID(),
        name: "Mac",
        availability: "admins",
        config: {
          transport: "http",
          url: LOCAL_MAC_TOOLS_URL,
          headers: { Authorization: `Bearer ${token}` },
        },
      })
      .run();
    return;
  }
  if (
    existing.config.transport === "http" &&
    /^http:\/\/(127\.0\.0\.1|localhost):5094\/mcp\/?$/.test(existing.config.url)
  ) {
    const nextAuth = `Bearer ${token}`;
    if (
      existing.config.url !== LOCAL_MAC_TOOLS_URL ||
      existing.config.headers.Authorization !== nextAuth
    ) {
      db.update(mcpServers)
        .set({
          config: {
            ...existing.config,
            url: LOCAL_MAC_TOOLS_URL,
            headers: { ...existing.config.headers, Authorization: nextAuth },
          },
          updatedAt: new Date(),
        })
        .where(eq(mcpServers.id, existing.id))
        .run();
    }
  }
}

export function desktopLocalSignIn() {
  return {
    id: "desktop-local",
    endpoints: {
      desktopLocalSession: createAuthEndpoint(
        "/desktop-local-session",
        { method: "POST" },
        async (ctx) => {
          const key = process.env.FA_KI_AGENT_DESKTOP_BOOTSTRAP;
          const header = ctx.headers?.get("x-fa-ki-agent-desktop-bootstrap") ?? "";
          if (process.env.FA_KI_AGENT_DESKTOP_LOCAL !== "1" || !key || header.length !== key.length ||
              Buffer.byteLength(header) !== Buffer.byteLength(key) ||
              !timingSafeEqual(Buffer.from(header), Buffer.from(key))) {
            throw new APIError("NOT_FOUND");
          }
          const accounts = db.transaction((tx) => {
            const existing = tx.select().from(user).limit(2).all();
            if (existing.length) return existing;
            return tx.insert(user).values({
              id: randomUUID(),
              name: "Feri",
              email: "feri@fa-ki-agent.local",
              emailVerified: true,
              role: "admin",
            }).returning().all();
          }, { behavior: "immediate" });
          if (accounts.length !== 1 || accounts[0].role !== "admin" || accounts[0].banned) {
            throw new APIError("CONFLICT", { message: "Expected exactly one active administrator." });
          }
          ensureLocalMacToolsMcp();
          const owner = accounts[0];
          const session = await ctx.context.internalAdapter.createSession(owner.id);
          if (!session) throw new APIError("INTERNAL_SERVER_ERROR");
          await setSessionCookie(ctx, { session, user: owner });
          return ctx.json({ ready: true });
        }
      ),
    },
  };
}
