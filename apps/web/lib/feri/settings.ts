import "server-only";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

/**
 * Small JSON store for FA KI Agent additions (local AI service, Telegram,
 * OpenRouter helpers). Lives next to the database so it survives updates.
 */
export interface FeriSettings {
  localAi?: { url?: string; token?: string };
  telegram?: { botToken?: string; chatId?: string };
  openrouter?: { key?: string };
  /** Day of the first recorded usage, for the usage page. */
  usageSince?: string;
}

function file(): string {
  const db = process.env.DATABASE_URL ?? "./data/chat.db";
  return path.join(path.dirname(db), "feri-settings.json");
}

export function readFeriSettings(): FeriSettings {
  try {
    return JSON.parse(readFileSync(file(), "utf8")) as FeriSettings;
  } catch {
    return {};
  }
}

export function writeFeriSettings(update: (current: FeriSettings) => FeriSettings): FeriSettings {
  const next = update(readFeriSettings());
  const target = file();
  const dir = path.dirname(target);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(target, JSON.stringify(next, null, 2), { mode: 0o600 });
  return next;
}
