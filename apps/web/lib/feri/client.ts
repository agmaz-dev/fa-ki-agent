"use client";

import { useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiUrl } from "@/lib/api-url";
import { modelConfigKeys } from "@/lib/queries/keys";
import type { ReasoningEffort } from "@fa-ki-agent/shared";

/** FA KI Agent: browser side of the local AI service on the Mac. */

export class LocalAiError extends Error {
  constructor(message: string, readonly offline = false) {
    super(message);
  }
}

export async function localAi<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(apiUrl(`/api/feri/local-ai/${path}`), {
    ...init,
    headers: init.body instanceof Blob || init.body instanceof ArrayBuffer
      ? init.headers
      : { "Content-Type": "application/json", ...init.headers },
  });
  const data = (await response.json().catch(() => ({}))) as { error?: unknown } & T;
  if (!response.ok) {
    const error = data?.error;
    const message = typeof error === "string" ? error : (error as { message?: string })?.message ?? response.statusText;
    throw new LocalAiError(message, response.status === 503 || message === "offline");
  }
  return data;
}

export const post = <T>(path: string, body?: unknown) =>
  localAi<T>(path, { method: "POST", body: JSON.stringify(body ?? {}) });

export interface SystemInfo {
  device: string;
  memoryGb: number;
  aiMemoryGb: number;
  llamaCpp: boolean;
  splash?: boolean;
  splashVersion?: string | null;
  splashPort?: number;
  engine?: "mlx" | "omlx" | "gguf" | "splash";
  omlxCacheGb?: number;
  omlxCacheUsedGb?: number;
  maxTokens?: number;
  contextLength?: number;
  temperature?: number | null;
}

export interface LocalModel {
  id: string;
  name: string;
  path: string;
  format: "mlx" | "gguf";
  sizeBytes: number;
  capabilities: string;
  thinkingSwitch?: "template" | "vision" | null;
  /** The template has an enable_thinking on/off switch. */
  thinkingToggle?: boolean;
  /** reasoning_effort levels the template accepts. */
  thinkingEfforts?: ReasoningEffort[];
}

export interface Download {
  id: string;
  repo: string;
  name: string;
  format: LocalModel["format"];
  status: "starting" | "downloading" | "cancelling" | "interrupted" | "done" | "error";
  capabilities: string;
  quant: string;
  done: number;
  total: number;
  error: string | null;
  path: string;
}

export function isActiveDownload(download: Download): boolean {
  return download.status === "starting" || download.status === "downloading" || download.status === "cancelling";
}

export interface TunedModel {
  name: string;
  base: string;
  baseName: string;
  thinkingSwitch?: LocalModel["thinkingSwitch"];
  thinkingToggle?: LocalModel["thinkingToggle"];
  thinkingEfforts?: LocalModel["thinkingEfforts"];
  examples: number;
  strength: string;
  created: string;
  stoppedAt: number | null;
  early: boolean;
  bestVal: number | null;
  path: string;
  sizeBytes: number;
}

export interface Upload {
  id: string;
  name: string;
  count: number;
  unit: "examples" | "sections";
}

export interface TrainingState {
  status: "idle" | "preparing" | "running" | "paused" | "stopping" | "discarded" | "fusing" | "done" | "error" | "cancelled";
  name?: string;
  base?: string;
  baseName?: string;
  teacherName?: string | null;
  strength?: string;
  examples?: number;
  teacherExamples?: number;
  teacherTotal?: number;
  iters?: number;
  iter?: number;
  tokPerSec?: number | null;
  etaSeconds?: number | null;
  trainLoss?: number | null;
  valLosses?: [number, number][];
  bestVal?: number | null;
  recentExamples?: string[];
  recentLogs?: string[];
  message?: string | null;
  result?: { path: string; name: string } | null;
  uploads: Upload[];
}

export interface RegisteredModel {
  id: string;
  path: string;
  label: string;
}

