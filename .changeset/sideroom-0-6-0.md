---
'@rmrdeveloper/sideroom-dsh': minor
---

Expand the packaged skills, harden the turn/review/rules runtime, and improve Jev reliability and privacy:

- Add three packaged skills (`sideroom-debug`, `sideroom-review`, `sideroom-test-design`), compact the seven language guides, add skill filtering via `skills.include` and `skills.exclude`, honor monorepo frontmatter invocation flags and abort signals, and validate packaged skills with `npm run check:skills`.
- Add bounded review re-arming (`review.maxPasses`, `review.skipWhenVerified`, `review.subagents`), guidelines TTL and project-local guideline extensions (`.dsh/sideroom/guidelines.md` and `.dsh/sideroom/languages/<guide>.md`), multi-cwd tracking, and improved foreground check detection with equivalents and failure tracking.
- Upgrade mechanical rule inspection with positional diffing for added lines, unified code masking, per-agent pending notes, and `additionalContexts` support for `value`-bearing tool results.
- Introduce a shared Jev contract across host and web client, harden Jev privacy/budgets/auth recovery and turn coalescing, and refine the Jev web UI dialog.
