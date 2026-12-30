import { z } from "zod";
import { auth } from "@/lib/auth/server";
import { getModelConfig } from "@/lib/db/modelConfigs";
import { isLocalAiModel, localAiFetch } from "@/lib/feri/local-ai";
import { buildTalkerMessages, parseTalkerResponse } from "@/lib/feri/voice-talker";

const TurnSchema = z.object({
  role: z.enum(["user", "assistant"]),
  text: z.string().max(600),
});

const TalkerRequestSchema = z.object({
  modelConfigId: z.string().min(1),
  utterance: z.string().trim().min(1).max(2000),
  activeTask: z.string().max(1000).optional(),
  runningTool: z.string().max(200).nullable().optional(),
  completedTools: z.array(z.string().max(200)).max(20).optional(),
  partialReply: z.string().max(2000).optional(),
  recentChat: z.array(TurnSchema).max(8).optional(),
  talkerHistory: z.array(TurnSchema).max(12).optional(),
  skydiveEnabled: z.boolean().optional(),
  queuedTasks: z.array(z.string().max(500)).max(6).optional(),
});

export async function POST(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });

  let rawBody: unknown;
  try {
    rawBody = await req.json();
  } catch {
    return Response.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const parsed = TalkerRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return Response.json({ error: "Invalid request" }, { status: 400 });
  }

  const config = await getModelConfig(parsed.data.modelConfigId);
  if (!config || !isLocalAiModel(config.baseUrl)) {
    return Response.json({ ok: false, fallback: true });
  }

  const messages = buildTalkerMessages(parsed.data);
  try {
    const response = await localAiFetch("/v1/chat/completions", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: config.model,
        messages,
        max_tokens: 120,
        temperature: 0.35,
        stream: false,
        chat_template_kwargs: { enable_thinking: false },
      }),
      signal: AbortSignal.timeout(12_000),
    });

    if (!response.ok) {
      return Response.json({ ok: false, fallback: true });
    }

    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: unknown } }>;
    };
    const content = data?.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) {
      return Response.json({ ok: false, fallback: true });
    }

    const result = parseTalkerResponse(content, parsed.data.utterance);
    return Response.json({ ok: true, ...result });
  } catch {
    return Response.json({ ok: false, fallback: true });
  }
}
