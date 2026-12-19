"use client";

import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Brain,
  FileText,
  Info,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { toast } from "@/components/ui/toast";
import { SettingsChoiceGroup } from "@/components/settings/SettingsChoiceGroup";
import { SettingsPage, SettingsPageHeader } from "@/components/settings/SettingsRows";
import { apiUrl } from "@/lib/api-url";
import { chatListQuery } from "@/lib/queries/chats";
import { useLocalStorage } from "@/lib/useLocalStorage";
import {
  type TrainingState,
  type TunedModel,
  formatGb,
  isTrainingActive,
  localAi,
  post,
  unregisterLocalModel,
  useLocalAiRefresh,
  useLocalModels,
  useTraining,
  useTunedModels,
} from "@/lib/feri/client";
import { LocalModelRegistration } from "@/lib/feri/LocalModelRegistration";
import { desktopBridge } from "@/lib/desktop";
import { GREEN, Initials, OfflineNotice, StatusPill, initialsOf } from "./parts";
import { SectionTitle } from "./LocalModelsPanel";

type Strength = "l" | "m" | "s";
const FACTOR: Record<Strength, number> = { l: 0.5, m: 1, s: 2.25 };
const EPOCHS: Record<Strength, number> = { l: 1, m: 3, s: 5 };
const DEFAULT_TEACHER_EXAMPLES: Record<Strength, number> = { l: 16, m: 24, s: 36 };

type LocalMemoryInfo = {
  active: boolean;
  percent: number;
  usedGb: number;
  totalGb: number;
};

function computeRamTeacherAdvice(
  mem: LocalMemoryInfo | undefined,
  teacherGb: number,
  strength: Strength,
): { recommended: number; maxSafe: number; freeGb: number | null; totalGb: number | null } {
  if (!mem || !mem.totalGb) {
    const base = DEFAULT_TEACHER_EXAMPLES[strength];
    return { recommended: base, maxSafe: 36, freeGb: null, totalGb: null };
  }
  const freeGb = Math.max(0, Math.round((mem.totalGb - mem.usedGb) * 10) / 10);
  // Reserve ~4.2 GB for macOS/UI + teacher weights; each 4-example batch adds ~0.28 GB MLX prompt cache.
  const usableBudgetGb = Math.max(0.4, (mem.totalGb - 4.2) - teacherGb);
  const rawMax = Math.floor((usableBudgetGb / 0.28) * 4);
  const maxSafe = Math.max(8, Math.min(100, Math.floor(rawMax / 4) * 4));
  // Scale recommended examples dynamically with system RAM (e.g. 16 GB vs 64/128 GB MacBook)
  const tierRatio = strength === "l" ? 0.35 : strength === "m" ? 0.65 : 1.0;
  const scaledCap = mem.totalGb >= 64 ? 100 : mem.totalGb >= 32 ? 64 : DEFAULT_TEACHER_EXAMPLES[strength];
  const rawRec = Math.min(scaledCap, Math.round(maxSafe * tierRatio));
  const recommended = Math.max(8, Math.min(maxSafe, Math.round(rawRec / 4) * 4));
  return { recommended, maxSafe, freeGb, totalGb: mem.totalGb };
}

const gbOf = (model: { sizeBytes: number }) => model.sizeBytes / 1024 ** 3;

function useDurationText() {
  const { t } = useTranslation();
  return (minutes: number) => {
    const m = Math.max(5, Math.round(minutes / 5) * 5);
    if (m < 60) return t("feri.tuning.minutes", { count: m });
    const h = Math.floor(m / 60);
    const rest = m % 60;
    return rest ? t("feri.tuning.hoursMinutes", { hours: h, minutes: rest }) : t("feri.tuning.hours", { count: h });
  };
}

const fmt = (n: number) => n.toFixed(2).replace(".", ",");