const keys = {
  system: ["feri", "local", "system"] as const,
  models: ["feri", "local", "models"] as const,
  tuned: ["feri", "local", "tuned"] as const,
  training: ["feri", "local", "training"] as const,
  registered: ["feri", "local", "registered"] as const,
};

export function useLocalSystem() {
  return useQuery({ queryKey: keys.system, queryFn: () => localAi<SystemInfo>("system"), retry: false, staleTime: 600_000 });
}

export function useLocalModels(enabled = true) {
  return useQuery({
    queryKey: keys.models,
    enabled,
    refetchOnWindowFocus: "always",
    queryFn: () => localAi<{ models: LocalModel[]; downloads: Download[] }>("models"),
    retry: false,
    refetchInterval: (query) =>
      (!query.state.data || query.state.data.downloads.some(isActiveDownload)) ? 1500 : false,
  });
}

export function useTunedModels(enabled = true) {
  return useQuery({
    queryKey: keys.tuned,
    queryFn: () => localAi<{ models: TunedModel[] }>("tuned"),
    enabled,
    refetchOnWindowFocus: "always",
    retry: false,
  });
}

const ACTIVE = new Set(["running", "paused", "stopping", "fusing", "preparing", "discarded"]);

export function useTraining() {
  return useQuery({
    queryKey: keys.training,
    queryFn: () => localAi<TrainingState>("training"),
    retry: false,
    refetchInterval: (query) => (ACTIVE.has(query.state.data?.status ?? "") ? 2000 : false),
  });
}

export function isTrainingActive(state: TrainingState | undefined): boolean {
  return ACTIVE.has(state?.status ?? "");
}

export function useRegisteredModels(enabled = true) {
  return useQuery({
    queryKey: keys.registered,
    enabled,
    queryFn: async () => {
      const response = await fetch(apiUrl("/api/feri/local-ai/register"));
      if (!response.ok) throw new LocalAiError(response.statusText);
      return ((await response.json()) as { registered: RegisteredModel[] }).registered;
    },
  });
}

export function useLocalAiRefresh() {
  const client = useQueryClient();
  return useCallback((...which: (keyof typeof keys)[]) => {
    for (const key of which.length ? which : (Object.keys(keys) as (keyof typeof keys)[])) {
      void client.invalidateQueries({ queryKey: keys[key] });
    }
    if (!which.length || which.includes("registered")) {
      void client.invalidateQueries({ queryKey: modelConfigKeys.all() });
    }
  }, [client]);
}

