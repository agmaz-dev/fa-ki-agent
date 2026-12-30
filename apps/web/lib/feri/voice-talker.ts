export type TalkerAction = "chat" | "queue" | "replace" | "cancel" | "silent";

export type TalkerTurn = {
  role: "user" | "assistant";
  text: string;
};

export type TalkerContextInput = {
  utterance: string;
  activeTask?: string;
  runningTool?: string | null;
  completedTools?: string[];
  partialReply?: string;
  recentChat?: TalkerTurn[];
  talkerHistory?: TalkerTurn[];
  skydiveEnabled?: boolean;
  queuedTasks?: string[];
};

export type ParsedTalkerResponse = {
  action: TalkerAction;
  reply: string;
  workerInstruction?: string;
};

export type TalkerMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

const CONTROL_TAG_RE = /^\[(CHAT|CANCEL|QUEUE|REPLACE|SILENT)(?::\s*([^\]]+))?\]\s*/i;
const STRAY_TAG_RE = /\[(CHAT|CANCEL|QUEUE|REPLACE|SILENT)(?::[^\]]*)?\]\s*/gi;

const FALLBACK_REPLIES: Record<TalkerAction, string> = {
  chat: "Ich bin noch dran.",
  queue: "Alles klar, habe ich mir für danach gemerkt.",
  replace: "Alles klar, ich breche ab und starte das neu.",
  cancel: "Alles klar, ich breche das ab.",
  silent: "",
};

function clip(text: string | undefined | null, max: number): string {
  const normalized = (text ?? "").replace(/\s+/g, " ").trim();
  if (!normalized) return "";
  return normalized.length > max ? `${normalized.slice(0, max - 1).trimEnd()}…` : normalized;
}

function stripFencedCode(text: string): string {
  return text.replace(/```[\s\S]*?(?:```|$)/g, " [Code] ").replace(/\s+/g, " ").trim();
}

/** Strips MCP/tool prefixes so tool names read naturally in German voice status prompts. */
export function cleanToolLabel(name: string): string {
  return name
    .trim()
    .replace(/^tool-/, "")
    .replace(/^mcp__[^_]+__/, "")
    .replace(/^mcp:[^:]+:/, "");
}

/** Removes <think>…</think> blocks (including an unclosed leading think block if truncated). */
export function stripThinkingBlocks(raw: string): string {
  return raw
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .replace(/<think>[\s\S]*$/gi, "")
    .trim();
}

