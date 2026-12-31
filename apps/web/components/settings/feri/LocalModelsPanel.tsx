"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ArrowRight, Download, ExternalLink, Globe, Link2, RotateCw, Search, SlidersHorizontal, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/ui/toast";
import { SettingsChoiceGroup } from "@/components/settings/SettingsChoiceGroup";
import { MacEngineUpdates } from "./MacEngineUpdates";
import { SettingsPage, SettingsPageHeader, SettingsSection } from "@/components/settings/SettingsRows";
import { useLocalStorage } from "@/lib/useLocalStorage";
import { apiUrl } from "@/lib/api-url";
import {
  type Download as DownloadJob,
  type LocalModel,
  estimateGb,
  sizeFromSafetensors,
  fitsMemory,
  formatGb,
  guessCapabilities,
  isActiveDownload,
  post,
  recommended,
  unregisterLocalModel,
  useLocalAiRefresh,
  useLocalModels,
  useLocalSystem,
} from "@/lib/feri/client";
import { desktopBridge } from "@/lib/desktop";
import { useAutoRegister } from "@/lib/feri/useAutoRegister";
import { OmlxModelSettings } from "./OmlxModelSettings";
import { GREEN, GREY, type ModelRow, ModelTable, OfflineNotice, StatusPill, initialsOf } from "./parts";

type Format = "mlx" | "gguf";

const SEARCH_SORTS = {
  newest: { field: "createdAt", direction: "-1" },
  oldest: { field: "createdAt", direction: "1" },
  mostDownloaded: { field: "downloads", direction: "-1" },
} as const;

type SearchSort = keyof typeof SEARCH_SORTS | "recommended";

interface HfResult {
  id: string;
  pipeline_tag?: string;
  library_name?: string;
  tags?: string[];
  downloads?: number;
  createdAt?: string;
  safetensors?: { parameters?: Record<string, number> };
  catalog?: { name: string; owner: string; gb: number; caps: string };
}

function prettyName(repo: string): string {
  return repo
    .split("/")
    .pop()!
    .replace(/[-_](\d+bit|MLX|GGUF|MXFP4.*|Q\d.*)$/gi, "")
    .replace(/[-_](\d+bit|MLX|GGUF)$/gi, "")
    .replace(/-Instruct(-\d+)?$/i, "")
    .replace(/[-_]/g, " ");
}

