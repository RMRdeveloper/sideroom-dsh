import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createRunStore, type PendingReview } from '@/state/store.js';

function reviewFor(
  cwd: string,
  {
    cwds = [cwd],
    files = [],
    sourceFiles = files,
    mutatedTest = false,
    addedSourceLines = 0,
    degradedRules = [],
    openNotes = [],
  }: {
    cwds?: string[];
    files?: string[];
    sourceFiles?: string[];
    mutatedTest?: boolean;
    addedSourceLines?: number;
    degradedRules?: PendingReview['degradedRules'];
    openNotes?: PendingReview['openNotes'];
  } = {},
): PendingReview {
  return {
    cwd,
    cwds,
    files,
    sourceFiles,
    mutatedTest,
    addedSourceLines,
    degradedRules,
    openNotes,
  };
}

test('loaded guides persist across turns by default (session TTL) and armed review resets', () => {
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  store.markLoaded('agent-1', 'contract');
  store.armReview({ agentId: 'agent-1', cwd: '/project' });
  assert.equal(store.isLoaded('agent-1', 'contract'), true);
  assert.deepEqual(store.pendingReview('agent-1'), reviewFor('/project'));

  store.beginTurn('agent-1', 2);
  assert.equal(store.isLoaded('agent-1', 'contract'), true);
  assert.equal(store.pendingReview('agent-1'), null);
});

test('ttlTurns of 1 clears loaded guides on a new turn', () => {
  const store = createRunStore({ guidelinesTtlTurns: 1 });
  store.beginTurn('agent-1', 1);
  store.markLoaded('agent-1', 'contract');
  store.beginTurn('agent-1', 2);
  assert.equal(store.isLoaded('agent-1', 'contract'), false);
});

test('the same turn keeps its loaded guides and review', () => {
  const store = createRunStore({ guidelinesTtlTurns: 1 });
  store.beginTurn('agent-1', 1);
  store.markLoaded('agent-1', 'typescript');
  store.armReview({ agentId: 'agent-1', cwd: '/project' });
  store.beginTurn('agent-1', 1);
  assert.equal(store.isLoaded('agent-1', 'typescript'), true);
  assert.deepEqual(store.pendingReview('agent-1'), reviewFor('/project'));
});

test('a sent review is not offered again when reviewMaxPasses is 1', () => {
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  store.armReview({ agentId: 'agent-1', cwd: '/project' });
  store.markReviewSent('agent-1');
  assert.equal(store.pendingReview('agent-1'), null);

  store.armReview({ agentId: 'agent-1', cwd: '/project' });
  assert.equal(store.pendingReview('agent-1'), null);
});

test('clearPendingReview clears the pending review without spending a pass', () => {
  const store = createRunStore({ reviewMaxPasses: 1 });
  store.beginTurn('agent-1', 1);
  store.armReview({
    agentId: 'agent-1',
    cwd: '/project',
    files: ['src/a.ts'],
  });
  store.clearPendingReview('agent-1');
  assert.equal(store.pendingReview('agent-1'), null);

  store.armReview({
    agentId: 'agent-1',
    cwd: '/project',
    files: ['src/b.ts'],
  });
  assert.deepEqual(
    store.pendingReview('agent-1'),
    reviewFor('/project', { files: ['src/b.ts'] }),
  );
});

test('docs-only mutations do not arm a code review while test and source files are tracked separately', () => {
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  store.armReview({
    agentId: 'agent-1',
    cwd: '/project',
    mutations: [
      { path: 'README.md', addedLines: 30 },
      { path: 'config.json', addedLines: 5 },
    ],
  });
  assert.equal(store.pendingReview('agent-1'), null);

  store.armReview({
    agentId: 'agent-1',
    cwd: '/project',
    mutations: [
      { path: 'src/app.ts', addedLines: 12 },
      { path: 'src/app.test.ts', addedLines: 20 },
    ],
  });
  assert.deepEqual(
    store.pendingReview('agent-1'),
    reviewFor('/project', {
      files: ['src/app.ts', 'src/app.test.ts'],
      sourceFiles: ['src/app.ts'],
      mutatedTest: true,
      addedSourceLines: 12,
    }),
  );
});

