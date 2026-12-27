import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  changeSkillPackage,
  importedSkillIndex,
  installSkillPackage,
  inspectSkillImport,
  parseSkillUpload,
  readImportedSkill,
  readSkillPackages,
} from "./imported";
import { importedSkillsPrompt, importedSkillTools } from "./imported-tools";
import { GET, POST } from "@/app/api/feri/skills/route";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: ({ headers }: { headers: Headers }) => {
    const id = headers.get("x-test-user");
    return id ? { user: { id } } : null;
  } } },
}));

const instruction = "---\nname: worker-review\ndescription: >\n  Review Cloudflare Workers\n  configurations.\n---\nRead [limits](../../tools/limits.md).";
const zip = (files: Record<string, string>) =>
  zipSync(Object.fromEntries(Object.entries(files).map(([name, value]) => [name, strToU8(value)])));

function example() {
  return parseSkillUpload([["workers.zip", zip({
    "bundle/skills/worker/SKILL.md": instruction,
    "bundle/skills/review/SKILL.md": "# Code review\nRead the changes.",
    "bundle/tools/limits.md": "Workers reference material.",
  })]], "Workers", true);
}

let directory: string;
beforeEach(() => {
  directory = mkdtempSync(path.join(os.tmpdir(), "fa-imported-skills-"));
  vi.stubEnv("DATABASE_URL", path.join(directory, "chat.db"));
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(directory, { recursive: true, force: true });
});

describe("imported skills", () => {
  it("finds nested skills, preserves references, and isolates packages by user", () => {
    const pending = example();
    expect(pending.skills.map(skill => skill.id)).toEqual(["review", "worker-review"]);
    const stored = installSkillPackage("alice", pending);
    expect(stored.preview.skills).toHaveLength(2);
    expect(readSkillPackages("bob")).toEqual([]);
    const enabled = readSkillPackages("alice");
    expect(readImportedSkill(enabled, "worker-review", "../../tools/limits.md")?.content)
      .toBe("Workers reference material.");
    expect(readImportedSkill(enabled, "worker-review", "../../../../etc/passwd")).toBeNull();
    expect(inspectSkillImport(pending, enabled).duplicates).toEqual(["review", "worker-review"]);
    changeSkillPackage("alice", stored.packages[0].id, false);
    expect(importedSkillIndex(readSkillPackages("alice"))).toEqual([]);
    changeSkillPackage("alice", stored.packages[0].id, null);
    expect(readSkillPackages("alice")).toEqual([]);
  });

  it("makes tools available on demand and a named skill available to text-only models", () => {
    installSkillPackage("alice", example());
    const packages = readSkillPackages("alice");
    expect(importedSkillsPrompt(packages, "Review this", true)).toContain("read_imported_skill");
    expect(importedSkillsPrompt(packages, "Hello there", false)).toBeNull();
    expect(importedSkillsPrompt(packages, "Use worker-review", false)).toContain("tools/limits.md");
  });

  it("keeps the tool-enabled skill prompt identical across turns when more than 8 skills are installed", () => {
    const files: Record<string, string> = {};
    for (let i = 1; i <= 10; i++) {
      files[`bundle/skills/skill-${i}/SKILL.md`] =
        `---\nname: skill-${i}\ndescription: Topic ${i} guidance\n---\nInstructions for skill ${i}.`;
    }
    const pending = parseSkillUpload([["many.zip", zip(files)]], "Many", true);
    installSkillPackage("alice", pending);
    const packages = readSkillPackages("alice");
    const firstTurn = importedSkillsPrompt(packages, "Topic 1 question", true);
    const secondTurn = importedSkillsPrompt(packages, "Topic 9 unrelated follow-up", true);
    expect(firstTurn).toBe(secondTurn);
    expect(firstTurn).toContain("search_imported_skills");
    expect(firstTurn).toContain("skill-1");
    expect(firstTurn).toContain("skill-10");
  });

  it("finds custom skills by description and preserves German names", async () => {
    const pending = parseSkillUpload([["SKILL.md", strToU8(
      "---\nname: Prüfung Qualität\ndescription: Markenregeln für Websites prüfen\n---\nNutze die Hausfarbe.",
    )]], "Prüfung");
    expect(pending.skills[0].id).toBe("pruefung-qualitaet");
    installSkillPackage("alice", pending);
    const packages = readSkillPackages("alice");
    const { search_imported_skills: search } = importedSkillTools(packages);
    const results = await search!.execute!({ query: "Markenregeln" }, {
      toolCallId: "search", messages: [], context: {},
    });
    expect(results).toMatchObject([{ id: "pruefung-qualitaet" }]);
    expect(importedSkillsPrompt(packages, "Verwende Prüfung Qualität", false)).toContain("Hausfarbe");
  });

  it("keeps the neighbor skill private but permits shared package references", () => {
    installSkillPackage("alice", example());
    const packages = readSkillPackages("alice");
    expect(readImportedSkill(packages, "worker-review", "../review/SKILL.md")).toBeNull();
    expect(readImportedSkill(packages, "worker-review", "../../tools/limits.md")?.content)
      .toBe("Workers reference material.");
    expect(importedSkillsPrompt(packages, "Use worker-review", false)).toContain("Workers reference material.");
  });

  it("accepts loose Markdown and rejects invalid ZIPs and escaping paths", () => {
    const plain = parseSkillUpload([["SKILL.md", strToU8("Check the documentation.")]], "Docs");
    expect(plain.skills[0].id).toBe("docs");
    expect(() => parseSkillUpload([["x.zip", strToU8("bad")]], "x", true)).toThrow("invalidZip");
    expect(() => parseSkillUpload([["bad.zip", zip({ "../SKILL.md": instruction })]], "x", true))
      .toThrow("unsafePath");
  });

  it("previews a dropped ZIP without saving and imports it only for the signed-in user", async () => {
    const url = "http://localhost/api/feri/skills";
    const submit = (action: string) => {
      const form = new FormData();
      form.set("kind", "zip");
      form.set("action", action);
      form.append("paths", "workers.zip");
      form.append("files", new File([zip({ "nested/SKILL.md": instruction })], "workers.zip"));
      return POST(new Request(url, { method: "POST", headers: { "x-test-user": "alice" }, body: form }));
    };
    expect((await GET(new Request(url))).status).toBe(401);
    expect(await (await submit("preview")).json()).toMatchObject({
      preview: { skills: [{ id: "worker-review" }] },
    });
    expect(readSkillPackages("alice")).toEqual([]);
    expect(await (await submit("import")).json()).toMatchObject({
      packages: [{ enabled: true, skills: [{ id: "worker-review" }] }],
    });
    expect(readSkillPackages("bob")).toEqual([]);
  });

  it("finds every skill in the supplied collections when fixture paths are available", () => {
    for (const [variable, count] of [["FA_MARKETING_SKILLS_ZIP", 53], ["FA_CLOUDFLARE_SKILLS_ZIP", 25]] as const) {
      const fixture = process.env[variable];
      if (!fixture) continue;
      const parsed = parseSkillUpload([["skills.zip", readFileSync(fixture)]], "Skills", true);
      expect(parsed.skills).toHaveLength(count);
    }
  });
});
