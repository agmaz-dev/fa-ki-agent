"use client";

import { Check } from "lucide-react";
import { useTranslation } from "react-i18next";
import { cn } from "@/lib/utils";

/** FA KI Agent: small building blocks shared by the Feri settings pages. */

export const GREEN = "#4ade80";
export const GREY = "rgba(160,160,170,.45)";
export const BLUE = "#60a5fa";

export function StatusPill({ label, color }: { label: string; color: string }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border bg-card/60 px-1.5 py-0.5 font-mono text-[10px] font-medium leading-none text-muted-foreground">
      <span className="size-1.5 rounded-full" style={{ background: color }} aria-hidden="true" />
      <span>{label}</span>
    </span>
  );
}

export function CapChip({ label }: { label: string }) {
  return (
    <span className="rounded-full border bg-accent/50 px-1.5 py-0.5 text-[10px] font-medium leading-none text-muted-foreground">
      {label}
    </span>
  );
}

export function Initials({ text, className }: { text: string; className?: string }) {
  return (
    <div
      className={cn(
        "flex size-8 shrink-0 items-center justify-center rounded-md border bg-muted/30 text-[10px] font-semibold text-muted-foreground",
        className,
      )}
    >
      {text}
    </div>
  );
}

export function initialsOf(name: string): string {
  const letters = name.replace(/[^a-z0-9]/gi, "");
  return letters.slice(0, 2).toUpperCase() || "KI";
}

export interface ModelRow {
  key: string;
  ini: string;
  name: string;
  owner: React.ReactNode;
  id: string;
  caps: string;
  value: string;
  metric?: React.ReactNode;
  status?: React.ReactNode;
  action: React.ReactNode;
  query?: string;
}

const CAPS: [string, "vision" | "tools" | "thinking" | "code"][] = [
  ["v", "vision"],
  ["t", "tools"],
  ["d", "thinking"],
  ["c", "code"],
];

/** The model list used on Local models and in the OpenRouter catalog. */
export function ModelTable({
  rows,
  valueLabel,
  valueWidth,
  metricLabel,
  actionWidth,
  countLabel,
  bodyClassName,
  compact = false,
  empty,
}: {
  rows: ModelRow[];
  valueLabel: string;
  valueWidth: number;
  metricLabel?: string;
  actionWidth: number;
  countLabel?: string;
  bodyClassName?: string;
  compact?: boolean;
  empty?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const capabilityColumns = compact ? "40px 58px 46px 34px" : "repeat(4,68px)";
  const metricWidth = compact ? 88 : 128;
  const grid: React.CSSProperties = {
    display: "grid",
    gridTemplateColumns: `minmax(0,1fr) ${capabilityColumns} ${valueWidth}px ${metricLabel ? `${metricWidth}px ` : ""}${actionWidth}px`,
    columnGap: compact ? 6 : 8,
    alignItems: "center",
  };
  const minWidth = compact || !metricLabel ? "min-w-[640px]" : "min-w-[760px]";
  return (
    <div className="divide-y divide-border/70 overflow-x-auto border-y">
      <div className={cn(minWidth, "py-2 text-[11px] font-medium text-muted-foreground")} style={grid}>
        <span>{countLabel ?? t("feri.local.columns.model")}</span>
        {CAPS.map(([, key]) => (
          <span key={key} className="text-center">
            {t(`feri.local.columns.${key}`)}
          </span>
        ))}
        <span className="text-right">{valueLabel}</span>
        {metricLabel && <span className="text-right">{metricLabel}</span>}
        <span />
      </div>
      <div className={cn(minWidth, "divide-y divide-border/70", bodyClassName)}>
        {rows.length === 0 && empty}
        {rows.map((row) => (
          <div key={row.key} className={compact ? "py-2" : "py-3"} style={grid}>
            <div className={cn("flex min-w-0 items-start", compact ? "gap-2" : "gap-3")}>
              <Initials text={row.ini} className="mt-0.5" />
              <div className="min-w-0">
                <div className={cn("text-sm font-medium text-foreground", compact ? "[overflow-wrap:anywhere]" : "truncate")}>{row.name}</div>
                <div className={cn("flex min-w-0 items-center gap-x-2 gap-y-1 text-xs text-muted-foreground", compact ? "mt-0.5 flex-wrap" : "mt-1")}>
                  {row.status}
                  <span className="truncate">{row.owner}</span>
                </div>
                <div className={cn("mt-0.5 font-mono text-xs text-muted-foreground", compact ? "[overflow-wrap:anywhere]" : "truncate")} title={row.id}>
                  {row.id}
                </div>
              </div>
            </div>
            {CAPS.map(([letter, key]) => (
              <div key={key} className="flex justify-center">
                {row.caps.includes(letter) ? (
                  compact ? (
                    <span title={t(`feri.local.columns.${key}`)} className="text-muted-foreground">
                      <Check className="size-3.5" aria-hidden="true" />
                      <span className="sr-only">{t(`feri.local.columns.${key}`)}</span>
                    </span>
                  ) : <CapChip label={t(`feri.local.columns.${key}`)} />
                ) : (
                  <span className="text-xs text-muted-foreground/40">–</span>
                )}
              </div>
            ))}
            <div className="text-right text-xs tabular-nums text-muted-foreground">{row.value}</div>
            {metricLabel && <div className="text-right text-xs tabular-nums text-muted-foreground">{row.metric ?? "–"}</div>}
            <div className="flex justify-end">{row.action}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function OfflineNotice({ error }: { error: unknown }) {
  const { t } = useTranslation();
  if (!error) return null;
  const offline = (error as { offline?: boolean }).offline;
  return (
    <div className="rounded-lg border bg-muted/30 px-3 py-2.5 text-sm text-muted-foreground">
      {offline ? t("feri.common.serviceOffline") : t("feri.common.error", { message: (error as Error).message })}
    </div>
  );
}
