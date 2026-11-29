import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  CALIBRATION_ACCEPTANCE_FLOOR,
  CALIBRATION_MIN_SAMPLES,
  createJevMetrics,
} from '@/jev/metrics.js';
import type { JevNote } from '@/jev/model.js';

function note(path: string, ruleId: string): JevNote {
  return { path, ruleId, probability: 0.9, model: undefined };
}

test('a delivered note counts as emitted', () => {
  const metrics = createJevMetrics();
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 1 });
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 2 });
  assert.deepEqual(metrics.snapshot().rules['fail-fast'], {
    emitted: 2,
    accepted: 0,
    rate: 0,
  });
});

test('a mutation in a later turn accepts the note', () => {
  const metrics = createJevMetrics();
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 1 });
  metrics.mutation({ path: 'src/app.ts', turn: 2 });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 1);
});

test('a mutation in the same turn after delivery accepts the note', () => {
  const metrics = createJevMetrics();
  metrics.mutation({ path: 'src/app.ts', turn: 1 });
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 1 });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 0);
  metrics.mutation({ path: 'src/app.ts', turn: 1 });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 1);
});

test('a mutation of another file accepts nothing', () => {
  const metrics = createJevMetrics();
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 1 });
  metrics.mutation({ path: 'src/other.ts', turn: 2 });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 0);
});

test('settling keeps the previous turn and drops the older notes', () => {
  const metrics = createJevMetrics();
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 1 });
  metrics.settle(2);
  metrics.mutation({ path: 'src/app.ts', turn: 2 });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 1);
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 1 });
  metrics.settle(3);
  metrics.mutation({ path: 'src/app.ts', turn: 3 });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 1);
});

test('a rule below the floor is muted after enough samples', () => {
  const metrics = createJevMetrics();
  for (let turn = 0; turn < CALIBRATION_MIN_SAMPLES; turn += 1) {
    metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn });
  }
  assert.deepEqual([...metrics.muted()], ['fail-fast']);
});

test('a rule at the floor is kept', () => {
  const metrics = createJevMetrics();
  const accepted = Math.round(
    CALIBRATION_MIN_SAMPLES * CALIBRATION_ACCEPTANCE_FLOOR,
  );
  for (let index = 0; index < CALIBRATION_MIN_SAMPLES; index += 1) {
    metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: index });
    if (index < accepted) {
      metrics.mutation({ path: 'src/app.ts', turn: index + 1 });
    }
  }
  assert.deepEqual([...metrics.muted()], []);
});

test('fewer samples than the minimum are never muted', () => {
  const metrics = createJevMetrics();
  for (let turn = 0; turn < CALIBRATION_MIN_SAMPLES - 1; turn += 1) {
    metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn });
  }
  assert.deepEqual([...metrics.muted()], []);
});

test('the floor and the minimum are configurable', () => {
  const metrics = createJevMetrics();
  metrics.delivered({ notes: [note('src/app.ts', 'fail-fast')], turn: 1 });
  assert.deepEqual([...metrics.muted(1, 0.5)], ['fail-fast']);
  assert.deepEqual([...metrics.muted(2, 0.5)], []);
});

test('settling one agent does not expire another agent pending notes', () => {
  const metrics = createJevMetrics();
  metrics.delivered({
    notes: [note('src/app.ts', 'fail-fast')],
    turn: 1,
    agentId: 'agent-a',
  });
  metrics.settle(10, 'agent-b');
  metrics.mutation({
    path: 'src/app.ts',
    turn: 2,
    agentId: 'agent-a',
  });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 1);
});

test('forgetAgent drops pending notes for the disposed agent', () => {
  const metrics = createJevMetrics();
  metrics.delivered({
    notes: [note('src/app.ts', 'fail-fast')],
    turn: 1,
    agentId: 'agent-a',
  });
  metrics.forgetAgent('agent-a');
  metrics.mutation({
    path: 'src/app.ts',
    turn: 2,
    agentId: 'agent-a',
  });
  assert.equal(metrics.snapshot().rules['fail-fast']?.accepted, 0);
});
