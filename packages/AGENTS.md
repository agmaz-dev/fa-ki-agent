# Shared package guidance

`packages/shared` is a source-level library consumed directly by the apps.
Keep its public exports small and independent of application code.

## Shared

`shared` contains cross-client chat, model, tool, citation, MCP-name, search,
and theme contracts used by web, mobile, and the static site.

- Keep exports platform-neutral and free of authorization, persistence,
  network clients, and application UI.
- `src/index.ts` is the public TypeScript surface. The export map in
  `package.json` additionally exposes the generated web and React Native theme
  representations.
- `src/theme/tokens.ts` is the theme source of truth. Do not edit
  `src/theme.css`, `src/theme.rn.ts`, or `src/theme.backgrounds.ts` manually;
  regenerate and commit all outputs with
  `npm run theme:generate -w packages/shared --`.
- Shared contracts must remain valid for every consumer. Put app-specific
  extensions in the consuming workspace rather than weakening a shared type.
- `src/agent-presentation.ts`, exported through `./agent-presentation`, projects
  normalized agent transcripts for both clients. Keep it independent of UI,
  transports, and agent provider implementations.

- `src/errors.ts` maps each stable error `code` to the message web and mobile
  show. Endpoints return a public `{ error, code }`, never a provider's response
  body; clients act on `code`, never on message text, and fall back to the
  operation's own message for an unknown code. Put recovery beside the failed
  operation (`ErrorNotice`), and never replay an agent command whose outcome is
  unknown.

- `src/agent-creation.ts`, exported through `./agent-creation`, resolves initial
  model, reasoning, and permission selections for web and mobile from bridge
  catalogs. Keep browser storage and native persistence in the clients.

## Validation