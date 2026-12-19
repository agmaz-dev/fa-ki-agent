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

async function listVoices(): Promise<Voice[]> {
  const base = speechBase();
  if (!base) return [];
  try {
    const response = await fetch(`${base.url}/v1/voices`, {
      headers: base.token ? { Authorization: `Bearer ${base.token}` } : {},
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return [];
    const body = (await response.json()) as { voices?: Voice[] };
    return Array.isArray(body.voices) ? body.voices : [];
  } catch {
    return [];
  }
}

export async function GET(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  const voices = await listVoices();
  return Response.json({ voice: getServerCapability("tts").voice ?? "sohee", voices });
}

export async function PUT(request: Request) {
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (session.user.role !== "admin") return new Response("Forbidden", { status: 403 });
  const body = (await request.json().catch(() => null)) as { voice?: unknown } | null;
  const voice = typeof body?.voice === "string" ? body.voice.trim().toLowerCase() : "";
  const voices = await listVoices();
  if (!voices.some((entry) => entry.id === voice)) {
    return Response.json({ error: "Unknown voice." }, { status: 400 });
  }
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
  return Response.json({ voice });
}
