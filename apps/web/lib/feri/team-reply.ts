import { MAX_PREVIEW_LENGTH } from "@fa-ki-agent/shared";
import type { TeamRun } from "@/lib/feri/client";

export function teamReplyText(run: TeamRun) {
  if (run.status === "stopped") return "";
  const members = run.mode === "team"
    ? run.members.filter(member => member.role === "l")
    : run.members;
  return members.flatMap(member => {
    if (member.status === "done" && member.result?.trim()) return [member.result];
    return member.status === "error" && member.error ? [member.error] : [];
  }).join("\n\n");
}

export function teamHtmlPreview(run: TeamRun) {
  if (run.status !== "done") return undefined;
  const members = run.mode === "team"
    ? run.members.filter(member => member.role === "l")
    : run.members;
  for (const member of members) {
    if (member.status !== "done" || !member.result) continue;
    const blocks = member.result.matchAll(/^ {0,3}(`{3,}|~{3,})html[ \t]*\r?\n([\s\S]*?)^ {0,3}\1[ \t]*\r?$/gim);
    for (const [, , html] of blocks) {
      if (html.trim() && html.length <= MAX_PREVIEW_LENGTH) return html;
    }
  }
  return undefined;
}