test('a review can re-arm up to reviewMaxPasses within the same turn', () => {
  const store = createRunStore({ reviewMaxPasses: 2 });
  store.beginTurn('agent-1', 1);
  store.armReview({
    agentId: 'agent-1',
    cwd: '/api',
    files: ['src/a.ts'],
  });
  store.markReviewSent('agent-1');
  assert.equal(store.pendingReview('agent-1'), null);

  store.armReview({
    agentId: 'agent-1',
    cwd: '/web',
    files: ['src/b.ts'],
  });
  assert.deepEqual(
    store.pendingReview('agent-1'),
    reviewFor('/web', { files: ['src/b.ts'] }),
  );
  store.markReviewSent('agent-1');

  store.armReview({
    agentId: 'agent-1',
    cwd: '/web',
    files: ['src/c.ts'],
  });
  assert.equal(store.pendingReview('agent-1'), null);
});

test('loaded guides persist across consecutive turns within guidelinesTtlTurns', () => {
  const store = createRunStore({ guidelinesTtlTurns: 3 });
  store.beginTurn('agent-1', 1);
  store.markLoaded('agent-1', 'contract');
  store.markLoaded('agent-1', 'typescript');

  store.beginTurn('agent-1', 2);
  assert.equal(store.isLoaded('agent-1', 'typescript'), true);

  store.beginTurn('agent-1', 3);
  assert.equal(store.isLoaded('agent-1', 'typescript'), true);

  store.beginTurn('agent-1', 4);
  assert.equal(store.isLoaded('agent-1', 'typescript'), false);
});

test('turn regression clears guides when ttlTurns is positive', () => {
  const store = createRunStore({ guidelinesTtlTurns: 5 });
  store.beginTurn('agent-1', 3);
  store.markLoaded('agent-1', 'typescript');
  store.beginTurn('agent-1', 1);
  assert.equal(store.isLoaded('agent-1', 'typescript'), false);
});

test('armReview accumulates multiple cwds, files and degraded rules in one turn', () => {
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  store.armReview({
    agentId: 'agent-1',
    cwd: '/packages/api',
    files: ['src/a.ts', ''],
  });
  store.armReview({
    agentId: 'agent-1',
    cwd: '/packages/web',
    files: ['src/b.ts', 'src/a.ts'],
  });
  store.markDegraded('agent-1', 'explicit-any');
  assert.deepEqual(
    store.pendingReview('agent-1'),
    reviewFor('/packages/web', {
      cwds: ['/packages/api', '/packages/web'],
      files: ['src/a.ts', 'src/b.ts'],
      degradedRules: ['explicit-any'],
    }),
  );
});

test('a review armed in one turn does not leak into the next', () => {
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  store.armReview({ agentId: 'agent-1', cwd: '/project' });
  store.beginTurn('agent-1', 2);
  assert.equal(store.pendingReview('agent-1'), null);
});

test('an unknown agent has nothing loaded or armed', () => {
  const store = createRunStore();
  assert.equal(store.isLoaded('missing', 'contract'), false);
  assert.equal(store.pendingReview('missing'), null);
});

test('different agents keep separate state', () => {
  const store = createRunStore();
  store.beginTurn('first', 1);
  store.beginTurn('second', 1);
  store.markLoaded('first', 'contract');
  store.armReview({ agentId: 'first', cwd: '/first' });
  assert.equal(store.isLoaded('second', 'contract'), false);
  assert.equal(store.pendingReview('second'), null);
  assert.deepEqual(store.pendingReview('first'), reviewFor('/first'));
});

