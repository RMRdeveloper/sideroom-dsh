---
'@rmrdeveloper/sideroom-dsh': minor
---

Make the quality gate quieter, evidence-driven, and easier to reason about:

- Add the `focused-tests` rule so a stray `.only`, `fit`, or `fdescribe` in a changed test file is reported before the suite silently stops covering everything else.
- Add a third rule tier, `rules.hints`: advisory notes that are shown once, never block a tool call, and never count towards the circuit breaker. `clear-names` moves from `notes` to `hints`, and `data` / `result` are no longer flagged as vague names.
- Fire the end-of-turn review only when there is evidence to review: unresolved rule notes, degraded rules, Jev notes, a non-trivial source change with no test change (`review.nonTrivialSourceLines`), or a wide unreviewed diff (`review.unreviewedDiffLines`, `review.unreviewedDiffFiles`). `review.skipWhenVerified` now defaults to `true`.
- Rewrite the review prompt around re-reading the diff, keeping every requested requirement, and reusing the checks that already passed instead of re-running all of them.
- Carry the plain, direct voice in the system prompt through the new `prompt.persona` setting; the packaged `sideroom-persona` skill is removed in its favour.
- Keep loaded guidelines for the whole session (`guidelines.ttlTurns` defaults to `0`) and gate only source files: Markdown, JSON, YAML, and text need no guide.
- Remove the `checks` config section, its shell-outcome tracking, and `src/checks/`: the review prompt no longer pins a check command, so a stale detection cannot send the agent to the wrong runner.
- Make Jev reviews share-aware: a review waits behind the reviews of the files it depends on, a changed dependency invalidates the queued job and clears its notes, and `jev.concurrency` (1–4, default 2) bounds the parallelism. Questionnaire wording is opt-in through `jev.reviewQuestions`, and the todo review now receives the changed files as evidence instead of a check snapshot.
- Internal sweep: one bounded numeric reader replaces four copies in `src/config.ts`, absent-tolerant file reads live in `src/fs-read.ts`, path classification in `src/source-path.ts`, project test-runner detection in `src/test-setup.ts`, and tsconfig alias / import parsing in `src/jev/aliases.ts` and `src/jev/imports.ts`.
