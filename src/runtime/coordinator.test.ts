import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ToolExecution, ToolExecutionResult } from '@deepseek-ai/dsh-tools';
import { createCheckTracker } from '@/checks/tracker.js';
import { DEFAULTS } from '@/config.js';
import { createJev } from '@/jev/index.js';
import { createMutationInspector } from '@/mutations/inspector.js';
import { createPendingNotes } from '@/mutations/pending-notes.js';
import { createTurnCoordinator } from '@/runtime/coordinator.js';
import { createRunStore } from '@/state/store.js';

function createFixture({
  reviewEnabled = true,
  jevEnabled = false,
}: {
  reviewEnabled?: boolean;
  jevEnabled?: boolean;
} = {}): {
  coordinator: ReturnType<typeof createTurnCoordinator>;
  store: ReturnType<typeof createRunStore>;
  warnings: string[];
  completeCalls: Array<{ agentId: string; callId: string; succeeded: boolean }>;
} {
  const settings = {
    ...DEFAULTS,
    review: { enabled: reviewEnabled },
    jev: { ...DEFAULTS.jev, enabled: jevEnabled },
  };
  const store = createRunStore();
  const checks = createCheckTracker();
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
  const warnings: string[] = [];
  const completeCalls: Array<{
    agentId: string;
    callId: string;
    succeeded: boolean;
  }> = [];
  const baseJev = createJev({
    settings: settings.jev,
    resolveKey: () => Promise.resolve(undefined),
    readText: () => Promise.resolve(undefined),
    related: () => Promise.resolve({ files: [], partial: false }),
    transport: () => Promise.resolve({ status: 200, text: '{}' }),
  });
  const jev = {
    ...baseJev,
    complete: (input: {
      agentId: string;
      callId: string;
      cwd: string;
      succeeded: boolean;
    }): Promise<void> => {
      completeCalls.push({
        agentId: input.agentId,
        callId: input.callId,
        succeeded: input.succeeded,
      });
      return baseJev.complete(input);
    },
  };
  const coordinator = createTurnCoordinator({
    settings,
    store,
    checks,
    notes,
    inspector,
    jev,
    inspectMutation: (exec) =>
      exec.name === 'write' && exec.agent !== undefined
        ? Promise.resolve({
            toolName: 'write',
            callId: String(exec.callId),
            agentId: String(exec.agent.id),
            changes: [
              {
                path: 'src/app.ts',
                added: [
                  String((exec.arguments as { content?: string }).content ?? ''),
                ],
              },
            ],
          })
        : Promise.resolve(null),
    workingDirectoryOf: () => '/repo',
    warn: (message) => {
      warnings.push(message);
    },
  });
  return { coordinator, store, warnings, completeCalls };
}

function writeExec(agentId: string, callId: string, content: string): ToolExecution {
  return {
    name: 'write',
    callId,
    arguments: { file_path: 'src/app.ts', content },
    agent: { id: agentId },
  } as unknown as ToolExecution;
}

const OK_RESULT = { isError: false, content: [] } as unknown as Readonly<ToolExecutionResult>;

test('a step start for one agent preserves another agent pending notes', async () => {
  const { coordinator, store } = createFixture();
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const execA = writeExec('agent-a', 'call-a', 'const data = 1;');
  await coordinator.beforeTool({
    exec: execA,
    next: () => ({ kind: 'allow' }),
  });

  coordinator.beginStep({ agentId: 'agent-b', turn: 1 });

  const augmented = await coordinator.afterTool({
    exec: execA,
    result: OK_RESULT,
    decision: { kind: 'accept' },
  });
  assert.equal(augmented.kind, 'accept');
  assert.ok('content' in augmented && augmented.content !== undefined);
  assert.match(
    (augmented.content[0] as { text: string }).text,
    /rule 6 Clear names/,
  );
});

test('a value-bearing decision still arms review and completes Jev tracking', async () => {
  const { coordinator, store, completeCalls } = createFixture();
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const exec = writeExec('agent-a', 'call-v', 'export const count = 1;');
  await coordinator.beforeTool({
    exec,
    next: () => ({ kind: 'allow' }),
  });

  const decision = { kind: 'accept' as const, value: { ok: true } };
  const returned = await coordinator.afterTool({
    exec,
    result: OK_RESULT,
    decision,
  });
  assert.equal(returned, decision);
  assert.deepEqual(store.pendingReview('agent-a'), { cwd: '/repo' });
  assert.deepEqual(completeCalls, [
    { agentId: 'agent-a', callId: 'call-v', succeeded: true },
  ]);
});

