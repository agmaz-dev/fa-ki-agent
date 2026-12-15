"use client";

import { useEffect, useRef } from "react";
import { useLocalModels, useRegisteredModels, useTunedModels } from "@/lib/feri/client";
import { useAutoRegister } from "@/lib/feri/useAutoRegister";
import { overrideFromControls } from "@/lib/model-config/reasoning-override";
import type { ReasoningOverride } from "@/lib/model-config/reasoning-override";
import type { LocalModel } from "@/lib/feri/client";
import { useAdminModelConfigs, useUpdateModelConfig } from "@/lib/queries/modelConfigs";

export function LocalModelRegistration() {
  const { data: downloaded } = useLocalModels();
  const { data: tuned } = useTunedModels();
  const { data: registered } = useRegisteredModels();
  const { data: configs } = useAdminModelConfigs();
  const { mutateAsync } = useUpdateModelConfig();
  const pending = useRef(new Set<string>());

  useAutoRegister([...(downloaded?.models ?? []), ...(tuned?.models ?? [])]);

  useEffect(() => {
    if (!registered || !configs) return;
    const idsByPath = new Map(registered.map(({ path, id }) => [path, id]));
    const configsById = new Map(configs.map((config) => [config.id, config]));

    for (const model of [...(downloaded?.models ?? []), ...(tuned?.models ?? [])]) {
      const current = configsById.get(idsByPath.get(model.path) ?? "");
      if (!current || pending.current.has(current.id)) continue;
      const detected = thinkingOverride(model);
      // Entries this component wrote before effort levels were read get the new levels.
      const stale = Boolean(detected && current.reasoningOverride
        && JSON.stringify(current.reasoningOverride) === JSON.stringify(legacyOverride(model))
        && JSON.stringify(detected) !== JSON.stringify(legacyOverride(model)));
      if (!stale && (current.reasoningOverride || current.resolvedCapabilities?.reasoningControls)) continue;

      const base = "base" in model ? configsById.get(idsByPath.get(model.base) ?? "") : undefined;
      const controls = base?.resolvedCapabilities?.reasoningControls;
      let reasoningOverride = stale ? undefined
        : controls ? base?.reasoningOverride ?? overrideFromControls(controls) : undefined;
      reasoningOverride ??= detected;
      if (!reasoningOverride) continue;

      pending.current.add(current.id);
      void mutateAsync({ id: current.id, input: { ...current, reasoningOverride } }).catch(() => {
        pending.current.delete(current.id);
      });
    }
  }, [configs, downloaded, mutateAsync, registered, tuned]);

  return null;
}

type ThinkingModel = Pick<LocalModel, "thinkingSwitch" | "thinkingToggle" | "thinkingEfforts">;

function requestFields(model: ThinkingModel, fields: Record<string, unknown>) {
  return model.thinkingSwitch === "vision" ? fields : { chat_template_kwargs: fields };
}

/** What older versions wrote for a model with a thinking switch. */
function legacyOverride(model: ThinkingModel): ReasoningOverride | undefined {
  if (!model.thinkingSwitch) return undefined;
  return {
    defaultLevel: "off",
    requests: {
      on: requestFields(model, { enable_thinking: true }),
      off: requestFields(model, { enable_thinking: false }),
    },
  };
}

/**
 * Thinking controls read from the model's own chat template, so any downloaded model works:
 * an enable_thinking switch gives Off/On, reasoning_effort levels give Low/Medium/High…,
 * and both together give Off plus the levels.
 */
export function thinkingOverride(model: ThinkingModel): ReasoningOverride | undefined {
  if (!model.thinkingSwitch) return undefined;
  const efforts = model.thinkingEfforts ?? [];
  const toggle = model.thinkingToggle ?? efforts.length === 0;
  if (efforts.length === 0) return toggle ? legacyOverride(model) : undefined;

  const requests: ReasoningOverride["requests"] = {};
  if (toggle) requests.off = requestFields(model, { enable_thinking: false });
  for (const effort of efforts) {
    requests[effort] = requestFields(model, toggle
      ? { enable_thinking: true, reasoning_effort: effort }
      : { reasoning_effort: effort });
  }
  const defaultLevel = toggle ? "off"
    : efforts.includes("medium") ? "medium" : efforts[Math.floor((efforts.length - 1) / 2)];
  return { defaultLevel, requests };
}
