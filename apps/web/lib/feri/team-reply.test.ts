import { describe, expect, it } from "vitest";
import type { TeamMember, TeamRun } from "@/lib/feri/client";
import { teamHtmlPreview, teamReplyText } from "./team-reply";

const member = { role: "l", status: "done", output: "Schreibt index.html …", result: "Fertige Zusammenfassung" } as TeamMember;

describe("finished team presentation", () => {
  it("uses the final answer as live speech and excludes helpers' intermediate output", () => {
    const run = { mode: "team", status: "done", members: [
      member,
      { ...member, role: "h", result: "Helfergebnis" },
    ] } as TeamRun;
    expect(teamReplyText(run)).toBe("Fertige Zusammenfassung");
  });

  it("recognizes complete HTML in a finished result", () => {
    const run = { mode: "single", status: "done", members: [
      { ...member, result: "```html\n<h1>Vorschau</h1>\n```" },
    ] } as TeamRun;
    expect(teamHtmlPreview(run)).toBe("<h1>Vorschau</h1>\n");
    expect(teamHtmlPreview({ ...run, status: "running" })).toBeUndefined();
  });
});