export function FinetuningPanel() {
  const { t } = useTranslation();
  const models = useLocalModels();
  const tuned = useTunedModels();
  const training = useTraining();
  const refresh = useLocalAiRefresh();
  const duration = useDurationText();
  const state = training.data;
  const active = isTrainingActive(state);

  const bases = (models.data?.models ?? []).filter((m) => m.format === "mlx");
  const [basePath, setBasePath] = useLocalStorage<string>("feri.tuningBase", "");
  const base = bases.find((m) => m.path === basePath) ?? bases[0];
  const [teacherMode, setTeacherMode] = useState(false);
  const [teacherPath, setTeacherPath] = useState("");
  const [topic, setTopic] = useState("");
  const teachers = [...(models.data?.models ?? []), ...(tuned.data?.models ?? []).map((model) => ({ ...model, format: "mlx" }))]
    .filter((model) => model.path !== base?.path);
  const teacher = teachers.find((model) => model.path === teacherPath);
  const preparingTeacher = state?.status === "preparing";
  const cancelling = state?.status === "discarded";

  const [strength, setStrength] = useState<Strength>("m");
  const [teacherExamplesInput, setTeacherExamplesInput] = useState<string>(String(DEFAULT_TEACHER_EXAMPLES.m));
  const [teacherExamplesCustom, setTeacherExamplesCustom] = useState(false);
  const [autoStop, setAutoStop] = useState(true);
  const ramQuery = useQuery<LocalMemoryInfo>({
    queryKey: ["feri", "local-memory-tuning"],
    queryFn: async () => {
      const res = await fetch(apiUrl("/api/feri/local-memory"), { cache: "no-store" });
      if (!res.ok) throw new Error("ram");
      return (await res.json()) as LocalMemoryInfo;
    },
    refetchInterval: 8000,
    retry: false,
  });
  const ramAdvice = computeRamTeacherAdvice(
    ramQuery.data,
    teacher ? gbOf(teacher) : 5,
    strength,
  );
  useEffect(() => {
    if (!teacherExamplesCustom) {
      setTeacherExamplesInput(String(ramAdvice.recommended));
    }
  }, [ramAdvice.recommended, teacherExamplesCustom]);
  const [nameDraft, setNameDraft] = useState<string | null>(null);
  const [fromChats, setFromChats] = useState(false);
  const [chatIds, setChatIds] = useState<string[]>([]);
  const [asking, setAsking] = useState(false);
  const [infoOpen, setInfoOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  // Finished or failed runs: tell the person once and clear the state.
  const seen = useRef<string | null>(null);
  useEffect(() => {
    if (!state) return;
    const key = `${state.status}:${state.result?.path ?? state.message ?? ""}`;
    if (seen.current === key) return;
    seen.current = key;
    if (state.status === "done") {
      const text = t("feri.tuning.finished", { name: state.result?.name ?? state.name });
      toast.success(text);
      void fetch(apiUrl("/api/feri/telegram"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      }).catch(() => undefined);
      void post("training/reset").then(() => refresh("training", "tuned"));
    } else if (state.status === "error") {
      toast.error(t("feri.tuning.failed", { message: state.message ?? "" }));
      void post("training/reset").then(() => refresh("training"));
    }
  }, [state, refresh, t]);

  const name = nameDraft ?? (base ? `${base.name} · Feri` : "");
  const minutes = base ? Math.round(gbOf(base) * 4.1) * FACTOR[strength] : 20;
  const memory = base ? `${Math.max(2, Math.round(gbOf(base) * 2.3))} GB` : "–";
  const uploads = state?.uploads ?? [];
  const percent = preparingTeacher && state.teacherTotal
    ? Math.round(100 * (state.teacherExamples ?? 0) / state.teacherTotal)
    : state?.iters ? Math.min(100, Math.round(((state.iter ?? 0) / state.iters) * 100)) : 0;
  const eta = state?.etaSeconds ? duration(state.etaSeconds / 60) : null;

  const upload = async (files: FileList | File[]) => {
    for (const file of Array.from(files)) {
      try {
        await localAi(`upload?name=${encodeURIComponent(file.name)}`, {
          method: "POST",
          body: await file.arrayBuffer(),
          headers: { "Content-Type": "application/octet-stream" },
        });
      } catch (error) {
        toast.error(t("feri.common.error", { message: (error as Error).message }));
      }
    }
    refresh("training");
  };

  const start = async () => {
    if (!base) return;
    if (teacherMode && (!teacher || !topic.trim())) return;
    if (!teacherMode && !uploads.length && !(fromChats && chatIds.length)) {
      toast.warning(t("feri.tuning.needData"));
      return;
    }
    setStarting(true);
    try {
      let chats: unknown[] = [];
      if (fromChats && chatIds.length) {
        const response = await fetch(apiUrl("/api/feri/training-chats"), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chatIds }),
        });
        chats = ((await response.json()) as { examples?: unknown[] }).examples ?? [];
      }
      const prefix = `${base.name} · `;
      const clean = name.trim().startsWith(prefix) ? name.trim().slice(prefix.length) : name.trim();
      const parsedExamples = Number.parseInt(teacherExamplesInput, 10);
      const customTeacherExamples = Number.isFinite(parsedExamples)
        ? Math.min(100, Math.max(4, parsedExamples))
        : DEFAULT_TEACHER_EXAMPLES[strength];
      await post("training/start", {
        base: base.path,
        baseName: base.name,
        name: clean || "Feri",
        strength,
        autoStop,
        uploads: uploads.map((u) => u.id),
        chats,
        format: "mlx",
        ...(teacherMode && teacher
          ? { teacher: teacher.path, teacherName: teacher.name, topic: topic.trim(), teacherExamples: customTeacherExamples }
          : {}),
      });
      refresh("training");
      document.querySelector("[data-settings-scroll]")?.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setStarting(false);
    }
  };

  const stop = async (keep: boolean) => {
    setAsking(false);
    await post("training/stop", { keep }).catch(() => undefined);
    refresh("training");
  };

  const runningName = state?.baseName && state?.name ? `${state.baseName} · ${state.name}` : state?.name;
  const valLosses = state?.valLosses ?? [];
  const first = valLosses[0]?.[1];
  const last = valLosses.at(-1)?.[1];
  const improving = last != null && state?.bestVal != null && last <= state.bestVal + 0.005;
  const pass = state?.iters ? Math.max(1, Math.ceil(((state.iter ?? 0) / state.iters) * EPOCHS[(state.strength as Strength) ?? "m"])) : 1;

  const statusLine = () => {
    if (!state) return "";
    if (state.status === "discarded") return t("feri.tuning.cancelling");
    if (state.status === "preparing") {
      return t("feri.tuning.teacherProgress", { current: state.teacherExamples ?? 0, total: state.teacherTotal ?? 16 });
    }
    if (state.status === "fusing" || state.status === "stopping") return t("feri.tuning.fusing");
    if (state.status === "paused") return t("feri.tuning.paused");
    if (!state.iter) return t("feri.tuning.preparing");
    const parts = [t("feri.tuning.pass", { current: pass, total: EPOCHS[(state.strength as Strength) ?? "m"] })];
    if (first != null && last != null) {
      parts.push(`${t("feri.tuning.checkValue", { first: fmt(first), current: fmt(last) })} · ${improving ? t("feri.tuning.improving") : t("feri.tuning.stable")}`);
    }
    return parts.join(" · ");
  };

  const stopButton = (
    <Button variant="outline" size="sm" className="w-24" disabled={cancelling} onClick={() => preparingTeacher ? void stop(false) : setAsking(true)}>
      {t("feri.tuning.stop")}
    </Button>
  );

  const activeTeacherLabel = state?.teacherName ?? teacher?.name ?? "Kein Lehrer gewählt";
  const activeStudentLabel = state?.baseName ?? base?.name ?? "Kein Schüler gewählt";
  const recentLogs = state?.recentLogs ?? [];
  const recentExamples = state?.recentExamples ?? [];
  const ramUsedLabel = ramQuery.data?.totalGb
    ? `${ramQuery.data.usedGb.toFixed(1).replace(".", ",")} / ${ramQuery.data.totalGb} GB`
    : memory;
  const filledRamSegments = ramQuery.data?.percent
    ? Math.max(1, Math.min(10, Math.round(ramQuery.data.percent / 10)))
    : 5;

  return (
    <SettingsPage className="max-w-none space-y-6">
      <SettingsPageHeader title={t("feri.tuning.title")} description={t("feri.tuning.description")} />
      {!desktopBridge()?.localMode && <LocalModelRegistration />}
      <OfflineNotice error={models.error ?? training.error} />

      {/* 1. UNIFIED HERO CONTROL CENTER: Progress + Teacher↔Student Flow + Loss Curve + Start/Stop */}
      <section
        className={`rounded-2xl border p-5 space-y-4 transition-colors ${
          active
            ? "border-emerald-500/35 bg-background shadow-[0_0_0_1px_rgba(34,197,94,0.08)]"
            : "border-border bg-background"
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 items-center gap-3">
            <span
              className={`size-2.5 shrink-0 rounded-full ${
                preparingTeacher
                  ? "bg-blue-500 shadow-[0_0_10px_rgba(59,130,246,0.8)] animate-pulse"
                  : active
                    ? "bg-emerald-500 shadow-[0_0_10px_rgba(34,197,94,0.8)] animate-pulse"
                    : "bg-muted-foreground/40"
              }`}
            />
            <div className="min-w-0">
              <div className="truncate text-sm font-semibold text-foreground">
                {active && state
                  ? `${runningName ?? name} — ${
                      preparingTeacher
                        ? "Phase 1/2: Lehrer erstellt Trainingsbeispiele…"
                        : state.status === "paused"
                          ? "Training pausiert"
                          : state.status === "fusing" || state.status === "stopping"
                            ? "Modell wird zusammengeführt…"
                            : "Phase 2/2: LoRA-Training aktiv"
                    }`
                  : `Bereit zum Trainieren — ${name || "Neues Modell"}`}
              </div>
              <p className="mt-0.5 truncate text-xs text-muted-foreground">
                {active && state
                  ? statusLine()
                  : `${t("feri.tuning.durationValue", { duration: t("feri.tuning.upTo", { duration: duration(minutes) }), memory })} · Alles eingestellt und startklar`}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {active && state ? (
              <>
                {state.status === "running" && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void post("training/pause").then(() => refresh("training"))}
                  >
                    {t("feri.tuning.pause")}
                  </Button>
                )}
                {state.status === "paused" && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void post("training/resume").then(() => refresh("training"))}
                  >
                    {t("feri.tuning.resume")}
                  </Button>
                )}
                {stopButton}
              </>
            ) : (
              <Button
                size="sm"
                className="bg-emerald-500 text-emerald-950 font-semibold hover:bg-emerald-400"
                disabled={!base || starting || (teacherMode && (!teacher || !topic.trim()))}
                onClick={() => void start()}
              >
                <Brain data-icon="inline-start" />
                {t("feri.tuning.start")}
              </Button>
            )}
          </div>
        </div>

        {/* Stop / Keep Confirmation Banner (right inside the hero!) */}
        {asking && active && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-muted/20 px-4 py-3">
            <div className="min-w-0">
              <div className="text-sm font-medium">{t("feri.tuning.stopTitle")}</div>
              <p className="text-xs text-muted-foreground">{t("feri.tuning.stopDescription", { percent })}</p>
            </div>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" onClick={() => setAsking(false)}>
                {t("feri.tuning.keepRunning")}
              </Button>
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                onClick={() => void stop(false)}
              >
                {t("feri.tuning.discard")}
              </Button>
              <Button size="sm" onClick={() => void stop(true)}>
                {t("feri.tuning.keep")}
              </Button>
            </div>
          </div>
        )}

        {/* Teacher <-> Student Live Data Flow Strip */}
        <div className="grid grid-cols-1 items-center gap-3 rounded-xl border border-border bg-muted/15 px-4 py-3 @2xl:grid-cols-[minmax(160px,1fr)_1.8fr_minmax(160px,1fr)]">
          <div className="flex min-w-0 items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-emerald-400">
              L
            </div>
            <div className="min-w-0">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">
                {teacherMode || state?.teacherName ? "Lehrermodell" : "Datenquelle"}
              </div>
              <div className="truncate text-xs font-semibold text-foreground">
                {teacherMode || state?.teacherName
                  ? activeTeacherLabel
                  : uploads.length > 0
                    ? `${uploads.length} Datei(en)`
                    : fromChats && chatIds.length > 0
                      ? `${chatIds.length} Chat(s)`
                      : "Dateien / Chats"}
              </div>
            </div>
          </div>

          <div className="flex flex-col items-center gap-1.5">
            <div className="relative h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className={`h-full rounded-full transition-all duration-500 ${
                  preparingTeacher
                    ? "bg-blue-500 animate-pulse"
                    : active
                      ? "bg-emerald-500 animate-pulse"
                      : "bg-muted-foreground/25"
                }`}
                style={{ width: active ? `${Math.max(12, percent)}%` : "100%" }}
              />
            </div>
            <div className="truncate font-mono text-[11px] text-muted-foreground">
              {preparingTeacher
                ? `Datenfluss: ${state?.teacherExamples ?? 0} / ${state?.teacherTotal ?? 16} Beispiele → JSONL`
                : active
                  ? `LoRA-Training: Schritt ${state?.iter ?? 0} / ${state?.iters ?? 0}${last != null ? ` · Loss ${fmt(last)}` : ""}`
                  : "Lehrer / Dokumente → Trainingsdaten → Schüler-LoRA"}
            </div>
          </div>

          <div className="flex min-w-0 items-center justify-start gap-2.5 @2xl:justify-end">
            <div className="min-w-0 @2xl:text-right">
              <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Schülermodell</div>
              <div className="truncate text-xs font-semibold text-foreground">{activeStudentLabel}</div>
            </div>
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background text-xs font-bold text-emerald-400">
              S
            </div>
          </div>
        </div>

        {/* Progress + Loss Curve & Live Learning Feed Side-by-Side */}
        <div className="grid grid-cols-1 gap-4 @2xl:grid-cols-[1.35fr_1fr]">
          <div className="flex flex-col gap-3 rounded-xl border border-border bg-muted/15 p-4">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold tabular-nums text-foreground">
                {active
                  ? preparingTeacher
                    ? `Lehrer-Beispiele: ${state?.teacherExamples ?? 0} / ${state?.teacherTotal ?? 16} (${percent} %)`
                    : `Fortschritt: ${percent} % (${state?.iter ?? 0} / ${state?.iters ?? 0} Schritte)`
                  : "Fortschritt: 0 % (Bereit)"}
              </span>
              <span className="tabular-nums text-muted-foreground">
                {active
                  ? eta
                    ? `Restdauer: ${eta}`
                    : `${percent} %`
                  : t("feri.tuning.barEnd", { duration: duration(minutes) })}
              </span>
            </div>

            <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full transition-[width] duration-500"
                style={{
                  width: `${active ? percent : 0}%`,
                  background: preparingTeacher ? "#3b82f6" : GREEN,
                }}
              />
            </div>

            {/* Live SVG Loss Curve */}
            <LossCurve valLosses={valLosses} />

            <div className="grid grid-cols-3 gap-2.5">
              <div className="rounded-lg border border-border bg-background px-3 py-2">
                <div className="text-[10.5px] text-muted-foreground">Prüfwert (Loss)</div>
                <div className="mt-0.5 truncate font-mono text-xs font-semibold tabular-nums text-emerald-400">
                  {first != null && last != null
                    ? `${fmt(first)} → ${fmt(last)}`
                    : state?.trainLoss != null
                      ? fmt(state.trainLoss)
                      : "–"}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background px-3 py-2">
                <div className="text-[10.5px] text-muted-foreground">Tempo</div>
                <div className="mt-0.5 truncate font-mono text-xs font-semibold tabular-nums text-foreground">
                  {state?.tokPerSec ? `${state.tokPerSec} tok/s` : "–"}
                </div>
              </div>
              <div className="rounded-lg border border-border bg-background px-3 py-2">
                <div className="text-[10.5px] text-muted-foreground">RAM-Auslastung</div>
                <div className="mt-0.5 truncate font-mono text-xs font-semibold tabular-nums text-foreground">
                  {ramUsedLabel}
                </div>
              </div>
            </div>
          </div>

          {/* Live Learning Log & Teacher Examples Feed */}
          <div className="flex flex-col gap-2.5 rounded-xl border border-border bg-muted/15 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">Live-Lernprotokoll &amp; Beispiele</span>
              <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-0.5 text-[10.5px] font-medium text-emerald-400">
                {active ? "Live" : "Bereit"}
              </span>
            </div>
            <div className="flex max-h-40 flex-1 flex-col gap-1.5 overflow-y-auto font-mono text-[11px]">
              {recentLogs.length > 0 ? (
                [...recentLogs].reverse().map((entry, idx) => (
                  <div
                    key={`log-${idx}`}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground"
                  >
                    <span className="truncate">{entry}</span>
                  </div>
                ))
              ) : recentExamples.length > 0 ? (
                [...recentExamples].reverse().map((q, idx) => (
                  <div
                    key={`ex-${idx}`}
                    className="flex items-center gap-2 rounded-md border border-border bg-background px-2.5 py-1.5 text-foreground"
                  >
                    <span className="shrink-0 font-semibold text-emerald-400">
                      [#{recentExamples.length - idx}]
                    </span>
                    <span className="truncate">{q}</span>
                  </div>
                ))
              ) : (
                <div className="flex flex-1 items-center justify-center rounded-lg border border-dashed border-border bg-background/50 p-4 text-center text-xs text-muted-foreground">
                  Sobald das Training startet, siehst du hier live jedes erzeugte Lehrer-Beispiel und jeden LoRA-Lernschritt mit Loss-Wert.
                </div>
              )}
            </div>
          </div>
        </div>
      </section>

      {/* 2. SPACIOUS TWO-COLUMN CONFIGURATION (Native App Background Colors) */}
      <div className="grid grid-cols-1 gap-5 @3xl:grid-cols-2">
        {/* Left Card: Models & Training Data */}
        <section className="flex flex-col gap-4 rounded-2xl border border-border bg-background p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Modelle &amp; Trainingsdaten</h2>
              <p className="text-xs text-muted-foreground">Lehrer, Schüler und Dokumente kompakt auswählen</p>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-xs text-muted-foreground">{t("feri.tuning.teacherMode")}</span>
              <Switch
                aria-label={t("feri.tuning.teacherMode")}
                checked={teacherMode}
                onCheckedChange={setTeacherMode}
                disabled={active || starting}
              />
            </div>
          </div>

          <div className={`grid grid-cols-1 gap-3 ${teacherMode ? "@lg:grid-cols-2" : ""}`}>
            {teacherMode && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">{t("feri.tuning.teacher")}</label>
                <select
                  aria-label={t("feri.tuning.teacher")}
                  className="h-10 w-full rounded-lg border border-border bg-muted/15 px-3 text-sm text-foreground outline-none focus:border-emerald-500"
                  value={teacher?.path ?? ""}
                  onChange={(e) => setTeacherPath(e.target.value)}
                  disabled={active || starting}
                >
                  <option value="">{t("feri.tuning.teacherPlaceholder")}</option>
                  {teachers.map((model) => (
                    <option key={model.path} value={model.path}>
                      {model.name} · {formatGb(model.sizeBytes)}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">
                {t(teacherMode ? "feri.tuning.studentTitle" : "feri.tuning.baseTitle")}
              </label>
              <select
                aria-label={t(teacherMode ? "feri.tuning.studentTitle" : "feri.tuning.baseTitle")}
                className="h-10 w-full rounded-lg border border-border bg-muted/15 px-3 text-sm text-foreground outline-none focus:border-emerald-500"
                value={base?.path ?? ""}
                onChange={(e) => {
                  setBasePath(e.target.value);
                  setNameDraft(null);
                }}
                disabled={active || starting || bases.length === 0}
              >
                {bases.length === 0 && <option value="">{t("feri.tuning.baseEmpty")}</option>}
                {bases.map((m) => (
                  <option key={m.path} value={m.path}>
                    {m.name} · {formatGb(m.sizeBytes)}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {teacherMode && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-muted-foreground">{t("feri.tuning.topic")}</label>
              <Input
                aria-label={t("feri.tuning.topic")}
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                placeholder={t("feri.tuning.topicPlaceholder")}
                maxLength={2000}
                disabled={active || starting}
              />
            </div>
          )}

          {/* Compact Dropzone */}
          <div
            onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => { e.preventDefault(); setDragging(false); void upload(e.dataTransfer.files); }}
            className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-dashed px-4 py-3.5 transition-colors ${
              dragging ? "border-emerald-500 bg-emerald-500/10" : "border-border bg-muted/15"
            }`}
          >
            <div className="flex min-w-0 items-center gap-3">
              <FileText className="size-4 shrink-0 text-muted-foreground" />
              <div className="min-w-0">
                <div className="truncate text-xs font-medium text-foreground">{t("feri.tuning.dropTitle")}</div>
                <div className="truncate text-[11px] text-muted-foreground">{t("feri.tuning.dropHint")}</div>
              </div>
            </div>
            <Button variant="outline" size="sm" onClick={() => fileInput.current?.click()}>
              <Plus data-icon="inline-start" />
              {t("feri.tuning.chooseFiles")}
            </Button>
            <input
              ref={fileInput}
              type="file"
              multiple
              accept=".jsonl,.json,.txt,.md,.pdf"
              className="hidden"
              onChange={(e) => { if (e.target.files) void upload(e.target.files); e.target.value = ""; }}
            />
          </div>

          {uploads.length > 0 && (
            <div className="divide-y divide-border/70 rounded-lg border border-border">
              {uploads.map((u) => (
                <div key={u.id} className="flex items-center gap-3 px-3 py-2">
                  <FileText className="size-3.5 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate text-xs">{u.name}</span>
                  <span className="text-[11px] text-muted-foreground">{t("feri.tuning.examples", { count: u.count })}</span>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={t("feri.common.delete")}
                    onClick={() => void post("training/upload/delete", { id: u.id }).then(() => refresh("training"))}
                  >
                    <Trash2 />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="rounded-xl border border-border bg-muted/10 px-3.5 py-2.5">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-medium text-foreground">{t("feri.tuning.fromChats")}</div>
                <div className="truncate text-[11px] text-muted-foreground">
                  {fromChats && chatIds.length ? t("feri.tuning.chatsPicked", { count: chatIds.length }) : t("feri.tuning.fromChatsDescription")}
                </div>
              </div>
              <ToggleWithLabel checked={fromChats} onChange={setFromChats} />
            </div>
            {fromChats && <ChatPicker value={chatIds} onChange={setChatIds} />}
          </div>
        </section>

        {/* Right Card: Strength, Custom Examples & Live RAM Advisor */}
        <section className="flex flex-col gap-4 rounded-2xl border border-border bg-background p-5">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-semibold text-foreground">Stärke &amp; Speicher-Empfehlung</h2>
              <p className="text-xs text-muted-foreground">Automatische RAM-Prüfung passend zu deinem Mac</p>
            </div>
            {ramAdvice.freeGb != null && ramAdvice.totalGb != null && (
              <span className="rounded-full border border-border bg-muted/20 px-2.5 py-1 font-mono text-[11px] tabular-nums text-muted-foreground">
                Frei: {ramAdvice.freeGb.toFixed(1).replace(".", ",")} / {ramAdvice.totalGb} GB
              </span>
            )}
          </div>

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("feri.tuning.strength")}</label>
            <SettingsChoiceGroup
              label={t("feri.tuning.strength")}
              value={strength}
              onValueChange={(v) => {
                const next = v as Strength;
                setStrength(next);
                setTeacherExamplesCustom(false);
              }}
              options={[
                { value: "l", label: t("feri.tuning.light") },
                { value: "m", label: t("feri.tuning.medium") },
                { value: "s", label: t("feri.tuning.strong") },
              ]}
              className="w-full"
            />
          </div>

          {teacherMode && (
            <div className="space-y-2.5 rounded-xl border border-border bg-muted/15 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-foreground">Lehrer-Beispiele</div>
                  <div className="text-[11px] text-muted-foreground">
                    Empfohlen: {ramAdvice.recommended} · Sicher bis max. {ramAdvice.maxSafe}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  {teacherExamplesInput !== String(ramAdvice.recommended) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-8 px-2 text-xs text-muted-foreground"
                      disabled={active || starting}
                      onClick={() => {
                        setTeacherExamplesCustom(false);
                        setTeacherExamplesInput(String(ramAdvice.recommended));
                      }}
                    >
                      Empfohlen ({ramAdvice.recommended})
                    </Button>
                  )}
                  <Input
                    aria-label="Lehrer-Beispiele"
                    type="number"
                    min={4}
                    max={100}
                    step={4}
                    value={teacherExamplesInput}
                    onChange={(e) => {
                      setTeacherExamplesCustom(true);
                      setTeacherExamplesInput(e.target.value);
                    }}
                    onBlur={() => {
                      const n = Number.parseInt(teacherExamplesInput, 10);
                      setTeacherExamplesInput(
                        String(Number.isFinite(n) ? Math.min(100, Math.max(4, n)) : ramAdvice.recommended),
                      );
                    }}
                    disabled={active || starting}
                    className="h-9 w-[92px] text-right font-mono tabular-nums"
                  />
                </div>
              </div>

              {/* 10-Segment RAM Health Bar */}
              <div className="grid grid-cols-10 gap-1" aria-hidden="true">
                {Array.from({ length: 10 }).map((_, idx) => (
                  <div
                    key={idx}
                    className={`h-1.5 rounded-sm ${
                      idx < filledRamSegments
                        ? idx >= 8
                          ? "bg-red-500"
                          : idx >= 6
                            ? "bg-amber-500"
                            : "bg-emerald-500"
                        : "bg-muted"
                    }`}
                  />
                ))}
              </div>

              {Number.parseInt(teacherExamplesInput, 10) > ramAdvice.maxSafe && (
                <p className="text-[11px] text-amber-500">
                  Über RAM-Empfehlung ({ramAdvice.maxSafe}) – fertige Beispiele werden bei Speicherengpass automatisch gerettet
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">{t("feri.tuning.name")}</label>
            <Input
              value={name}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder={t("feri.tuning.namePlaceholder")}
              className="font-mono"
            />
          </div>

          <div className="flex items-center justify-between gap-3 rounded-xl border border-border bg-muted/10 px-3.5 py-2.5">
            <div className="min-w-0">
              <div className="text-xs font-medium text-foreground">{t("feri.tuning.autoStop")}</div>
              <div className="truncate text-[11px] text-muted-foreground">{t("feri.tuning.autoStopDescription")}</div>
            </div>
            <ToggleWithLabel checked={autoStop} onChange={setAutoStop} />
          </div>
        </section>
      </div>

      <CompareSection tuned={tuned.data?.models ?? []} />

      <TunedList models={tuned.data?.models ?? []} onChanged={() => refresh("tuned", "registered")} />

      <InfoButton open={infoOpen} onToggle={() => setInfoOpen((v) => !v)} />
    </SettingsPage>
  );
}

function LossCurve({ valLosses }: { valLosses: [number, number][] }) {
  if (valLosses.length === 0) {
    return (
      <div className="flex h-[54px] items-center justify-center rounded-lg border border-dashed border-border/70 bg-background/40 text-[11px] text-muted-foreground">
        Loss-Kurve erscheint automatisch ab dem ersten Prüfschritt
      </div>
    );
  }
  const values = valLosses.map(([, v]) => v);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = Math.max(0.01, max - min);
  const width = 360;
  const height = 54;
  const padX = 12;
  const padY = 8;
  const points = valLosses.map(([, v], idx) => {
    const x =
      valLosses.length === 1
        ? width / 2
        : padX + (idx / (valLosses.length - 1)) * (width - padX * 2);
    const y = padY + ((max - v) / span) * (height - padY * 2);
    return { x, y, v };
  });
  const linePath = points.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  const areaPath =
    points.length > 1
      ? `${linePath} L ${points[points.length - 1].x.toFixed(1)} ${height} L ${points[0].x.toFixed(1)} ${height} Z`
      : "";

  return (
    <svg viewBox={`0 0 ${width} ${height}`} className="h-[54px] w-full rounded-lg bg-background/60">
      {areaPath && <path d={areaPath} fill="rgba(34,197,94,0.14)" />}
      {points.length > 1 && (
        <path d={linePath} fill="none" stroke="#4ade80" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
      )}
      {points.map((p, idx) => (
        <circle
          key={idx}
          cx={p.x}
          cy={p.y}
          r={idx === points.length - 1 ? 3.8 : 2.8}
          fill={idx === 0 ? "#f59e0b" : "#4ade80"}
        />
      ))}
    </svg>
  );
}

function ToggleWithLabel({ checked, onChange }: { checked: boolean; onChange: (v: boolean) => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-end gap-2">
      <span className="text-xs text-muted-foreground">{checked ? t("feri.common.on") : t("feri.common.off")}</span>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}

function ChatPicker({ value, onChange }: { value: string[]; onChange: (ids: string[]) => void }) {
  const chats = useQuery(chatListQuery);
  const list = (chats.data ?? []).slice(0, 200);
  const set = new Set(value);
  return (
    <div className="max-h-64 space-y-0.5 overflow-y-auto py-2">
      {list.map((chat) => (
        <label key={chat.id} className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-muted/50">
          <input
            type="checkbox"
            className="size-3.5 accent-[var(--primary)]"
            checked={set.has(chat.id)}
            onChange={(e) => {
              const next = new Set(set);
              if (e.target.checked) next.add(chat.id);
              else next.delete(chat.id);
              onChange([...next]);
            }}
          />
          <span className="min-w-0 flex-1 truncate">{chat.title || "—"}</span>
          <span className="text-xs text-muted-foreground">{new Date(chat.updatedAt).toLocaleDateString("de-DE")}</span>
        </label>
      ))}
    </div>
  );
}

function CompareSection({ tuned }: { tuned: TunedModel[] }) {
  const { t } = useTranslation();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<{ base: string; tuned: string } | null>(null);
  const [pick, setPick] = useState(0);
  const model = tuned[pick] ?? tuned[0];

  const compare = async () => {
    if (!model || !question.trim()) return;
    setBusy(true);
    setAnswers(null);
    try {
      setAnswers(await post<{ base: string; tuned: string }>("compare", { base: model.base, tuned: model.path, prompt: question }));
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    } finally {
      setBusy(false);
    }
  };

  const shortName = model ? model.name.replace(`${model.baseName} · `, "") : "";
  const card = (title: string, text: string) => (
    <div className="min-w-0 space-y-2 rounded-lg border p-3">
      <div className="text-xs font-medium text-muted-foreground">{title}</div>
      <p className="text-sm leading-6 whitespace-pre-wrap">{text}</p>
    </div>
  );

  return (
    <section className="@container space-y-3">
      <SectionTitle title={t("feri.tuning.testTitle")} description={t("feri.tuning.testDescription")} />
      <div className="space-y-3">
        <div className="flex items-center gap-2">
          <Input
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && void compare()}
            placeholder={t("feri.tuning.testPlaceholder")}
            className="flex-1"
          />
          <Button variant="outline" size="sm" className="w-[110px]" disabled={!model || busy || !question.trim()} onClick={() => void compare()}>
            {t("feri.tuning.compare")}
          </Button>
        </div>
        <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
          {model ? (
            tuned.length > 1 ? (
              <select
                value={pick}
                onChange={(e) => { setPick(Number(e.target.value)); setAnswers(null); }}
                className="rounded-md border bg-transparent px-1.5 py-0.5 text-xs"
              >
                {tuned.map((m, i) => (
                  <option key={m.path} value={i}>
                    {t("feri.tuning.tunedModel", { name: m.name })}
                  </option>
                ))}
              </select>
            ) : (
              <span>{t("feri.tuning.tunedModel", { name: model.name })}</span>
            )
          ) : (
            <span>{t("feri.tuning.noTuned")}</span>
          )}
          {busy && <span>{t("feri.tuning.comparing")}</span>}
        </div>
        {answers && model && (
          <>
            <div className="grid gap-3 md:grid-cols-2">
              {card(t("feri.tuning.original", { name: model.baseName }), answers.base)}
              {card(t("feri.tuning.tuned", { name: shortName }), answers.tuned)}
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="outline" size="sm" onClick={() => toast.success(t("feri.tuning.voteThanks"))}>
                {t("feri.tuning.originalBetter")}
              </Button>
              <Button size="sm" onClick={() => toast.success(t("feri.tuning.voteThanks"))}>
                {t("feri.tuning.tunedBetter")}
              </Button>
            </div>
          </>
        )}
      </div>
    </section>
  );
}

function TunedList({ models, onChanged }: { models: TunedModel[]; onChanged: () => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string | null>(null);
  const [dest, setDest] = useState("~/Downloads");
  const [copied, setCopied] = useState<Record<string, string>>({});

  const remove = async (model: TunedModel) => {
    if (!window.confirm(t("feri.tuning.deleteConfirm", { name: model.name }))) return;
    try {
      await post("models/delete", { path: model.path });
      onChanged();
      if (!desktopBridge()?.localMode) {
        await unregisterLocalModel(model.path);
        onChanged();
      }
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const chooseFolder = async () => {
    const result = await post<{ path: string | null }>("choose-folder").catch(() => ({ path: null }));
    if (result.path) setDest(result.path.replace(/\/$/, ""));
  };

  const copy = async (model: TunedModel) => {
    try {
      await post("copy", { path: model.path, dest });
      setCopied((c) => ({ ...c, [model.path]: dest }));
      setOpen(null);
      toast.success(t("feri.tuning.copied", { dir: dest }));
    } catch (error) {
      toast.error(t("feri.common.error", { message: (error as Error).message }));
    }
  };

  const folderName = (model: TunedModel) => model.path.split("/").pop() ?? model.name;

  return (
    <section className="@container space-y-3">
      <SectionTitle title={t("feri.tuning.tunedTitle")} description={t("feri.tuning.tunedDescription")} />
      <div className="divide-y divide-border/70 border-y">
        {models.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">{t("feri.tuning.noTuned")}</p>}
        {models.map((m) => (
          <div key={m.path}>
            <div className="flex flex-wrap items-center gap-3 py-3">
              <Initials text={initialsOf(m.baseName || m.name)} />
              <div className="min-w-0 flex-1">
                <div className="text-sm font-medium leading-5">{m.name}</div>
                <p className="mt-0.5 truncate text-xs leading-5 text-muted-foreground" title={m.path}>
                  {t("feri.tuning.tunedMeta", {
                    date: new Date(m.created).toLocaleDateString("de-DE", { day: "numeric", month: "short", year: "numeric" }),
                    count: m.examples,
                    size: formatGb(m.sizeBytes),
                  })}
                  {copied[m.path] ? ` · ${t("feri.tuning.copyIn", { dir: copied[m.path] })}` : ""}
                </p>
              </div>
              <span className="flex shrink-0 gap-2">
                <Button variant="outline" size="sm" onClick={() => void post("reveal", { path: m.path })}>
                  {t("feri.tuning.showInFinder")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => setOpen(open === m.path ? null : m.path)}>
                  {t("feri.tuning.copyTo")}
                </Button>
              </span>
              <StatusPill label={t("feri.local.inChat")} color={GREEN} />
              <Button variant="ghost" size="sm" className="w-24 text-muted-foreground hover:bg-destructive/10 hover:text-destructive" onClick={() => void remove(m)}>
                <Trash2 data-icon="inline-start" />
                {t("feri.common.delete")}
              </Button>
            </div>
            {open === m.path && (
              <div className="mb-3 space-y-3 rounded-lg border bg-muted/30 p-3">
                <div className="text-sm font-medium">{t("feri.tuning.copyTitle")}</div>
                <p className="text-xs leading-5 text-muted-foreground">{t("feri.tuning.copyDescription")}</p>
                <div className="grid items-center gap-x-3 gap-y-2 text-xs" style={{ gridTemplateColumns: "90px minmax(0,1fr) auto" }}>
                  <span className="text-muted-foreground">{t("feri.tuning.targetFolder")}</span>
                  <span className="truncate font-mono">{dest}</span>
                  <Button variant="outline" size="sm" onClick={() => void chooseFolder()}>
                    {t("feri.common.change")}
                  </Button>
                  <span className="text-muted-foreground">{t("feri.tuning.folderName")}</span>
                  <span className="col-span-2 truncate font-mono">{folderName(m)}</span>
                  <span className="text-muted-foreground">{t("feri.tuning.contains")}</span>
                  <span className="col-span-2 text-muted-foreground">{t("feri.tuning.containsValue", { size: formatGb(m.sizeBytes) })}</span>
                </div>
                <div className="flex justify-end gap-2">
                  <Button variant="outline" size="sm" onClick={() => setOpen(null)}>
                    {t("feri.common.cancel")}
                  </Button>
                  <Button size="sm" onClick={() => void copy(m)}>
                    {t("feri.tuning.copy")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

function InfoButton({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const { t } = useTranslation();
  const block = (title: string, text: string) => (
    <div className="space-y-1">
      <div className="text-xs font-semibold">{title}</div>
      <div className="text-xs leading-5 text-muted-foreground">{text}</div>
    </div>
  );
  return (
    <>
      <button
        type="button"
        title={t("feri.common.info")}
        aria-label={t("feri.common.info")}
        onClick={onToggle}
        className="fixed right-6 bottom-6 z-40 inline-flex size-9 items-center justify-center rounded-full border bg-popover text-muted-foreground shadow-md motion-colors hover:text-foreground active:translate-y-px"
      >
        <Info className="size-5" />
      </button>
      {open && (
        <div className="fixed right-6 bottom-[72px] z-40 max-h-[calc(100vh-120px)] w-[340px] overflow-y-auto rounded-xl border bg-popover p-4 text-popover-foreground shadow-lg">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">{t("feri.tuning.infoTitle")}</span>
            <Button variant="ghost" size="icon-sm" aria-label={t("feri.common.close")} onClick={onToggle}>
              <X className="size-4" />
            </Button>
          </div>
          <div className="mt-3 space-y-3">
            {block(t("feri.tuning.infoWhat"), t("feri.tuning.infoWhatText"))}
            {block(t("feri.tuning.light"), t("feri.tuning.infoLight"))}
            {block(t("feri.tuning.medium"), t("feri.tuning.infoMedium"))}
            {block(t("feri.tuning.strong"), t("feri.tuning.infoStrong"))}
            {block(t("feri.tuning.autoStop"), t("feri.tuning.infoAutoStop"))}
            {block(t("feri.tuning.infoDuration"), t("feri.tuning.infoDurationText"))}
            {block(t("feri.tuning.infoPause"), t("feri.tuning.infoPauseText"))}
            {block(t("feri.tuning.infoTip"), t("feri.tuning.infoTipText"))}
          </div>
        </div>
      )}
    </>
  );
}

export type { TrainingState };
