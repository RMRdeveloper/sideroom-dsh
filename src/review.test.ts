import assert from 'node:assert/strict';
import { test } from 'node:test';
import { notesMessage, reviewMessage, reviewText } from '@/review.js';

const BASE = `Sideroom review — before calling this done:

1. Re-read every file you changed in this run against the guidelines you loaded. Structural rules
   3, 4, 7, 8, 9, 10 and 20 and architectural rules 11-18 need judgment, not a linter.
2. Run the project formatter, linter, type checks, and tests that apply to the files you touched.
3. Report the exact commands and their outcome. If a check fails, fix it before you finish.`;

test('the review names the detected command when it is known', () => {
  assert.equal(
    reviewText({ command: 'pnpm check', green: false }),
    `${BASE}

Detected check command: \`pnpm check\`.`,
  );
});

test('the review reuses a green result instead of asking again', () => {
  assert.equal(
    reviewText({ command: 'pnpm check', green: true }),
    `${BASE}

Checks already green this run: \`pnpm check\`. Reuse that result instead of running it again; rerun only what this edit could have affected.`,
  );
});

test('the review omits the command when detection found none', () => {
  assert.equal(reviewText({ command: null, green: false }), BASE);
  assert.equal(reviewText({ command: null, green: true }), BASE);
});

test('the review message is a steering user message with its own source', () => {
  const message = reviewMessage('Sideroom review');
  assert.equal(message.role, 'user');
  assert.deepEqual(message.content, [
    { type: 'text', text: 'Sideroom review' },
  ]);
  assert.equal((message.source as { kind: string }).kind, 'sideroom-review');
  assert.notEqual(message.id, '');
  assert.equal(Object.isFrozen(message), true);
  assert.equal(Object.isFrozen(message.content), true);
});

test('the review carries the Jev notes after the check line', () => {
  assert.equal(
    reviewText({ command: 'pnpm check', green: false }, 'Sideroom Jev review'),
    `${BASE}

Detected check command: \`pnpm check\`.

Sideroom Jev review`,
  );
});

test('the review omits an empty Jev block', () => {
  assert.equal(reviewText({ command: null, green: false }, ''), BASE);
  assert.equal(reviewText({ command: null, green: false }), BASE);
});

test('the review lists changed files, degraded rules, and multi-directory checks', () => {
  const text = reviewText(
    { command: 'pnpm test', green: false },
    undefined,
    {
      files: ['src/b.ts', 'src/a.ts', 'src/a.ts'],
      degradedRules: ['explicit-any'],
      checks: [
        { cwd: '/packages/api', command: 'pnpm test', green: true },
        { cwd: '/packages/web', command: 'pnpm check', green: false },
        { cwd: '/packages/docs', command: null, green: false },
      ],
    },
  );
  assert.match(text, /Changed files this turn: `src\/a\.ts`, `src\/b\.ts`\./);
  assert.match(
    text,
    /Rules degraded by circuit breaker this turn \(re-check manually\): Explicit any\./,
  );
  assert.match(text, /Project checks by directory:/);
  assert.match(text, /- `\/packages\/api`: `pnpm test` \(green\)/);
  assert.match(text, /- `\/packages\/web`: `pnpm check` \(not yet green\)/);
  assert.doesNotMatch(text, /\/packages\/docs/);
});

test('the review reports failed checks and unresolved mechanical notes explicitly', () => {
  const singleFailed = reviewText(
    { command: 'pnpm check', green: false, status: 'failed' },
    undefined,
    {
      openNotes: [
        { target: 'src/b.ts', rules: ['debug-artifacts', 'debug-artifacts'] },
        { target: 'src/a.ts', rules: ['commented-code'] },
      ],
    },
  );
  assert.match(
    singleFailed,
    /Last check failed: `pnpm check`\. Fix the failure and rerun it before finishing\./,
  );
  assert.match(singleFailed, /Unresolved mechanical notes this turn/);
  assert.match(singleFailed, /- `src\/a\.ts`: Comments\n- `src\/b\.ts`: Debug artifacts/);

  const multiFailed = reviewText(
    { command: 'pnpm check', green: false, status: 'failed' },
    undefined,
    {
      checks: [
        { cwd: '/api', command: 'pnpm test', green: true, status: 'passed' },
        { cwd: '/web', command: 'pnpm check', green: false, status: 'failed' },
      ],
    },
  );
  assert.match(multiFailed, /- `\/web`: `pnpm check` \(failed\)/);
});

test('notesMessage creates a frozen notice UserMessage with bounded summary', () => {
  const short = notesMessage({ text: 'body', summary: '  short   note  ' });
  assert.equal(short.role, 'user');
  assert.deepEqual(short.content, [{ type: 'text', text: 'body' }]);
  assert.deepEqual(short.source, {
    kind: 'sideroom-notes',
    form: 'notice',
    summary: 'short note',
  });
  assert.equal(Object.isFrozen(short), true);

  const long = notesMessage({ text: 'body', summary: 'x'.repeat(150) });
  const summary = (long.source as { summary: string }).summary;
  assert.equal(summary.length, 120);
  assert.ok(summary.endsWith('…'));
});
