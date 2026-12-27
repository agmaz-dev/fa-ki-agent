import { auth } from "@/lib/auth/server";
import {
  getServerCapability,
  updateServerCapability,
} from "@/lib/db/serverCapabilities";
import type { ServerCapabilityInput } from "@/lib/capabilities/schema";

/** FA KI Agent: the voices of the speech service on this Mac (Sohee and recorded voices). */
type Voice = { id: string; label: string };

function speechBase(): { url: string; token: string | null } | null {
  const tts = getServerCapability("tts");
  if (tts.provider === "disabled") return null;
  const base =
    tts.provider === "bundled"
      ? process.env.FA_KI_AGENT_BUNDLED_TTS_URL || "http://127.0.0.1:5093"
      : tts.baseUrl || process.env.TTS_URL;
  if (!base) return null;
  const token =
    tts.provider === "bundled"
      ? process.env.FA_KI_AGENT_BUNDLED_SPEECH_TOKEN || null
      : tts.apiKey;
  return { url: base.replace(/\/$/u, "").replace(/\/v1$/u, ""), token };
}

async function listVoices(): Promise<{ voices: Voice[]; custom: string[] }> {
  const base = speechBase();
  if (!base) return { voices: [], custom: [] };
  try {
    const response = await fetch(`${base.url}/v1/voices`, {
      headers: base.token ? { Authorization: `Bearer ${base.token}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { voices: [], custom: [] };
    const body = (await response.json()) as { voices?: Voice[]; custom?: string[] };
    return {
      voices: Array.isArray(body.voices) ? body.voices : [],
      custom: Array.isArray(body.custom) ? body.custom : [],
    };
  } catch {
    return { voices: [], custom: [] };
  }
}

function saveActiveVoice(voice: string) {
  const tts = getServerCapability("tts");
  updateServerCapability({
    id: "tts",
    provider: tts.provider as "bundled" | "openai-compatible" | "disabled",
    bundledInstalled: tts.bundledInstalled,
    baseUrl: tts.baseUrl,
    apiKey: tts.apiKey,
    model: tts.model,
    voice,
  } satisfies ServerCapabilityInput);
}

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const { voices, custom } = await listVoices();
  return Response.json({ voice: getServerCapability("tts").voice ?? "sohee", voices, custom });
}

export async function PUT(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (session.user.role !== "admin") return new Response("Forbidden", { status: 403 });
  const body = (await request.json().catch(() => null)) as { voice?: unknown } | null;
  const voice = typeof body?.voice === "string" ? body.voice.trim().toLowerCase() : "";
  const { voices } = await listVoices();
  if (!voices.some((entry) => entry.id === voice)) {
    return Response.json({ error: "Unknown voice." }, { status: 400 });
  }
  saveActiveVoice(voice);
  return Response.json({ voice });
}

export async function POST(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (session.user.role !== "admin") return new Response("Forbidden", { status: 403 });
  const base = speechBase();
  if (!base) return Response.json({ error: "Speech service unavailable." }, { status: 503 });

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const label = typeof form?.get("label") === "string" ? String(form.get("label")).trim() : "";
  const text = typeof form?.get("text") === "string" ? String(form.get("text")).trim() : "";
  if (!(file instanceof Blob) || !label) {
    return Response.json({ error: "Name and audio file are required." }, { status: 400 });
  }

  const outbound = new FormData();
  const filename = "name" in file && typeof file.name === "string" && file.name ? file.name : "voice.wav";
  outbound.append("file", file, filename);
  outbound.append("label", label);
  if (text) outbound.append("text", text);

  try {
    const response = await fetch(`${base.url}/v1/voices`, {
      method: "POST",
      headers: base.token ? { Authorization: `Bearer ${base.token}` } : {},
      body: outbound,
      signal: AbortSignal.timeout(90_000),
    });
    const payload = (await response.json().catch(() => ({}))) as {
      id?: string;
      label?: string;
      text?: string;
      durationSeconds?: number;
      detail?: string;
      error?: string;
    };
    if (!response.ok) {
      return Response.json(
        { error: payload.detail || payload.error || `HTTP ${response.status}` },
        { status: response.status },
      );
    }
    if (payload.id) saveActiveVoice(payload.id);
    const { voices, custom } = await listVoices();
    return Response.json(
      {
        created: payload,
        voice: payload.id ?? getServerCapability("tts").voice ?? "sohee",
        voices,
        custom,
      },
      { status: 201 },
    );
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Upload failed." },
      { status: 502 },
    );
  }
}

export async function DELETE(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (session.user.role !== "admin") return new Response("Forbidden", { status: 403 });
  const base = speechBase();
  if (!base) return Response.json({ error: "Speech service unavailable." }, { status: 503 });

  const url = new URL(request.url);
  const body = (await request.json().catch(() => null)) as { id?: unknown } | null;
  const id = (typeof body?.id === "string" ? body.id : url.searchParams.get("id") || "").trim().toLowerCase();
  if (!id) return Response.json({ error: "Voice id required." }, { status: 400 });

  try {
    const response = await fetch(`${base.url}/v1/voices/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers: base.token ? { Authorization: `Bearer ${base.token}` } : {},
      signal: AbortSignal.timeout(10_000),
    });
    const payload = (await response.json().catch(() => ({}))) as { detail?: string; error?: string };
    if (!response.ok) {
      return Response.json(
        { error: payload.detail || payload.error || `HTTP ${response.status}` },
        { status: response.status },
      );
    }
    const current = getServerCapability("tts").voice ?? "sohee";
    const nextVoice = current.toLowerCase() === id ? "sohee" : current;
    if (nextVoice !== current) saveActiveVoice(nextVoice);
    const { voices, custom } = await listVoices();
    return Response.json({ deleted: id, voice: nextVoice, voices, custom });
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Delete failed." },
      { status: 502 },
    );
  }
}
