import { requireFeriAdmin } from "@/lib/feri/auth";
import { getChat, getMessages } from "@/lib/db/chats";

type Part = { type?: string; text?: string };
type Message = { role?: string; parts?: Part[]; content?: unknown };

function textOf(message: Message): string {
  if (Array.isArray(message.parts)) {
    return message.parts
      .filter((part) => part?.type === "text" && typeof part.text === "string")
      .map((part) => part.text)
      .join("\n")
      .trim();
  }
  return typeof message.content === "string" ? message.content.trim() : "";
}

/** FA KI Agent: turns chosen chats into question-and-answer examples for fine-tuning. */
export async function POST(req: Request) {
  const guard = await requireFeriAdmin(req);
  if ("error" in guard) return guard.error;
  const { chatIds } = (await req.json().catch(() => ({}))) as { chatIds?: unknown };
  if (!Array.isArray(chatIds)) return Response.json({ error: "Invalid input" }, { status: 400 });
  const examples: { messages: { role: string; content: string }[] }[] = [];
  for (const id of chatIds.slice(0, 500)) {
    if (typeof id !== "string" || !(await getChat(id, guard.session.user.id))) continue;
    const messages = (await getMessages(id)) as Message[];
    for (let i = 0; i < messages.length - 1; i++) {
      if (messages[i].role !== "user" || messages[i + 1].role !== "assistant") continue;
      const question = textOf(messages[i]);
      const answer = textOf(messages[i + 1]);
      if (question && answer) {
        examples.push({ messages: [{ role: "user", content: question.slice(0, 8000) }, { role: "assistant", content: answer.slice(0, 8000) }] });
      }
    }
  }
  return Response.json({ examples });
}
