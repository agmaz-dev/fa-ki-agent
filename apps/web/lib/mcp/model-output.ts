import type { ModelMessage } from "ai";

export const MAX_MCP_MODEL_OUTPUT_CHARS = 24_000;

const INLINE_BASE64_TEST_RE =
  /data:(?:image|audio|video|application)\/[^;,\s"']+;base64,[A-Za-z0-9+/=]{256,}/;
const INLINE_BASE64_REPLACE_RE =
  /data:(?:image|audio|video|application)\/[^;,\s"']+;base64,[A-Za-z0-9+/=]{256,}/g;

function stripInlineBase64(text: string): string {
  return text.replace(INLINE_BASE64_REPLACE_RE, "[Binärdaten im Chat angezeigt]");
}

function truncateForModel(text: string): string {
  if (text.length <= MAX_MCP_MODEL_OUTPUT_CHARS) return text;
  const suffixHead = "\n… (";
  const suffixTail =
    " weitere Zeichen gekürzt, damit das Kontextfenster klein bleibt)";
  const keep = Math.max(
    0,
    MAX_MCP_MODEL_OUTPUT_CHARS - suffixHead.length - suffixTail.length - 12,
  );
  const omitted = text.length - keep;
  return `${text.slice(0, keep)}${suffixHead}${omitted}${suffixTail}`;
}

function stringifyWithoutBinary(value: unknown): string {
  return (
    JSON.stringify(value, (key, item: unknown) => {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const rec = item as Record<string, unknown>;
        if (
          (rec.type === "image" || rec.type === "audio") &&
          typeof rec.data === "string" &&
          rec.data.length > 256
        ) {
          const mime =
            typeof rec.mimeType === "string"
              ? rec.mimeType
              : typeof rec.mediaType === "string"
                ? rec.mediaType
                : rec.type;
          return `[${rec.type} (${mime}), im Chat angezeigt]`;
        }
      }
      if (
        (key === "data" || key === "blob") &&
        typeof item === "string" &&
        item.length > 2_000
      ) {
        return `[${item.length} Zeichen Binärdaten ausgelassen]`;
      }
      if (typeof item === "string") {
        return stripInlineBase64(item);
      }
      return item;
    }) ?? ""
  );
}

function containsBinaryOrMedia(value: unknown): boolean {
  if (typeof value === "string") {
    return INLINE_BASE64_TEST_RE.test(value);
  }
  if (Array.isArray(value)) return value.some(containsBinaryOrMedia);
  if (!value || typeof value !== "object") return false;
  const rec = value as Record<string, unknown>;
  if (
    (rec.type === "image" || rec.type === "audio") &&
    typeof rec.data === "string" &&
    rec.data.length > 256
  ) {
    return true;
  }
  if (
    rec.type === "resource" &&
    rec.resource &&
    typeof rec.resource === "object" &&
    typeof (rec.resource as Record<string, unknown>).blob === "string" &&
    ((rec.resource as Record<string, unknown>).blob as string).length > 256
  ) {
    return true;
  }
  return Object.entries(rec).some(
    ([key, item]) =>
      ((key === "data" || key === "blob") &&
        typeof item === "string" &&
        item.length > 2_000) ||
      containsBinaryOrMedia(item),
  );
}

/**
 * Formats an MCP tool result for the language model without dumping raw base64
 * screenshots or unbounded text blobs into the prompt context. The raw output
 * returned by `execute` stays untouched so the UI still renders screenshots.
 */
export function formatMcpToolOutputForModel(
  output: unknown,
): { type: "text"; value: string } | { type: "error-text"; value: string } {
  if (typeof output === "string") {
    return {
      type: "text",
      value: truncateForModel(stripInlineBase64(output)),
    };
  }
  if (output && typeof output === "object" && !Array.isArray(output)) {
    const record = output as Record<string, unknown>;
    const isError = record.isError === true;
    if (Array.isArray(record.content)) {
      const parts: string[] = [];
      for (const raw of record.content) {
        if (!raw || typeof raw !== "object") {
          if (raw !== undefined) parts.push(String(raw));
          continue;
        }
        const item = raw as Record<string, unknown>;
        if (item.type === "text" && typeof item.text === "string") {
          parts.push(stripInlineBase64(item.text));
        } else if (item.type === "image" || item.type === "audio") {
          const mime =
            typeof item.mimeType === "string"
              ? item.mimeType
              : typeof item.mediaType === "string"
                ? item.mediaType
                : item.type;
          parts.push(`[${item.type} (${mime}), im Chat angezeigt]`);
        } else if (
          item.type === "resource" &&
          item.resource &&
          typeof item.resource === "object"
        ) {
          const res = item.resource as Record<string, unknown>;
          if (typeof res.text === "string") {
            parts.push(stripInlineBase64(res.text));
          } else {
            const mime =
              typeof res.mimeType === "string" ? res.mimeType : "binary";
            parts.push(`[Ressource (${mime}), im Chat angezeigt]`);
          }
        } else {
          parts.push(stringifyWithoutBinary(item));
        }
      }
      const joined = parts.filter(Boolean).join("\n\n");
      const value = truncateForModel(
        joined ||
          (record.structuredContent !== undefined
            ? stringifyWithoutBinary(record.structuredContent)
            : ""),
      );
      return isError ? { type: "error-text", value } : { type: "text", value };
    }
  }
  return {
    type: "text",
    value: truncateForModel(stringifyWithoutBinary(output)),
  };
}

const SKYDIVE_SCAN_TOOL_RE = /(^|[_:])skydive_(scan|open_app)$/;
const SKYDIVE_COMPACT_MIN_CHARS = 300;
export const SKYDIVE_SCAN_EPOCH_SIZE = 6;
const SKYDIVE_COMPACT_NOTICE =
  "[Älterer Fenster-Scan gekürzt — für aktuelle Elemente skydive_scan aufrufen]";

function extractToolResultText(output: { type: string; value?: unknown }): string | null {
  if (output.type === "text" || output.type === "error-text") {
    return typeof output.value === "string" ? output.value : null;
  }
  if (output.type === "json" || output.type === "error-json") {
    return formatMcpToolOutputForModel(output.value).value;
  }
  return null;
}

export function summarizeStaleSkydiveScan(rawText: string): string {
  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const header: string[] = [];
  for (const line of lines) {
    if (line.startsWith("Erkannte UI-Elemente") || line.startsWith("[1]")) break;
    header.push(line);
    if (header.length >= 2) break;
  }
  return header.length > 0
    ? `${header.join("\n")}\n${SKYDIVE_COMPACT_NOTICE}`
    : SKYDIVE_COMPACT_NOTICE;
}

/**
 * Sanitizes persisted tool-result messages before replaying them to a model so
 * existing chats containing base64 MCP screenshots, giant tool dumps, or dozens
 * of stale Skydive window scans do not overflow the context window.
 *
 * Skydive scan compaction uses fixed-size epochs (`SKYDIVE_SCAN_EPOCH_SIZE`):
 * scans 1..6 stay untouched across turns so the local KV prefix cache hits 100%,
 * then at scan 7 scans 1..6 compact once together into deterministic headers and
 * scans 7..12 again stay prefix-stable.
 */
export function sanitizeModelToolResults(
  messages: ModelMessage[],
): ModelMessage[] {
  const largeScanKeys: string[] = [];
  for (let msgIdx = 0; msgIdx < messages.length; msgIdx++) {
    const message = messages[msgIdx];
    if (message.role !== "tool") continue;
    for (let partIdx = 0; partIdx < message.content.length; partIdx++) {
      const part = message.content[partIdx];
      if (part.type !== "tool-result" || !SKYDIVE_SCAN_TOOL_RE.test(part.toolName)) {
        continue;
      }
      const text = extractToolResultText(part.output);
      if (text && text.length > SKYDIVE_COMPACT_MIN_CHARS) {
        largeScanKeys.push(`${msgIdx}:${partIdx}`);
      }
    }
  }
  const compactCount =
    largeScanKeys.length > SKYDIVE_SCAN_EPOCH_SIZE
      ? Math.floor((largeScanKeys.length - 1) / SKYDIVE_SCAN_EPOCH_SIZE) *
        SKYDIVE_SCAN_EPOCH_SIZE
      : 0;
  const compactScanSet = new Set(largeScanKeys.slice(0, compactCount));

  let anyChanged = false;
  const next = messages.map((message, msgIdx): ModelMessage => {
    if (message.role !== "tool") return message;
    let messageChanged = false;
    const content = message.content.map((part, partIdx) => {
      if (part.type !== "tool-result") return part;
      if (compactScanSet.has(`${msgIdx}:${partIdx}`)) {
        const text = extractToolResultText(part.output);
        if (text && text.length > SKYDIVE_COMPACT_MIN_CHARS) {
          messageChanged = true;
          return {
            ...part,
            output: {
              type: "text" as const,
              value: summarizeStaleSkydiveScan(text),
            },
          };
        }
      }
      const output = part.output;
      if (output.type === "json" || output.type === "error-json") {
        const needsClean =
          containsBinaryOrMedia(output.value) ||
          (JSON.stringify(output.value)?.length ?? 0) >
            MAX_MCP_MODEL_OUTPUT_CHARS;
        if (!needsClean) return part;
        messageChanged = true;
        const formatted = formatMcpToolOutputForModel(output.value);
        return {
          ...part,
          output:
            output.type === "error-json"
              ? { type: "error-text" as const, value: formatted.value }
              : formatted,
        };
      }
      if (output.type === "text" || output.type === "error-text") {
        if (
          output.value.length <= MAX_MCP_MODEL_OUTPUT_CHARS &&
          !INLINE_BASE64_TEST_RE.test(output.value)
        ) {
          return part;
        }
        messageChanged = true;
        return {
          ...part,
          output: {
            type: output.type,
            value: truncateForModel(stripInlineBase64(output.value)),
          },
        };
      }
      return part;
    });
    if (!messageChanged) return message;
    anyChanged = true;
    return { ...message, content };
  });
  return anyChanged ? next : messages;
}
