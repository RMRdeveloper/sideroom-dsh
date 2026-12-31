# Changelog

## 0.7.4

### Patch Changes

- 5e3494d: Ignore monorepo skills whose frontmatter name is not kebab-case or whose description is empty, logging the ignored file path, so an invalid workspace skill like `Evidence Brief` no longer makes the DeepSeek Harness skill registry reject the bundle.

## 0.7.3

### Patch Changes

- 133a295: Support DeepSeek Harness 0.4.x. Widen `engines.dsh` to admit 0.4 releases, declare message source kinds on `@deepseek-ai/dsh-llm/types`, and inject the colon-separated `remote:credentials` and `remote:commands` namespaces while keeping the dotted fallback for Cordis 4.2. Update development dependencies to Cordis 4.3 and DSH 0.4.0-rc.2.

## 0.7.2

### Patch Changes

- bfbf51c: Split mutation-capability visibility into separate step-declaration and registry-lookup adapters, and rename the predicate so its contract matches the DSH 0.2 and 0.3 visibility sources it reads.

## 0.7.1

### Patch Changes

- ce442b4: Support DeepSeek Harness 0.3.x. Widen `engines.dsh` to admit 0.3 releases, register `sideroom_guidelines` through the one-argument `tools.register` API, read mutation-tool visibility from the step declarations (`toolStep`) with the 0.2 `toolSet` fallback, and recognize the `FS_NOT_FOUND` and `FS_NOT_DIRECTORY` filesystem error codes.

## 0.7.0

### Minor Changes

- a8d88e8: Make the quality gate quieter, evidence-driven, and easier to reason about:
  
  - Add the `focused-tests` rule so a stray `.only`, `fit`, or `fdescribe` in a changed test file is reported before the suite silently stops covering everything else.
  - Add a third rule tier, `rules.hints`: advisory notes that are shown once, never block a tool call, and never count towards the circuit breaker. `clear-names` moves from `notes` to `hints`, and `data` / `result` are no longer flagged as vague names.
  - Fire the end-of-turn review only when there is evidence to review: unresolved rule notes, degraded rules, Jev notes, a non-trivial source change with no test change (`review.nonTrivialSourceLines`), or a wide unreviewed diff (`review.unreviewedDiffLines`, `review.unreviewedDiffFiles`). `review.skipWhenVerified` now defaults to `true`.
  - Rewrite the review prompt around re-reading the diff, keeping every requested requirement, and reusing the checks that already passed instead of re-running all of them.
  - Carry the plain, direct voice in the system prompt through the new `prompt.persona` setting; the packaged `sideroom-persona` skill is removed in its favour.
  - Keep loaded guidelines for the whole session (`guidelines.ttlTurns` defaults to `0`) and gate only source files: Markdown, JSON, YAML, and text need no guide.
  - Remove the `checks` config section, its shell-outcome tracking, and `src/checks/`: the review prompt no longer pins a check command, so a stale detection cannot send the agent to the wrong runner.
  - Make Jev reviews share-aware: a review waits behind the reviews of the files it depends on, a changed dependency invalidates the queued job and clears its notes, and `jev.concurrency` (1–4, default 2) bounds the parallelism. Questionnaire wording is opt-in through `jev.reviewQuestions`, and the todo review now receives the changed files as evidence instead of a check snapshot.
  - Internal sweep: one bounded numeric reader replaces four copies in `src/config.ts`, absent-tolerant file reads live in `src/fs-read.ts`, path classification in `src/source-path.ts`, project test-runner detection in `src/test-setup.ts`, and tsconfig alias / import parsing in `src/jev/aliases.ts` and `src/jev/imports.ts`.

## 0.6.0

### Minor Changes

- 9153331: Expand the packaged skills, harden the turn/review/rules runtime, and improve Jev reliability and privacy:
  
  - Add three packaged skills (`sideroom-debug`, `sideroom-review`, `sideroom-test-design`), compact the seven language guides, add skill filtering via `skills.include` and `skills.exclude`, honor monorepo frontmatter invocation flags and abort signals, and validate packaged skills with `npm run check:skills`.
  - Add bounded review re-arming (`review.maxPasses`, `review.skipWhenVerified`, `review.subagents`), guidelines TTL and project-local guideline extensions (`.dsh/sideroom/guidelines.md` and `.dsh/sideroom/languages/<guide>.md`), multi-cwd tracking, and improved foreground check detection with equivalents and failure tracking.
  - Upgrade mechanical rule inspection with positional diffing for added lines, unified code masking, per-agent pending notes, and `additionalContexts` support for `value`-bearing tool results.
  - Introduce a shared Jev contract across host and web client, harden Jev privacy/budgets/auth recovery and turn coalescing, and refine the Jev web UI dialog.

