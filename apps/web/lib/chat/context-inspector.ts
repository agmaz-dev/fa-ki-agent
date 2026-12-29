import type { UIMessage } from "ai";
import { readMessageStats, type MessageStats } from "@fa-ki-agent/shared/message-stats";
import type { UsageTotals } from "@/lib/usage/types";

export type ContextCategoryId =
  | "shell"
  | "thinking"
  | "files"
  | "checkpoint"
  | "tools"
  | "messages"
  | "system"
  | "toolCatalog"
  | "projectRules"
  | "unallocated";

export type ContextGroupId = "session" | "setup";

export interface ContextItemDetail {
  id: string;
  category: ContextCategoryId;
  group: ContextGroupId;
  title: string;
  subtitle?: string;
  turnNumber?: number;
  messageId?: string;
  tokens: number;
  chars: number;
  inputText?: string;
  outputText?: string;
  content: string;
  status?: string;
}

export interface ContextCategorySummary {
  id: ContextCategoryId;
  group: ContextGroupId;
  tokens: number;
  percentage: number;
  items: ContextItemDetail[];
}

export interface ContextTurnPoint {
  turnNumber: number;
  messageId: string;
  totalTokens: number;
  deltaTokens: number;
  cacheReadTokens: number;
  cacheHitPercent: number | null;
  dominantCategory: ContextCategoryId;
  ttftMs?: number;
  tps?: number;
}

export interface ContextInspection {
  usedTokens: number;
  contextWindow?: number;
  usedPercent: number | null;
  cacheHitPercent: number | null;
  cacheReadTokens: number;
  sessionTokens: number;
  setupTokens: number;
  categories: ContextCategorySummary[];
  sessionCategories: ContextCategorySummary[];
  setupCategories: ContextCategorySummary[];
  turns: ContextTurnPoint[];
  peakDeltaTokens: number;
  compactedMessagesCount: number;
  recommendCompaction: boolean;
}

export interface InspectContextInput {
  messages: readonly UIMessage[];
  storedStats?: Record<string, MessageStats>;
  contextUsage?: { usedTokens: number; contextWindow?: number };
  sessionUsage?: UsageTotals;
  projectName?: string;
  modelName?: string;
}

const CHARS_PER_TOKEN = 3.8;
const COMPACTION_WARN_TOKENS = 128_000;

const SHELL_TOOL_NAMES = new Set([
  "projekt_befehl",
  "befehl_ausfuehren",
  "codeExecution",
  "executeCode",
  "run_command",
  "bash",
  "shell",
  "terminal",
]);

const FILE_TOOL_NAMES = new Set([
  "datei_lesen",
  "datei_schreiben",
  "datei_erstellen",
  "dateien_suchen",
  "ordner_auflisten",
  "projekt_suchen",
  "projekt_uebersicht",
  "projekt_regeln",
  "stelle_ersetzen",
  "code_intelligenz",
  "typen_pruefen",
  "readAttachment",
  "createDocument",
  "updateDocument",
  "read_file",
  "write_file",
  "edit_file",
  "glob",
  "grep",
]);

export function estimateTokens(text: string): number {
  if (!text) return 0;
  return Math.max(1, Math.ceil(text.length / CHARS_PER_TOKEN));
}

export function formatCompactTokens(tokens: number): string {
  const abs = Math.abs(tokens);
  const sign = tokens < 0 ? "-" : "";
  if (abs >= 1_000_000) {
    const val = abs / 1_000_000;
    return `${sign}${val >= 10 ? val.toFixed(1) : val.toFixed(2)}M`;
  }
  if (abs >= 10_000) {
    return `${sign}${Math.round(abs / 1000)}k`;
  }
  if (abs >= 1_000) {
    return `${sign}${(abs / 1000).toFixed(1)}k`;
  }
  return `${sign}${Math.round(abs)}`;
}

