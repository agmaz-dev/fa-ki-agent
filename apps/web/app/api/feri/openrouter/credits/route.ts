import { auth } from "@/lib/auth/server";
import { OPENROUTER_URL, openRouterKey } from "@/lib/feri/openrouter";

/** FA KI Agent: remaining OpenRouter credit and today's spend, in dollars. */
export async function GET(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const key = await openRouterKey();
  if (!key) return Response.json({ hasKey: false });
  const headers = { Authorization: `Bearer ${key}` };
  try {
    const [credits, info] = await Promise.all([
      fetch(`${OPENROUTER_URL}/credits`, { headers, cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
      fetch(`${OPENROUTER_URL}/key`, { headers, cache: "no-store" }).then((r) => (r.ok ? r.json() : null)),
    ]);
    const total = credits?.data?.total_credits;
    const used = credits?.data?.total_usage;
    return Response.json({
      hasKey: true,
      remaining: typeof total === "number" && typeof used === "number" ? Math.max(0, total - used) : null,
      today: typeof info?.data?.usage_daily === "number" ? info.data.usage_daily : null,
    });
  } catch {
    return Response.json({ hasKey: true, remaining: null, today: null });
  }
}
