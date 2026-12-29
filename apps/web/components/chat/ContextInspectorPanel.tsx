"use client";

import { useMemo, useRef, useState } from "react";
import type { UIMessage } from "ai";
import {
  Archive,
  Brain,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Ellipsis,
  FileText,
  FolderGit2,
  ListTree,
  MessageSquare,
  Minimize2,
  SlidersHorizontal,
  Terminal,
  Wrench,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useFormatLocale } from "@/components/I18nProvider";
import { Button } from "@/components/ui/button";
import {
  formatCompactTokens,
  inspectChatContext,
  type ContextCategoryId,
  type ContextCategorySummary,
  type ContextItemDetail,
  type ContextTurnPoint,
} from "@/lib/chat/context-inspector";
import { getContextMeterValues } from "@/lib/chat/context-meter";
import { formatDuration, formatInteger, formatTps, type StoredMessageStats } from "@/lib/chat/stats";
import { useOpenRouterCredits, usd } from "@/lib/feri/credits";
import type { UsageTotals } from "@/lib/usage/types";
import { cn } from "@/lib/utils";
import { SidePanel, SidePanelHeader } from "./SidePanel";

interface ContextInspectorPanelProps {
  chatId: string;
  messages: readonly UIMessage[];
  storedStats: StoredMessageStats;
  contextUsage?: { usedTokens: number; contextWindow?: number };
  sessionUsage?: UsageTotals;
  projectName?: string;
  modelName?: string;
  streaming?: boolean;
  onCompact?: () => void;
  onClose: () => void;
}

type ChartMode = "delta" | "total" | "cache";

interface CategoryVisual {
  icon: typeof Terminal;
  tileBg: string;
  tileBorder: string;
  barColor: string;
  dotColor: string;
  textColor: string;
}

const CATEGORY_VISUALS: Record<ContextCategoryId, CategoryVisual> = {
  shell: {
    icon: Terminal,
    tileBg: "bg-emerald-500/15 hover:bg-emerald-500/22 dark:bg-emerald-950/70 dark:hover:bg-emerald-900/70",
    tileBorder: "border-emerald-500/30 dark:border-emerald-700/50",
    barColor: "bg-emerald-500",
    dotColor: "text-emerald-500",
    textColor: "text-emerald-700 dark:text-emerald-200",
  },
  thinking: {
    icon: Brain,
    tileBg: "bg-amber-500/15 hover:bg-amber-500/22 dark:bg-amber-950/60 dark:hover:bg-amber-900/60",
    tileBorder: "border-amber-500/30 dark:border-amber-700/50",
    barColor: "bg-amber-400",
    dotColor: "text-amber-400",
    textColor: "text-amber-700 dark:text-amber-200",
  },
  files: {
    icon: FileText,
    tileBg: "bg-sky-500/15 hover:bg-sky-500/22 dark:bg-slate-800/80 dark:hover:bg-slate-700/80",
    tileBorder: "border-sky-500/30 dark:border-sky-700/40",
    barColor: "bg-sky-400",
    dotColor: "text-sky-400",
    textColor: "text-sky-700 dark:text-sky-200",
  },
  checkpoint: {
    icon: Archive,
    tileBg: "bg-slate-500/15 hover:bg-slate-500/22 dark:bg-zinc-800/80 dark:hover:bg-zinc-700/80",
    tileBorder: "border-slate-500/30 dark:border-zinc-600/50",
    barColor: "bg-slate-400",
    dotColor: "text-slate-400",
    textColor: "text-slate-700 dark:text-zinc-200",
  },
  tools: {
    icon: Wrench,
    tileBg: "bg-violet-500/15 hover:bg-violet-500/22 dark:bg-violet-950/60 dark:hover:bg-violet-900/60",
    tileBorder: "border-violet-500/30 dark:border-violet-700/40",
    barColor: "bg-violet-400",
    dotColor: "text-violet-400",
    textColor: "text-violet-700 dark:text-violet-200",
  },
  messages: {
    icon: MessageSquare,
    tileBg: "bg-zinc-500/12 hover:bg-zinc-500/20 dark:bg-zinc-800/60 dark:hover:bg-zinc-700/60",
    tileBorder: "border-zinc-500/25 dark:border-zinc-700/50",
    barColor: "bg-zinc-400",
    dotColor: "text-zinc-400",
    textColor: "text-zinc-700 dark:text-zinc-200",
  },
  system: {
    icon: SlidersHorizontal,
    tileBg: "bg-fuchsia-500/12 hover:bg-fuchsia-500/20 dark:bg-fuchsia-950/50 dark:hover:bg-fuchsia-900/50",
    tileBorder: "border-fuchsia-500/25 dark:border-fuchsia-800/40",
    barColor: "bg-fuchsia-400",
    dotColor: "text-fuchsia-400",
    textColor: "text-fuchsia-700 dark:text-fuchsia-200",
  },
  toolCatalog: {
    icon: ListTree,
    tileBg: "bg-indigo-500/12 hover:bg-indigo-500/20 dark:bg-indigo-950/50 dark:hover:bg-indigo-900/50",
    tileBorder: "border-indigo-500/25 dark:border-indigo-800/40",
    barColor: "bg-indigo-400",
    dotColor: "text-indigo-400",
    textColor: "text-indigo-700 dark:text-indigo-200",
  },
  projectRules: {
    icon: FolderGit2,
    tileBg: "bg-teal-500/12 hover:bg-teal-500/20 dark:bg-teal-950/50 dark:hover:bg-teal-900/50",
    tileBorder: "border-teal-500/25 dark:border-teal-800/40",
    barColor: "bg-teal-400",
    dotColor: "text-teal-400",
    textColor: "text-teal-700 dark:text-teal-200",
  },
  unallocated: {
    icon: Ellipsis,
    tileBg: "bg-muted/60 hover:bg-muted dark:bg-zinc-900/70 dark:hover:bg-zinc-800/70",
    tileBorder: "border-border",
    barColor: "bg-muted-foreground/50",
    dotColor: "text-muted-foreground",
    textColor: "text-muted-foreground",
  },
};

