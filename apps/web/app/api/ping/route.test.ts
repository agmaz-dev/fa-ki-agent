import { afterEach, describe, expect, it, vi } from "vitest";
import { CLIENT_API_LEVEL } from "@fa-ki-agent/shared";
import { APP_VERSION } from "@/lib/version";
import { GET } from "./route";

afterEach(() => vi.unstubAllEnvs());

describe("GET /api/ping", () => {
  it("reports the same release version shown in the app", async () => {
    const response = GET();

    expect(await response.json()).toEqual({
      ok: true,
      name: "fa-ki-agent",
      version: APP_VERSION,
      apiLevel: CLIENT_API_LEVEL,
    });
  });
});
