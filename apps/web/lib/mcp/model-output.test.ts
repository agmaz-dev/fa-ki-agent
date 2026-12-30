import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import {
  sanitizeModelToolResults,
  summarizeStaleSkydiveScan,
} from "./model-output";

const LARGE_SCAN = [
  "Aktive App: Google Chrome (Fenster: PKW-Suche bei mobile.de)",
  "Bildschirm: 1800x1169",
  "Erkannte UI-Elemente (normalisierte Koordinaten 0.00–1.00):",
  ...Array.from({ length: 80 }, (_, i) => `  [${i + 1}] Button "Item ${i + 1}" @ (0.500, 0.500)`),
].join("\n");

describe("sanitizeModelToolResults stale Skydive scan compaction", () => {
  it("summarizes a stale scan down to its header lines", () => {
    const summary = summarizeStaleSkydiveScan(LARGE_SCAN);
    expect(summary).toContain("Aktive App: Google Chrome");
    expect(summary).toContain("Bildschirm: 1800x1169");
    expect(summary).toContain("Älterer Fenster-Scan gekürzt");
    expect(summary).not.toContain('Button "Item 1"');
  });

  it("compacts older skydive_scan and skydive_open_app results while keeping the latest intact", () => {
    const messages: ModelMessage[] = [
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c1",
            toolName: "mcp__Mac__skydive_open_app",
            output: {
              type: "json",
              value: { content: [{ type: "text", text: `Programm geöffnet: Google Chrome.\n${LARGE_SCAN}` }] },
            },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c2",
            toolName: "mcp__Mac__skydive_scan",
            output: { type: "text", value: LARGE_SCAN },
          },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolCallId: "c3",
            toolName: "mcp__Mac__skydive_scan",
            output: { type: "text", value: LARGE_SCAN },
          },
        ],
      },
    ];

    const sanitized = sanitizeModelToolResults(messages);
    const r1 = sanitized[0].content[0] as { output: { type: string; value: string } };
    const r2 = sanitized[1].content[0] as { output: { type: string; value: string } };
    const r3 = sanitized[2].content[0] as { output: { type: string; value: string } };

    expect(r1.output.type).toBe("text");
    expect(r1.output.value).toContain("Programm geöffnet: Google Chrome.");
    expect(r1.output.value).toContain("Älterer Fenster-Scan gekürzt");
    expect(r1.output.value.length).toBeLessThan(250);

    expect(r2.output.type).toBe("text");
    expect(r2.output.value).toContain("Älterer Fenster-Scan gekürzt");
    expect(r2.output.value.length).toBeLessThan(250);

    // Most recent scan stays completely intact
    expect(r3.output.value).toBe(LARGE_SCAN);
  });
});
