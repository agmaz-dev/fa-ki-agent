import { z } from "zod";
import { requireFeriAdmin } from "@/lib/feri/auth";
import { OPENROUTER_URL, openRouterKey } from "@/lib/feri/openrouter";
import { createModelConfig, listModelConfigs } from "@/lib/db/modelConfigs";
import { ModelConfigSchema } from "@/lib/model-config/schema";

const Body = z.object({
  model: z.string().min(1),
  label: z.string().min(1),
  vision: z.boolean().optional(),
  tools: z.boolean().optional(),
  thinking: z.boolean().optional(),
  contextWindow: z.number().int().positive().optional(),
  pricing: z.object({ input: z.number(), output: z.number() }).optional(),
});

/** FA KI Agent: adds an OpenRouter model with one click. */
export async function POST(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const parsed = Body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return Response.json({ error: "Invalid input" }, { status: 400 });
  const key = await openRouterKey();
  if (!key) return Response.json({ error: "no key" }, { status: 400 });
  const existing = (await listModelConfigs()).find(
    (row) => row.providerId === "openrouter" && row.model === parsed.data.model,
  );
  if (existing) return Response.json({ id: existing.id });
  const d = parsed.data;
  const checked = ModelConfigSchema.safeParse({
    providerId: "openrouter",
    apiFormat: "auto",
    baseUrl: OPENROUTER_URL,
    apiKey: key,
    label: d.label,
    model: d.model,
    modelType: "chat",
    toolCallingEnabled: true,
    contextWindow: d.contextWindow ?? null,
    pricing: d.pricing ? { input: d.pricing.input, output: d.pricing.output, cacheRead: 0, cacheWrite: 0 } : null,
    discoveredCapabilities: {
      toolCalling: d.tools ?? true,
      attachment: !!d.vision,
      inputModalities: d.vision ? ["text", "image"] : ["text"],
      reasoning: !!d.thinking,
    },
  });
  if (!checked.success) {
    return Response.json({ error: checked.error.issues.map((issue) => issue.message).join(", ") }, { status: 400 });
  }
  const row = await createModelConfig(checked.data);
  return Response.json({ id: row.id }, { status: 201 });
}