function stringifyPayload(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function truncatePreview(text: string, maxChars = 16000): string {
  if (text.length <= maxChars) return text;
  const omitted = text.length - maxChars;
  return `${text.slice(0, maxChars)}\n\n… (+${omitted.toLocaleString()} chars)`;
}

function extractToolName(part: Record<string, unknown>): string {
  if (typeof part.toolName === "string" && part.toolName) return part.toolName;
  if (typeof part.type === "string" && part.type.startsWith("tool-")) {
    return part.type.slice("tool-".length);
  }
  return "tool";
}

function classifyTool(toolName: string): ContextCategoryId {
  const normalized = toolName.trim();
  const lower = normalized.toLowerCase();
  if (
    SHELL_TOOL_NAMES.has(normalized) ||
    lower.includes("befehl") ||
    lower.includes("shell") ||
    lower.includes("bash") ||
    lower.includes("command") ||
    lower.includes("exec")
  ) {
    return "shell";
  }
  if (
    FILE_TOOL_NAMES.has(normalized) ||
    lower.includes("datei") ||
    lower.includes("file") ||
    lower.includes("projekt_") ||
    lower.includes("document") ||
    lower.includes("code_intelligenz") ||
    lower.includes("typen_") ||
    lower.includes("stelle_ersetzen") ||
    lower.includes("attachment")
  ) {
    return "files";
  }
  return "tools";
}

function summarizeToolTitle(toolName: string, input: unknown): string {
  if (input && typeof input === "object") {
    const rec = input as Record<string, unknown>;
    const candidate =
      rec.befehl ??
      rec.command ??
      rec.pfad ??
      rec.path ??
      rec.query ??
      rec.suchbegriff ??
      rec.muster ??
      rec.adresse ??
      rec.url ??
      rec.title ??
      rec.name ??
      rec.aktion;
    if (typeof candidate === "string" && candidate.trim()) {
      const compact = candidate.trim().replace(/\s+/g, " ");
      const clipped = compact.length > 64 ? `${compact.slice(0, 61)}…` : compact;
      return `${toolName}: ${clipped}`;
    }
  }
  return toolName;
}

function findActiveCheckpoint(messages: readonly UIMessage[]): {
  boundaryIndex: number;
  summary: string;
  ownerMessageId: string;
} | null {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (msg.role !== "assistant") continue;
    const meta = msg.metadata as Record<string, unknown> | undefined;
    const cp = meta?.contextCheckpoint as Record<string, unknown> | undefined;
    if (
      cp &&
      cp.version === 1 &&
      typeof cp.summary === "string" &&
      cp.summary.trim() &&
      typeof cp.boundaryMessageId === "string"
    ) {
      const boundaryIndex = messages.findIndex((m) => m.id === cp.boundaryMessageId);
      if (boundaryIndex >= 1 && boundaryIndex <= i) {
        return {
          boundaryIndex,
          summary: cp.summary,
          ownerMessageId: msg.id,
        };
      }
    }
  }
  return null;
}