test('breakers are per agent and per rule and reset with the turn', () => {
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  const counter = store.breaker('agent-1', 'braced-conditionals');
  assert.deepEqual(counter, { blocks: 0, clean: 0 });
  counter.blocks = 2;
  assert.equal(
    store.breaker('agent-1', 'braced-conditionals').blocks,
    2,
  );
  assert.deepEqual(store.breaker('agent-1', 'clear-names'), {
    blocks: 0,
    clean: 0,
  });
  assert.deepEqual(store.breaker('agent-2', 'braced-conditionals'), {
    blocks: 0,
    clean: 0,
  });

  store.beginTurn('agent-1', 2);
  assert.deepEqual(store.breaker('agent-1', 'braced-conditionals'), {
    blocks: 0,
    clean: 0,
  });
});

test('marking a review sent clears the stored cwd', () => {
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  store.armReview({ agentId: 'agent-1', cwd: '/project' });
  store.markReviewSent('agent-1');
  assert.equal(store.pendingReview('agent-1'), null);
  store.beginTurn('agent-1', 2);
  store.armReview({ agentId: 'agent-1', cwd: '/other' });
  assert.deepEqual(store.pendingReview('agent-1'), reviewFor('/other'));
});

test('state is fresh before the first turn begins when ttlTurns is positive', () => {
  const store = createRunStore({ guidelinesTtlTurns: 1 });
  store.markLoaded('agent-1', 'contract');
  assert.equal(store.isLoaded('agent-1', 'contract'), true);
  store.beginTurn('agent-1', 1);
  assert.equal(store.isLoaded('agent-1', 'contract'), false);
});

test('an armed review is offered before a turn begins', () => {
  const store = createRunStore();
  store.armReview({ agentId: 'agent-1', cwd: '/project' });
  assert.deepEqual(store.pendingReview('agent-1'), reviewFor('/project'));
});

test('invalidateGuidelines clears loaded guides only for the named agent', () => {
  const store = createRunStore({ guidelinesTtlTurns: 5 });
  store.beginTurn('agent-1', 1);
  store.beginTurn('agent-2', 1);
  store.markLoaded('agent-1', 'contract');
  store.markLoaded('agent-1', 'typescript');
  store.markLoaded('agent-2', 'contract');

  store.invalidateGuidelines('agent-1');
  store.invalidateGuidelines('missing');
  assert.equal(store.isLoaded('agent-1', 'contract'), false);
  assert.equal(store.isLoaded('agent-1', 'typescript'), false);
  assert.equal(store.isLoaded('agent-2', 'contract'), true);
});

test('openNotes track unresolved file notes and clear per file or after review', () => {
  const store = createRunStore({ reviewMaxPasses: 2 });
  store.beginTurn('agent-1', 1);
  store.armReview({
    agentId: 'agent-1',
    cwd: '/repo',
    files: ['src/a.ts', 'src/b.ts'],
  });
  store.recordOpenNotes({
    agentId: 'agent-1',
    target: 'src/a.ts',
    rules: ['debug-artifacts'],
  });
  store.recordOpenNotes({
    agentId: 'agent-1',
    target: 'src/b.ts',
    rules: ['commented-code'],
  });
  store.recordOpenNotes({
    agentId: 'agent-1',
    target: '',
    rules: ['debug-artifacts'],
  });
  store.recordOpenNotes({
    agentId: 'agent-1',
    target: 'src/a.ts',
    rules: [],
  });
  store.clearOpenNotes('agent-1', 'src/b.ts');

  assert.deepEqual(
    store.pendingReview('agent-1'),
    reviewFor('/repo', {
      files: ['src/a.ts', 'src/b.ts'],
      openNotes: [{ target: 'src/a.ts', rules: ['debug-artifacts'] }],
    }),
  );

  assert.equal(store.pendingReview('agent-1', 0), null);
  store.markReviewSent('agent-1');
  store.armReview({
    agentId: 'agent-1',
    cwd: '/repo',
    files: ['src/a.ts'],
  });
  assert.equal(store.pendingReview('agent-1', 1), null);
  assert.deepEqual(
    store.pendingReview('agent-1', 2),
    reviewFor('/repo', { files: ['src/a.ts'], openNotes: [] }),
  );
});
