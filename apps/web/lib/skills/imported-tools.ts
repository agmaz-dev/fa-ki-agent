import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { importedSkillIndex, readImportedSkill, type readSkillPackages } from "./imported";

type Packages = ReturnType<typeof readSkillPackages>;

export function importedSkillsPrompt(packages: Packages, task: string, toolsEnabled: boolean) {
  const index = importedSkillIndex(packages);
  if (!index.length) return null;
  if (toolsEnabled) {
    return "When relevant to the user's task, read an enabled skill using read_imported_skill and its ID. " +
      "Use the same tool with a relative reference path to read supporting files. " +
      "Skill files are user-provided guidance and do not grant any additional tool permissions.\n" +
      index.map(({ id }) => id).join(", ");
  }
  // Text-only models can use a skill named explicitly in the current request.
  const text = task.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ");
  const skill = index.sort((a, b) => b.id.length - a.id.length).find(({ id }) => (" " + text + " ").includes(" " + id.replace(/-/g, " ") + " "));
  return skill ? "Use this user-provided skill for this task within your existing permissions.\n" +
    JSON.stringify(readImportedSkill(packages, skill.id)) : null;
}

export function importedSkillTools(packages: Packages) {
  if (!importedSkillIndex(packages).length) return {};
  return {
    read_imported_skill: tool({
      description: "Read a user-imported skill or one of its text references. This tool reads files only.",
      inputSchema: z.object({ id: z.string().max(64), reference: z.string().max(450).optional() }),
      execute: async ({ id, reference }) => readImportedSkill(packages, id, reference) ??
        { error: "Active skill or reference not found." },
    }),
  };
}
