"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import { SettingsChoiceGroup } from "@/components/settings/SettingsChoiceGroup";
import { SectionTitle } from "@/components/settings/feri/LocalModelsPanel";
import { apiUrl } from "@/lib/api-url";
import { useOpenRouterCredits, usd } from "@/lib/feri/credits";

type Range = "7" | "30" | "all";

interface Usage {
  since: string | null;
  totals: { input: number; output: number; costUsd: number; answers: number; chats: number };
  days: { day: string; tokens: number }[];
  byModel: { providerId: string; model: string; input: number; output: number; costUsd: number }[];
}

const num = (n: number) => Math.round(n).toLocaleString("de-DE");

function modelName(model: string) {
  return model.startsWith("/") ? model.split("/").pop()!.replace(/__/g, "/").split("/").pop()! : model.replace(/^[^/]+\//, "");
}

/** FA KI Agent: tokens and cost across chats, replacing the leaderboard. */
export function UsagePage() {
  const { t } = useTranslation();
  const [range, setRange] = useState<Range>("30");
  const [now] = useState(() => Date.now());
  const usage = useQuery({
    queryKey: ["feri", "usage", range],
    queryFn: async () => {
      const r = await fetch(apiUrl(`/api/feri/usage?range=${range}`));
      if (!r.ok) throw new Error(String(r.status));
      return (await r.json()) as Usage;
    },
  });
  const credits = useOpenRouterCredits();
  const data = usage.data;

  // Every day of the range, including quiet ones.
  const count = range === "7" ? 7 : range === "30" ? 30 : Math.min(90, Math.max(14, data?.days.length ?? 14));
  const byDay = new Map((data?.days ?? []).map((d) => [d.day, d.tokens]));
  const bars = Array.from({ length: count }, (_, i) => {
    const date = new Date(now - (count - 1 - i) * 86_400_000);
    const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
    return { date, tokens: byDay.get(key) ?? 0 };
  });
  const max = Math.max(1, ...bars.map((b) => b.tokens));

  const kind = (row: Usage["byModel"][number]) =>
    row.model.startsWith("/") ? t("feri.usage.kindLocal") : row.providerId === "openrouter" ? t("feri.usage.kindOpenRouter") : t("feri.usage.kindOther");
  const cost = (row: Usage["byModel"][number]) =>
    row.model.startsWith("/") || (row.costUsd === 0 && /:free$/.test(row.model)) ? t("feri.common.free") : usd(row.costUsd);

  const tile = (label: string, value: string, sub: string) => (
    <div className="rounded-xl border bg-card p-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</div>
      <div className="mt-0.5 text-xs text-muted-foreground">{sub}</div>
    </div>
  );

  const grid: React.CSSProperties = { display: "grid", gridTemplateColumns: "minmax(0,1fr) 110px 90px 90px 90px", columnGap: 8, alignItems: "center" };
  const since = data?.since ? new Date(data.since).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" }) : "–";
  const totalTokens = (data?.totals.input ?? 0) + (data?.totals.output ?? 0);

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 p-4 md:p-6 lg:p-8">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{t("feri.usage.title")}</h1>
          <p className="mt-1 text-sm text-muted-foreground">{t("feri.usage.description", { date: since })}</p>
        </div>
        <SettingsChoiceGroup
          label={t("feri.usage.title")}
          value={range}
          onValueChange={(v) => setRange(v as Range)}
          options={[
            { value: "7", label: t("feri.usage.days7") },
            { value: "30", label: t("feri.usage.days30") },
            { value: "all", label: t("feri.usage.all") },
          ]}
          className="w-auto"
        />
      </header>
      <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))" }}>
        {tile(t("feri.usage.totalTokens"), num(totalTokens), t("feri.usage.totalTokensSub", { input: num(data?.totals.input ?? 0), output: num(data?.totals.output ?? 0) }))}
        {tile(t("feri.usage.cost"), usd(data?.totals.costUsd ?? 0), t("feri.usage.costSub"))}
        {tile(t("feri.usage.answers"), num(data?.totals.answers ?? 0), t("feri.usage.answersSub", { count: data?.totals.chats ?? 0 }))}
        {tile(
          t("feri.usage.credit"),
          credits.data?.remaining != null ? usd(credits.data.remaining) : "–",
          credits.data?.hasKey ? t("feri.usage.creditSub") : t("feri.usage.creditUnknown"),
        )}
      </div>
      <section className="space-y-3">
        <SectionTitle title={t("feri.usage.history")} description={t("feri.usage.historyDescription")} />
        <div className="flex items-end gap-1 rounded-xl border bg-card px-4 pt-6 pb-3" style={{ height: 170 }}>
          {bars.map((b, i) => (
            <div key={i} className="flex min-w-0 flex-1 flex-col items-center gap-1" title={`${b.date.toLocaleDateString("de-DE")}: ${num(b.tokens)}`}>
              <div
                className="w-full rounded-t-sm"
                style={{ height: Math.max(b.tokens ? 3 : 1, Math.round((b.tokens / max) * 110)), background: "var(--primary)", opacity: i === bars.length - 1 ? 1 : b.tokens ? 0.7 : 0.15 }}
              />
              <span className="text-[10px] text-muted-foreground">
                {count <= 14 ? b.date.toLocaleDateString("de-DE", { weekday: "short" }).slice(0, 2) : i % Math.ceil(count / 10) === 0 ? b.date.getDate() : " "}
              </span>
            </div>
          ))}
        </div>
      </section>
      <section className="space-y-3">
        <SectionTitle title={t("feri.usage.byModel")} description={t("feri.usage.byModelDescription")} />
        <div className="overflow-hidden rounded-xl border bg-card">
          <div className="border-b px-4 py-2 text-[11px] font-medium text-muted-foreground" style={grid}>
            <span>{t("feri.usage.model")}</span>
            <span>{t("feri.usage.kind")}</span>
            <span className="text-right">{t("feri.chat.input")}</span>
            <span className="text-right">{t("feri.chat.output")}</span>
            <span className="text-right">{t("feri.usage.cost")}</span>
          </div>
          {(data?.byModel ?? []).length === 0 && <p className="px-4 py-6 text-center text-sm text-muted-foreground">{t("feri.usage.empty")}</p>}
          {(data?.byModel ?? []).map((row) => (
            <div key={`${row.providerId}:${row.model}`} className="border-b px-4 py-2.5 text-sm last:border-b-0" style={grid}>
              <span className="truncate" title={row.model}>{modelName(row.model)}</span>
              <span className="text-xs text-muted-foreground">{kind(row)}</span>
              <span className="text-right font-mono text-xs tabular-nums">{num(row.input)}</span>
              <span className="text-right font-mono text-xs tabular-nums">{num(row.output)}</span>
              <span className="text-right text-xs text-muted-foreground">{cost(row)}</span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
