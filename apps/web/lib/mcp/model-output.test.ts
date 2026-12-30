import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  SKYDIVE_SCAN_EPOCH_SIZE,
  sanitizeModelToolResults,
  summarizeStaleSkydiveScan,
} from "./model-output";

const LARGE_SCAN = [
  "Aktive App: Google Chrome (Fenster: PKW-Suche bei mobile.de)",
  "Bildschirm: 1800x1169",
  "Erkannte UI-Elemente (normalisierte Koordinaten 0.00–1.00):",
  ...Array.from({ length: 80 }, (_, i) => `  [${i + 1}] Button "Item ${i + 1}" @ (0.500, 0.500)`),
].join("\n");

function makeScanMessage(index: number, openApp = false): ModelMessage {
  return {
    role: "tool",
    content: [
      {
        type: "tool-result",
        toolCallId: `c${index}`,
        toolName: openApp ? "mcp__Mac__skydive_open_app" : "mcp__Mac__skydive_scan",
        output: openApp
          ? {
              type: "json",
              value: { content: [{ type: "text", text: `Programm geöffnet: Google Chrome.\n${LARGE_SCAN}` }] },
            }
          : { type: "text", value: LARGE_SCAN },
      },
    ],
  };
}

describe("sanitizeModelToolResults stale Skydive scan compaction", () => {
  it("summarizes a stale scan down to its header lines", () => {
    const summary = summarizeStaleSkydiveScan(LARGE_SCAN);
    expect(summary).toContain("Aktive App: Google Chrome");
    expect(summary).toContain("Bildschirm: 1800x1169");
    expect(summary).toContain("Älterer Fenster-Scan gekürzt");
    expect(summary).not.toContain('Button "Item 1"');
  });

  it("keeps scans untouched within an epoch so the KV prefix cache hits across turns", () => {
    const messages = Array.from({ length: SKYDIVE_SCAN_EPOCH_SIZE }, (_, i) =>
      makeScanMessage(i + 1, i === 0),
    );
    const sanitized = sanitizeModelToolResults(messages);
    expect(sanitized).toBe(messages);
  });

  it("compacts completed epochs deterministically while keeping the active epoch prefix-stable", () => {
    const seven = Array.from({ length: SKYDIVE_SCAN_EPOCH_SIZE + 1 }, (_, i) =>
      makeScanMessage(i + 1, i === 0),
    );
    const sanitizedSeven = sanitizeModelToolResults(seven);

    // First epoch (0..EPOCH-1) is compacted
    const first = sanitizedSeven[0].content[0] as { output: { type: string; value: string } };
    expect(first.output.type).toBe("text");
    expect(first.output.value).toContain("Programm geöffnet: Google Chrome.");
    expect(first.output.value).toContain("Älterer Fenster-Scan gekürzt");
    expect(first.output.value.length).toBeLessThan(250);

    for (let i = 1; i < SKYDIVE_SCAN_EPOCH_SIZE; i++) {
      const part = sanitizedSeven[i].content[0] as { output: { type: string; value: string } };
      expect(part.output.value).toContain("Älterer Fenster-Scan gekürzt");
      expect(part.output.value.length).toBeLessThan(250);
    }

    // New epoch head (index EPOCH) stays intact
    const seventh = sanitizedSeven[SKYDIVE_SCAN_EPOCH_SIZE].content[0] as {
      output: { type: string; value: string };
    };
    expect(seventh.output.value).toBe(LARGE_SCAN);

    // Adding scan #8 keeps prefix 0..6 byte-for-byte identical (no KV-cache bust!)
    const eight = [...seven, makeScanMessage(SKYDIVE_SCAN_EPOCH_SIZE + 2)];
    const sanitizedEight = sanitizeModelToolResults(eight);
    expect(sanitizedEight.slice(0, SKYDIVE_SCAN_EPOCH_SIZE + 1)).toEqual(
      sanitizedSeven,
    );
  });
});
