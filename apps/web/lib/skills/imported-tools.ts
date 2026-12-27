import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { importedSkillIndex, readImportedSkill, skillSlug, type readSkillPackages } from "./imported";

type Packages = ReturnType<typeof readSkillPackages>;
type Skill = ReturnType<typeof importedSkillIndex>[number];

const searchWords = (text: string) => skillSlug(text, 512).split("-").filter(word => word.length > 1);

function searchSkills(index: Skill[], query: string) {
  const words = searchWords(query);
  return index.map(skill => {
    const title = searchWords(skill.id + " " + skill.name);
    const description = searchWords(skill.description);
    const score = words.reduce((sum, word) => sum + (title.includes(word) ? 3 : description.includes(word) ? 1 : 0), 0);
    return { skill, score };
  }).filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, 8)
    .map(({ skill }) => skill);
}

export function importedSkillsPrompt(packages: Packages, task: string, toolsEnabled: boolean) {
  const index = importedSkillIndex(packages);
  if (!index.length) return null;
  if (toolsEnabled) {
    // Keep the system prompt invariant across user turns so local/remote KV prefix caches stay warm.
    // Models with tools already have search_imported_skills and read_imported_skill for task lookups.
    const catalog = index.length <= 8
      ? "\n" + JSON.stringify(index)
      : "\nAvailable imported skill IDs (" + index.length + "): " +
        JSON.stringify(index.map(({ id }) => id));
    return "When a task may benefit from a user-imported skill, call search_imported_skills with terms describing the task. " +
      "Use English search terms when appropriate. Read the selected ID with read_imported_skill and use a relative reference path for its supporting files. " +
      "Skill files provide guidance within the user's existing permissions." +
      catalog;
  }
  const normalized = " " + searchWords(task).join(" ") + " ";
  const ids = index.flatMap(skill => [skill.id, skillSlug(skill.name)].map(id => ({
    skill, name: searchWords(id).join(" "),
  }))).sort((a, b) => b.name.length - a.name.length);
  const match = ids.find(({ name }) => name && normalized.includes(" " + name + " "));
  const main = match && readImportedSkill(packages, match.skill.id);
  if (!main) return null;
  const references = (main.references ?? []).slice(0, 12).flatMap(reference => {
    const file = readImportedSkill(packages, main.id, reference);
    return file && file.content.length <= 2_500 ? [{ reference, content: file.content }] : [];
  }).slice(0, 2);
  return "Use this user-provided skill within your existing permissions.\n" +
    JSON.stringify({ ...main, content: main.content.slice(0, 12_000), referenceContents: references });
}

export function importedSkillTools(packages: Packages) {
  const index = importedSkillIndex(packages);
  if (!index.length) return {};
  return {
    search_imported_skills: tool({
      description: "Find enabled user-imported skills by task, name, or description. Use specific keywords.",
      inputSchema: z.object({ query: z.string().trim().min(1).max(240) }),
      execute: async ({ query }) => searchSkills(index, query),
    }),
    read_imported_skill: tool({
      description: "Read a user-imported skill or one of its text references.",
      inputSchema: z.object({ id: z.string().max(64), reference: z.string().max(450).optional() }),
      execute: async ({ id, reference }) => readImportedSkill(packages, id, reference) ??
        { error: "Active skill or reference not found." },
    }),
  };
}
