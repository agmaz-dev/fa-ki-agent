import fs from "node:fs";
import { z } from "zod";
import { requireFeriAdmin } from "@/lib/feri/auth";
import { isLocalAiModel, localAiConnection } from "@/lib/feri/local-ai";
import { createModelConfig, deleteModelConfig, listModelConfigs } from "@/lib/db/modelConfigs";
import { localContextWindows, syncLocalContextWindows } from "@/lib/feri/local-context";
import { ModelConfigSchema } from "@/lib/model-config/schema";

async function listActiveModelConfigs() {
  const rows = await listModelConfigs();
  const kept = [];
  for (const row of rows) {
    if (isLocalAiModel(row.baseUrl) && row.model.startsWith("/") && !fs.existsSync(row.model)) {
      await deleteModelConfig(row.id).catch(() => undefined);
      continue;
    }
    kept.push(row);
  }
  return kept;
}

const Body = z.object({
  path: z.string().min(1),
  label: z.string().min(1),
  vision: z.boolean().optional(),
  thinking: z.boolean().optional(),
  contextWindow: z.number().int().positive().optional(),
});

export async function GET(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  await syncLocalContextWindows().catch(() => undefined);
  const rows = await listActiveModelConfigs();
  return Response.json({
    registered: rows.filter((row) => isLocalAiModel(row.baseUrl)).map((row) => ({ id: row.id, path: row.model, label: row.label })),
  });
}

export async function POST(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid input" }, { status: 400 });
  const rows = await listModelConfigs();
  const existing = rows.find((row) => isLocalAiModel(row.baseUrl) && row.model === parsed.data.path);
  if (existing) return Response.json({ id: existing.id });
  const { url, token } = localAiConnection();
  const input = ModelConfigSchema.parse({
    providerId: "custom",
    apiFormat: "openai-chat",
    baseUrl: `${url}/v1`,
    apiKey: token || null,
    label: parsed.data.label,
    model: parsed.data.path,
    modelType: "chat",
    toolCallingEnabled: true,
    contextWindow:
      parsed.data.contextWindow ??
      (await localContextWindows().catch(() => new Map<string, number>())).get(parsed.data.path) ??
      32768,
    discoveredCapabilities: {
      toolCalling: true,
      attachment: !!parsed.data.vision,
      inputModalities: parsed.data.vision ? ["text", "image"] : ["text"],
      reasoning: !!parsed.data.thinking,
    },
  });
  const row = await createModelConfig(input);
  return Response.json({ id: row.id }, { status: 201 });
}

export async function DELETE(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const { path } = (await req.json().catch(() => ({}))) as { path?: string };
  const rows = await listModelConfigs();
  for (const row of rows.filter((r) => isLocalAiModel(r.baseUrl) && r.model === path)) {
    await deleteModelConfig(row.id);
  }
  return Response.json({ ok: true });
}
