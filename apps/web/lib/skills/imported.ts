import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { unzipSync } from "fflate";
import { parse } from "yaml";
import type { ImportedSkillSummary, SkillImportPreview, SkillPackageSummary } from "./imported-types";

export const MAX_SKILL_UPLOAD = 16 * 1024 * 1024;
const MAX_ARCHIVE_CONTENT = 24 * 1024 * 1024;
const MAX_FILES = 2400;
const MAX_FILE_SIZE = 512 * 1024;
const MAX_SKILLS = 250;
export const MAX_SKILL_READ = 24_000;
const decoder = new TextDecoder("utf-8", { fatal: true });

export class SkillImportError extends Error {}

interface ImportedSkill extends ImportedSkillSummary {
  entry: string;
}

interface ImportedPackage {
  id: string;
  name: string;
  enabled: boolean;
  skills: ImportedSkill[];
  files: Record<string, string>;
}

interface PendingImport {
  name: string;
  skills: ImportedSkill[];
  files: Record<string, string>;
  skippedFiles: number;
}

function safeEntry(raw: string): string {
  const name = raw.replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  if (!name || name.length > 450 || name.startsWith("/") || name.includes(":") ||
    /[\u0000-\u001f\u007f]/.test(name) ||
    name.split("/").some(part => part === ".." ||
      ["__proto__", "constructor", "prototype"].includes(part))) {
    throw new SkillImportError("unsafePath");
  }
  return name;
}

function archiveEntries(bytes: Uint8Array) {
  if (bytes.length < 22 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
    throw new SkillImportError("invalidZip");
  }
  let count = 0;
  let total = 0;
  let skippedFiles = 0;
  const seen = new Set<string>();
  try {
    const entries = Object.entries(unzipSync(bytes, {
      filter: entry => {
        const name = safeEntry(entry.name);
        if (++count > MAX_FILES) throw new SkillImportError("limit");
        if (seen.has(name)) throw new SkillImportError("duplicatePath");
        seen.add(name);
        if (name.endsWith("/")) return false;
        total += Math.max(entry.originalSize, entry.compression === 0 ? entry.size : 0);
        if (total > MAX_ARCHIVE_CONTENT) throw new SkillImportError("limit");
        if (entry.originalSize > MAX_FILE_SIZE || (entry.compression === 0 && entry.size > MAX_FILE_SIZE)) {
          skippedFiles++;
          return false;
        }
        // fflate uses the declared bounded output buffer for deflated entries.
        return true;
      },
    }));
    return { entries, skippedFiles };
  } catch (error) {
    if (error instanceof SkillImportError) throw error;
    throw new SkillImportError("invalidZip");
  }
}

export function skillSlug(value: string, limit = 64) {
  return value.toLowerCase()
    .replace(/[äöüß]/g, character => ({ ä: "ae", ö: "oe", ü: "ue", ß: "ss" })[character]!)
    .normalize("NFKD").replace(/\p{Mark}/gu, "")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, limit).replace(/-+$/g, "");
}

function compact(value: unknown, length: number) {
  return typeof value === "string" ? value.trim().replace(/\s+/g, " ").slice(0, length) : "";
}

function readSkill(entry: string, text: string, defaultName: string): ImportedSkill {
  const meta = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  let name = "";
  let description = "";
  if (meta) {
    try {
      const properties = parse(meta[1], { maxAliasCount: 0, schema: "core" });
      name = compact(properties?.name, 90);
      description = compact(properties?.description, 300);
    } catch {
      throw new SkillImportError("invalidSkill");
    }
  }
  const folder = entry.includes("/") ? path.posix.basename(path.posix.dirname(entry)) : defaultName;
  name ||= folder;
  const id = skillSlug(name);
  if (!id || !text.slice(meta?.[0].length ?? 0).trim()) throw new SkillImportError("invalidSkill");
  return { id, name, description: description || name, entry };
}

export function parseSkillUpload(
  entries: [string, Uint8Array][],
  label: string,
  zip = false,
): PendingImport {
  if (!entries.length) throw new SkillImportError("noSkills");
  if (entries.length > MAX_FILES) throw new SkillImportError("limit");
  if (zip && entries.length !== 1) throw new SkillImportError("invalidZip");
  const archive = zip ? archiveEntries(entries[0][1]) : null;
  const source = archive?.entries ?? entries;
  const files: Record<string, string> = Object.create(null);
  let skippedFiles = archive?.skippedFiles ?? 0;
  let total = 0;
  for (const [raw, bytes] of source) {
    const entry = safeEntry(raw);
    total += bytes.byteLength;
    if (total > MAX_ARCHIVE_CONTENT) throw new SkillImportError("limit");
    if (entry.split("/").some(part => part.startsWith(".") || part === "__MACOSX")) continue;
    if (Object.hasOwn(files, entry)) throw new SkillImportError("duplicatePath");
    if (bytes.byteLength > MAX_FILE_SIZE) {
      skippedFiles++;
      continue;
    }
    try {
      const text = decoder.decode(bytes);
      if (text.includes("\0")) {
        skippedFiles++;
      } else {
        files[entry] = text;
      }
    } catch {
      skippedFiles++;
    }
  }
  const name = compact(label, 90) || "Skill";
  const skills = Object.keys(files)
    .filter(entry => path.posix.basename(entry).toLowerCase() === "skill.md")
    .sort()
    .map(entry => readSkill(entry, files[entry], name));
  if (!skills.length) throw new SkillImportError("noSkills");
  if (skills.length > MAX_SKILLS) throw new SkillImportError("limit");
  return { name: skills.length === 1 ? skills[0].name : name, skills, files, skippedFiles };
}

