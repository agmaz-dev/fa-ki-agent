import type { UIMessage } from "ai";
import { readableMessageText } from "@fa-ki-agent/shared";

export function textOf(message: UIMessage): string {
  return readableMessageText(message);
}
