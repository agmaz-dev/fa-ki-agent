# Mobile app guidance

This workspace is the Expo/React Native client for an operator-selected
FA KI Agent server. Run Expo interactively from `apps/mobile`; native module
changes require rebuilding the development client.

## Product boundary

The server URL is selected at runtime and stored on the device. Mobile supports
account settings and server administration through authenticated APIs. Server
installation and first-user signup remain outside the native app.
Advanced MCP and agent workspace setup can open the matching web settings page.

## Architecture

## Platform constraints

Better Auth stores the mobile cookie in SecureStore. Use `authFetch` for
authenticated requests; cookie reads are asynchronous. Authentication upgrade
and native validation are documented in
`docs/development.md#authentication-upgrade-validation`. Changing servers must
also reset the cached auth client.

Signing in with the server's identity provider opens the system browser
session (`src/lib/auth/providerSignIn.ts`) and returns through
`overtchat://login` with a one-time code, which only the app that started the
sign-in can trade for its session. Never load the provider in a web view. See
`docs/development.md#identity-provider-sign-in-validation`.

`src/polyfills.js` must load before the AI SDK streaming stack. Test streaming
on both Android and iOS after changing the transport or its polyfills.

Do not build highlighted code from one `<Text>` per token: Android lays out a
text view in time quadratic in its styled fragments, which froze the app on
blocks of a few hundred lines. The `enriched-markdown` block in `package.json`
selects the renderer's native features; `npm ci` downloads its highlight
grammars in a postinstall step that needs the npm registry and github.com, and
a change to the block takes effect on the next native build.

The React Compiler is on (`experiments.reactCompiler`) and memoizes components
and hooks, but it silently skips one whose code breaks a rule it relies on: a
ref read or written while rendering, `try` with `finally`, a hook reached
through a call such as `getAuthClient().useSession()` (use `useAuthSession`).
A skipped component gives its children new callbacks and objects on every
render. `src/reactCompilerCoverage.test.ts` fails when a file outside its known
list is skipped; fix the code instead of adding to the list. A streamed update
replaces every part of the message being written with a new object, so rows
drawn from parts compare them by content (`src/lib/equal.ts`), and handlers
passed to memoized children go through `useStableEvent`.

Navigation headers and safe-area behavior are owned by Expo Router. Android
drawer behavior currently relies on `predictiveBackGestureEnabled: false` in
`app.json`; test gestures and system-bar insets before changing navigation.

Use `@/*` for `src` imports and `@fa-ki-agent/shared/theme.rn` for shared theme
tokens. Run the mobile typecheck before finishing.
Agent transport and command changes also require `npm run test -w apps/mobile --`.
See `docs/development.md` for development validation and `docs/deploy.md#mobile`
for Android and iOS installation.