function location(userId: string) {
  const user = createHash("sha256").update(userId).digest("hex");
  return path.join(path.dirname(process.env.DATABASE_URL ?? "./data/chat.db"), "imported-skills", user + ".json");
}

export function readSkillPackages(userId: string): ImportedPackage[] {
  try {
    return JSON.parse(readFileSync(location(userId), "utf8")) as ImportedPackage[];
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

function saveSkillPackages(userId: string, packages: ImportedPackage[]) {
  const target = location(userId);
  mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
  const temp = target + "." + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify(packages), { mode: 0o600 });
    renameSync(temp, target);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function summarizeSkillPackages(packages: ImportedPackage[]): SkillPackageSummary[] {
  return packages.map(({ id, name, enabled, skills }) => ({
    id, name, enabled, skills: skills.map(({ id, name, description }) => ({ id, name, description })),
  }));
}

export function inspectSkillImport(pending: PendingImport, existing: ImportedPackage[]): SkillImportPreview {
  const seen = new Set(existing.flatMap(bundle =>
    bundle.skills.flatMap(skill => [skill.id, skillSlug(skill.name)]),
  ));
  const duplicates: string[] = [];
  const skills = pending.skills.flatMap(({ id, name, description }) => {
    if (seen.has(id)) {
      duplicates.push(name);
      return [];
    }
    seen.add(id);
    return [{ id, name, description }];
  });
  return { name: pending.name, skills, duplicates, skippedFiles: pending.skippedFiles };
}

export function installSkillPackage(userId: string, pending: PendingImport) {
  const packages = readSkillPackages(userId);
  const preview = inspectSkillImport(pending, packages);
  if (!preview.skills.length) return { preview, packages: summarizeSkillPackages(packages) };
  const existingCount = packages.reduce((sum, bundle) => sum + bundle.skills.length, 0);
  const fileSize = packages.reduce((sum, bundle) => sum + Buffer.byteLength(JSON.stringify(bundle.files)), 0);
  if (existingCount + preview.skills.length > MAX_SKILLS ||
    fileSize + Buffer.byteLength(JSON.stringify(pending.files)) > 2 * MAX_ARCHIVE_CONTENT) {
    throw new SkillImportError("limit");
  }
  const selected = new Set(preview.skills.map(skill => skill.id));
  const skills = pending.skills.filter(skill => selected.delete(skill.id));
  packages.push({ id: randomUUID(), name: pending.name, files: pending.files, enabled: true, skills });
  saveSkillPackages(userId, packages);
  return { preview, packages: summarizeSkillPackages(packages) };
}

export function changeSkillPackage(userId: string, id: string, enabled: boolean | null) {
  const packages = readSkillPackages(userId);
  const index = packages.findIndex(bundle => bundle.id === id);
  if (index < 0) return null;
  if (enabled === null) packages.splice(index, 1);
  else packages[index].enabled = enabled;
  saveSkillPackages(userId, packages);
  return summarizeSkillPackages(packages);
}

export function importedSkillIndex(packages: ImportedPackage[]) {
  return packages.flatMap(bundle =>
    bundle.enabled ? bundle.skills.map(({ id, name, description }) => ({ id, name, description })) : [],
  );
}

function inDirectory(file: string, directory: string) {
  return directory === "." || file.startsWith(directory + "/");
}

/** Skills can read their files and the package's explicitly shared resources. */
function skillMayRead(bundle: ImportedPackage, skill: ImportedSkill, filename: string) {
  if (!Object.hasOwn(bundle.files, filename)) return false;
  const folder = path.posix.dirname(skill.entry);
  const owningSkill = bundle.skills.filter(other => inDirectory(filename, path.posix.dirname(other.entry)))
    .sort((a, b) => b.entry.length - a.entry.length)[0];
  if (owningSkill && owningSkill.id !== skill.id) return false;
  if (inDirectory(filename, folder)) return true;

  const packageRoot = /^(.*?)skills\//.exec(skill.entry)?.[1];
  return packageRoot !== undefined &&
    ["tools", "references"].some(directory => filename.startsWith(packageRoot + directory + "/"));
}

export function readImportedSkill(packages: ImportedPackage[], id: string, reference?: string) {
  const bundle = packages.find(candidate =>
    candidate.enabled && candidate.skills.some(skill => skill.id === id),
  );
  const skill = bundle?.skills.find(candidate => candidate.id === id);
  if (!bundle || !skill) return null;
  const folder = path.posix.dirname(skill.entry);
  if (reference && (reference.startsWith("/") || reference.length > 450)) return null;
  const filename = reference ? path.posix.normalize(path.posix.join(folder, reference)) : skill.entry;
  if (!skillMayRead(bundle, skill, filename)) return null;
  const references = reference ? undefined : Object.keys(bundle.files)
    .filter(entry => entry !== skill.entry && skillMayRead(bundle, skill, entry))
    .sort((a, b) => Number(inDirectory(b, folder)) - Number(inDirectory(a, folder)))
    .slice(0, 40)
    .map(entry => path.posix.relative(folder, entry));
  return { id, filename, content: bundle.files[filename].slice(0, MAX_SKILL_READ), references };
}
