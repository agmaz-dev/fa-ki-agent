import { describe, expect, it } from "vitest";
import type { UIMessage } from "ai";
import { formatCompactTokens, inspectChatContext } from "./context-inspector";

function makeMessage(
  id: string,
  role: "user" | "assistant" | "system",
  parts: unknown[],
  metadata?: Record<string, unknown>,
): UIMessage {
  return {
    id,
    role,
    parts: parts as UIMessage["parts"],
    ...(metadata ? { metadata } : {}),
  };
}

describe("formatCompactTokens", () => {
  it("formats token counts compactly across scales", () => {
    expect(formatCompactTokens(346)).toBe("346");
    expect(formatCompactTokens(1050)).toBe("1.1k");
    expect(formatCompactTokens(41200)).toBe("41k");
    expect(formatCompactTokens(1048576)).toBe("1.05M");
  });
});

describe("inspectChatContext", () => {
  it("categorizes shell, thinking, files, tools, messages and computes cache hit rate", () => {
    const messages: UIMessage[] = [
      makeMessage("u1", "user", [{ type: "text", text: "Analysiere das Projekt und führe git status aus." }]),
      makeMessage(
        "a1",
        "assistant",
        [
          { type: "reasoning", text: "Ich prüfe zuerst git status und lese ChatArea.tsx. ".repeat(20) },
          {
            type: "dynamic-tool",
            toolCallId: "tc-shell",
            toolName: "projekt_befehl",
            state: "output-available",
            input: { befehl: "git status" },
            output: "On branch main\n".repeat(120),
          },
          {
            type: "dynamic-tool",
            toolCallId: "tc-file",
            toolName: "datei_lesen",
            state: "output-available",
            input: { pfad: "apps/web/components/chat/ChatArea.tsx" },
            output: "export function ChatArea() {}\n".repeat(60),
          },
          { type: "text", text: "Alles sauber auf Branch main." },
        ],
        {
          stats: {
            contextTokens: 12_000,
            contextWindow: 131_072,
            cacheReadTokens: 9_000,
            uncachedInputTokens: 1_000,
            ttftMs: 1400,
            tps: 58.2,
          },
        },
      ),
    ];

    const result = inspectChatContext({
      messages,
      contextUsage: { usedTokens: 12_000, contextWindow: 131_072 },
      projectName: "fa-ki-agent",
    });

    expect(result.usedTokens).toBe(12_000);
    expect(result.contextWindow).toBe(131_072);
    expect(result.usedPercent).toBe(9);
    expect(result.cacheHitPercent).toBeCloseTo(90, 1);
    expect(result.recommendCompaction).toBe(false);

    const byId = Object.fromEntries(result.categories.map((c) => [c.id, c]));
    expect(byId.shell.items).toHaveLength(1);
    expect(byId.shell.items[0].title).toContain("git status");
    expect(byId.thinking.items).toHaveLength(1);
    expect(byId.files.items).toHaveLength(1);
    expect(byId.files.items[0].title).toContain("ChatArea.tsx");
    expect(byId.messages.items).toHaveLength(2);
    expect(byId.toolCatalog.items).toHaveLength(1);
    expect(byId.projectRules.items).toHaveLength(1);
    expect(byId.unallocated.tokens).toBeGreaterThan(0);

    expect(result.turns).toHaveLength(1);
    expect(result.turns[0].turnNumber).toBe(1);
    expect(result.turns[0].totalTokens).toBe(12_000);
    expect(result.turns[0].cacheHitPercent).toBeCloseTo(90, 1);
  });

  it("respects active contextCheckpoint boundaries and warns above 128k tokens", () => {
    const messages: UIMessage[] = [
      makeMessage("u1", "user", [{ type: "text", text: "Alte Nachricht 1" }]),
      makeMessage("a1", "assistant", [{ type: "text", text: "Alte Antwort 1" }]),
      makeMessage("u2", "user", [{ type: "text", text: "Neue Nachricht nach Checkpoint" }]),
      makeMessage(
        "a2",
        "assistant",
        [{ type: "text", text: "Aktuelle Antwort" }],
        {
          contextCheckpoint: {
            version: 1,
            boundaryMessageId: "u2",
            summary: "Zusammenfassung der ersten Runde.",
            prefixHash: "abc",
          },
          stats: {
            contextTokens: 140_000,
            contextWindow: 262_144,
          },
        },
      ),
    ];

    const result = inspectChatContext({
      messages,
      contextUsage: { usedTokens: 140_000, contextWindow: 262_144 },
    });

    expect(result.compactedMessagesCount).toBe(2);
    expect(result.recommendCompaction).toBe(true);
    const cp = result.categories.find((c) => c.id === "checkpoint");
    expect(cp?.items).toHaveLength(1);
    expect(cp?.items[0].content).toContain("Zusammenfassung");
    // Only messages from u2 onward should be in active session messages
    const msgCat = result.categories.find((c) => c.id === "messages");
    expect(msgCat?.items.map((i) => i.messageId)).toEqual(["u2", "a2"]);
  });
});
