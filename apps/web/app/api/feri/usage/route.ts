import { and, eq, gte, sql } from "drizzle-orm";
import { auth } from "@/lib/auth/server";
import { db } from "@/lib/db/client";
import { generationUsage } from "@/lib/db/schema";

/** FA KI Agent: tokens and cost for the usage page, from recorded generations. */
export async function GET(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const range = new URL(req.url).searchParams.get("range") ?? "30";
  const days = range === "7" ? 7 : range === "all" ? null : 30;
  const from = days ? new Date(Date.now() - days * 86_400_000) : new Date(0);
  const where = and(eq(generationUsage.userId, session.user.id), gte(generationUsage.occurredAt, from));

  const totals = db
    .select({
      input: sql<number>`coalesce(sum(${generationUsage.inputTokens}), 0)`,
      output: sql<number>`coalesce(sum(${generationUsage.outputTokens}), 0)`,
      cost: sql<number>`coalesce(sum(${generationUsage.totalCostNanoUsd}), 0)`,
      answers: sql<number>`sum(case when ${generationUsage.context} = 'chat' then 1 else 0 end)`,
      chats: sql<number>`count(distinct ${generationUsage.chatId})`,
    })
    .from(generationUsage)
    .where(where)
    .get();

  const first = db
    .select({ at: sql<number>`min(${generationUsage.occurredAt})` })
    .from(generationUsage)
    .where(eq(generationUsage.userId, session.user.id))
    .get();

  const day = sql<string>`strftime('%Y-%m-%d', ${generationUsage.occurredAt} / 1000, 'unixepoch', 'localtime')`;
  const perDay = db
    .select({ day, tokens: sql<number>`coalesce(sum(${generationUsage.totalTokens}), 0)` })
    .from(generationUsage)
    .where(where)
    .groupBy(day)
    .orderBy(day)
    .all();

  const byModel = db
    .select({
      providerId: generationUsage.providerId,
      model: generationUsage.model,
      input: sql<number>`coalesce(sum(${generationUsage.inputTokens}), 0)`,
      output: sql<number>`coalesce(sum(${generationUsage.outputTokens}), 0)`,
      cost: sql<number>`coalesce(sum(${generationUsage.totalCostNanoUsd}), 0)`,
    })
    .from(generationUsage)
    .where(where)
    .groupBy(generationUsage.providerId, generationUsage.model)
    .orderBy(sql`sum(${generationUsage.totalTokens}) desc`)
    .all();

  return Response.json({
    since: first?.at ? new Date(first.at).toISOString() : null,
    totals: {
      input: totals?.input ?? 0,
      output: totals?.output ?? 0,
      costUsd: (totals?.cost ?? 0) / 1e9,
      answers: totals?.answers ?? 0,
      chats: totals?.chats ?? 0,
    },
    days: perDay,
    byModel: byModel.map((row) => ({ ...row, costUsd: row.cost / 1e9 })),
  });
}
