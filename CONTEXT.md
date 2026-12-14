# Architecture Context (`sideroom-dsh`)

`@rmrdeveloper/sideroom-dsh` is a zero-runtime-dependency DeepSeek Harness (DSH) bundle.
It ships two runtime targets from one repository:

- **Host bundle** (`index.ts` → `lib/index.js`, compiled with `tsc` + `tsc-alias`)
- **Web client bundle** (`src/client/main.ts` → `client.js`, bundled with `esbuild`)

## Layering & Ownership

| Layer | Path | Responsibility |
| --- | --- | --- |
| Composition root | `index.ts` | Exports `name`, `inject`, `Config` (Standard Schema), and `apply()`. Wires Cordis lifecycle, services, tool, prompt sections, skills, and `/jev` command. Holds no business logic or mutable state of its own. |
| Runtime coordinator | `src/runtime/coordinator.ts` | Single owner of per-agent turn lifecycle (`beginStep`, `disposeAgent`, `beforeTool`, `afterTool`, `beforeTurnStop`). Coordinates `store`, `notes`, `inspector`, `jev`, test-setup detection, and todo history with strict per-agent isolation. |
| DSH adapters | `src/dsh/` | Named Cordis service constants (`DSH_SERVICE`), tool name constants, argument extractors, prompt adaptation, logger/filesystem/working-directory port adapters. |
| Shared contracts | `src/shared/` | Pure Host ↔ Client wire vocabulary (`jev-contract.ts`: field names, statuses, key sources, default `keyEnv`, `/jev status` command). Zero Node or DOM APIs. |
| Core quality domains | `src/guidelines/`, `src/rules/`, `src/mutations/`, `src/skills/`, `src/state/`, `src/config.ts`, `src/languages.ts`, `src/source-path.ts`, `src/test-setup.ts`, `src/fs-read.ts`, `src/prompt.ts`, `src/review.ts` | Pure rules, lexical code masking, guidelines gate, project test-runner detection, absent-tolerant file reads, skill catalog & monorepo provider, per-run state store, evidence-based review signals, and config validation. |
| Optional Jev classifier | `src/jev/` | Advisory classifier client, concurrent queue, key resolver, tsconfig alias parser, multi-language import extraction, privacy-filtered related-source collector, calibration metrics, surface classifiers (code, plan, questionnaire, todos), and `/jev` command. |
| Web client | `src/client/` | Browser composer-dock chip, modal dialog, credential/status store, pure view models (`model/`), localized strings (`locale/`), and token-based styles (`styles/`). |

## Dependency Direction & Invariants

1. **Zero runtime npm dependencies on the Host:** all `@deepseek-ai/*` imports in `index.ts` and `src/` (except `src/client/` externals resolved by the browser platform table) MUST be `import type` only. `npm run check:pack` verifies `lib/index.js` loads from an extracted tarball with no `node_modules`.
2. **Inward dependencies only:**
   - `src/shared/` imports nothing outside `src/shared/`.
   - Core domain modules (`src/rules/`, `src/guidelines/`, `src/state/`, `src/mutations/`) never import `index.ts`, `src/runtime/`, or `src/client/`.
   - `src/client/` may import `src/shared/`, never Host modules or Node built-ins.
   - `index.ts` composes `src/runtime/`, `src/dsh/`, and domain factories; no module imports `index.ts` (except tests).
3. **Import aliases:** all internal imports use `@/*` aliases — never relative `./` or `../` imports (enforced by `no-restricted-imports` in `eslint.config.mjs`).
   - Host (`tsconfig.json`): `@/*` maps to `src/*`, rewritten on build by `tsc-alias`.
   - Web client (`tsconfig.client.json` + `scripts/build-client.mjs`): only `@/client/*` and `@/shared/*` are mapped, enforcing the Host/Client boundary at compile time.
4. **Coding contract:** follow `assets/skills/sideroom-guidelines/` (`eslint.config.mjs` enforces strict type-checked rules, `curly: all`, `@stylistic`, and `no-comments`), including destructured parameter objects for functions with 3+ parameters and >=80% Stryker mutation score.
