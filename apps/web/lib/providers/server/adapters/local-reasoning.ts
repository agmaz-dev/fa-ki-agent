import type { ChatReasoningLevel } from "@fa-ki-agent/shared";
import {
  legacyReasoningFields,
  mergeRequestFields,
  type ReasoningRequestFields,
} from "@/lib/model-config/reasoning-override";

export function applyLocalReasoningLevel(
  body: Record<string, unknown>,
  level: ChatReasoningLevel | undefined,
  requestFields?: ReasoningRequestFields,
): Record<string, unknown> {
  if (!level || level === "default") return body;
  return mergeRequestFields(body, requestFields ?? legacyReasoningFields(level));
}

/**
 * Vision-capable local MLX models (e.g. Qwen4-35B, NemoChonk-Nano-95B) store
 * top-level `enable_thinking` / `reasoning_effort` for mlx-vlm, while oMLX
 * only reads `enable_thinking` inside `chat_template_kwargs`. Mirroring both
 * ensures oMLX and mlx-vlm both honor "off" and effort settings.
 */
export function withOmlxTemplateKwargs(
  fields: ReasoningRequestFields | undefined,
): ReasoningRequestFields | undefined {
  if (!fields) return fields;
  const hasTopEnable = typeof fields.enable_thinking === "boolean";
  const hasTopEffort = typeof fields.reasoning_effort === "string";
  if (!hasTopEnable && !hasTopEffort) return fields;

  const existingKwargs =
    fields.chat_template_kwargs &&
    typeof fields.chat_template_kwargs === "object" &&
    !Array.isArray(fields.chat_template_kwargs)
      ? (fields.chat_template_kwargs as Record<string, unknown>)
      : {};

  const nextKwargs: Record<string, unknown> = { ...existingKwargs };
  if (hasTopEnable && !("enable_thinking" in nextKwargs)) {
    nextKwargs.enable_thinking = fields.enable_thinking;
  }
  if (hasTopEffort && !("reasoning_effort" in nextKwargs)) {
    nextKwargs.reasoning_effort = fields.reasoning_effort;
  }
  return {
    ...fields,
    chat_template_kwargs: nextKwargs,
  };
}