function formatPercent(pct: number): string {
  if (pct > 0 && pct < 0.1) return "<0.1%";
  if (pct < 1) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

function SmallContextRing({ percent }: { percent: number }) {
  const clamped = Math.max(0, Math.min(100, percent));
  return (
    <svg viewBox="0 0 20 20" aria-hidden="true" className="size-4 shrink-0">
      <circle
        cx="10"
        cy="10"
        r="7.5"
        className="fill-none stroke-border"
        strokeWidth="2.5"
      />
      <circle
        cx="10"
        cy="10"
        r="7.5"
        pathLength="100"
        className="fill-none stroke-current"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeDasharray="100"
        strokeDashoffset={100 - clamped}
        transform="rotate(-90 10 10)"
      />
    </svg>
  );
}

export function ContextInspectorPanel({
  chatId,
  messages,
  storedStats,
  contextUsage,
  sessionUsage,
  projectName,
  modelName,
  streaming = false,
  onCompact,
  onClose,
}: ContextInspectorPanelProps) {
  const { t } = useTranslation();
  const locale = useFormatLocale();
  const credits = useOpenRouterCredits();

  const inspection = useMemo(
    () =>
      inspectChatContext({
        messages,
        storedStats,
        contextUsage,
        sessionUsage,
        projectName,
        modelName,
      }),
    [messages, storedStats, contextUsage, sessionUsage, projectName, modelName],
  );

  const [chartMode, setChartMode] = useState<ChartMode>("delta");
  const [selectedTurn, setSelectedTurn] = useState<number | null>(null);
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});
  const [expandedItems, setExpandedItems] = useState<Record<string, boolean>>({});
  const [sortBySize, setSortBySize] = useState(true);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLDivElement | null>>({});

  const meter = getContextMeterValues(
    inspection.usedTokens,
    inspection.contextWindow,
  );

  const treemapCategories = useMemo(
    () =>
      [...inspection.categories]
        .filter((cat) => cat.tokens > 0)
        .sort((a, b) => b.tokens - a.tokens),
    [inspection.categories],
  );

  const toggleCategory = (id: ContextCategoryId) => {
    setExpandedCategories((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const focusCategory = (id: ContextCategoryId) => {
    setExpandedCategories((prev) => ({ ...prev, [id]: true }));
    const node = rowRefs.current[id];
    if (node) {
      node.scrollIntoView({ behavior: "smooth", block: "nearest" });
    }
  };

  const toggleItem = (id: string) => {
    setExpandedItems((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleCopy = (item: ContextItemDetail) => {
    const payload =
      item.inputText || item.outputText
        ? [
            item.inputText ? `Input:\n${item.inputText}` : "",
            item.outputText ? `Output:\n${item.outputText}` : "",
          ]
            .filter(Boolean)
            .join("\n\n")
        : item.content;
    void navigator.clipboard?.writeText(payload).then(() => {
      setCopiedId(item.id);
      window.setTimeout(() => {
        setCopiedId((cur) => (cur === item.id ? null : cur));
      }, 1500);
    });
  };

  const handleDownloadRaw = () => {
    const blob = new Blob(
      [
        JSON.stringify(
          {
            chatId,
            modelName,
            projectName,
            exportedAt: new Date().toISOString(),
            ...inspection,
          },
          null,
          2,
        ),
      ],
      { type: "application/json;charset=utf-8" },
    );
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `context-${chatId.slice(0, 12)}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const activeTurn: ContextTurnPoint | undefined =
    selectedTurn !== null
      ? inspection.turns.find((pt) => pt.turnNumber === selectedTurn)
      : undefined;

  const chartMax = useMemo(() => {
    if (inspection.turns.length === 0) return 1;
    return Math.max(
      1,
      ...inspection.turns.map((pt) => {
        if (chartMode === "delta") return pt.deltaTokens;
        if (chartMode === "total") return pt.totalTokens;
        return pt.cacheReadTokens;
      }),
    );
  }, [inspection.turns, chartMode]);

  const categoryLabel = (id: ContextCategoryId): string => {
    switch (id) {
      case "shell":
        return t("chat.contextInspector.categories.shell");
      case "thinking":
        return t("chat.contextInspector.categories.thinking");
      case "files":
        return t("chat.contextInspector.categories.files");
      case "checkpoint":
        return t("chat.contextInspector.categories.checkpoint");
      case "tools":
        return t("chat.contextInspector.categories.tools");
      case "messages":
        return t("chat.contextInspector.categories.messages");
      case "system":
        return t("chat.contextInspector.categories.system");
      case "toolCatalog":
        return t("chat.contextInspector.categories.toolCatalog");
      case "projectRules":
        return t("chat.contextInspector.categories.projectRules");
      case "unallocated":
        return t("chat.contextInspector.categories.unallocated");
    }
  };

  const renderCategoryRow = (cat: ContextCategorySummary) => {
    const visual = CATEGORY_VISUALS[cat.id];
    const Icon = visual.icon;
    const isOpen = Boolean(expandedCategories[cat.id]);
    const sortedItems = sortBySize
      ? [...cat.items].sort((a, b) => b.tokens - a.tokens)
      : cat.items;

    return (
      <div
        key={cat.id}
        ref={(el) => {
          rowRefs.current[cat.id] = el;
        }}
        className="rounded-md"
      >
        <button
          type="button"
          onClick={() => toggleCategory(cat.id)}
          aria-expanded={isOpen}
          className="group flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs motion-colors hover:bg-accent/70"
        >
          <span className="text-muted-foreground/70">
            {isOpen ? (
              <ChevronDown className="size-3.5" />
            ) : (
              <ChevronRight className="size-3.5" />
            )}
          </span>
          <Icon className={cn("size-3.5 shrink-0", visual.dotColor)} />
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">
            {categoryLabel(cat.id)}
          </span>
          <div className="hidden h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-muted sm:block">
            <div
              className={cn("h-full rounded-full", visual.barColor)}
              style={{ width: `${Math.max(cat.percentage > 0 ? 3 : 0, Math.min(100, cat.percentage))}%` }}
            />
          </div>
          <span
            className="w-12 shrink-0 text-right font-mono tabular-nums text-foreground"
            title={formatInteger(cat.tokens, locale)}
          >
            {formatCompactTokens(cat.tokens)}
          </span>
          <span className="w-11 shrink-0 text-right font-mono tabular-nums text-muted-foreground">
            {formatPercent(cat.percentage)}
          </span>
        </button>

        {isOpen && (
          <div className="mt-1 mb-2 ml-4 space-y-1 border-l border-border/70 pl-2.5">
            {sortedItems.length === 0 ? (
              <p className="py-1 text-xs text-muted-foreground">
                {t("chat.contextInspector.noItems")}
              </p>
            ) : (
              sortedItems.map((item) => {
                const itemOpen = Boolean(expandedItems[item.id]);
                const itemShare =
                  inspection.usedTokens > 0
                    ? (item.tokens / Math.max(1, inspection.usedTokens)) * 100
                    : 0;
                return (
                  <div
                    key={item.id}
                    className="overflow-hidden rounded-md border border-border/60 bg-muted/25"
                  >
                    <button
                      type="button"
                      onClick={() => toggleItem(item.id)}
                      aria-expanded={itemOpen}
                      className="flex w-full items-center gap-1.5 px-2 py-1.5 text-left text-[11px] motion-colors hover:bg-accent/60"
                    >
                      {itemOpen ? (
                        <ChevronDown className="size-3 shrink-0 text-muted-foreground" />
                      ) : (
                        <ChevronRight className="size-3 shrink-0 text-muted-foreground" />
                      )}
                      {item.turnNumber ? (
                        <span className="shrink-0 rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                          #{item.turnNumber}
                        </span>
                      ) : null}
                      <span className="min-w-0 flex-1 truncate text-foreground">
                        {item.title}
                      </span>
                      <span className="shrink-0 font-mono tabular-nums text-muted-foreground">
                        {formatCompactTokens(item.tokens)}
                      </span>
                      <span className="w-10 shrink-0 text-right font-mono tabular-nums text-muted-foreground/75">
                        {formatPercent(itemShare)}
                      </span>
                    </button>

                    {itemOpen && (
                      <div className="space-y-2 border-t border-border/60 bg-background/80 p-2 text-[11px]">
                        <div className="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                          <span className="truncate font-mono">
                            {item.subtitle ? `${item.subtitle} · ` : ""}
                            {t("chat.usage.tokensCount", {
                              count: formatInteger(item.tokens, locale),
                            })}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleCopy(item)}
                            className="inline-flex shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[10px] text-muted-foreground hover:bg-accent hover:text-foreground"
                            title={t("chat.contextInspector.copyContent")}
                          >
                            {copiedId === item.id ? (
                              <>
                                <Check className="size-3 text-emerald-500" />
                                <span>{t("chat.contextInspector.copied")}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="size-3" />
                                <span>{t("chat.contextInspector.copyContent")}</span>
                              </>
                            )}
                          </button>
                        </div>

                        {item.inputText || item.outputText ? (
                          <div className="space-y-1.5">
                            {item.inputText && (
                              <div>
                                <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                                  {t("chat.contextInspector.inputLabel")}
                                </div>
                                <pre className="max-h-40 overflow-auto rounded bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground">
                                  {item.inputText}
                                </pre>
                              </div>
                            )}
                            {item.outputText && (
                              <div>
                                <div className="mb-0.5 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                                  {t("chat.contextInspector.outputLabel")}
                                </div>
                                <pre className="max-h-56 overflow-auto rounded bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground">
                                  {item.outputText}
                                </pre>
                              </div>
                            )}
                          </div>
                        ) : (
                          <pre className="max-h-56 overflow-auto rounded bg-muted/60 p-2 font-mono text-[11px] leading-relaxed whitespace-pre-wrap break-words text-foreground">
                            {item.content}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        )}
      </div>
    );
  };

  const costUsd = sessionUsage?.totalCostNanoUsd ? sessionUsage.totalCostNanoUsd / 1e9 : 0;

  return (
    <SidePanel
      aria-label={t("chat.contextInspector.panelLabel")}
      data-context-panel=""
      variant="docked"
      onClose={onClose}
    >
      <SidePanelHeader>
        <span
          className={cn(
            "flex size-7 shrink-0 items-center justify-center rounded-md bg-muted",
            meter.critical
              ? "text-destructive"
              : meter.warning
                ? "text-[var(--context-warning)]"
                : "text-muted-foreground",
          )}
        >
          <SmallContextRing percent={meter.ringPercentage} />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-sm font-medium">
            {t("chat.contextInspector.title")}
          </h2>
        </div>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 gap-1.5 px-2 text-xs text-muted-foreground"
          onClick={handleDownloadRaw}
          title={t("chat.contextInspector.downloadRaw")}
        >
          <span>{t("chat.contextInspector.rawData")}</span>
          <Download className="size-3.5" />
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t("chat.usage.closeContextPanel")}
          title={t("chat.usage.closeContextPanel")}
          onClick={onClose}
        >
          <X />
        </Button>
      </SidePanelHeader>

      <div className="min-h-0 flex-1 space-y-5 overflow-y-auto px-4 py-3.5">
        {messages.length === 0 ? (
          <p className="py-10 text-center text-sm text-muted-foreground">
            {t("chat.contextInspector.empty")}
          </p>
        ) : (
          <>
            {/* Top summary line + segmented bar */}
            <section className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5 font-mono tabular-nums">
                  <span className="text-sm font-semibold text-foreground">
                    {inspection.usedPercent !== null ? `${inspection.usedPercent}%` : "?"}
                  </span>
                  <span className="text-muted-foreground">·</span>
                  <span className="text-foreground">
                    {formatCompactTokens(inspection.usedTokens)}
                    {inspection.contextWindow
                      ? ` / ${formatCompactTokens(inspection.contextWindow)}`
                      : ""}
                  </span>
                  {inspection.cacheHitPercent !== null && (
                    <>
                      <span className="text-muted-foreground">·</span>
                      <span className="text-muted-foreground">
                        {t("chat.contextInspector.cacheHit", {
                          percent: inspection.cacheHitPercent.toFixed(2),
                        })}
                      </span>
                    </>
                  )}
                </div>
                {onCompact && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={streaming}
                    onClick={onCompact}
                    className="h-6 gap-1 px-2 text-[11px]"
                  >
                    <Minimize2 className="size-3" />
                    <span>{t("chat.contextInspector.compactNow")}</span>
                  </Button>
                )}
              </div>

              {/* Multi-color segmented progress bar */}
              <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="flex h-full overflow-hidden rounded-full"
                  style={{
                    width: `${
                      inspection.contextWindow && inspection.contextWindow > 0
                        ? Math.max(
                            inspection.usedTokens > 0 ? 2 : 0,
                            Math.min(100, (inspection.usedTokens / inspection.contextWindow) * 100),
                          )
                        : 100
                    }%`,
                  }}
                >
                  {treemapCategories.map((cat) => (
                    <div
                      key={cat.id}
                      className={cn("h-full", CATEGORY_VISUALS[cat.id].barColor)}
                      style={{ width: `${cat.percentage}%` }}
                      title={`${categoryLabel(cat.id)}: ${formatCompactTokens(cat.tokens)} (${formatPercent(cat.percentage)})`}
                    />
                  ))}
                </div>
              </div>

              {inspection.recommendCompaction && (
                <div className="rounded-md border border-amber-500/35 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                  {t("chat.contextInspector.compactWarning")}
                </div>
              )}
            </section>

            {/* Treemap: Genutzter Kontext */}
            {treemapCategories.length > 0 && (
              <section className="space-y-2">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t("chat.contextInspector.usedContext")}
                </h3>
                <div className="flex min-h-[108px] flex-wrap gap-1.5 rounded-lg border border-border/80 bg-muted/20 p-1.5">
                  {treemapCategories.map((cat) => {
                    const visual = CATEGORY_VISUALS[cat.id];
                    const Icon = visual.icon;
                    const grow = Math.max(6, Math.round(cat.percentage));
                    const isSmall = cat.percentage < 10;
                    return (
                      <button
                        key={cat.id}
                        type="button"
                        onClick={() => focusCategory(cat.id)}
                        style={{ flexGrow: grow, flexBasis: isSmall ? "52px" : "88px" }}
                        title={`${categoryLabel(cat.id)} · ${formatCompactTokens(cat.tokens)} (${formatPercent(cat.percentage)})`}
                        className={cn(
                          "flex min-h-[92px] flex-col justify-between rounded-md border p-2 text-left transition-colors",
                          visual.tileBg,
                          visual.tileBorder,
                        )}
                      >
                        <div className="flex items-center gap-1.5 overflow-hidden">
                          <Icon className={cn("size-3.5 shrink-0", visual.dotColor)} />
                          {!isSmall && (
                            <span className={cn("truncate text-[11px] font-medium", visual.textColor)}>
                              {categoryLabel(cat.id)}
                            </span>
                          )}
                        </div>
                        <div className="flex items-baseline gap-1.5 font-mono tabular-nums">
                          <span className="text-xs font-semibold text-foreground">
                            {formatPercent(cat.percentage)}
                          </span>
                          {!isSmall && (
                            <span className="text-[11px] text-muted-foreground">
                              {formatCompactTokens(cat.tokens)}
                            </span>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Bar chart: Zuwachs über Zeit */}
            {inspection.turns.length > 0 && (
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    {t("chat.contextInspector.growthOverTime")}
                  </h3>
                  <div className="flex items-center gap-1 text-[11px]">
                    {(
                      [
                        ["delta", t("chat.contextInspector.modeDelta")],
                        ["total", t("chat.contextInspector.modeTotal")],
                        ["cache", t("chat.contextInspector.modeCache")],
                      ] as const
                    ).map(([mode, label]) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setChartMode(mode)}
                        className={cn(
                          "rounded px-1.5 py-0.5 transition-colors",
                          chartMode === mode
                            ? "bg-accent font-medium text-foreground"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="rounded-lg border border-border/80 bg-muted/20 p-2.5">
                  <div className="flex h-16 items-end gap-[2px]">
                    {inspection.turns.map((pt) => {
                      const val =
                        chartMode === "delta"
                          ? pt.deltaTokens
                          : chartMode === "total"
                            ? pt.totalTokens
                            : pt.cacheReadTokens;
                      const heightPct = val > 0 ? Math.max(8, Math.round((val / chartMax) * 100)) : 4;
                      const barClass =
                        chartMode === "cache"
                          ? "bg-emerald-500/80"
                          : CATEGORY_VISUALS[pt.dominantCategory].barColor;
                      const isSelected = selectedTurn === pt.turnNumber;
                      return (
                        <button
                          key={pt.messageId}
                          type="button"
                          onClick={() =>
                            setSelectedTurn((cur) =>
                              cur === pt.turnNumber ? null : pt.turnNumber,
                            )
                          }
                          title={t("chat.contextInspector.turnDetails", {
                            turn: pt.turnNumber,
                            total: formatCompactTokens(pt.totalTokens),
                            delta: `+${formatCompactTokens(pt.deltaTokens)}`,
                          })}
                          className="group flex h-full min-w-[4px] flex-1 items-end focus:outline-none"
                        >
                          <span
                            className={cn(
                              "w-full rounded-t-[2px] transition-opacity",
                              barClass,
                              isSelected
                                ? "ring-1 ring-foreground"
                                : "opacity-80 group-hover:opacity-100",
                            )}
                            style={{ height: `${heightPct}%` }}
                          />
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-2 flex items-center justify-between gap-2 font-mono text-[10px] tabular-nums text-muted-foreground">
                    <span>
                      #1 · {formatCompactTokens(inspection.turns[0].totalTokens)}
                    </span>
                    <span>
                      {t("chat.contextInspector.peak", {
                        tokens: formatCompactTokens(inspection.peakDeltaTokens),
                      })}
                    </span>
                    <span>
                      #{inspection.turns.length} ·{" "}
                      {formatCompactTokens(inspection.turns[inspection.turns.length - 1].totalTokens)}
                    </span>
                  </div>

                  {activeTurn && (
                    <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border/60 pt-2 font-mono text-[11px] text-foreground">
                      <span className="font-semibold">
                        {t("chat.contextInspector.turnLabel", { turn: activeTurn.turnNumber })}
                      </span>
                      <span>{formatCompactTokens(activeTurn.totalTokens)}</span>
                      <span className="text-muted-foreground">
                        +{formatCompactTokens(activeTurn.deltaTokens)}
                      </span>
                      {activeTurn.cacheHitPercent !== null && (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {t("chat.contextInspector.cacheHit", {
                            percent: activeTurn.cacheHitPercent.toFixed(1),
                          })}
                        </span>
                      )}
                      {activeTurn.ttftMs !== undefined && (
                        <span className="text-muted-foreground">
                          {`${t("chat.stats.ttft")}: ${formatDuration(activeTurn.ttftMs, t)}`}
                        </span>
                      )}
                      {activeTurn.tps !== undefined && (
                        <span className="text-muted-foreground">
                          {formatTps(activeTurn.tps, t)}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Session breakdown (expandable categories + expandable items) */}
            <section className="space-y-1">
              <div className="flex items-center justify-between gap-2 px-1 pb-1">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t("chat.contextInspector.session")}
                </h3>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSortBySize((prev) => !prev)}
                    className="text-[10px] text-muted-foreground hover:text-foreground"
                  >
                    {sortBySize
                      ? t("chat.contextInspector.sortBySize")
                      : t("chat.contextInspector.sortChronological")}
                  </button>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {formatCompactTokens(inspection.sessionTokens)}
                  </span>
                </div>
              </div>
              <div className="space-y-0.5">
                {inspection.sessionCategories.map(renderCategoryRow)}
              </div>
            </section>

            {/* Setup & Rules breakdown */}
            {inspection.setupCategories.length > 0 && (
              <section className="space-y-1 border-t border-border/60 pt-3">
                <div className="flex items-center justify-between gap-2 px-1 pb-1">
                  <h3 className="text-xs font-medium text-muted-foreground">
                    {t("chat.contextInspector.setupAndRules")}
                  </h3>
                  <span className="font-mono text-xs tabular-nums text-muted-foreground">
                    {formatCompactTokens(inspection.setupTokens)}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {inspection.setupCategories.map(renderCategoryRow)}
                </div>
              </section>
            )}

            {/* Compact Session Usage / Credits footer */}
            {(sessionUsage && sessionUsage.generations > 0) || credits.data?.hasKey ? (
              <section className="space-y-1.5 border-t border-border/60 pt-3 text-xs">
                {sessionUsage && sessionUsage.generations > 0 && (
                  <>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">{t("feri.chat.input")}</span>
                      <span className="font-mono tabular-nums">
                        {formatInteger(sessionUsage.inputTokens, locale)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">{t("feri.chat.output")}</span>
                      <span className="font-mono tabular-nums">
                        {formatInteger(sessionUsage.outputTokens, locale)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-muted-foreground">{t("feri.chat.sessionCost")}</span>
                      <span className="font-mono tabular-nums">
                        {costUsd > 0 ? usd(costUsd) : `${usd(0)} · ${t("feri.common.free")}`}
                      </span>
                    </div>
                  </>
                )}
                {credits.data?.hasKey && (
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-muted-foreground">{t("feri.chat.credit")}</span>
                    <span className="font-mono tabular-nums">
                      {credits.data.remaining != null ? usd(credits.data.remaining) : "–"}
                    </span>
                  </div>
                )}
              </section>
            ) : null}
          </>
        )}
      </div>
    </SidePanel>
  );
}