/** "https://huggingface.co/org/name/tree/main" or "org/name" → "org/name". */
export function repoFromLink(text: string): string | null {
  const trimmed = text.trim().replace(/^https?:\/\/(www\.)?huggingface\.co\//, "");
  const match = /^([\w.-]+)\/([\w.-]+)/.exec(trimmed);
  return match ? `${match[1]}/${match[2]}` : null;
}

/** Wählbare Stufen für Antwortlänge und Kontext-Fenster lokaler Modelle. */
const TOKEN_STEPS = [
  { v: 4096, l: "4K" },
  { v: 8192, l: "8K" },
  { v: 16384, l: "16K" },
  { v: 32768, l: "32K" },
  { v: 131072, l: "128K" },
  { v: 262144, l: "256K" },
  { v: 524288, l: "512K" },
  { v: 1048576, l: "1M" },
] as const;

/** Index der Stufe, die einem Wert am nächsten liegt. */
function stepIndex(value: number): number {
  let best = 0;
  TOKEN_STEPS.forEach((step, i) => {
    if (Math.abs(Math.log2(step.v / value)) < Math.abs(Math.log2(TOKEN_STEPS[best].v / value))) best = i;
  });
  return best;
}

export function LocalModelsPanel() {
  const { t } = useTranslation();
  const system = useLocalSystem();
  const models = useLocalModels();
  const refresh = useLocalAiRefresh();
  const [legacyFormat] = useLocalStorage<Format>("feri.localFormat", "mlx");
  const engine = system.data?.engine ?? legacyFormat;
  const format: Format = engine === "omlx" || engine === "splash" ? "mlx" : engine;
  const [savingEngine, setSavingEngine] = useState(false);
  const [installingSplash, setInstallingSplash] = useState(false);
  const setEngine = async (value: string) => {
    if (savingEngine) return;
    setSavingEngine(true);
    try {
      await post("settings", { engine: value });
      await system.refetch();
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setSavingEngine(false);
    }
  };
  const installSplash = async () => {
    if (installingSplash) return;
    setInstallingSplash(true);
    try {
      await post("splash/install");
      await system.refetch();
      toast.success("Splash (Inco AI) wurde installiert und ist startklar.");
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setInstallingSplash(false);
    }
  };
  const [mode, setMode] = useState<"search" | "browser">("search");
  const [omlxModel, setOmlxModel] = useState<LocalModel | null>(null);
  const [linkOpen, setLinkOpen] = useState(false);
  const [link, setLink] = useState("");
  const saveCacheLimit = async (gb: number) => {
    try {
      await post("settings", { omlxCacheGb: gb });
      await system.refetch();
      toast.success(gb === 0 ? "oMLX-Cache ausgeschaltet." : `oMLX-Cache auf ${gb} GB begrenzt.`);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };
  const [maxTokensDraft, setMaxTokensDraft] = useState<number | null>(null);
  const [tempDraft, setTempDraft] = useState<number | null>(null);
  const [savingTokens, setSavingTokens] = useState(false);
  const ai = system.data?.aiMemoryGb;
  const currentMaxTokens = system.data?.maxTokens ?? 8192;
  const currentContextLength = system.data?.contextLength ?? 0;
  const currentTemperature = system.data?.temperature ?? null;
  const displayMaxTokens = maxTokensDraft ?? currentMaxTokens;
  const displayTemp = tempDraft ?? currentTemperature;

  const saveTokenSettings = async (patch: { maxTokens?: number; contextLength?: number; temperature?: number | null }) => {
    setSavingTokens(true);
    try {
      const updated = await post<{ maxTokens: number; contextLength: number; temperature: number | null }>("settings", patch);
      setMaxTokensDraft(null);
      setTempDraft(null);
      refresh("system");
      toast.success(
        patch.temperature !== undefined
          ? updated.temperature === null
            ? "Temperatur auf Modell-Standard (Auto) gestellt."
            : `Temperatur auf ${updated.temperature.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })} gespeichert.`
          : patch.contextLength !== undefined
            ? updated.contextLength === 0
              ? "Kontext-Fenster auf Automatisch gestellt."
              : `Kontext-Fenster auf ${updated.contextLength.toLocaleString("de-DE")} Tokens gesetzt.`
            : `Maximale Antwortlänge auf ${updated.maxTokens.toLocaleString("de-DE")} Tokens gespeichert.`,
      );
    } catch (error) {
      setMaxTokensDraft(null);
      setTempDraft(null);
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setSavingTokens(false);
    }
  };

  const commitMaxTokens = (value: number) => {
    const clamped = Math.max(TOKEN_STEPS[0].v, Math.min(TOKEN_STEPS[TOKEN_STEPS.length - 1].v, Math.round(value)));
    if (clamped !== currentMaxTokens) {
      void saveTokenSettings({ maxTokens: clamped });
    } else {
      setMaxTokensDraft(null);
    }
  };

  const commitTemp = (value: number | null) => {
    const next = value === null ? null : Math.round(Math.max(0, Math.min(1.5, value)) * 10) / 10;
    if (next !== currentTemperature) {
      void saveTokenSettings({ temperature: next });
    } else {
      setTempDraft(null);
    }
  };

  const tempLabel = (v: number | null) => {
    if (v === null) return "Modell-Standard";
    if (v <= 0.3) return "Sehr präzise";
    if (v <= 0.6) return "Ausgewogen";
    if (v <= 0.85) return "Standard";
    return "Kreativ";
  };

  const sliderBg = (value: number, min: number, max: number, muted = false) => {
    const pct = Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
    const fill = muted ? "rgba(16, 185, 129, 0.45)" : "rgb(16, 185, 129)";
    return { background: `linear-gradient(to right, ${fill} ${pct}%, rgba(128, 128, 128, 0.22) ${pct}%)` };
  };
  const loaded = models.data?.models ?? [];
  const downloads = useMemo(() => models.data?.downloads ?? [], [models.data]);
  useAutoRegister(desktopBridge()?.localMode ? [] : loaded);

  const loadedIds = new Set(loaded.map((m) => m.id));
  const pendingDownloads = downloads.filter((d) => d.format === format && d.status !== "done");
  const pendingRepos = new Set(pendingDownloads.map((d) => d.repo));

  // Report failed downloads once.
  const reported = useRef(new Set<string>());
  useEffect(() => {
    for (const d of downloads) {
      if (d.status === "error" && !reported.current.has(d.id)) {
        reported.current.add(d.id);
        toast.error(t("feri.common.error", { message: d.error ?? d.repo }));
      }
      if (d.status === "done" && !reported.current.has(d.id)) {
        reported.current.add(d.id);
        refresh("models");
      }
    }
  }, [downloads, refresh, t]);

  const startDownload = async (repo: string, name: string, caps: string, quant = "Q4_K_M") => {
    try {
      await post("download", { repo, format, name, capabilities: caps, quant });
      refresh("models");
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const loadButton = (repo: string, name: string, caps: string, gb: number | null) => {
    if (loadedIds.has(repo)) return <StatusPill label={t("feri.local.inChat")} color={GREEN} />;
    const fits = gb == null || fitsMemory(gb, ai);
    return (
      <Button variant="outline" size="sm" className="w-[118px]" onClick={() => void startDownload(repo, name, caps)}>
        <Download data-icon="inline-start" />
        {fits ? t("feri.local.load") : t("feri.local.loadAnyway")}
      </Button>
    );
  };

  const fitPill = (gb: number | null) =>
    gb == null ? undefined : fitsMemory(gb, ai) ? (
      <StatusPill label={t("feri.local.fits")} color={GREEN} />
    ) : (
      <StatusPill label={t("feri.local.tooBig")} color={GREY} />
    );

  const cancelDownload = async (download: DownloadJob) => {
    try {
      await post("download/cancel", { id: download.id });
      refresh("models");
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const discardDownload = async (download: DownloadJob) => {
    if (!window.confirm(t("feri.local.transferDiscardConfirm", { name: download.name }))) return;
    try {
      await post("download/discard", { id: download.id });
      refresh("models");
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const downloadRows: ModelRow[] = pendingDownloads.map((download) => {
    const active = isActiveDownload(download);
    const percent = download.total ? Math.min(99, Math.floor(download.done / download.total * 100)) : undefined;
    const bytes = (value: number) => value < 1024 ** 3
      ? `${Math.round(value / 1024 ** 2).toLocaleString("de-DE")} MB`
      : formatGb(value);
    return {
      key: download.id,
      ini: initialsOf(download.name),
      name: download.name,
      owner: (
        <span className="flex min-w-0 flex-wrap items-center gap-2">
          {download.format.toUpperCase()}
          {active && <progress className="h-2 w-24 accent-primary" max={100} value={percent}
            aria-label={t("feri.local.transferProgress")} />}
          {download.status === "cancelling" && t("feri.local.transferCancelling")}
          {!active && t(download.status === "error" ? "feri.local.transferFailed" : "feri.local.transferInterrupted")}
        </span>
      ),
      id: download.repo,
      caps: download.capabilities ?? "",
      value: download.total ? formatGb(download.total) : "–",
      metric: download.total
        ? `${bytes(download.done)} / ${bytes(download.total)}`
        : bytes(download.done),
      action: active ? (
        <Button size="sm" variant="outline" disabled={download.status === "cancelling"}
          onClick={() => void cancelDownload(download)}>{t("feri.local.transferCancel")}</Button>
      ) : (
        <div className="flex items-center gap-1">
          <Button size="sm" variant="outline"
            onClick={() => void startDownload(download.repo, download.name, download.capabilities ?? "", download.quant)}>
            {t("feri.local.transferResume")}
          </Button>
          <Button size="icon-sm" variant="ghost" className="text-muted-foreground hover:text-destructive"
            aria-label={t("feri.local.transferDiscard")} title={t("feri.local.transferDiscard")}
            onClick={() => void discardDownload(download)}>
            <Trash2 />
          </Button>
        </div>
      ),
    };
  });

  const deleteModel = async (model: LocalModel) => {
    if (!window.confirm(t("feri.local.deleteConfirm", { name: model.name }))) return;
    try {
      await post("models/delete", { path: model.path });
      refresh("models");
      if (!desktopBridge()?.localMode) {
        await unregisterLocalModel(model.path);
        refresh("registered");
      }
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const loadedRows: ModelRow[] = loaded
    .filter((model) => engine === "splash" || model.format === format)
    .map((m) => ({
    key: m.path,
    ini: initialsOf(m.name),
    name: m.name,
    owner: `${m.id.split("/")[0]} · ${t("feri.local.local")} · ${m.format.toUpperCase()}`,
    id: m.id,
    caps: m.capabilities,
    value: formatGb(m.sizeBytes),
    action: (
      <div className="flex items-center justify-end gap-1">
        {engine === "omlx" && m.format === "mlx" && (
          <Button
            size="icon-sm"
            variant={omlxModel?.path === m.path ? "secondary" : "ghost"}
            className="text-muted-foreground hover:text-foreground"
            aria-label={`oMLX-Einstellungen für ${m.name}`}
            title="oMLX-Einstellungen"
            onClick={() => setOmlxModel(omlxModel?.path === m.path ? null : m)}
          >
            <SlidersHorizontal />
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          onClick={() => void deleteModel(m)}
        >
          <Trash2 data-icon="inline-start" />
          {t("feri.common.delete")}
        </Button>
      </div>
    ),
  }));

  const addByLink = () => {
    const repo = repoFromLink(link);
    if (!repo) return;
    void startDownload(repo, prettyName(repo), guessCapabilities(repo));
    setLink("");
    setLinkOpen(false);
  };

  const browsing = mode === "browser";

  return (
    <SettingsPage>
      {!browsing && (
        <SettingsPageHeader
          title={t("feri.local.title")}
          description={t("feri.local.description")}
          action={
            <Button size="sm" onClick={() => setLinkOpen((v) => !v)}>
              <Link2 data-icon="inline-start" />
              {t("feri.local.addByLink")}
            </Button>
          }
        />
      )}
      {linkOpen && !browsing && (
        <div className="flex items-center gap-2">
          <Input
            autoFocus
            value={link}
            onChange={(e) => setLink(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addByLink()}
            placeholder={t("feri.local.addByLinkPrompt")}
            className="font-mono"
          />
          <Button size="sm" disabled={!repoFromLink(link)} onClick={addByLink}>
            <Download data-icon="inline-start" />
            {t("feri.local.load")}
          </Button>
        </div>
      )}
      <OfflineNotice error={system.error ?? models.error} />

      <SettingsSection title={t("feri.local.deviceTitle")} description={t("feri.local.deviceDescription")}>
        <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card/50">
          {/* Kompakte Geräte- & Format-Zeile */}
          <div className="flex flex-wrap items-center justify-between gap-3 bg-muted/20 px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">{system.data?.device ?? "…"}</div>
              <div className="text-xs text-muted-foreground">
                {system.data ? t("feri.local.memoryValue", { ai: system.data.aiMemoryGb, total: system.data.memoryGb }) : "…"}
                {format === "gguf" && system.data && !system.data.llamaCpp ? ` · ${t("feri.local.ggufMissing")}` : ""}
                {engine === "splash" && system.data && !system.data.splash ? ` · ${t("feri.local.splashMissing")}` : ""}
              </div>
            </div>
            <SettingsChoiceGroup
              label={t("feri.local.format")}
              value={engine}
              disabled={savingEngine || !system.data}
              onValueChange={setEngine}
              options={[
                { value: "mlx", label: "MLX" },
                { value: "gguf", label: "GGUF" },
                { value: "omlx", label: "oMLX" },
                { value: "splash", label: "Splash" },
              ]}
              className="w-[320px]"
            />
          </div>

          <MacEngineUpdates />

          {engine === "splash" && (
            <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">
                  Splash Engine (Inco AI · DFlash2 · Port {system.data?.splashPort ?? 8000})
                </div>
                <div className="text-xs text-muted-foreground">
                  Lokale Apple-Silicon-Engine ab M3 mit DFlash2-Speculative-Decoding. Nutzt deine vorhandenen MLX- und GGUF-Modelle über die OpenAI-API auf localhost:{system.data?.splashPort ?? 8000}.
                </div>
              </div>
              {system.data?.splash ? (
                <StatusPill label={system.data.splashVersion || t("feri.common.ready")} color={GREEN} />
              ) : (
                <Button size="sm" variant="outline" disabled={installingSplash} onClick={() => void installSplash()}>
                  <Download data-icon="inline-start" />
                  {installingSplash ? t("feri.common.loading") : t("feri.local.splashInstall")}
                </Button>
              )}
            </div>
          )}

          {engine === "omlx" && (
            <div className="flex items-center justify-between gap-3 px-4 py-4">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">oMLX-Cache auf der Festplatte</div>
                <div className="text-xs text-muted-foreground">
                  Merkt sich lange Chats, damit Antworten schneller starten. Belegt jetzt{" "}
                  {(system.data?.omlxCacheUsedGb ?? 0).toLocaleString("de-DE")} GB; alte Einträge fallen automatisch heraus.
                </div>
              </div>
              <SettingsChoiceGroup
                label="oMLX-Cache"
                value={String(system.data?.omlxCacheGb ?? 10)}
                disabled={savingEngine || !system.data}
                onValueChange={(value) => void saveCacheLimit(Number(value))}
                options={[0, 10, 20, 30, 40, 50].map((gb) => ({ value: String(gb), label: gb === 0 ? "Aus" : `${gb} GB` }))}
                className="w-[360px]"
              />
            </div>
          )}

          {/* 1. Maximale Antwortlänge (Slider) */}
          <div className="space-y-3 px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">Maximale Antwortlänge</div>
                <div className="text-xs text-muted-foreground">Begrenzt, wie lang Antworten lokaler Modelle sein dürfen</div>
              </div>
              <div className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
                <span>{displayMaxTokens.toLocaleString("de-DE")}</span>
                <span className="font-normal text-emerald-500">Tokens</span>
              </div>
            </div>
            <div className="space-y-1.5">
              <input
                type="range"
                min={0}
                max={TOKEN_STEPS.length - 1}
                step={1}
                value={stepIndex(displayMaxTokens)}
                disabled={savingTokens || !system.data}
                onChange={(e) => setMaxTokensDraft(TOKEN_STEPS[Number(e.target.value)].v)}
                onPointerUp={(e) => commitMaxTokens(TOKEN_STEPS[Number((e.target as HTMLInputElement).value)].v)}
                onKeyUp={(e) => commitMaxTokens(TOKEN_STEPS[Number((e.target as HTMLInputElement).value)].v)}
                style={sliderBg(stepIndex(displayMaxTokens), 0, TOKEN_STEPS.length - 1)}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full accent-emerald-500 disabled:opacity-50"
                aria-label="Maximale Antwortlänge"
              />
              <div className="flex items-center justify-between px-0.5 text-[11px] tabular-nums text-muted-foreground">
                {TOKEN_STEPS.map((tick) => (
                  <button
                    key={tick.v}
                    type="button"
                    disabled={savingTokens || !system.data}
                    onClick={() => commitMaxTokens(tick.v)}
                    className={`transition-colors hover:text-foreground ${displayMaxTokens === tick.v ? "font-medium text-emerald-500" : ""}`}
                  >
                    {tick.l}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 2. Kontext-Fenster (alle lokalen Engines) */}
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
            <div className="min-w-0">
              <div className="text-sm font-medium text-foreground">Kontext-Fenster</div>
              <div className="text-xs text-muted-foreground">
                {currentContextLength === 0 && system.data
                  ? `Auto: volle Länge des Modells (MLX/oMLX/Splash), bei GGUF ${system.data.memoryGb <= 24 ? "8K" : "32K"} passend zu ${system.data.memoryGb} GB RAM`
                  : currentContextLength > 0
                    ? `Fest auf ${currentContextLength.toLocaleString("de-DE")} Tokens für MLX, oMLX, GGUF und Splash – mehr Kontext braucht mehr Arbeitsspeicher`
                    : "Automatisch oder selbst festlegen"}
              </div>
            </div>
            <SettingsChoiceGroup
              label="Kontext-Fenster"
              value={String(currentContextLength)}
              disabled={savingTokens || !system.data}
              onValueChange={(v) => void saveTokenSettings({ contextLength: Number(v) })}
              options={[
                { value: "0", label: "Auto" },
                ...TOKEN_STEPS.map((step) => ({ value: String(step.v), label: step.l })),
              ]}
              className="w-full max-w-[560px]"
            />
          </div>

          {/* 3. Temperatur (Slider + Auto-Toggle) */}
          <div className="space-y-3 px-4 py-4">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm font-medium text-foreground">Temperatur</div>
                <div className="text-xs text-muted-foreground">Niedrig = sachlich &amp; präzise · Hoch = kreativer</div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button
                  type="button"
                  disabled={savingTokens || !system.data}
                  onClick={() => commitTemp(displayTemp === null ? 0.5 : null)}
                  className={`rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                    displayTemp === null
                      ? "border-emerald-500/40 bg-emerald-500/15 text-emerald-500"
                      : "border-border bg-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  Auto
                </button>
                <div className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-muted/40 px-2.5 py-1 text-xs font-semibold tabular-nums text-foreground">
                  <span>
                    {displayTemp === null
                      ? "Auto"
                      : displayTemp.toLocaleString("de-DE", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}
                  </span>
                  <span className="font-normal text-emerald-500">{tempLabel(displayTemp)}</span>
                </div>
              </div>
            </div>
            <div className="space-y-1.5">
              <input
                type="range"
                min={0}
                max={1.5}
                step={0.1}
                value={displayTemp ?? 0.7}
                disabled={savingTokens || !system.data}
                onChange={(e) => setTempDraft(Number(e.target.value))}
                onPointerUp={(e) => commitTemp(Number((e.target as HTMLInputElement).value))}
                onKeyUp={(e) => commitTemp(Number((e.target as HTMLInputElement).value))}
                style={sliderBg(displayTemp ?? 0.7, 0, 1.5, displayTemp === null)}
                className="h-1.5 w-full cursor-pointer appearance-none rounded-full accent-emerald-500 disabled:opacity-50"
                aria-label="Temperatur"
              />
              <div className="flex items-center justify-between px-0.5 text-[11px] tabular-nums text-muted-foreground">
                {[
                  { v: 0.2, l: "0,2 · Präzise" },
                  { v: 0.5, l: "0,5 · Ausgewogen" },
                  { v: 0.7, l: "0,7 · Standard" },
                  { v: 1.0, l: "1,0 · Kreativ" },
                  { v: 1.5, l: "1,5" },
                ].map((tick) => (
                  <button
                    key={tick.v}
                    type="button"
                    disabled={savingTokens || !system.data}
                    onClick={() => commitTemp(tick.v)}
                    className={`transition-colors hover:text-foreground ${displayTemp === tick.v ? "font-medium text-emerald-500" : ""}`}
                  >
                    {tick.l}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </SettingsSection>

      <section className="@container space-y-3">
        <SectionTitle title={t("feri.local.loadedTitle")} description={t("feri.local.loadedDescription")} />
        <ModelTable
          compact
          rows={[...downloadRows, ...loadedRows]}
          metricLabel={t("feri.local.transferProgress")}
          valueLabel={t("feri.local.columns.size")}
          valueWidth={56}
          actionWidth={engine === "omlx" ? 150 : 118}
          empty={<p className="py-6 text-center text-sm text-muted-foreground">{t("feri.local.loadedEmpty")}</p>}
        />
        {engine === "omlx" && omlxModel && (
          <OmlxModelSettings key={omlxModel.path} path={omlxModel.path} name={omlxModel.name} onClose={() => setOmlxModel(null)} />
        )}
      </section>

      <section className="@container space-y-3">
        <SectionTitle title={t("feri.local.searchTitle")} description={t("feri.local.searchDescription")} />
        <div className="max-w-[320px]">
          <SettingsChoiceGroup
            label={t("feri.local.searchTitle")}
            value={mode}
            onValueChange={(v) => setMode(v as "search" | "browser")}
            options={[
              { value: "search", label: (<><Search />{t("feri.local.modeSearch")}</>) },
              { value: "browser", label: (<><Globe />{t("feri.local.modeBrowser")}</>) },
            ]}
          />
        </div>
        {browsing ? (
          <HfBrowser format={format} onLoad={(repo) => void startDownload(repo, prettyName(repo), guessCapabilities(repo))} />
        ) : (
          <HfSearch format={format} onSelectFormat={setEngine} aiMemoryGb={ai} pendingRepos={pendingRepos} loadButton={loadButton} fitPill={fitPill} />
        )}
      </section>
    </SettingsPage>
  );
}

export function SectionTitle({ title, description }: { title: string; description?: string }) {
  return (
    <div className="min-w-0">
      <h2 className="text-sm font-semibold leading-6 tracking-tight">{title}</h2>
      {description && <p className="mt-0.5 text-xs leading-5 text-muted-foreground">{description}</p>}
    </div>
  );
}

function compactDownloads(count: number, language: string): string {
  const scale = count >= 1_000_000 ? 1_000_000 : count >= 1_000 ? 1_000 : 1;
  const suffix = scale === 1_000_000 ? "M" : scale === 1_000 ? "K" : "";
  return `${(count / scale).toLocaleString(language, { maximumFractionDigits: 1 })}${suffix}`;
}

function HfSearch({
  format,
  onSelectFormat,
  aiMemoryGb,
  pendingRepos,
  loadButton,
  fitPill,
}: {
  format: Format;
  onSelectFormat: (format: Format) => void;
  aiMemoryGb: number | undefined;
  pendingRepos: ReadonlySet<string>;
  loadButton: (repo: string, name: string, caps: string, gb: number | null) => React.ReactNode;
  fitPill: (gb: number | null) => React.ReactNode;
}) {
  const { t, i18n } = useTranslation();
  const [query, setQuery] = useState("");
  const [preferredSort, setSort] = useLocalStorage<SearchSort>("feri.hfSearchSort", "newest");
  const term = query.trim();
  const sort = preferredSort === "recommended" && term ? "newest" : preferredSort;
  const [searchResult, setSearchResult] = useState<{
    format: Format;
    sort: SearchSort;
    term: string;
    rows: HfResult[];
    otherFormat?: Format;
    unavailable?: boolean;
  }>();
  // Exact download size per model from Hugging Face (null = unknown), fetched once per model.
  const [exactSizes, setExactSizes] = useState<Record<string, number | null>>({});
  const requestedSizes = useRef(new Set<string>());
  const current = searchResult?.format === format && searchResult.sort === sort && searchResult.term === term
    ? searchResult : undefined;
  const catalog: HfResult[] = sort === "recommended"
    ? recommended(aiMemoryGb).map((model) => ({
        id: model[format],
        catalog: { name: model.name, owner: model.org, gb: model.gb, caps: model.caps },
        downloads: current?.rows.find((row) => row.id === model[format])?.downloads,
      }))
    : [];
  const results = sort === "recommended" ? catalog : current?.rows ?? [];

  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      async function search(params: URLSearchParams): Promise<HfResult[]> {
        const response = await fetch(apiUrl(`/api/feri/hf/models?${params}`), { signal: controller.signal });
        if (!response.ok) throw new Error("Hugging Face search failed");
        return await response.json() as HfResult[];
      }
      try {
        if (sort === "recommended") {
          const rows = await Promise.all(recommended(aiMemoryGb).map(async (model) => {
            const id = model[format];
            const matches = await search(new URLSearchParams({ search: id, filter: format, limit: "5" }));
            return matches.find((entry) => entry.id.toLowerCase() === id.toLowerCase()) ?? { id };
          }));
          if (!controller.signal.aborted) setSearchResult({ format, sort, term, rows });
          return;
        }
        const repo = repoFromLink(term);
        const searchTerm = repo ?? term;
        const alternateTerm = repo?.split("/")[1] ?? term.replace(/\s+/g, "-");
        const order = SEARCH_SORTS[sort];
        async function findModels(targetFormat: Format): Promise<HfResult[]> {
          const params = new URLSearchParams({
            sort: order.field, direction: order.direction, limit: "25", filter: targetFormat,
          });
          for (const field of ["createdAt", "downloads", "library_name", "pipeline_tag", "safetensors", "tags"]) {
            params.append("expand[]", field);
          }
          const requests = searchTerm
            ? [...new Set([searchTerm, alternateTerm])].map((name) => {
                const request = new URLSearchParams(params);
                request.set("search", name);
                return request;
              })
            : ["text-generation", "image-text-to-text"].map((tag) => {
                const request = new URLSearchParams(params);
                request.set("pipeline_tag", tag);
                return request;
              });
          const matches = (await Promise.all(requests.map(search))).flat().filter(
            (model) => model.library_name === targetFormat || model.tags?.includes(targetFormat),
          );
          const unique = [...new Map(matches.map((model) => [model.id, model])).values()];
          unique.sort((a, b) => {
            if (repo) {
              const exact = Number(b.id.toLowerCase() === repo.toLowerCase()) - Number(a.id.toLowerCase() === repo.toLowerCase());
              if (exact) return exact;
            }
            if (sort === "mostDownloaded") return (b.downloads ?? 0) - (a.downloads ?? 0);
            if (!a.createdAt) return b.createdAt ? 1 : 0;
            if (!b.createdAt) return -1;
            return sort === "newest"
              ? b.createdAt.localeCompare(a.createdAt)
              : a.createdAt.localeCompare(b.createdAt);
          });
          return unique.slice(0, 25);
        }
        const rows = await findModels(format);
        const alternative = format === "mlx" ? "gguf" : "mlx";
        const otherFormat = term && rows.length === 0 && (await findModels(alternative)).length > 0
          ? alternative : undefined;
        if (!controller.signal.aborted) setSearchResult({ format, sort, term, rows, otherFormat });
      } catch {
        if (!controller.signal.aborted) setSearchResult({ format, sort, term, rows: [], unavailable: true });
      }
    }, 300);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [term, format, sort, aiMemoryGb]);

  const resultIds = results.map((r) => r.id).join("\n");
  useEffect(() => {
    const missing = resultIds.split("\n").filter((id) => id && !requestedSizes.current.has(id));
    if (missing.length === 0) return;
    for (const id of missing) requestedSizes.current.add(id);
    void Promise.all(missing.map(async (id): Promise<[string, number | null]> => {
      try {
        const response = await fetch(apiUrl(`/api/feri/hf/models?${new URLSearchParams({ repo: id })}`));
        if (!response.ok) return [id, null];
        const data = await response.json() as { usedStorage?: number };
        return [id, data.usedStorage ? Math.max(0.1, Math.round(data.usedStorage / 1e8) / 10) : null];
      } catch {
        requestedSizes.current.delete(id);
        return [id, null];
      }
    })).then((entries) => setExactSizes((previous) => ({ ...previous, ...Object.fromEntries(entries) })));
  }, [resultIds]);

  const rows: ModelRow[] = useMemo(
    () =>
      results.filter((r) => !pendingRepos.has(r.id)).map((r) => {
        const gb = exactSizes[r.id] ?? r.catalog?.gb ?? estimateGb(r.id) ?? sizeFromSafetensors(r.id, r.safetensors?.parameters);
        const name = r.catalog?.name ?? prettyName(r.id);
        const caps = r.catalog?.caps ?? guessCapabilities(r.id, r.pipeline_tag, r.tags);
        return {
          key: r.id,
          ini: initialsOf(name),
          name,
          owner: `${r.catalog?.owner ?? r.id.split("/")[0]} · ${format.toUpperCase()}`,
          metric: r.downloads === undefined ? undefined : (
            <span title={r.downloads.toLocaleString(i18n.language)}>
              {compactDownloads(r.downloads, i18n.language)}
            </span>
          ),
          id: r.id,
          caps,
          value: gb == null ? "–" : `${exactSizes[r.id] == null ? "≈ " : ""}${gb.toLocaleString("de-DE")} GB`,
          status: fitPill(gb),
          action: loadButton(r.id, name, caps, gb),
        };
      }),
    [results, exactSizes, pendingRepos, loadButton, fitPill, format, i18n.language],
  );

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative w-full max-w-md">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("feri.local.searchPlaceholder")} className="pl-8" />
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          {t("feri.local.searchSortLabel")}
          <select
            className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
            value={sort}
            onChange={(e) => {
              const next = e.target.value as SearchSort;
              if (next === "recommended") setQuery("");
              setSort(next);
            }}
          >
            <option value="newest">{t("feri.local.searchSortNewest")}</option>
            <option value="oldest">{t("feri.local.searchSortOldest")}</option>
            <option value="mostDownloaded">{t("feri.local.searchSortMostDownloaded")}</option>
            <option value="recommended">{t("feri.local.searchSortRecommended")}</option>
          </select>
        </label>
      </div>
      <ModelTable
        compact
        rows={rows}
        metricLabel={t("feri.local.downloadCount")}
        valueLabel={t("feri.local.columns.size")}
        valueWidth={56}
        actionWidth={118}
        empty={
          <div className="flex flex-col items-center gap-2 py-6 text-center text-sm text-muted-foreground">
            <p>{!current ? t("feri.common.loading") : current.unavailable
              ? t("feri.local.searchUnavailable") : t("feri.local.searchEmpty")}</p>
            {current?.otherFormat && (
              <Button variant="outline" size="sm" onClick={() => {
                if (current.otherFormat) onSelectFormat(current.otherFormat);
              }}>
                {t("feri.local.searchOtherFormat", { format: current.otherFormat.toUpperCase() })}
              </Button>
            )}
          </div>
        }
      />
    </>
  );
}

function HfBrowser({ format, onLoad }: { format: Format; onLoad: (repo: string) => void }) {
  const { t } = useTranslation();
  const bridge = desktopBridge();
  const url = `https://huggingface.co/models?library=${format}&sort=trending`;
  const [link, setLink] = useState("");
  const open = () => (bridge?.openInBrowser ? void bridge.openInBrowser(url) : window.open(url, "_blank", "noopener"));
  useEffect(() => {
    if (bridge?.openInBrowser) void bridge.openInBrowser(url);
  }, [bridge, url]);
  const repo = repoFromLink(link);
  return (
    <div className="flex flex-col overflow-hidden rounded-lg border" style={{ minHeight: 360 }}>
      <div className="flex items-center gap-1 border-b bg-muted/30 px-2 py-1.5">
        <Button variant="ghost" size="icon-sm" disabled aria-hidden><ArrowLeft /></Button>
        <Button variant="ghost" size="icon-sm" disabled aria-hidden><ArrowRight /></Button>
        <Button variant="ghost" size="icon-sm" onClick={open} aria-label="Neu laden"><RotateCw /></Button>
        <div className="mx-1 flex h-7 min-w-0 flex-1 items-center truncate rounded-md border border-input px-2.5 font-mono text-xs text-muted-foreground dark:bg-input/30">
          huggingface.co/models?library={format}&amp;sort=trending
        </div>
        <Button variant="ghost" size="icon-sm" onClick={() => window.open(url, "_blank", "noopener")} aria-label={t("feri.local.openExternal")}>
          <ExternalLink />
        </Button>
      </div>
      <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
        <span className="text-sm font-medium">huggingface.co</span>
        <span className="max-w-md text-xs leading-5 text-muted-foreground">
          {bridge?.openInBrowser ? t("feri.local.browserHint") : t("feri.local.browserWeb")}
        </span>
        <Button variant="outline" size="sm" onClick={open}>
          <Globe data-icon="inline-start" />
          {t("feri.local.openExternal")}
        </Button>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 border-t bg-muted/30 px-3 py-2">
        <span className="text-xs text-muted-foreground">{t("feri.local.browserHint")}</span>
        <div className="flex min-w-[320px] flex-1 items-center gap-2 md:max-w-md">
          <Input
            value={link}
            onChange={(e) => setLink(e.target.value)}
            placeholder="huggingface.co/…"
            className="h-7! font-mono text-xs"
          />
          <Button
            size="sm"
            disabled={!repo}
            onClick={() => {
              if (repo) onLoad(repo);
              setLink("");
            }}
          >
            <Download data-icon="inline-start" />
            {t("feri.local.browserLoad")}
          </Button>
        </div>
      </div>
    </div>
  );
}
