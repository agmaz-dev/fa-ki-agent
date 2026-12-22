import { requireFeriAdmin } from "@/lib/feri/auth";
import { localAiFetch } from "@/lib/feri/local-ai";
import { huggingFaceToken } from "@/lib/feri/huggingface";
import { openRouterKey } from "@/lib/feri/openrouter";
import { syncLocalContextWindows } from "@/lib/feri/local-context";
import { readSkillPackages } from "@/lib/skills/imported";

type Params = { params: Promise<{ path: string[] }> };

async function forward(req: Request, { params }: Params, method: "GET" | "POST") {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const { path } = await params;
  const target = `/api/${path.map(encodeURIComponent).join("/")}${new URL(req.url).search}`;
  try {
    let body: ArrayBuffer | string | undefined = method === "POST" ? await req.arrayBuffer() : undefined;
    // Downloads sign in to Hugging Face with the connector token.
    if (body && target === "/api/download") {
      const token = await huggingFaceToken();
      if (token) body = JSON.stringify({ ...JSON.parse(new TextDecoder().decode(body)), hfToken: token });
    }
    // Team runs with an OpenRouter member use the saved key; the browser never sees it.
    if (body && target === "/api/team/start") {
      const key = await openRouterKey();
      body = JSON.stringify({
        ...JSON.parse(typeof body === "string" ? body : new TextDecoder().decode(body)),
        openrouterKey: key,
        importedSkills: readSkillPackages(guard.session.user.id).filter(bundle => bundle.enabled),
      });
    }
    const response = await localAiFetch(target, {
      method,
      body,
      headers: { "Content-Type": req.headers.get("content-type") ?? "application/json" },
    });
    // A new context window must also reach the chat, or it compacts or stops at the old limit.
    if (method === "POST" && target === "/api/settings" && response.ok) {
      await syncLocalContextWindows().catch(() => undefined);
    }
    return new Response(await response.arrayBuffer(), {
      status: response.status,
      headers: { "Content-Type": response.headers.get("content-type") ?? "application/json" },
    });
  } catch {
    return Response.json({ error: "offline" }, { status: 503 });
  }
}

export function GET(req: Request, ctx: Params) {
  return forward(req, ctx, "GET");
}

export function POST(req: Request, ctx: Params) {
  return forward(req, ctx, "POST");
}
