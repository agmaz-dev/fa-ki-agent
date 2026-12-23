import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

test("checking metadata does not download the DMG until the user requests it", {
  skip: process.platform !== "darwin" || process.arch !== "arm64",
}, async () => {
  const directory = await mkdtemp(join(tmpdir(), "fa-mac-update-"));
  const appData = join(directory, "data");
  const resources = join(directory, "Resources");
  await mkdir(resources);
  await writeFile(join(resources, "FA-KI-Agent-Build"), "1".repeat(40) + "\n1\n");
  const resourceProperty = Object.getOwnPropertyDescriptor(process, "resourcesPath");
  Object.defineProperty(process, "resourcesPath", { configurable: true, value: resources });
  const interceptor = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "electron") {
        const source = `export const app = { isPackaged: true, getPath: () => ${JSON.stringify(appData)} };`;
        return { url: "data:text/javascript," + encodeURIComponent(source), shortCircuit: true };
      }
      return next(specifier, context);
    },
  });
  const requests: string[] = [];
  const originalFetch = globalThis.fetch;
  try {
    const bytes = Buffer.from("test image");
    const sha = createHash("sha256").update(bytes).digest("hex");
    globalThis.fetch = async (input) => {
      const url = String(input);
      requests.push(url);
      if (url.startsWith("https://api.github.com/")) {
        return Response.json({
          tag_name: "mac-" + "2".repeat(40),
          draft: false,
          prerelease: false,
          assets: [{ name: "FA-KI-Agent-Mac.dmg", digest: "sha256:" + sha,
            size: bytes.length, created_at: "2026-12-22T00:00:00Z" }],
        });
      }
      const response = new Response(bytes);
      Object.defineProperty(response, "url", { value: "https://release-assets.githubusercontent.com/update" });
      return response;
    };
    const update = await import("./mac-update");
    async function until(phase: string) {
      for (let attempt = 0; attempt < 100; attempt += 1) {
        if (update.macUpdateState().phase === phase) {
          await delay(1); // Let the task finalize after its state transition.
          return;
        }
        await delay(5);
      }
      assert.equal(update.macUpdateState().phase, phase);
    }
    assert.equal(update.checkMacUpdate().phase, "checking");
    await until("available");
    assert.equal(requests.length, 1);
    assert.deepEqual(update.macUpdateState(), { phase: "available", size: bytes.length });
    assert.equal(update.downloadMacUpdate().phase, "downloading");
    await until("ready");
    assert.equal(requests.length, 2);
    assert.match(requests[1], /releases\/download\/mac-/);
  } finally {
    globalThis.fetch = originalFetch;
    interceptor.deregister();
    if (resourceProperty) Object.defineProperty(process, "resourcesPath", resourceProperty);
    else Reflect.deleteProperty(process, "resourcesPath");
    await rm(directory, { recursive: true, force: true });
  }
});