export function buildTalkerMessages(input: TalkerContextInput): TalkerMessage[] {
  const activeTask = clip(input.activeTask, 300) || "(keine Aufgabe angegeben)";
  const runningTool = input.runningTool ? cleanToolLabel(input.runningTool) : "";
  const completed = (input.completedTools ?? [])
    .map(cleanToolLabel)
    .filter(Boolean)
    .slice(-8);
  const partialRaw = stripFencedCode(input.partialReply ?? "");
  const partialReply =
    partialRaw.length > 500 ? `…${partialRaw.slice(-499).trimStart()}` : partialRaw;
  const queued = (input.queuedTasks ?? [])
    .map((task) => clip(task, 160))
    .filter(Boolean)
    .slice(-3);
  const recent = (input.recentChat ?? [])
    .map((turn) => `${turn.role === "user" ? "Nutzer" : "KI"}: ${clip(turn.text, 220)}`)
    .filter((line) => !line.endsWith(": "))
    .slice(-4);

  const systemLines = [
    "Du bist die schnelle Live-Stimme von FA KI Agent, während im Hintergrund ein Worker-Prozess an der aktuellen Aufgabe arbeitet.",
    "Du sprichst direkt mit Feridun auf Deutsch — extrem kurz (1 bis 2 natürliche Sätze, kein Markdown, keine Listen, keine Floskeln).",
    "WICHTIG: Behaupte niemals, die Hintergrundaufgabe sei schon fertig, solange sie noch läuft. Nenne nur echte Fakten aus dem Status unten.",
    "VERBOTEN: Sage niemals wiederholte Floskeln wie „Moment“, „Ja Moment“, „geht gleich weiter“, „ich kümmere mich darum“ oder „ich bin noch dran“.",
    "",
    "Beginne JEDE Antwort in Zeile 1 mit genau EINEM Steuer-Tag und schreibe deine gesprochene Antwort direkt danach:",
    "- [SILENT] -> Hintergrundgeräusch, unverständliches Gemurmel, Echo der eigenen Stimme oder kein echtes Anliegen an dich (z. B. „ähm“, „okay“, „ja“). Gib NUR [SILENT] aus, dann bleibst du komplett stumm.",
    "- [CHAT] -> Status- oder Verständnisfrage (z. B. „was machst du?“, „hörst du mir zu?“, „siehst du die Maus?“), Smalltalk oder schnelle Wissensfrage, die du direkt selbst beantworten kannst. Der Worker läuft unverändert weiter, nichts wird eingereiht.",
    "- [QUEUE: kurzer direkter Befehl] -> NUR für eine eigenständige zusätzliche Aufgabe NACH der laufenden. Formuliere als kurzen direkten Imperativ (niemals „Nach der aktuellen Aufgabe…“ und niemals in dritter Person „Der Nutzer möchte…“).",
    "- [REPLACE: kurzer direkter Imperativ-Befehl] -> Korrektur der laufenden Aufgabe (z. B. „nur mit Maus“, „keine Tastatur“, „kein AppleScript“, „nicht tippen“, „mach stattdessen…“), damit der falsche Lauf sofort abgebrochen und neu gestartet wird statt ihn erst einzureihen.",
    "- [CANCEL] -> Stopp- oder Abbruch-Befehl (z. B. „stopp“, „abbrechen“, „sofort abbrechen“, „hör auf“, „lass das“, „nein, stopp“). MUSS immer [CANCEL] sein.",
    "",
    "Aktueller Worker-Status:",
    `- Aktive Aufgabe: ${activeTask}`,
    `- Skydive-Steuerung: ${input.skydiveEnabled ? "aktiv" : "aus"}`,
    `- Laufendes Werkzeug: ${runningTool || "(keins)"}`,
    `- Bereits erledigte Werkzeuge: ${completed.length ? completed.join(", ") : "(noch keine)"}`,
    `- Bereits vorgemerkte Folgeaufgaben: ${queued.length ? queued.join(" | ") : "(keine)"}`,
    `- Teilantwort bisher: ${partialReply || "(noch keine)"}`,
  ];

  if (recent.length > 0) {
    systemLines.push("", "Letzter Chat-Verlauf:", ...recent);
  }

  const messages: TalkerMessage[] = [{ role: "system", content: systemLines.join("\n") }];

  for (const turn of (input.talkerHistory ?? []).slice(-6)) {
    const text = clip(turn.text, 300);
    if (!text) continue;
    messages.push({ role: turn.role, content: text });
  }

  messages.push({ role: "user", content: input.utterance.trim() });
  return messages;
}

export function parseTalkerResponse(
  raw: string,
  fallbackUtterance: string,
): ParsedTalkerResponse {
  const cleaned = stripThinkingBlocks(raw);
  const match = cleaned.match(CONTROL_TAG_RE);

  if (!match) {
    const reply = cleaned.replace(STRAY_TAG_RE, "").trim() || FALLBACK_REPLIES.chat;
    return { action: "chat", reply };
  }

  const tag = match[1].toLowerCase() as TalkerAction;
  if (tag === "silent") {
    return { action: "silent", reply: "" };
  }
  const arg = match[2]?.trim();
  const rest = cleaned.slice(match[0].length).replace(STRAY_TAG_RE, "").trim();
  const reply = rest || FALLBACK_REPLIES[tag];

  if (tag === "queue" || tag === "replace") {
    return {
      action: tag,
      reply,
      workerInstruction: arg || fallbackUtterance.trim(),
    };
  }

  return { action: tag, reply };
}
