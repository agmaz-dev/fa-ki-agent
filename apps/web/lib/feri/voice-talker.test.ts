import { describe, expect, it } from "vitest";
import {
  buildTalkerMessages,
  cleanToolLabel,
  parseTalkerResponse,
  stripThinkingBlocks,
} from "./voice-talker";

describe("voice-talker helpers", () => {
  it("cleans MCP and tool prefixes", () => {
    expect(cleanToolLabel("mcp__Mac__skydive_scan")).toBe("skydive_scan");
    expect(cleanToolLabel("tool-skydive_move")).toBe("skydive_move");
    expect(cleanToolLabel("mcp:local:search")).toBe("search");
  });

  it("strips closed and unclosed think blocks", () => {
    expect(stripThinkingBlocks("<think>reasoning</think>\n[CHAT] Bin noch dran.")).toBe(
      "[CHAT] Bin noch dran.",
    );
    expect(stripThinkingBlocks("<think>cutoff without end")).toBe("");
  });

  it("parses [CHAT] on the same line and across lines", () => {
    expect(parseTalkerResponse("[CHAT] Ja, ich suche noch.", "Bist du da?")).toEqual({
      action: "chat",
      reply: "Ja, ich suche noch.",
    });
    expect(parseTalkerResponse("[CHAT]\n12 mal 15 ist 180.", "Wieviel ist 12 mal 15?")).toEqual({
      action: "chat",
      reply: "12 mal 15 ist 180.",
    });
  });

  it("parses [QUEUE: ...] and falls back to utterance if argument is missing", () => {
    expect(
      parseTalkerResponse(
        "[QUEUE: Öffne den Rechner]\nAlles klar, mache ich direkt danach.",
        "Mach danach auch noch den Rechner auf.",
      ),
    ).toEqual({
      action: "queue",
      workerInstruction: "Öffne den Rechner",
      reply: "Alles klar, mache ich direkt danach.",
    });

    expect(
      parseTalkerResponse(
        "[QUEUE] Okay, merke ich mir.",
        "Mach danach noch den Rechner auf.",
      ),
    ).toEqual({
      action: "queue",
      workerInstruction: "Mach danach noch den Rechner auf.",
      reply: "Okay, merke ich mir.",
    });
  });

  it("parses [REPLACE: ...] and [CANCEL] including empty replies", () => {
    expect(
      parseTalkerResponse(
        "[REPLACE: Öffne Google Chrome] Alles klar, ich wechsle zu Chrome.",
        "Vergiss Safari, öffne Chrome.",
      ),
    ).toEqual({
      action: "replace",
      workerInstruction: "Öffne Google Chrome",
      reply: "Alles klar, ich wechsle zu Chrome.",
    });

    expect(parseTalkerResponse("[CANCEL]\nAlles klar, ich stoppe.", "Abbrechen")).toEqual({
      action: "cancel",
      reply: "Alles klar, ich stoppe.",
    });

    expect(parseTalkerResponse("[CANCEL]", "Abbrechen")).toEqual({
      action: "cancel",
      reply: "Alles klar, ich breche das ab.",
    });

    expect(parseTalkerResponse("[SILENT]", "ähm")).toEqual({
      action: "silent",
      reply: "",
    });
    expect(parseTalkerResponse("[SILENT] Ignorierter Text", "hm")).toEqual({
      action: "silent",
      reply: "",
    });
  });

  it("strips think blocks before parsing tags and defaults to chat without a tag", () => {
    expect(
      parseTalkerResponse(
        "<think>User asks for status</think>\n[CHAT] Ich bin noch bei skydive_scan.",
        "Status?",
      ),
    ).toEqual({
      action: "chat",
      reply: "Ich bin noch bei skydive_scan.",
    });

    expect(parseTalkerResponse("Bin gleich soweit, warte kurz.", "Status?")).toEqual({
      action: "chat",
      reply: "Bin gleich soweit, warte kurz.",
    });
  });

  it("removes stray bracketed control tags from spoken output", () => {
    expect(parseTalkerResponse("[CHAT] Alles klar. [QUEUE: test] Läuft weiter.", "Hi")).toEqual({
      action: "chat",
      reply: "Alles klar. Läuft weiter.",
    });
  });

  it("builds bounded talker messages with cleaned worker status and history", () => {
    const longTask = "A".repeat(450);
    const longPartial = `${"B".repeat(700)}\`\`\`ts\nconst secret = 1;\n\`\`\` Ende`;
    const messages = buildTalkerMessages({
      utterance: "Was machst du?",
      activeTask: longTask,
      runningTool: "mcp__Mac__skydive_scan",
      completedTools: ["mcp__Mac__skydive_open_app", "tool-skydive_move"],
      partialReply: longPartial,
      skydiveEnabled: true,
      queuedTasks: ["Rechner öffnen"],
      recentChat: [{ role: "user", text: "Vorherige Frage" }],
      talkerHistory: [
        { role: "user", text: "Hallo" },
        { role: "assistant", text: "Bin dran." },
      ],
    });

    expect(messages[0].role).toBe("system");
    expect(messages[0].content).toContain("Skydive-Steuerung: aktiv");
    expect(messages[0].content).toContain("Laufendes Werkzeug: skydive_scan");
    expect(messages[0].content).toContain("skydive_open_app, skydive_move");
    expect(messages[0].content).toContain("Rechner öffnen");
    expect(messages[0].content).toContain("Vorherige Frage");
    expect(messages[0].content).toContain("sofort abbrechen");
    expect(messages[0].content).toContain("MUSS immer [CANCEL] sein");
    expect(messages[0].content).toContain("keine Tastatur");
    expect(messages[0].content).toContain("niemals „Nach der aktuellen Aufgabe…“");
    expect(messages[0].content).toContain("hörst du mir zu?");
    expect(messages[0].content).not.toContain("const secret = 1");
    expect(messages[0].content).not.toContain("A".repeat(350));
    expect(messages.slice(1)).toEqual([
      { role: "user", content: "Hallo" },
      { role: "assistant", content: "Bin dran." },
      { role: "user", content: "Was machst du?" },
    ]);
  });
});
