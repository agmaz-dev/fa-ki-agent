# Repository guidance

FA KI Agent is a standalone Mac app (Electron + bundled Next.js server) for
local and hosted LLMs, speech and coding agents, forked from OvertChat (MIT).

## Sources of truth

- `CLAUDE.md` owns the project state (FA KI Agent), build, install and release steps.

## Repository map and ownership

| Path | Responsibility |
| --- | --- |
| `apps/web` | Next.js app (UI, auth, SQLite, chat APIs); bundled into the Mac app as a local server |
| `apps/desktop` | Electron Mac app that starts the local server and helper services |
| `apps/mobile` | Expo client (Android APK) |
| `packages/shared` | Cross-client chat/tool/model contracts, i18n, and theme outputs |
| `speech/apple` | Speech service: Parakeet dictation and Qwen3-TTS |
| `scripts/feri` | Local AI service (MLX, oMLX, GGUF via bundled llama.cpp, agent team), Mac tools, installer, Mac packaging |
| `.github/` | Build workflows (feri-desktop, feri-apk) and two check scripts |

## Commands

Use Node 22 and npm 10.9.8 (pinned in `package.json`).

Run commands from the repository root unless a scoped file says otherwise:

- `package.json` is the command registry; use an existing package script when
  one covers the task.
- `npm run <script> -w <workspace> --` targets one workspace.

Run the narrowest relevant checks while iterating, then widen validation for
cross-workspace or release-sensitive changes.

## Repository conventions

- Workspace packages export TypeScript source directly. Do not introduce a
  package build step unless all consumers and Turbo dependencies are updated
  together.
- Interface text in the web, desktop and mobile clients goes through the shared
  translation catalog; see `packages/shared/src/i18n`. Text for models
  and text the server authors stays English.
- Add a scoped `AGENTS.md` only when a subtree has distinct ownership,
  invariants, or validation.
