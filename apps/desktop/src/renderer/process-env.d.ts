// The renderer bundles web modules that read `process.env`; electron.vite.config.ts
// replaces those reads at build time, so only the shape is declared here.
declare const process: { env: Record<string, string | undefined> };