export function inspectChatContext(input: InspectContextInput): ContextInspection {
  const { messages, storedStats = {}, contextUsage, sessionUsage, projectName } = input;
  const items: ContextItemDetail[] = [];
  const discoveredToolNames = new Set<string>();

  const checkpoint = findActiveCheckpoint(messages);
  const boundaryIndex = checkpoint ? checkpoint.boundaryIndex : 0;
  const compactedMessagesCount = checkpoint ? boundaryIndex : 0;

  // Include system messages before boundary, plus active messages from boundary onward.
  if (checkpoint) {
    const summary = checkpoint.summary;
    items.push({
      id: `checkpoint-${checkpoint.ownerMessageId}`,
      category: "checkpoint",
      group: "session",
      title: `Checkpoint (${compactedMessagesCount})`,
      subtitle: checkpoint.ownerMessageId,
      messageId: checkpoint.ownerMessageId,
      tokens: estimateTokens(summary),
      chars: summary.length,
      content: truncatePreview(summary),
    });
  }

  let turnCounter = 0;
  const turns: ContextTurnPoint[] = [];
  let runningEstimate = checkpoint ? estimateTokens(checkpoint.summary) : 0;
  let prevTurnTotal = 0;

  let latestStats: MessageStats | null = null;

  for (let idx = 0; idx < messages.length; idx++) {
    const msg = messages[idx];
    const isBeforeBoundary = idx < boundaryIndex;
    const inActiveContext = !isBeforeBoundary || msg.role === "system";

    const msgStats =
      msg.role === "assistant"
        ? (readMessageStats(msg) ?? storedStats[msg.id] ?? null)
        : null;
    if (msgStats) latestStats = msgStats;

    const turnCategoryTokens: Partial<Record<ContextCategoryId, number>> = {};
    let msgEstimatedTokens = 0;

    if (msg.role === "assistant") {
      turnCounter += 1;
    }

    const parts = Array.isArray(msg.parts) ? msg.parts : [];
    for (let partIdx = 0; partIdx < parts.length; partIdx++) {
      const part = parts[partIdx] as Record<string, unknown>;
      if (!part || typeof part.type !== "string") continue;

      if (part.type === "text" && typeof part.text === "string" && part.text.trim()) {
        const text = part.text;
        const tokens = estimateTokens(text);
        msgEstimatedTokens += tokens;
        const category: ContextCategoryId = msg.role === "system" ? "system" : "messages";
        turnCategoryTokens[category] = (turnCategoryTokens[category] ?? 0) + tokens;
        if (inActiveContext) {
          const firstLine = text.trim().split(/\r?\n/, 1)[0] ?? "";
          const clipped = firstLine.length > 68 ? `${firstLine.slice(0, 65)}…` : firstLine;
          items.push({
            id: `${msg.id}-text-${partIdx}`,
            category,
            group: category === "system" ? "setup" : "session",
            title: clipped || msg.role,
            subtitle: msg.role === "user" ? "User" : msg.role === "assistant" ? "Assistant" : "System",
            turnNumber: msg.role === "assistant" ? turnCounter : undefined,
            messageId: msg.id,
            tokens,
            chars: text.length,
            content: truncatePreview(text),
          });
        }
      } else if (part.type === "reasoning" && typeof part.text === "string" && part.text.trim()) {
        const text = part.text;
        const tokens = estimateTokens(text);
        msgEstimatedTokens += tokens;
        turnCategoryTokens.thinking = (turnCategoryTokens.thinking ?? 0) + tokens;
        if (inActiveContext) {
          const firstLine = text.trim().split(/\r?\n/, 1)[0] ?? "";
          const clipped = firstLine.length > 64 ? `${firstLine.slice(0, 61)}…` : firstLine;
          items.push({
            id: `${msg.id}-thinking-${partIdx}`,
            category: "thinking",
            group: "session",
            title: clipped || `Turn #${turnCounter}`,
            turnNumber: turnCounter || undefined,
            messageId: msg.id,
            tokens,
            chars: text.length,
            content: truncatePreview(text),
          });
        }
      } else if (part.type === "file") {
        const name =
          (typeof part.filename === "string" && part.filename) ||
          (typeof part.mediaType === "string" && part.mediaType) ||
          "Attachment";
        const urlStr = typeof part.url === "string" ? part.url : "";
        // Avoid inflating token estimate from huge data URLs; represent attachment footprint sanely.
        const rawChars = urlStr.startsWith("data:") ? 600 : Math.max(name.length, Math.min(urlStr.length, 4000));
        const tokens = Math.max(120, Math.ceil(rawChars / CHARS_PER_TOKEN));
        msgEstimatedTokens += tokens;
        turnCategoryTokens.files = (turnCategoryTokens.files ?? 0) + tokens;
        if (inActiveContext) {
          items.push({
            id: `${msg.id}-file-${partIdx}`,
            category: "files",
            group: "session",
            title: name,
            subtitle: typeof part.mediaType === "string" ? part.mediaType : undefined,
            turnNumber: msg.role === "assistant" ? turnCounter : undefined,
            messageId: msg.id,
            tokens,
            chars: rawChars,
            content: `${name}${typeof part.mediaType === "string" ? ` (${part.mediaType})` : ""}`,
          });
        }
      } else if (part.type === "dynamic-tool" || part.type.startsWith("tool-")) {
        const toolName = extractToolName(part);
        discoveredToolNames.add(toolName);
        const category = classifyTool(toolName);
        const inputText = stringifyPayload(part.input);
        const outputText = stringifyPayload(part.output ?? part.errorText);
        const combined = [inputText, outputText].filter(Boolean).join("\n\n");
        const tokens = estimateTokens(combined || toolName);
        msgEstimatedTokens += tokens;
        turnCategoryTokens[category] = (turnCategoryTokens[category] ?? 0) + tokens;
        if (inActiveContext) {
          const callId =
            typeof part.toolCallId === "string" && part.toolCallId
              ? part.toolCallId
              : `${msg.id}-tool-${partIdx}`;
          items.push({
            id: `${callId}-${partIdx}`,
            category,
            group: "session",
            title: summarizeToolTitle(toolName, part.input),
            subtitle: toolName,
            turnNumber: turnCounter || undefined,
            messageId: msg.id,
            tokens,
            chars: combined.length,
            inputText: inputText ? truncatePreview(inputText, 8000) : undefined,
            outputText: outputText ? truncatePreview(outputText, 12000) : undefined,
            content: truncatePreview(combined || toolName),
            status: typeof part.state === "string" ? part.state : undefined,
          });
        }
      }
    }

    if (inActiveContext) {
      runningEstimate += msgEstimatedTokens;
    }

    if (msg.role === "assistant") {
      const reportedTotal = msgStats?.contextTokens;
      const totalTokens =
        typeof reportedTotal === "number" && reportedTotal > 0
          ? reportedTotal
          : runningEstimate;
      const deltaTokens = Math.max(0, totalTokens - prevTurnTotal);
      prevTurnTotal = totalTokens;

      let dominantCategory: ContextCategoryId = "messages";
      let dominantScore = -1;
      for (const [cat, score] of Object.entries(turnCategoryTokens) as [ContextCategoryId, number][]) {
        if (score > dominantScore) {
          dominantScore = score;
          dominantCategory = cat;
        }
      }

      const turnCacheRead = msgStats?.cacheReadTokens ?? 0;
      const turnUncached = msgStats?.uncachedInputTokens;
      let turnCacheHit: number | null = null;
      if (turnCacheRead > 0 && typeof turnUncached === "number" && turnCacheRead + turnUncached > 0) {
        turnCacheHit = (turnCacheRead / (turnCacheRead + turnUncached)) * 100;
      } else if (turnCacheRead > 0 && totalTokens > 0) {
        turnCacheHit = Math.min(100, (turnCacheRead / totalTokens) * 100);
      }

      turns.push({
        turnNumber: turnCounter,
        messageId: msg.id,
        totalTokens,
        deltaTokens,
        cacheReadTokens: turnCacheRead,
        cacheHitPercent: turnCacheHit,
        dominantCategory,
        ttftMs: msgStats?.ttftMs,
        tps: msgStats?.tps,
      });
    }
  }

  // Setup & Rules items (Tool Catalog, Project context, Unallocated overhead)
  if (discoveredToolNames.size > 0) {
    const names = [...discoveredToolNames].sort();
    const estCatalogTokens = names.length * 160;
    items.push({
      id: "setup-tool-catalog",
      category: "toolCatalog",
      group: "setup",
      title: `${names.length} tools`,
      tokens: estCatalogTokens,
      chars: names.join(", ").length,
      content: names.join("\n"),
    });
  }

  if (projectName) {
    items.push({
      id: "setup-project-rules",
      category: "projectRules",
      group: "setup",
      title: projectName,
      tokens: 250,
      chars: projectName.length,
      content: `Project: ${projectName}`,
    });
  }

  const estimatedItemTotal = items.reduce((sum, item) => sum + item.tokens, 0);
  const reportedUsed = contextUsage?.usedTokens ?? latestStats?.contextTokens;
  const usedTokens =
    typeof reportedUsed === "number" && reportedUsed > 0
      ? reportedUsed
      : estimatedItemTotal;

  // Reconcile unallocated gap between server-reported contextTokens and visible parts.
  const gap = usedTokens - estimatedItemTotal;
  if (gap > 32) {
    items.push({
      id: "setup-unallocated",
      category: "unallocated",
      group: "setup",
      title: "System / Template / Hidden overhead",
      tokens: gap,
      chars: Math.round(gap * CHARS_PER_TOKEN),
      content:
        "Token difference between model-reported context usage and visible message/tool parts (e.g. system prompt, chat template markers, tool schemas, tokenizer variance).",
    });
  }

  const totalForPercent = Math.max(1, items.reduce((sum, item) => sum + item.tokens, 0));

  const categoryOrder: Array<{ id: ContextCategoryId; group: ContextGroupId }> = [
    { id: "shell", group: "session" },
    { id: "thinking", group: "session" },
    { id: "files", group: "session" },
    { id: "checkpoint", group: "session" },
    { id: "tools", group: "session" },
    { id: "messages", group: "session" },
    { id: "system", group: "setup" },
    { id: "toolCatalog", group: "setup" },
    { id: "projectRules", group: "setup" },
    { id: "unallocated", group: "setup" },
  ];

  const categories: ContextCategorySummary[] = categoryOrder.map(({ id, group }) => {
    const catItems = items.filter((item) => item.category === id);
    const tokens = catItems.reduce((sum, item) => sum + item.tokens, 0);
    return {
      id,
      group,
      tokens,
      percentage: (tokens / totalForPercent) * 100,
      items: catItems,
    };
  });

  const sessionCategories = categories.filter((c) => c.group === "session" && c.tokens > 0);
  const setupCategories = categories.filter((c) => c.group === "setup" && c.tokens > 0);

  const sessionTokens = sessionCategories.reduce((sum, c) => sum + c.tokens, 0);
  const setupTokens = setupCategories.reduce((sum, c) => sum + c.tokens, 0);

  // Cache hit percentage from latest turn stats, falling back to cumulative sessionUsage.
  let cacheReadTokens = latestStats?.cacheReadTokens ?? 0;
  let cacheHitPercent: number | null = null;
  if (
    latestStats?.cacheReadTokens !== undefined &&
    latestStats.cacheReadTokens > 0 &&
    latestStats.uncachedInputTokens !== undefined &&
    latestStats.cacheReadTokens + latestStats.uncachedInputTokens > 0
  ) {
    cacheHitPercent =
      (latestStats.cacheReadTokens /
        (latestStats.cacheReadTokens + latestStats.uncachedInputTokens)) *
      100;
  } else if (sessionUsage && sessionUsage.cacheReadTokens > 0 && sessionUsage.inputTokens > 0) {
    cacheReadTokens = sessionUsage.cacheReadTokens;
    const denom = Math.max(sessionUsage.inputTokens, sessionUsage.cacheReadTokens);
    cacheHitPercent = Math.min(100, (sessionUsage.cacheReadTokens / denom) * 100);
  }

  const contextWindow = contextUsage?.contextWindow ?? latestStats?.contextWindow;
  const usedPercent =
    contextWindow && contextWindow > 0
      ? Math.round((usedTokens / contextWindow) * 100)
      : null;

  const peakDeltaTokens = turns.reduce((max, t) => Math.max(max, t.deltaTokens), 0);

  return {
    usedTokens,
    contextWindow,
    usedPercent,
    cacheHitPercent,
    cacheReadTokens,
    sessionTokens,
    setupTokens,
    categories,
    sessionCategories,
    setupCategories,
    turns,
    peakDeltaTokens,
    compactedMessagesCount,
    recommendCompaction: usedTokens >= COMPACTION_WARN_TOKENS,
  };
}
