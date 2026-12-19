import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { discardLegacyProfile } from "./profile-migration";

test("trashes only legacy app data and unloads old launch agents before trashing them", async (t) => {
  const home = mkdtempSync(path.join(os.tmpdir(), "fa-ki-agent-migration-"));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const appData = path.join(home, "Library/Application Support");
  const userData = path.join(appData, "FA KI Agent");
  const previous = path.join(appData, "overtchat-feri");
  const legacyServices = path.join(home, ".local/share/overtchat");
  const currentServices = path.join(home, ".local/share/fa-ki-agent");
  const launch = path.join(home, "Library/LaunchAgents");
  const trashFolder = path.join(home, "Test-Papierkorb");
  const legacyAgent = "com.overtchat.speech.fe71.plist";
  const legacyLocal = "de.agmaz.overtchatferi.localai.plist";
  const currentAgent = "com.fa-ki-agent.speech.fe71.plist";
  for (const dir of [previous, userData, legacyServices, currentServices, launch, trashFolder]) {
    mkdirSync(dir, { recursive: true });
  }
  writeFileSync(path.join(previous, "chat.db"), "synthetic database");
  writeFileSync(path.join(userData, "chat.db"), "current database");
  writeFileSync(path.join(currentServices, "settings.json"), "{}");
  for (const file of [legacyAgent, legacyLocal, currentAgent, "com.example.other.plist"]) {
    writeFileSync(path.join(launch, file), file);
  }
  const commands: string[][] = [];
  const trash = async (file: string) => {
    commands.push(["trash", file]);
    renameSync(file, path.join(trashFolder, path.basename(file)));
  };
  await discardLegacyProfile(home, appData, trash, (program, args) => {
    commands.push([program, ...args]);
    return program === "/bin/launchctl" ? 0 : 1;
  });
  assert.equal(readFileSync(path.join(userData, "chat.db"), "utf8"), "current database");
  assert.ok(existsSync(path.join(currentServices, "settings.json")));
  assert.ok(!existsSync(previous) && !existsSync(legacyServices));
  assert.deepEqual(readdirSync(launch).sort(), [currentAgent, "com.example.other.plist"].sort());
  assert.equal(readFileSync(path.join(trashFolder, "overtchat-feri/chat.db"), "utf8"), "synthetic database");
  for (const file of [legacyAgent, legacyLocal]) {
    const bootout = commands.findIndex(([program, action, target]) =>
      program === "/bin/launchctl" && action === "bootout" && target.endsWith(file.slice(0, -6)));
    const moved = commands.findIndex(([action, target]) => action === "trash" && target.endsWith(file));
    assert.ok(bootout >= 0 && moved > bootout);
  }
  await discardLegacyProfile(home, appData, trash, () => { throw new Error("Unnecessary cleanup"); });
});
