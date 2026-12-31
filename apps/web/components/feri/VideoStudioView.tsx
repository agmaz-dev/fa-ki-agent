"use client";

import { useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslation } from "react-i18next";
import {
  Clapperboard,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  ImagePlus,
  Loader2,
  Play,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  X,
} from "lucide-react";
import { apiUrl } from "@/lib/api-url";
import { desktopBridge } from "@/lib/desktop";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { toast } from "@/components/ui/toast";
import { useLocalStorage } from "@/lib/useLocalStorage";
import {
  localAi,
  post,
  useLocalModels,
  useVideoState,
  type VideoJob,
} from "@/lib/feri/client";
import { cn } from "@/lib/utils";

type StudioSubTab = "director" | "phosphene";

type PresetId = "single" | "short" | "long" | "endless";

interface UploadedRef {
  id: string;
  name: string;
  path: string;
}

const RESOLUTIONS = [
  { id: "704x480", label: "480p (704×480)" },
  { id: "768x512", label: "512p (768×512)" },
  { id: "1280x704", label: "720p HD (1280×704)" },
  { id: "1920x1088", label: "1080p Full HD (1920×1088)" },
] as const;

/** FA KI Agent: middle "Videos" tab combining the autonomous LTX-2.5 AI Director and embedded Phosphene GitHub Studio. */
export function VideoStudioView() {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const stateQuery = useVideoState();
  const modelsQuery = useLocalModels();

  const [subTab, setSubTab] = useLocalStorage<StudioSubTab>("feri.videoSubTab", "director");
  const [selectedJobId, setSelectedJobId] = useLocalStorage<string>("feri.videoJobId", "");
  const [prompt, setPrompt] = useState("");
  const [preset, setPreset] = useState<PresetId>("short");
  const [resolution, setResolution] = useState<string>("704x480");
  const [watcherModel, setWatcherModel] = useState<string>("");
  const [refs, setRefs] = useState<UploadedRef[]>([]);
  const [uploadingRef, setUploadingRef] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const state = stateQuery.data;
  const engine = state?.engine;
  const jobs = useMemo(() => state?.jobs ?? [], [state?.jobs]);
  const models = modelsQuery.data?.models ?? [];

  const activeJob: VideoJob | undefined = useMemo(() => {
    if (!selectedJobId) return jobs[0];
    return jobs.find((j) => j.id === selectedJobId) ?? jobs[0];
  }, [jobs, selectedJobId]);

  const refreshState = async () => {
    await queryClient.invalidateQueries({ queryKey: ["feri", "video-state"] });
  };

  const handleUploadRefs = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadingRef(true);
    try {
      const next: UploadedRef[] = [];
      for (const file of Array.from(files).slice(0, 4)) {
        const buf = await file.arrayBuffer();
        const saved = await localAi<UploadedRef>(
          `video/upload-ref?name=${encodeURIComponent(file.name)}`,
          {
            method: "POST",
            body: buf,
            headers: { "Content-Type": file.type || "application/octet-stream" },
          },
        );
        next.push(saved);
      }
      setRefs((prev) => [...prev, ...next].slice(0, 4));
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    } finally {
      setUploadingRef(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleEnqueue = async () => {
    const text = prompt.trim();
    if (!text || submitting) return;
    setSubmitting(true);
    try {
      const scenes = preset === "single" ? 1 : preset === "short" ? 3 : preset === "long" ? 6 : 1;
      const continuous = preset === "endless";
      const res = await post<{ ok: boolean; job: VideoJob }>("video/enqueue", {
        prompt: text,
        scenes,
        continuous,
        durationSeconds: 5,
        resolution,
        watcherModel: watcherModel || state?.settings.watcherModel || "",
        referenceImages: refs.map((r) => r.path),
      });
      setPrompt("");
      if (res.job?.id) setSelectedJobId(res.job.id);
      await refreshState();
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    } finally {
      setSubmitting(false);
    }
  };

  const handleControl = async (action: string, jobId: string) => {
    try {
      const res = await post<{ ok: boolean; message?: string }>("video/control", { action, jobId });
      if (res.message) toast.success({ title: res.message });
      await refreshState();
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  const handleSetup = async (target: "ltx-2-mlx" | "phosphene") => {
    try {
      await post("video/setup", { target });
      await refreshState();
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  const handleStartPhosphene = async () => {
    try {
      await post("video/phosphene/start", {});
      setIframeKey((k) => k + 1);
      await refreshState();
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  const handleReveal = async (filePath?: string | null) => {
    try {
      await post("video/reveal", { path: filePath || "" });
    } catch (error) {
      toast.error({ title: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Mode switch between Autonomous Director and embedded Phosphene GitHub Studio */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b px-4 py-2">
        <div className="inline-flex rounded-lg bg-muted p-0.5">
          <button
            type="button"
            onClick={() => setSubTab("director")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              subTab === "director"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Sparkles className="size-3.5" />
            <span>{t("feri.video.directorTab")}</span>
          </button>
          <button
            type="button"
            onClick={() => setSubTab("phosphene")}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
              subTab === "phosphene"
                ? "bg-background text-foreground shadow-xs"
                : "text-muted-foreground hover:text-foreground",
            )}
          >
            <Film className="size-3.5" />
            <span>{t("feri.video.studioTab")}</span>
          </button>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void handleReveal("")}
          >
            <FolderOpen className="mr-1.5 size-3.5" />
            {t("feri.video.openFolder")}
          </Button>
          {subTab === "phosphene" && engine?.phospheneRunning && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setIframeKey((k) => k + 1)}
              >
                <RefreshCw className="mr-1.5 size-3.5" />
                {t("feri.video.reloadStudio")}
              </Button>
              {desktopBridge()?.openInBrowser && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => void desktopBridge()?.openInBrowser?.(engine.phospheneUrl)}
                >
                  <ExternalLink className="mr-1.5 size-3.5" />
                  {t("feri.video.openInSideBrowser")}
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {subTab === "phosphene" ? (
        <div className="flex min-h-0 flex-1 flex-col">
          {engine?.phospheneRunning ? (
            <iframe
              key={iframeKey}
              src={engine.phospheneUrl}
              title={t("feri.video.studioTab")}
              className="h-full min-h-0 w-full flex-1 border-0 bg-background"
            />
          ) : (
            <div className="mx-auto flex max-w-xl flex-1 flex-col items-center justify-center gap-4 p-8 text-center">
              <div className="flex size-14 items-center justify-center rounded-2xl bg-muted">
                <Film className="size-7 text-foreground" />
              </div>
              <h2 className="text-lg font-semibold">{t("feri.video.phospheneOfflineTitle")}</h2>
              <p className="text-sm text-muted-foreground">{t("feri.video.phospheneOfflineBody")}</p>
              <div className="flex flex-wrap justify-center gap-2">
                {engine?.phospheneInstalled ? (
                  <Button type="button" onClick={() => void handleStartPhosphene()}>
                    <Play className="mr-1.5 size-4" />
                    {t("feri.video.startPhospheneButton")}
                  </Button>
                ) : (
                  <Button
                    type="button"
                    disabled={engine?.setup.running}
                    onClick={() => void handleSetup("phosphene")}
                  >
                    {engine?.setup.running ? (
                      <Loader2 className="mr-1.5 size-4 animate-spin" />
                    ) : (
                      <Download className="mr-1.5 size-4" />
                    )}
                    {engine?.setup.running
                      ? t("feri.video.setupRunning")
                      : t("feri.video.installPhospheneButton")}
                  </Button>
                )}
              </div>
              {engine?.setup.log && (
                <pre className="mt-2 max-h-48 w-full overflow-auto rounded-lg border bg-muted/40 p-3 text-left text-xs text-muted-foreground">
                  {engine.setup.log}
                </pre>
              )}
            </div>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="mx-auto flex w-full max-w-4xl flex-col gap-5 p-4 sm:p-6">
            {/* Phosphene fusion status banner when existing Phosphene Mac App & models are connected */}
            {engine && engine.activeBackend === "phosphene" && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-foreground">
                    Phosphene verbunden{engine.phospheneRunning ? ` · ${engine.phospheneUrl}` : " (startet automatisch beim Render)"}
                  </div>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Nutzt direkt deine bereits installierten Phosphene-Modelle
                    {engine.phospheneModelsCount ? ` (${engine.phospheneModelsCount} Modelle, inkl. 8-Bit LTX-2.5)` : ""} – 0 GB doppelter Download.
                  </p>
                </div>
                {!engine.phospheneRunning && (
                  <Button type="button" size="sm" variant="outline" onClick={() => void handleStartPhosphene()}>
                    <Play className="mr-1.5 size-3.5" />
                    {t("feri.video.startPhospheneButton")}
                  </Button>
                )}
              </div>
            )}

            {/* One-click free engine setup banner only when neither Phosphene nor LTX-2.5 MLX is ready */}
            {engine && !engine.ready && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4">
                <div className="font-medium text-sm">{t("feri.video.engineNotReadyTitle")}</div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {t("feri.video.engineNotReadyBody")}
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={engine.setup.running}
                    onClick={() => void handleSetup("ltx-2-mlx")}
                  >
                    {engine.setup.running && engine.setup.target === "ltx-2-mlx" ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <Download className="mr-1.5 size-3.5" />
                    )}
                    {engine.setup.running
                      ? t("feri.video.setupRunning")
                      : t("feri.video.installLtxButton")}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={engine.setup.running}
                    onClick={() => void handleSetup("phosphene")}
                  >
                    <Film className="mr-1.5 size-3.5" />
                    {t("feri.video.installPhospheneButton")}
                  </Button>
                </div>
                {engine.setup.log && (
                  <pre className="mt-3 max-h-36 overflow-auto rounded-md border bg-background/80 p-2 text-xs text-muted-foreground">
                    {engine.setup.log}
                  </pre>
                )}
              </div>
            )}

            {/* Simple German Director Composer */}
            <div className="rounded-2xl border bg-card p-4 shadow-xs">
              <Textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                    e.preventDefault();
                    void handleEnqueue();
                  }
                }}
                rows={3}
                placeholder={t("feri.video.promptPlaceholder")}
                className="resize-none border-0 bg-transparent p-0 text-sm shadow-none focus-visible:ring-0"
              />

              {/* Uploaded character reference photos */}
              {refs.length > 0 && (
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {refs.map((ref) => (
                    <div
                      key={ref.id}
                      className="relative flex items-center gap-2 rounded-lg border bg-muted/50 p-1.5 pr-7"
                    >
                      <img
                        src={apiUrl(`/api/feri/local-ai/video/file?ref=${encodeURIComponent(ref.id)}`)}
                        alt={ref.name}
                        className="size-10 rounded object-cover"
                      />
                      <span className="max-w-28 truncate text-xs">{ref.name}</span>
                      <button
                        type="button"
                        onClick={() => setRefs((prev) => prev.filter((r) => r.id !== ref.id))}
                        aria-label={t("feri.video.deleteJob")}
                        className="absolute top-1 right-1 rounded p-0.5 text-muted-foreground hover:bg-background hover:text-foreground"
                      >
                        <X className="size-3" />
                      </button>
                    </div>
                  ))}
                  <span className="text-xs text-muted-foreground">
                    {t("feri.video.characterConsistencyHint")}
                  </span>
                </div>
              )}

              {/* Mode presets */}
              <div className="mt-3 flex flex-wrap gap-1.5">
                {(
                  [
                    ["single", t("feri.video.modeSingle")],
                    ["short", t("feri.video.modeShort")],
                    ["long", t("feri.video.modeLong")],
                    ["endless", t("feri.video.modeEndless")],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setPreset(id)}
                    className={cn(
                      "rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                      preset === id
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background text-muted-foreground hover:text-foreground",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {/* Bottom bar: photo button, resolution, watcher model, start button */}
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    multiple
                    className="hidden"
                    onChange={(e) => void handleUploadRefs(e.target.files)}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={uploadingRef}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    {uploadingRef ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <ImagePlus className="mr-1.5 size-3.5" />
                    )}
                    {t("feri.video.addCharacterPhoto")}
                  </Button>

                  <select
                    aria-label={t("feri.video.resolutionLabel")}
                    value={resolution}
                    onChange={(e) => setResolution(e.target.value)}
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                  >
                    {RESOLUTIONS.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.label}
                      </option>
                    ))}
                  </select>

                  <select
                    aria-label={t("feri.video.watcherModelLabel")}
                    value={watcherModel}
                    onChange={(e) => setWatcherModel(e.target.value)}
                    className="h-8 max-w-52 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="">{t("feri.video.watcherModelAuto")}</option>
                    {models.map((m) => (
                      <option key={m.path} value={m.path}>
                        {m.name}
                      </option>
                    ))}
                  </select>
                </div>

                <Button
                  type="button"
                  disabled={!prompt.trim() || submitting}
                  onClick={() => void handleEnqueue()}
                >
                  {submitting ? (
                    <Loader2 className="mr-1.5 size-4 animate-spin" />
                  ) : (
                    <Clapperboard className="mr-1.5 size-4" />
                  )}
                  {submitting ? t("feri.video.starting") : t("feri.video.startProduction")}
                </Button>
              </div>
            </div>

            {/* Active / Selected Video Job Card with built-in finished MP4 player */}
            {activeJob && (
              <div className="rounded-2xl border bg-card p-4 shadow-xs">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h3 className="text-base font-semibold">{activeJob.title}</h3>
                    <p className="mt-0.5 text-xs text-muted-foreground">{activeJob.prompt}</p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeJob.status === "rendering" && (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-300">
                        <Loader2 className="size-3 animate-spin" />
                        {t("feri.video.statusRendering", {
                          current: activeJob.currentSceneIndex || 1,
                          target: activeJob.continuous ? "∞" : activeJob.targetScenes,
                        })}
                      </span>
                    )}
                    {activeJob.status === "queued" && (
                      <span className="rounded-full bg-muted px-2.5 py-1 text-xs font-medium">
                        {t("feri.video.statusQueued")}
                      </span>
                    )}
                    {activeJob.status === "done" && (
                      <span className="rounded-full bg-emerald-500/15 px-2.5 py-1 text-xs font-medium text-emerald-600 dark:text-emerald-300">
                        {t("feri.video.statusDone")}
                      </span>
                    )}
                    {activeJob.status === "error" && (
                      <span className="rounded-full bg-destructive/15 px-2.5 py-1 text-xs font-medium text-destructive">
                        {t("feri.video.statusError")}
                      </span>
                    )}
                    {activeJob.lookaheadPromptReady && (
                      <span className="rounded-full border border-emerald-500/40 px-2.5 py-1 text-xs text-emerald-600 dark:text-emerald-300">
                        {t("feri.video.lookaheadReady")}
                      </span>
                    )}
                  </div>
                </div>

                {activeJob.error && (
                  <div className="mt-3 rounded-lg border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive">
                    {activeJob.error}
                  </div>
                )}

                {activeJob.finalVideoPath && (
                  <div className="mt-4 overflow-hidden rounded-xl border bg-black">
                    <video
                      key={`${activeJob.id}-${activeJob.updatedAt}`}
                      controls
                      playsInline
                      className="max-h-[460px] w-full"
                      src={apiUrl(
                        `/api/feri/local-ai/video/file?job=${encodeURIComponent(activeJob.id)}&t=${Math.floor(activeJob.updatedAt)}`,
                      )}
                    />
                  </div>
                )}

                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {(activeJob.status === "rendering" || activeJob.status === "queued") &&
                    (activeJob.continuous || activeJob.targetScenes > 1) &&
                    !activeJob.stopAfterCurrent && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleControl("serie_stoppen", activeJob.id)}
                      >
                        <Square className="mr-1.5 size-3.5" />
                        {t("feri.video.stopAfterCurrent")}
                      </Button>
                    )}

                  {activeJob.status === "done" && (
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => void handleControl("weiter", activeJob.id)}
                    >
                      <Plus className="mr-1.5 size-3.5" />
                      {t("feri.video.extendOneScene")}
                    </Button>
                  )}

                  {activeJob.finalVideoPath && (
                    <>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => void handleReveal(activeJob.finalVideoPath)}
                      >
                        <FolderOpen className="mr-1.5 size-3.5" />
                        {t("feri.video.showInFinder")}
                      </Button>
                      <a
                        href={apiUrl(`/api/feri/local-ai/video/file?job=${encodeURIComponent(activeJob.id)}`)}
                        download={`${activeJob.title || "video"}.mp4`}
                        className="inline-flex h-8 items-center rounded-md border px-3 text-xs font-medium hover:bg-accent"
                      >
                        <Download className="mr-1.5 size-3.5" />
                        {t("feri.video.downloadMp4")}
                      </a>
                    </>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