test('a blocked post-execute decision clears pending Jev mutation tracking', async () => {
  const { coordinator, store, completeCalls } = createFixture();
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const exec = writeExec('agent-a', 'call-b', 'export const count = 1;');
  const blocked = { kind: 'block' as const, feedback: [] };
  const returned = await coordinator.afterTool({
    exec,
    result: OK_RESULT,
    decision: blocked,
  });
  assert.equal(returned, blocked);
  assert.equal(store.pendingReview('agent-a'), null);
  assert.deepEqual(completeCalls, [
    { agentId: 'agent-a', callId: 'call-b', succeeded: false },
  ]);
});

test('disposeAgent clears pending notes and review state for that agent only', () => {
  const { coordinator, store } = createFixture();
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  coordinator.beginStep({ agentId: 'agent-b', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');
  store.armReview('agent-a', '/repo');
  store.armReview('agent-b', '/repo');

  coordinator.disposeAgent('agent-a');
  assert.equal(store.pendingReview('agent-a'), null);
  assert.deepEqual(store.pendingReview('agent-b'), { cwd: '/repo' });
});

test('beginStep without an agent clears all pending notes', async () => {
  const { coordinator, store } = createFixture();
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const execA = writeExec('agent-a', 'call-clear', 'const data = 1;');
  await coordinator.beforeTool({
    exec: execA,
    next: () => ({ kind: 'allow' }),
  });

  coordinator.beginStep({ agentId: undefined, turn: 2 });

  const decision = { kind: 'accept' as const };
  const result = await coordinator.afterTool({
    exec: execA,
    result: OK_RESULT,
    decision,
  });
  assert.equal(result, decision);
});

test('beforeTool cancels when aborted mid-inspection and reports inspection errors', async () => {
  const settings = { ...DEFAULTS, jev: { ...DEFAULTS.jev, enabled: false } };
  const store = createRunStore();
  const checks = createCheckTracker();
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
  const warnings: string[] = [];
  const jev = createJev({
    settings: settings.jev,
    resolveKey: () => Promise.resolve(undefined),
    readText: () => Promise.resolve(undefined),
    related: () => Promise.resolve({ files: [], partial: false }),
    transport: () => Promise.resolve({ status: 200, text: '{}' }),
  });
  let mode: 'abort' | 'throw' = 'abort';
  const controller = new AbortController();
  const coordinator = createTurnCoordinator({
    settings,
    store,
    checks,
    notes,
    inspector,
    jev,
    inspectMutation: () => {
      if (mode === 'abort') {
        controller.abort();
        return Promise.resolve(null);
      }
      controller.abort();
      return Promise.reject(new Error('inspect boom'));
    },
    workingDirectoryOf: () => '/repo',
    warn: (message) => {
      warnings.push(message);
    },
  });

  let nextCalled = false;
  const aborted = await coordinator.beforeTool({
    exec: {
      name: 'write',
      callId: 'c1',
      arguments: {},
      agent: { id: 'a1' },
      signal: controller.signal,
    } as unknown as ToolExecution,
    next: () => {
      nextCalled = true;
      return { kind: 'allow' };
    },
  });
  assert.deepEqual(aborted, { kind: 'cancel' });
  assert.equal(nextCalled, false);

  mode = 'throw';
  const controller2 = new AbortController();
  const coordinator2 = createTurnCoordinator({
    settings,
    store,
    checks,
    notes,
    inspector,
    jev,
    inspectMutation: () => {
      controller2.abort();
      return Promise.reject(new Error('inspect boom'));
    },
    workingDirectoryOf: () => '/repo',
    warn: (message) => {
      warnings.push(message);
    },
  });
  const cancelledAfterThrow = await coordinator2.beforeTool({
    exec: {
      name: 'write',
      callId: 'c2',
      arguments: {},
      agent: { id: 'a1' },
      signal: controller2.signal,
    } as unknown as ToolExecution,
    next: () => ({ kind: 'allow' }),
  });
  assert.deepEqual(cancelledAfterThrow, { kind: 'cancel' });
  assert.ok(warnings.some((entry) => entry.includes('inspect boom')));
});

test('afterTool reports jev.complete errors without losing the decision and handles failed mutations', async () => {
  const settings = { ...DEFAULTS, jev: { ...DEFAULTS.jev, enabled: false } };
  const store = createRunStore();
  const checks = createCheckTracker();
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
  const warnings: string[] = [];
  const baseJev = createJev({
    settings: settings.jev,
    resolveKey: () => Promise.resolve(undefined),
    readText: () => Promise.resolve(undefined),
    related: () => Promise.resolve({ files: [], partial: false }),
    transport: () => Promise.resolve({ status: 200, text: '{}' }),
  });
  const coordinator = createTurnCoordinator({
    settings,
    store,
    checks,
    notes,
    inspector,
    jev: {
      ...baseJev,
      complete: () => Promise.reject(new Error('complete boom')),
    },
    inspectMutation: () => Promise.resolve(null),
    workingDirectoryOf: () => '/repo',
    warn: (message) => {
      warnings.push(message);
    },
  });

  const decision = { kind: 'accept' as const };
  const returned = await coordinator.afterTool({
    exec: writeExec('a1', 'c1', 'const x = 1;'),
    result: { isError: true, content: [] } as unknown as Readonly<ToolExecutionResult>,
    decision,
  });
  assert.equal(returned, decision);
  assert.equal(store.pendingReview('a1'), null);
  assert.ok(warnings.some((entry) => entry.includes('complete boom')));
});

test('beforeTurnStop respects abort after refresh and reports refresh/drain failures', async () => {
  const settings = { ...DEFAULTS, jev: { ...DEFAULTS.jev, enabled: false } };
  const store = createRunStore();
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
  const warnings: string[] = [];
  const steered: string[] = [];
  const controller = new AbortController();

  const baseChecks = createCheckTracker();
  let refreshMode: 'abort' | 'throw' = 'abort';
  const checks = {
    ...baseChecks,
    refresh: (): Promise<void> => {
      if (refreshMode === 'abort') {
        controller.abort();
        return Promise.resolve();
      }
      return Promise.reject(new Error('refresh boom'));
    },
  };
  const baseJev = createJev({
    settings: settings.jev,
    resolveKey: () => Promise.resolve(undefined),
    readText: () => Promise.resolve(undefined),
    related: () => Promise.resolve({ files: [], partial: false }),
    transport: () => Promise.resolve({ status: 200, text: '{}' }),
  });
  const jev = {
    ...baseJev,
    drain: (): Promise<void> => Promise.reject(new Error('drain boom')),
  };
  const coordinator = createTurnCoordinator({
    settings,
    store,
    checks,
    notes,
    inspector,
    jev,
    inspectMutation: () => Promise.resolve(null),
    workingDirectoryOf: () => '/repo',
    warn: (message) => {
      warnings.push(message);
    },
  });

  store.armReview('a1', '/repo');
  await coordinator.beforeTurnStop({
    agent: {
      id: 'a1',
      steer: (message) => {
        steered.push(JSON.stringify(message));
      },
    },
    signal: controller.signal,
  });
  assert.equal(steered.length, 0);
  assert.deepEqual(store.pendingReview('a1'), { cwd: '/repo' });

  refreshMode = 'throw';
  await coordinator.beforeTurnStop({
    agent: {
      id: 'a1',
      steer: (message) => {
        steered.push(JSON.stringify(message));
      },
    },
    signal: new AbortController().signal,
  });
  assert.equal(steered.length, 1);
  assert.ok(warnings.some((entry) => entry.includes('refresh boom')));
  assert.ok(warnings.some((entry) => entry.includes('drain boom')));
  const report = await coordinator.reportJev();
  assert.equal(report.enabled, false);
  coordinator.dispose();
});

test('workflow notes handle invalid arguments and abort signal cleanly', async () => {
  const { coordinator, warnings } = createFixture({ jevEnabled: true });
  const decision = { kind: 'accept' as const };
  const aborted = new AbortController();
  aborted.abort();

  const abortedResult = await coordinator.afterTool({
    exec: {
      name: 'exit_plan_mode',
      callId: 'p1',
      arguments: { plan: 'Step 1' },
      agent: { id: 'a1' },
      signal: aborted.signal,
    } as unknown as ToolExecution,
    result: OK_RESULT,
    decision,
  });
  assert.equal(abortedResult, decision);

  const badAsk = await coordinator.afterTool({
    exec: {
      name: 'ask_user_question',
      callId: 'q1',
      arguments: {},
      agent: { id: 'a1' },
    } as unknown as ToolExecution,
    result: OK_RESULT,
    decision,
  });
  assert.equal(badAsk, decision);

  const badTodo = await coordinator.afterTool({
    exec: {
      name: 'todo_write',
      callId: 't1',
      arguments: {},
      agent: { id: 'a1' },
    } as unknown as ToolExecution,
    result: OK_RESULT,
    decision,
  });
  assert.equal(badTodo, decision);

  const unfailedTodo = await coordinator.afterTool({
    exec: {
      name: 'todo_write',
      callId: 't2',
      arguments: {
        todos: [{ id: '1', content: 'ship', status: 'completed' }],
      },
      agent: { id: 'a1' },
    } as unknown as ToolExecution,
    result: OK_RESULT,
    decision,
  });
  assert.equal(unfailedTodo, decision);
  assert.deepEqual(warnings, []);
});
