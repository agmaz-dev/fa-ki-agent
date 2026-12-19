"use client";

import { Menu } from "@base-ui/react/menu";
import { useTranslation } from "react-i18next";
import { Brain, Check, ChevronDown } from "lucide-react";
import type { ChatReasoningLevel, ModelReasoningControls, ModelReasoningLevel } from "@fa-ki-agent/shared";
import { Button } from "@/components/ui/button";
import { motionClasses } from "@/lib/motion";
import { cn } from "@/lib/utils";

type Step = "off" | "low" | "medium" | "high";
const STEPS: Step[] = ["off", "low", "medium", "high"];

/** Which request level a step sends, or null when the model has nothing that fits. */
function levelFor(step: Step, controls: ModelReasoningControls | undefined): ModelReasoningLevel | null {
  if (!controls) return null;
  const efforts = controls.efforts ?? [];
  if (step === "off") return controls.toggle ? "off" : null;
  if (!efforts.length) return controls.toggle || controls.defaultLevel === "on" ? "on" : null;
  const wanted: Record<Exclude<Step, "off">, ModelReasoningLevel[]> = {
    low: ["low", "minimal", "medium"],
    medium: ["medium", "low", "high"],
    high: ["high", "xhigh", "max", "medium"],
  };
  return wanted[step].find((level) => efforts.includes(level as never)) ?? null;
}

function stepOf(level: ModelReasoningLevel | null): Step {
  if (!level || level === "on") return "medium";
  if (level === "off") return "off";
  if (level === "minimal" || level === "low") return "low";
  if (level === "medium") return "medium";
  return "high";
}

/** FA KI Agent: thinking as Off / Low / Medium / High, next to the + button. */
export function ThinkButton({
  controls,
  level,
  onSelect,
  disabled,
}: {
  controls: ModelReasoningControls | undefined;
  level: ChatReasoningLevel;
  onSelect: (level: ModelReasoningLevel) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const effective = controls ? (level === "default" ? controls.defaultLevel : level) : null;
  const current = controls ? stepOf(effective) : null;
  const label = current === null ? t("feri.chat.think") : current === "off" ? t("feri.chat.thinkOff") : t(`feri.chat.levels.${current}`);

  return (
    <Menu.Root>
      <Menu.Trigger
        render={
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-8 shrink-0 gap-1.5 rounded-full px-2.5 text-muted-foreground hover:text-foreground max-md:px-1.5"
            disabled={disabled || !controls}
            aria-label={label}
          />
        }
      >
        <Brain className="size-3.5" />
        <span className="max-md:hidden">{label}</span>
        <ChevronDown className="size-3 max-md:hidden" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner side="top" align="start" sideOffset={8}>
          <Menu.Popup className={cn("z-50 w-[250px] rounded-lg border bg-popover p-1 text-popover-foreground shadow-md outline-none", motionClasses.popup)}>
            <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{t("feri.chat.think")}</div>
            {STEPS.map((step) => {
              const target = levelFor(step, controls);
              return (
                <Menu.Item
                  key={step}
                  disabled={!target}
                  onClick={() => target && onSelect(target)}
                  className="flex cursor-pointer items-start gap-2 rounded-md px-2 py-1.5 outline-none data-[disabled]:cursor-default data-[disabled]:opacity-40 data-[highlighted]:bg-accent"
                >
                  <span className="mt-0.5 size-3.5 shrink-0">{step === current && <Check className="size-3.5" />}</span>
                  <span>
                    <span className="block text-sm">{t(`feri.chat.levels.${step}`)}</span>
                    <span className="block text-xs text-muted-foreground">{t(`feri.chat.levelHints.${step}`)}</span>
                  </span>
                </Menu.Item>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