### Patch Changes

- 9153331: Surface invalid project manifests instead of silently treating them as absent:
  
  - an unparseable `composer.json` is reported instead of silently making the project look like it has no PHP check;
  - an unparseable `tsconfig.json` warns once per directory, and Jev's related-source lookup keeps working without path aliases.

## 0.5.3

### Patch Changes

- c0781c6: Send the empty attachment list with the Jev status command, so the Host accepts
  the call, and refresh the injected stylesheet instead of skipping it when a
  previous bundle already left a style element behind.

## 0.5.2

### Patch Changes

- 37c5ebb: Split the Jev client into `src/client/` modules built with esbuild into the single `client.js`
  artifact, render the dialog with the harness UI primitives, and keep the masked credential preview
  inside the dialog width instead of overflowing the card.
- 37c5ebb: Read the credential seam when the Jev key is resolved instead of capturing it while the plugin applies, so a stored key is found even when the credentials service finishes activating after this plugin.

## 0.5.1

### Patch Changes

- c4c9f84: Report the Jev key as `Missing` once the credential state resolves without a stored entry, instead of
  leaving the key badge on `Reading`, and share one vocabulary between the status rows and the report tones.

## 0.5.0

### Minor Changes

- 77752b4: Rework the Jev key dialog. The key section names the credential source, reveals a pasted key on demand,
  confirms a removal, reports every successful write, and hides the write controls when the environment
  variable or a read-only store owns the key. The status section renders `/jev status` as labelled rows with
  the hint below, keeps the raw text only as a fallback, and no longer reports a Host failure before a
  conversation exists. Visible focus rings, a focus trap and a restored focus replace the invisible
  `--dsw-focus-ring-color`, and the page behind the dialog no longer scrolls.

## 0.4.0

### Minor Changes

- c91aeaa: Add the optional Jev review: TypeSafe's classifier judges the rules no mechanical check can
  decide and delivers advisory notes that ride an existing result instead of an extra turn.
  
  - New `jev` configuration section, off by default. The key comes from `keyEnv` or the
    profile's credential store; without it no request is made.
  - Changed code is reviewed once per successful mutation with the complete body, the added
    lines and bounded related source read through `ctx.fs`. One global gate question
    suppresses the specific findings, the strongest notes are capped per turn, and the same
    rule on the same file is noted once per turn.
  - `exit_plan_mode`, `ask_user_question` and `todo_write` are reviewed too, with their notes
    appended to the tool result. A task note requires a newly completed item and an observed
    failed check.
  - Every failure is fail-open: timeout, network error, three consecutive transient failures,
    quota, a rejected key or a rate limit never touch the turn.
  - `calibrate` measures acceptance per rule and mutes a rule whose acceptance stays below
    20% after ten samples.
  - The Web client gets a Jev chip in the conversation composer dock: key state, a masked
    field that writes the key to the profile's credential store, and an on-demand status
    report. A `/jev` command prints the same report from any client and never includes the
    key value.

## 0.3.0

### Minor Changes

- 5ae6d64: Split the architecture review into `sideroom-codebase-design` (vocabulary) and
  `sideroom-improve-architecture` (finder), move the deepening and design-it-twice techniques into references,
  and rewrite every skill for a shorter pointer, one owner per rule, and no harness mechanics in the body.

### Patch Changes

- 5ae6d64: Keep the Matt Pocock attribution in `README.md` alone: drop `NOTICE` and the per-skill `LICENSE.txt` files,
  and rename the root `LICENSE` to `LICENSE.txt`.

## 0.2.0

### Minor Changes

- 5906588: Cover `apply_patch` and `str_replace_editor` in the guidelines gate and the rules, send the review at the
  end of the turn, confirm check commands exactly per directory, and add the `explicit-any` and
  `suppressed-type-errors` rules.

## 0.1.0

### Minor Changes

- Initial release: the guidelines gate over `write` and `edit`, the rule engine over added lines with a
  per-rule circuit breaker, the end-of-turn review request, project check detection, and the packaged
  sideroom skills plus the optional monorepo scan.
