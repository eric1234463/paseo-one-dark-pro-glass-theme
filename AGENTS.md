# Repository Guidelines

## Project Structure & Module Organization

`index.client.tsx` registers the **T3 Soft** dark theme and four chat features in `client/`: **Agent log** rows, the **Malformed tool call** renderer, the **Codex Next Prompt** pill, and the **Latest turn summary** footer. Paseo manages native tool-call collapsing through its Chat display setting.

`index.server.ts` registers the hooks in `server/` that configure Codex prompts and maintain turn metadata. `shared/` contains schemas, parsers, and formatters used by the entry points. `tests/` contains Node.js test runner suites for plugin registration and chat behavior.

`paseo-plugin.json` defines the plugin ID and runtime compatibility. `package.json` and `package-lock.json` define development dependencies; `tsconfig.json` enables strict TypeScript checking. `README.md` documents installation, attribution, and theme limitations.

## Build, Test, and Development Commands

- `npm ci`: install the locked development dependencies.
- `npm run typecheck`: run `tsc --noEmit` to validate TypeScript without generating files.
- `npm test`: run the Node.js test runner suites in `tests/`.
- `paseo plugin install "$PWD"`: install this repository into Paseo using its absolute path.

Enable plugins on the target daemon, then select **T3 Soft** under Settings → Appearance. The manifest's `requirements.paseo` sets the daemon minimum (`>=0.23.0`) and `requirements.app` sets the app minimum (`>=0.21.6`). The development SDK is pinned to `0.23.0`.

## Coding Style & Naming Conventions

Match the existing two-space indentation, double quotes, semicolons, and trailing commas in TypeScript. Use type-only imports for types. Keep JSON formatted with two-space indentation. No formatter or linter is configured.

Preserve the existing plugin and theme IDs. Use the SDK's existing palette keys and uppercase six-digit hex colors. Use React Native primitives for components in `client/`. Avoid introducing helpers or dependencies for simple color edits.

## Testing Guidelines

Run `npm test` and `npm run typecheck` before submitting changes. No coverage threshold is configured.

For palette changes, install the plugin and inspect backgrounds, text, inputs, selected rows, borders, and focus indicators in Paseo. Check readability and contrast, and include screenshots of affected surfaces. Themes use opaque colors; do not promise alpha transparency or vibrancy.

## Commit & Pull Request Guidelines

Git history uses short, imperative subjects such as `Add One Dark Pro Glass theme plugin for Paseo` and `Fix input card border ...`. Follow that style and identify the affected color or behavior.

PR descriptions should explain the change, its reason, and validation performed. Link an issue when applicable and include before/after screenshots for visual changes. Update README compatibility or limitation notes when those behaviors change, and retain upstream attribution.
