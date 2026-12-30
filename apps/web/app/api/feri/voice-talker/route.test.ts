import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const getSessionMock = vi.fn();
const getModelConfigMock = vi.fn();
const localAiFetchMock = vi.fn();

vi.mock("@/lib/auth/server", () => ({
  auth: { api: { getSession: getSessionMock } },
}));
vi.mock("@/lib/db/modelConfigs", () => ({
  getModelConfig: getModelConfigMock,
}));
vi.mock("@/lib/feri/local-ai", async () => {
  const actual = await vi.importActual<typeof import("@/lib/feri/local-ai")>(
    "@/lib/feri/local-ai",
  );
  return {
    ...actual,
    localAiFetch: localAiFetchMock,
  };
});

const { POST } = await import("./route");

function makeReq(body: unknown) {
  return new Request("http://127.0.0.1:14718/api/feri/voice-talker", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

describe("POST /api/feri/voice-talker", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    getSessionMock.mockResolvedValue({ user: { id: "u1", role: "admin" } });
    getModelConfigMock.mockResolvedValue({
      id: "m1",
      baseUrl: "http://127.0.0.1:5095/v1",
      model: "/models/Qwen4-35B",
    });
  });

  it("returns 401 when unauthenticated", async () => {
    getSessionMock.mockResolvedValue(null);
    const res = await POST(makeReq({ modelConfigId: "m1", utterance: "Hey" }));
    expect(res.status).toBe(401);
  });

  it("returns 400 on empty utterance", async () => {
    const res = await POST(makeReq({ modelConfigId: "m1", utterance: "   " }));
    expect(res.status).toBe(400);
  });

  it("returns fallback without calling external APIs for non-local models", async () => {
    getModelConfigMock.mockResolvedValue({
      id: "m-cloud",
      baseUrl: "https://openrouter.ai/api/v1",
      model: "openai/gpt-4o",
    });
    const res = await POST(makeReq({ modelConfigId: "m-cloud", utterance: "Status?" }));
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({ ok: false, fallback: true });
    expect(localAiFetchMock).not.toHaveBeenCalled();
  });

  it("returns parsed [CHAT] reply and disables thinking for fast parallel response", async () => {
    localAiFetchMock.mockResolvedValue(
      Response.json({
        choices: [{ message: { content: "[CHAT] Ja, ich bin noch dran am Scan." } }],
      }),
    );
    const res = await POST(
      makeReq({
        modelConfigId: "m1",
        utterance: "Bist du noch dran?",
        activeTask: "Öffne Safari",
        runningTool: "mcp__Mac__skydive_scan",
      }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      action: "chat",
      reply: "Ja, ich bin noch dran am Scan.",
    });

    const [, init] = localAiFetchMock.mock.calls[0];
    const sent = JSON.parse(init.body);
    expect(sent.model).toBe("/models/Qwen4-35B");
    expect(sent.stream).toBe(false);
    expect(sent.chat_template_kwargs).toEqual({ enable_thinking: false });
  });

  it("returns parsed [QUEUE: ...] instruction", async () => {
    localAiFetchMock.mockResolvedValue(
      Response.json({
        choices: [
          {
            message: {
              content: "[QUEUE: Öffne den Rechner]\nAlles klar, mache ich direkt danach.",
            },
          },
        ],
      }),
    );
    const res = await POST(
      makeReq({ modelConfigId: "m1", utterance: "Mach danach den Rechner auf." }),
    );
    expect(res.status).toBe(200);
    await expect(res.json()).resolves.toEqual({
      ok: true,
      action: "queue",
      workerInstruction: "Öffne den Rechner",
      reply: "Alles klar, mache ich direkt danach.",
    });
  });

  it("falls back gracefully when local AI fails or returns 503", async () => {
    localAiFetchMock.mockResolvedValue(new Response("busy", { status: 503 }));
    const res1 = await POST(makeReq({ modelConfigId: "m1", utterance: "Hallo" }));
    await expect(res1.json()).resolves.toEqual({ ok: false, fallback: true });

    localAiFetchMock.mockRejectedValue(new Error("timeout"));
    const res2 = await POST(makeReq({ modelConfigId: "m1", utterance: "Hallo" }));
    await expect(res2.json()).resolves.toEqual({ ok: false, fallback: true });
  });
});