export async function registerLocalModel(input: { path: string; label: string; vision?: boolean; thinking?: boolean }) {
  const response = await fetch(apiUrl("/api/feri/local-ai/register"), {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new LocalAiError(response.statusText);
}

export async function unregisterLocalModel(path: string) {
  const response = await fetch(apiUrl("/api/feri/local-ai/register"), {
    method: "DELETE",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) throw new LocalAiError(response.statusText);
}

export function formatGb(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  if (gb < 1) return `${Math.max(0.1, Math.round(gb * 10) / 10).toLocaleString("de-DE")} GB`;
  return `${Math.round(gb).toLocaleString("de-DE")} GB`;
}

/** Curated models with their 4-bit sizes. Repo ids checked on Hugging Face. */
export interface CatalogModel {
  ini: string;
  name: string;
  org: string;
  mlx: string;
  gguf: string;
  caps: string;
  gb: number;
}

export const CATALOG: CatalogModel[] = [
  { ini: "LL", name: "Llama 3.2 3B", org: "Meta", mlx: "mlx-community/Llama-3.2-3B-Instruct-4bit", gguf: "unsloth/Llama-3.2-3B-Instruct-GGUF", caps: "t", gb: 1.8 },
  { ini: "QW", name: "Qwen3 4B", org: "Qwen", mlx: "mlx-community/Qwen3-4B-4bit", gguf: "unsloth/Qwen3-4B-GGUF", caps: "tdc", gb: 2.3 },
  { ini: "QW", name: "Qwen2.5 VL 7B", org: "Qwen", mlx: "mlx-community/Qwen2.5-VL-7B-Instruct-4bit", gguf: "unsloth/Qwen2.5-VL-7B-Instruct-GGUF", caps: "vt", gb: 5 },
  { ini: "GE", name: "Gemma 3 12B", org: "Google", mlx: "mlx-community/gemma-3-12b-it-4bit", gguf: "unsloth/gemma-3-12b-it-GGUF", caps: "vt", gb: 7 },
  { ini: "OA", name: "gpt-oss 20B", org: "OpenAI", mlx: "mlx-community/gpt-oss-20b-MXFP4-Q8", gguf: "unsloth/gpt-oss-20b-GGUF", caps: "tdc", gb: 12 },
  { ini: "MI", name: "Mistral Small 3.2 24B", org: "Mistral", mlx: "mlx-community/Mistral-Small-3.2-24B-Instruct-2506-4bit", gguf: "unsloth/Mistral-Small-3.2-24B-Instruct-2506-GGUF", caps: "vt", gb: 14 },
  { ini: "GE", name: "Gemma 3 27B", org: "Google", mlx: "mlx-community/gemma-3-27b-it-4bit", gguf: "unsloth/gemma-3-27b-it-GGUF", caps: "vt", gb: 16 },
  { ini: "QW", name: "Qwen3 30B A3B", org: "Qwen", mlx: "mlx-community/Qwen3-30B-A3B-4bit", gguf: "unsloth/Qwen3-30B-A3B-GGUF", caps: "tdc", gb: 17 },
  { ini: "QC", name: "Qwen3 Coder 30B", org: "Qwen", mlx: "mlx-community/Qwen3-Coder-30B-A3B-Instruct-4bit", gguf: "unsloth/Qwen3-Coder-30B-A3B-Instruct-GGUF", caps: "tc", gb: 17 },
  { ini: "OA", name: "gpt-oss 120B", org: "OpenAI", mlx: "mlx-community/gpt-oss-120b-MXFP4-Q8", gguf: "unsloth/gpt-oss-120b-GGUF", caps: "tdc", gb: 63 },
];

/** A model fits when it leaves headroom in the memory available for AI. */
export function fitsMemory(gb: number, aiMemoryGb: number | undefined): boolean {
  return aiMemoryGb ? gb <= aiMemoryGb * 0.85 : true;
}

/** List models that fit first, followed by larger models with their memory warning. */
export function recommended(aiMemoryGb: number | undefined): CatalogModel[] {
  const fitting = CATALOG.filter((model) => fitsMemory(model.gb, aiMemoryGb));
  const larger = CATALOG.filter((model) => !fitsMemory(model.gb, aiMemoryGb));
  return [...fitting.reverse(), ...larger].slice(0, 10);
}

/** Rough size of a model from its name, e.g. "Qwen3-30B-A3B-4bit" → 17 GB. */
export function estimateGb(id: string): number | null {
  const match = /(\d+(?:\.\d+)?)\s*[bB](?![a-z])/.exec(id.replace(/A\d+B/i, ""));
  if (!match) return null;
  const params = parseFloat(match[1]);
  const bits = /8bit|q8/i.test(id) ? 8 : /6bit|q6/i.test(id) ? 6 : /bf16|fp16|f16/i.test(id) ? 16 : 4.5;
  return Math.max(0.1, Math.round(((params * bits) / 8) * 1.05 * 10) / 10);
}

const DTYPE_BYTES: Record<string, number> = {
  F64: 8, I64: 8, U64: 8, F32: 4, I32: 4, F16: 2, BF16: 2, I16: 2, U16: 2, I8: 1, U8: 1, F8_E4M3: 1, F8_E5M2: 1, BOOL: 1,
};

/** Real download size from Hugging Face's safetensors summary. Quantized MLX weights are
 *  counted as U32 parameters; they take the quantization bits plus up to 1 bit for scales
 *  (group size 32), so the estimate errs on the safe side. */
export function sizeFromSafetensors(id: string, parameters: Record<string, number> | undefined): number | null {
  if (!parameters || Object.keys(parameters).length === 0) return null;
  const bits = /mxfp4|[-_]4bit|q4/i.test(id) ? 4 : /3bit|q3/i.test(id) ? 3 : /5bit|q5/i.test(id) ? 5
    : /6bit|q6/i.test(id) ? 6 : /8bit|q8/i.test(id) ? 8 : /2bit|q2/i.test(id) ? 2 : 4;
  let bytes = 0;
  for (const [dtype, count] of Object.entries(parameters)) {
    bytes += dtype === "U32" ? (count * (bits + 1)) / 8 : count * (DTYPE_BYTES[dtype] ?? 2);
  }
  return bytes > 0 ? Math.max(0.1, Math.round(bytes / 1e8) / 10) : null;
}

export function guessCapabilities(id: string, pipeline?: string, tags: string[] = []): string {
  const text = `${id} ${tags.join(" ")}`.toLowerCase();
  let caps = "";
  if (pipeline === "image-text-to-text" || /vl|vision|gemma-3-(4|12|27)b|llava|pixtral/.test(text)) caps += "v";
  if (/instruct|chat|-it|qwen3|gpt-oss|mistral|llama-3|gemma/.test(text)) caps += "t";
  if (/qwen3(?!-coder)|gpt-oss|r1|reason|think|magistral/.test(text)) caps += "d";
  if (/cod(e|er|ex|ing)|devstral/.test(text)) caps += "c";
  return caps;
}

export type LocalTeamMemberId = "lo" | "lo2" | "lo3";
export type TeamMemberId = "cc" | "cx" | "ag" | "he" | LocalTeamMemberId | "or";
export type WorkRole = "auto" | "plan" | "dev" | "design" | "test" | "review";

export interface MemberPermissions {
  workRole: WorkRole;
  label: string;
  read: boolean;
  write: "all" | "tests" | "none";
  tests: boolean;
  preview: boolean;
  typecheck: boolean;
  internet: boolean;
}

export interface RunChange {
  id: string;
  path: string;
  memberId?: string | null;
  memberName?: string | null;
  created: number;
  existedBefore: boolean;
  beforeHash: string | null;
  afterHash: string;
  gitDirtyBefore: boolean;
  addedLines: number;
  removedLines: number;
  diff: string;
  status: "applied" | "accepted" | "reverted";
}

export interface ProjectPolicy {
  isGitRepo: boolean;
  gitBranch: string | null;
  gitDirtyCount: number;
  offline: boolean;
  readOnly: boolean;
  hasRulesFile?: boolean;
  shellRulesCount?: number;
}

export interface PendingShellRequest {
  request: string;
  source: string;
  folder: string;
  command: string;
  needsWrite: boolean;
  created: number;
}

export interface MemberActivityItem {
  t: number;
  kind: "status" | "think" | "tool" | "text" | "guard" | "error";
  title: string;
  detail?: string;
}

export interface TeamMember {
  testRequest?: { request: string; command: string; folder: string; kind?: "test" | "shell"; canRemember?: boolean };
  testResults?: { command: string; exit: number; reason: string | null; output: string }[];
  id: TeamMemberId;
  name: string;
  model?: string | null;
  role: "l" | "h";
  workRole?: WorkRole;
  permissions?: MemberPermissions;
  task: string;
  status: "waiting" | "running" | "done" | "error" | "skipped";
  phase?: "plan" | "wait" | "final";
  output: string;
  activity?: MemberActivityItem[];
  liveThink?: string;
  liveText?: string;
  result: string | null;
  error: string | null;
  started?: number;
  ended?: number;
  internetRestricted?: boolean;
  usage?: { input: number; output: number; cost: number | null };
}

export interface TeamRun {
  chatId: string;
  id: string;
  mode: "team" | "single";
  task: string;
  status: "running" | "done" | "error" | "stopped";
  folder: string;
  created: number;
  ended: number | null;
  plan: { id: TeamMemberId; task: string }[] | null;
  fileNames?: string[];
  think?: "off" | "low" | "medium" | "high";
  projectPolicy?: ProjectPolicy;
  changes?: RunChange[];
  touchedFiles?: { path: string; memberId?: string | null; memberName?: string | null }[];
  members: TeamMember[];
}

export interface TeamChatInfo {
  id: string;
  title: string;
  folder: string;
  updated: number;
  running: boolean;
}

export interface TeamChat extends TeamChatInfo {
  runs: TeamRun[];
}

/** FA KI Agent: earlier team chats on this Mac. */
export function useTeamChats() {
  return useQuery({
    queryKey: ["feri", "team-chats"],
    queryFn: () => localAi<{ chats: TeamChatInfo[] }>("team/chats"),
    retry: false,
  });
}

/** FA KI Agent: one team chat; polls while an answer is running. */
export function useTeamChat(id: string) {
  return useQuery({
    queryKey: ["feri", "team-chat", id],
    queryFn: () => localAi<TeamChat>(`team/chat?id=${encodeURIComponent(id)}`),
    enabled: !!id,
    retry: false,
    refetchInterval: (query) => (query.state.data?.runs.some((r) => r.status === "running") ? 750 : false),
  });
}

export interface VideoScene {
  index: number;
  status: "queued" | "rendering" | "done" | "error";
  directorPrompt: string;
  startedAt?: number;
  finishedAt?: number | null;
  videoPath?: string | null;
  error?: string | null;
}

export interface VideoJob {
  id: string;
  title: string;
  prompt: string;
  status: "queued" | "rendering" | "done" | "error" | "cancelled";
  continuous: boolean;
  stopAfterCurrent: boolean;
  targetScenes: number;
  durationSeconds: number;
  resolution: string;
  watcherModel: string;
  referenceImages: string[];
  scenes: VideoScene[];
  currentSceneIndex: number;
  lookaheadPromptReady: boolean;
  finalVideoPath: string | null;
  lastFramePath: string | null;
  error: string | null;
  createdAt: number;
  updatedAt: number;
  finishedAt: number | null;
}

export interface VideoEngineStatus {
  ready: boolean;
  activeBackend: string | null;
  ltxInstalled: boolean;
  phospheneInstalled: boolean;
  phospheneAppInstalled?: boolean;
  phospheneModels?: string[];
  phospheneModelsCount?: number;
  phospheneDir: string | null;
  phospheneRunning: boolean;
  phospheneUrl: string;
  phospheneMcpPath: string | null;
  ffmpegAvailable: boolean;
  setup: {
    running: boolean;
    target: string;
    status: "idle" | "running" | "done" | "error";
    log: string;
    error: string | null;
  };
}

export interface VideoStudioState {
  engine: VideoEngineStatus;
  settings: {
    watcherModel: string;
    resolution: string;
    durationSeconds: number;
    ltxModelRepo: string;
    preferredEngine: string;
    keepCharacterConsistent: boolean;
  };
  outputDir: string;
  jobs: VideoJob[];
}

/** FA KI Agent: local LTX-2.5 / Phosphene video studio state & active queue. */
export function useVideoState() {
  return useQuery({
    queryKey: ["feri", "video-state"],
    queryFn: () => localAi<VideoStudioState>("video/state"),
    retry: false,
    refetchInterval: (query) => {
      const data = query.state.data;
      if (!data) return 4000;
      const busy =
        data.engine.setup.running ||
        data.jobs.some((j) => j.status === "rendering" || j.status === "queued");
      return busy ? 1500 : 6000;
    },
  });
}
