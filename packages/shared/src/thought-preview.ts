/** A one-line preview of a reasoning block: its first non-empty line, plain text, at most 160 characters. */
export function agentThoughtPreview(content: string): string {
  const line = content
    .split("\n")
    .map((candidate) =>
      candidate
        .replace(/^\s*(?:#{1,6}|>|[-*+]|\d+[.)])\s+/u, "")
        .replace(/[*_`]+/gu, "")
        .replace(/\s+/gu, " ")
        .trim(),
    )
    .find(Boolean);
  if (!line) return "";
  return line.length > 160 ? `${line.slice(0, 159).trimEnd()}…` : line;
}
