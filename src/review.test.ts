import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  collectReviewSignals,
  notesMessage,
  reviewMessage,
  reviewText,
  shouldFireCodeReview,
} from '@/review.js';

const DEFAULT_SIGNAL_SETTINGS = {
  nonTrivialSourceLines: 15,
  unreviewedDiffLines: 80,
  unreviewedDiffFiles: 3,
};

test('reviewText formats base prompt, files, open notes, degraded rules, signal hints, and Jev notes', () => {
  const base = reviewText();
  assert.match(base, /Sideroom review — before calling this done:/);
  assert.match(base, /Decomposition by intent/);
  assert.equal(reviewText({ jevNotes: '' }), base);

  const full = reviewText({
    files: ['src/b.ts', 'src/a.ts', 'src/a.ts'],
    degradedRules: ['explicit-any'],
    openNotes: [
      { target: 'src/b.ts', rules: ['debug-artifacts', 'debug-artifacts'] },
      { target: 'src/a.ts', rules: ['commented-code'] },
    ],
    signals: {
      hasActionableRuleIssues: true,
      hasJevNotes: true,
      missingTestsForNonTrivialSource: true,
      largeDiffWithoutJev: true,
    },
    jevNotes: 'Sideroom Jev review',
  });
  assert.match(full, /Changed files this turn: `src\/a\.ts`, `src\/b\.ts`\./);
  assert.match(
    full,
    /Unresolved mechanical notes this turn \(verify or fix\):\n- `src\/a\.ts`: Comments\n- `src\/b\.ts`: Debug artifacts/,
  );
  assert.match(
    full,
    /Rules degraded by circuit breaker this turn \(re-check manually\): Explicit any\./,
  );
  assert.match(full, /non-trivial amount of source code and changed no test file/);
  assert.match(full, /several source files or many lines without a semantic review/);
  assert.ok(full.endsWith('\n\nSideroom Jev review'));
});

test('collectReviewSignals evaluates actionable rules, Jev notes, missing tests, and wide unreviewed diffs', () => {
  const clean = collectReviewSignals({
    sourceFiles: ['src/a.ts'],
    mutatedTest: false,
    addedSourceLines: 5,
    hasTests: true,
    openNotes: [],
    degradedRules: [],
    hasJevNotes: false,
    semanticReviewed: false,
    settings: DEFAULT_SIGNAL_SETTINGS,
  });
  assert.deepEqual(clean, {
    hasActionableRuleIssues: false,
    hasJevNotes: false,
    missingTestsForNonTrivialSource: false,
    largeDiffWithoutJev: false,
  });
  assert.equal(shouldFireCodeReview(clean, { skipWhenVerified: true }), false);
  assert.equal(shouldFireCodeReview(clean, { skipWhenVerified: false }), true);

  const missingTests = collectReviewSignals({
    sourceFiles: ['src/a.ts'],
    mutatedTest: false,
    addedSourceLines: 15,
    hasTests: true,
    openNotes: [],
    degradedRules: [],
    hasJevNotes: false,
    semanticReviewed: true,
    settings: DEFAULT_SIGNAL_SETTINGS,
  });
  assert.equal(missingTests.missingTestsForNonTrivialSource, true);
  assert.equal(missingTests.largeDiffWithoutJev, false);
  assert.equal(shouldFireCodeReview(missingTests, { skipWhenVerified: true }), true);

  const withoutTestSetup = collectReviewSignals({
    sourceFiles: ['src/a.ts'],
    mutatedTest: false,
    addedSourceLines: 20,
    hasTests: false,
    openNotes: [],
    degradedRules: [],
    hasJevNotes: false,
    semanticReviewed: true,
    settings: DEFAULT_SIGNAL_SETTINGS,
  });
  assert.equal(withoutTestSetup.missingTestsForNonTrivialSource, false);

  const wideUnreviewed = collectReviewSignals({
    sourceFiles: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
    mutatedTest: true,
    addedSourceLines: 10,
    hasTests: true,
    openNotes: [],
    degradedRules: [],
    hasJevNotes: false,
    semanticReviewed: false,
    settings: DEFAULT_SIGNAL_SETTINGS,
  });
  assert.equal(wideUnreviewed.largeDiffWithoutJev, true);
  assert.equal(shouldFireCodeReview(wideUnreviewed, { skipWhenVerified: true }), true);

  const wideReviewedByJev = collectReviewSignals({
    sourceFiles: ['src/a.ts', 'src/b.ts', 'src/c.ts'],
    mutatedTest: true,
    addedSourceLines: 100,
    hasTests: true,
    openNotes: [],
    degradedRules: [],
    hasJevNotes: false,
    semanticReviewed: true,
    settings: DEFAULT_SIGNAL_SETTINGS,
  });
  assert.equal(wideReviewedByJev.largeDiffWithoutJev, false);
  assert.equal(shouldFireCodeReview(wideReviewedByJev, { skipWhenVerified: true }), false);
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
