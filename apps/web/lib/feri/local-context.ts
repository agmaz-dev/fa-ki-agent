import "server-only";
import { listModelConfigs, setModelContextWindow } from "@/lib/db/modelConfigs";
import { isLocalAiModel, localAiFetch } from "@/lib/feri/local-ai";

type ModelWithContext = { path?: unknown; contextLength?: unknown };

/** Context window per model path, as the local AI service will run it. */
export async function localContextWindows(): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  for (const [pathname, key] of [["/api/models", "models"], ["/api/tuned", "tuned"]] as const) {
    const response = await localAiFetch(pathname);
    if (!response.ok) continue;
    const data = (await response.json()) as Record<string, ModelWithContext[] | undefined>;
    for (const model of data[key] ?? []) {
      if (typeof model.path === "string" && typeof model.contextLength === "number" && model.contextLength > 0) {
        out.set(model.path, Math.round(model.contextLength));
      }
    }
  }
  return out;
}

/** Keep the chat's context window for local models in step with the chosen setting. */
export async function syncLocalContextWindows(): Promise<void> {
  const windows = await localContextWindows();
  for (const row of await listModelConfigs()) {
    if (!isLocalAiModel(row.baseUrl)) continue;
    const wanted = windows.get(row.model);
    if (wanted && wanted !== row.contextWindow) setModelContextWindow(row.id, wanted);
  }
}
