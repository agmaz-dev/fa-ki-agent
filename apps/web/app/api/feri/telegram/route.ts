import { auth } from "@/lib/auth/server";
import { sendTelegram } from "@/lib/feri/telegram";

/** FA KI Agent: a short notice to the phone, e.g. when fine-tuning is done. */
export async function POST(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { text } = (await req.json().catch(() => ({}))) as { text?: unknown };
  if (typeof text !== "string" || !text.trim()) return Response.json({ ok: false }, { status: 400 });
  return Response.json({ ok: await sendTelegram(text.slice(0, 1000)) });
}
