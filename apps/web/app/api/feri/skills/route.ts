import { auth } from "@/lib/auth/server";
import {
  changeSkillPackage,
  inspectSkillImport,
  installSkillPackage,
  MAX_SKILL_UPLOAD,
  parseSkillUpload,
  readSkillPackages,
  SkillImportError,
  summarizeSkillPackages,
} from "@/lib/skills/imported";
import { z } from "zod";

export async function GET(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  return Response.json({ packages: summarizeSkillPackages(readSkillPackages(session.user.id)) });
}

async function boundedForm(req: Request) {
  if (Number(req.headers.get("content-length")) > MAX_SKILL_UPLOAD) throw new SkillImportError("limit");
  const reader = req.body?.getReader();
  if (!reader) throw new SkillImportError("noSkills");
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_SKILL_UPLOAD) {
        await reader.cancel();
        throw new SkillImportError("limit");
      }
      chunks.push(value);
    }
    return await new Response(Buffer.concat(chunks), {
      headers: { "content-type": req.headers.get("content-type") ?? "" },
    }).formData();
  } finally {
    reader.releaseLock();
  }
}

export async function POST(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  try {
    const form = await boundedForm(req);
    const kind = form.get("kind");
    let entries: [string, Uint8Array][];
    let label: string;
    if (kind === "text") {
      const name = form.get("name");
      const content = form.get("content");
      if (typeof name !== "string" || !name.trim() || typeof content !== "string" || !content.trim()) {
        throw new SkillImportError("invalidSkill");
      }
      entries = [["SKILL.md", new TextEncoder().encode(content)]];
      label = name;
    } else {
      const files = form.getAll("files");
      const paths = form.getAll("paths");
      if (!files.length || files.length !== paths.length ||
        (kind !== "zip" && kind !== "file" && kind !== "folder") ||
        (kind !== "folder" && files.length !== 1)) throw new SkillImportError("noSkills");
      entries = await Promise.all(files.map(async (file, index) => {
        if (!(file instanceof File) || typeof paths[index] !== "string") throw new SkillImportError("noSkills");
        const filename = String(paths[index]);
        return [kind === "file" ? "SKILL.md" : filename, new Uint8Array(await file.arrayBuffer())];
      }));
      label = String(paths[0]).split("/")[0].replace(/\.(zip|md)$/i, "");
    }
    const pending = parseSkillUpload(entries, label, kind === "zip");
    const userId = session.user.id;
    if (form.get("action") === "import") return Response.json(installSkillPackage(userId, pending));
    return Response.json({ preview: inspectSkillImport(pending, readSkillPackages(userId)) });
  } catch (error) {
    if (error instanceof SkillImportError || error instanceof TypeError) {
      return Response.json({
        error: error instanceof SkillImportError ? error.message : "invalidSkill",
      }, { status: 400 });
    }
    throw error;
  }
}

const changeSchema = z.object({ id: z.uuid(), enabled: z.boolean().nullable() });

export async function PATCH(req: Request) {
  const session = await auth.api.getSession({ headers: req.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const change = changeSchema.safeParse(await req.json().catch(() => null));
  if (!change.success) return Response.json({ error: "invalidSkill" }, { status: 400 });
  const packages = changeSkillPackage(session.user.id, change.data.id, change.data.enabled);
  return packages ? Response.json({ packages }) : Response.json({ error: "notFound" }, { status: 404 });
}
