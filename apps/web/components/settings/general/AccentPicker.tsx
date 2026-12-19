"use client";

import { Radio } from "@base-ui/react/radio";
import { useTranslation } from "react-i18next";
import { ACCENT_OPTIONS, DEFAULT_ACCENT_ID, resolveAccentId } from "@fa-ki-agent/shared";
import { RadioGroup } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { ACCENT_STORAGE_KEY } from "@/lib/accent";
import { useLocalStorage } from "@/lib/useLocalStorage";

export function AccentPicker() {
  const { t } = useTranslation();
  const [accent, setAccent] = useLocalStorage(ACCENT_STORAGE_KEY, DEFAULT_ACCENT_ID);
  return (
    <div className="flex w-full justify-end">
      <RadioGroup
        aria-label={t("settings.appearance.accent.title")}
        value={resolveAccentId(accent)}
        onValueChange={(value) => setAccent(resolveAccentId(value))}
        className="grid grid-cols-7 gap-2"
      >
        {ACCENT_OPTIONS.map(({ id, swatch }) => (
          <Radio.Root
            key={id}
            value={id}
            title={t(`accent.${id}`)}
            aria-label={t(`accent.${id}`)}
            className="flex size-7 cursor-pointer items-center justify-center rounded-full border-2 border-transparent motion-colors outline-hidden hover:scale-105 focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-offset-2 focus-visible:outline-ring data-checked:border-ring forced-colors:focus-visible:outline-[Highlight]"
          >
            <span
              aria-hidden="true"
              className={cn(
                "size-[18px] rounded-full",
                id === "anthrazit" && "ring-1 ring-inset ring-white/25",
              )}
              style={{ backgroundColor: swatch }}
            />
          </Radio.Root>
        ))}
      </RadioGroup>
    </div>
  );
}
