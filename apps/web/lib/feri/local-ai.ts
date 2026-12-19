import "server-only";
import { readFileSync } from "node:fs";
import { readFeriSettings } from "@/lib/feri/settings";

/** Where the Mac's local AI service is reachable from this server. */
export function localAiConnection(): { url: string; token: string } {
  if (process.env.FA_KI_AGENT_DESKTOP_LOCAL === "1") {
    const file = process.env.FERI_LOCAL_AI_TOKEN_FILE;
    let token = "";
    if (file) {
      try {
        token = readFileSync(file, "utf8").trim();
      } catch {
        // The local service may not have been provisioned on this Mac yet.
      }
    }
    return { url: "http://127.0.0.1:5095", token };
  }
  const stored = readFeriSettings().localAi ?? {};
  return {
    url: (process.env.FERI_LOCAL_AI_URL ?? stored.url ?? "http://127.0.0.1:5095").replace(/\/$/, ""),
    token: process.env.FERI_LOCAL_AI_TOKEN ?? stored.token ?? "",
  };
}

export async function localAiFetch(pathname: string, init: RequestInit = {}): Promise<Response> {
  const { url, token } = localAiConnection();
  const headers = new Headers(init.headers);
  if (token) headers.set("Authorization", `Bearer ${token}`);
  return fetch(`${url}${pathname}`, { ...init, headers, cache: "no-store" });
}

/** Local model configs point at the Mac service; their model id is the folder path. */
export function isLocalAiModel(baseUrl: string): boolean {
  return /:5095\/v1\/?$/.test(baseUrl);
}
