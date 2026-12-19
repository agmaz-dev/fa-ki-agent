export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;

  const { runMigrations } = await import("@/lib/db/migrate");
  runMigrations();

  if (process.env.FA_KI_AGENT_DESKTOP_LOCAL !== "1") {
    const { getSetupCode } = await import("@/lib/db/initialSetup");
    const code = getSetupCode();
    if (code) {
      console.log(`[setup] Create your administrator account with setup code ${code}.`);
    }
  }

  const { ensureServerCapabilityConfigs } = await import(
    "@/lib/db/serverCapabilities"
  );
  ensureServerCapabilityConfigs();

  try {
    const { startScheduledTasks } = await import(
      "@/lib/scheduled-tasks/scheduler"
    );
    startScheduledTasks();
  } catch (error) {
    console.error("[scheduled-tasks] Scheduled tasks will not run:", error);
  }

  const { sweepOrphanedUploads } = await import("@/lib/db/uploads");
  sweepOrphanedUploads().catch((err) =>
    console.error("[sweep-orphan-uploads]", err),
  );
}
