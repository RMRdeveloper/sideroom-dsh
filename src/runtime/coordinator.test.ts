import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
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
  skipWhenVerified = false,
  reviewMaxPasses = DEFAULTS.review.maxPasses,
  reviewSubagents = DEFAULTS.review.subagents,
  guidelinesTtlTurns = DEFAULTS.guidelines.ttlTurns,
  degradeAfter = DEFAULTS.rules.degradeAfter,
}: {
  reviewEnabled?: boolean;
  jevEnabled?: boolean;
  skipWhenVerified?: boolean;
  reviewMaxPasses?: number;
  reviewSubagents?: typeof DEFAULTS.review.subagents;
  guidelinesTtlTurns?: number;
  degradeAfter?: number;
} = {}): {
  coordinator: ReturnType<typeof createTurnCoordinator>;
  store: ReturnType<typeof createRunStore>;
  checks: ReturnType<typeof createCheckTracker>;
  warnings: string[];
  completeCalls: Array<{ agentId: string; callId: string; succeeded: boolean }>;
} {
  const settings = {
    ...DEFAULTS,
    guidelines: { ...DEFAULTS.guidelines, ttlTurns: guidelinesTtlTurns },
    rules: { ...DEFAULTS.rules, degradeAfter },
    review: {
      enabled: reviewEnabled,
      maxPasses: reviewMaxPasses,
      skipWhenVerified,
      subagents: reviewSubagents,
    },
    jev: { ...DEFAULTS.jev, enabled: jevEnabled },
  };
  const store = createRunStore({
    guidelinesTtlTurns: settings.guidelines.ttlTurns,
    reviewMaxPasses: settings.review.maxPasses,
  });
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
                path: String((exec.arguments as { file_path?: string }).file_path ?? 'src/app.ts'),
                added: [
                  String((exec.arguments as { content?: string }).content ?? ''),
                ],
              },
            ],
          })
        : Promise.resolve(null),
    workingDirectoryOf: (exec) =>
      String((exec.arguments as { cwd?: string }).cwd ?? '/repo'),
    warn: (message) => {
      warnings.push(message);
    },
  });
  return { coordinator, store, checks, warnings, completeCalls };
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
  assert.deepEqual(store.pendingReview('agent-a'), {
    cwd: '/repo',
    cwds: ['/repo'],
    files: ['src/app.ts'],
    degradedRules: [],
    openNotes: [],
  });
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
  store.armReview({ agentId: 'agent-a', cwd: '/repo' });
  store.armReview({ agentId: 'agent-b', cwd: '/repo' });

  coordinator.disposeAgent('agent-a');
  assert.equal(store.pendingReview('agent-a'), null);
  assert.deepEqual(store.pendingReview('agent-b'), {
    cwd: '/repo',
    cwds: ['/repo'],
    files: [],
    degradedRules: [],
    openNotes: [],
  });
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
  const nextDecision = await coordinator.afterTool({
    exec: execA,
    result: OK_RESULT,
    decision,
  });
  assert.equal(nextDecision, decision);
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

  store.armReview({ agentId: 'a1', cwd: '/repo' });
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
  assert.deepEqual(store.pendingReview('a1'), {
    cwd: '/repo',
    cwds: ['/repo'],
    files: [],
    degradedRules: [],
    openNotes: [],
  });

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

test('same-turn pre-step preserves in-flight pending notes', async () => {
  const { coordinator, store } = createFixture();
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const execA = writeExec('agent-a', 'call-same-turn', 'const data = 1;');
  await coordinator.beforeTool({
    exec: execA,
    next: () => ({ kind: 'allow' }),
  });

  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });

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

test('review lists changed files, degraded rules, and re-arms once on a follow-up edit', async () => {
  const { coordinator, store } = createFixture({
    degradeAfter: 0,
    reviewMaxPasses: 2,
  });
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const exec1 = writeExec('agent-a', 'c1', 'const value: any = 1;');
  await coordinator.beforeTool({ exec: exec1, next: () => ({ kind: 'allow' }) });
  await coordinator.afterTool({
    exec: exec1,
    result: OK_RESULT,
    decision: { kind: 'accept' },
  });

  const messages: string[] = [];
  const agent = {
    id: 'agent-a',
    steer: (message: UserMessage): void => {
      const first = message.content[0];
      messages.push(first !== undefined && 'text' in first ? first.text : '');
    },
  };
  await coordinator.beforeTurnStop({
    agent,
    signal: new AbortController().signal,
  });
  assert.equal(messages.length, 1);
  assert.match(messages[0], /Changed files this turn: `src\/app\.ts`\./);
  assert.match(messages[0], /Explicit any/);

  const exec2 = {
    name: 'write',
    callId: 'c2',
    arguments: { file_path: 'src/fix.ts', content: 'export const ok = 1;' },
    agent: { id: 'agent-a' },
  } as unknown as ToolExecution;
  await coordinator.beforeTool({ exec: exec2, next: () => ({ kind: 'allow' }) });
  await coordinator.afterTool({
    exec: exec2,
    result: OK_RESULT,
    decision: { kind: 'accept' },
  });
  await coordinator.beforeTurnStop({
    agent,
    signal: new AbortController().signal,
  });
  assert.equal(messages.length, 2);
  assert.match(messages[1], /Changed files this turn: `src\/fix\.ts`\./);

  const exec3 = {
    name: 'write',
    callId: 'c3',
    arguments: { file_path: 'src/third.ts', content: 'export const ok = 2;' },
    agent: { id: 'agent-a' },
  } as unknown as ToolExecution;
  await coordinator.beforeTool({ exec: exec3, next: () => ({ kind: 'allow' }) });
  await coordinator.afterTool({
    exec: exec3,
    result: OK_RESULT,
    decision: { kind: 'accept' },
  });
  await coordinator.beforeTurnStop({
    agent,
    signal: new AbortController().signal,
  });
  assert.equal(messages.length, 2);
});

test('skipWhenVerified skips steering only when every edited directory is green and clean', async () => {
  const settings = {
    ...DEFAULTS,
    review: { enabled: true, maxPasses: 2, skipWhenVerified: true, subagents: 'once' as const },
    jev: { ...DEFAULTS.jev, enabled: false },
  };
  const store = createRunStore({ reviewMaxPasses: 2 });
  const baseChecks = createCheckTracker();
  let green = true;
  const checks = {
    ...baseChecks,
    refresh: () => Promise.resolve(),
    statusOf: () => ({ command: 'npm run check', green }),
  };
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
  const jev = createJev({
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
    jev,
    inspectMutation: () => Promise.resolve(null),
    workingDirectoryOf: () => '/repo',
    warn: () => undefined,
  });
  const steered: string[] = [];
  const agent = {
    id: 'agent-a',
    steer: (message: UserMessage): void => {
      const first = message.content[0];
      steered.push(first !== undefined && 'text' in first ? first.text : '');
    },
  };

  store.beginTurn('agent-a', 1);
  store.armReview({
    agentId: 'agent-a',
    cwd: '/repo',
    files: ['src/app.ts'],
  });
  await coordinator.beforeTurnStop({
    agent,
    signal: new AbortController().signal,
  });
  assert.equal(steered.length, 0);

  green = false;
  store.armReview({
    agentId: 'agent-a',
    cwd: '/repo',
    files: ['src/app.ts'],
  });
  await coordinator.beforeTurnStop({
    agent,
    signal: new AbortController().signal,
  });
  assert.equal(steered.length, 1);
});

test('PTC subcalls and value-bearing decisions deliver mechanical notes via additionalContexts', async () => {
  const { coordinator, store } = createFixture();
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const valuedExec = writeExec('agent-a', 'call-val', 'const data = 1;');
  await coordinator.beforeTool({ exec: valuedExec, next: () => ({ kind: 'allow' }) });
  const valuedDecision = await coordinator.afterTool({
    exec: valuedExec,
    result: OK_RESULT,
    decision: { kind: 'accept', value: { saved: true } },
  });
  assert.equal(valuedDecision.kind, 'accept');
  assert.ok('value' in valuedDecision);
  assert.deepEqual(valuedDecision.value, { saved: true });
  assert.equal(valuedDecision.additionalContexts?.length, 1);
  assert.equal(
    (valuedDecision.additionalContexts?.[0]?.source as { kind: string }).kind,
    'sideroom-notes',
  );
  assert.match(
    (valuedDecision.additionalContexts?.[0]?.content[0] as { text: string }).text,
    /rule 6 Clear names/,
  );

  const ptcExec = {
    ...writeExec('agent-a', 'call-ptc', 'const data = 2;'),
    parent: Symbol('ptc-parent'),
  } as unknown as ToolExecution;
  await coordinator.beforeTool({ exec: ptcExec, next: () => ({ kind: 'allow' }) });
  const ptcDecision = await coordinator.afterTool({
    exec: ptcExec,
    result: OK_RESULT,
    decision: { kind: 'accept' },
  });
  assert.equal(ptcDecision.kind, 'accept');
  assert.equal(ptcDecision.additionalContexts?.length, 1);
  assert.match(
    (ptcDecision.additionalContexts?.[0]?.content[0] as { text: string }).text,
    /rule 6 Clear names/,
  );
});

test('subagent review policy respects off, once, and inherit modes', async () => {
  const off = createFixture({ reviewMaxPasses: 2, reviewSubagents: 'off' });
  off.coordinator.beginStep({ agentId: 'sub-1', turn: 1 });
  off.store.armReview({
    agentId: 'sub-1',
    cwd: '/repo',
    files: ['src/app.ts'],
  });
  const offMessages: string[] = [];
  await off.coordinator.beforeTurnStop({
    agent: {
      id: 'sub-1',
      session: { header: { origin: 'subagent' } },
      steer: (message) => {
        offMessages.push(JSON.stringify(message));
      },
    },
    signal: new AbortController().signal,
  });
  assert.equal(offMessages.length, 0);

  const once = createFixture({ reviewMaxPasses: 2, reviewSubagents: 'once' });
  once.coordinator.beginStep({ agentId: 'sub-2', turn: 1 });
  const onceMessages: string[] = [];
  const subAgent = {
    id: 'sub-2',
    session: { header: { origin: 'subagent' } },
    steer: (message: UserMessage) => {
      onceMessages.push(JSON.stringify(message));
    },
  };
  once.store.armReview({
    agentId: 'sub-2',
    cwd: '/repo',
    files: ['src/a.ts'],
  });
  await once.coordinator.beforeTurnStop({
    agent: subAgent,
    signal: new AbortController().signal,
  });
  once.store.armReview({
    agentId: 'sub-2',
    cwd: '/repo',
    files: ['src/b.ts'],
  });
  await once.coordinator.beforeTurnStop({
    agent: subAgent,
    signal: new AbortController().signal,
  });
  assert.equal(onceMessages.length, 1);
});

test('unresolved mechanical notes appear in review and prevent skipWhenVerified until fixed', async () => {
  const { coordinator, store } = createFixture({ skipWhenVerified: true });
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const dirty = writeExec('agent-a', 'dirty-1', 'console.log(count);');
  await coordinator.beforeTool({ exec: dirty, next: () => ({ kind: 'allow' }) });
  await coordinator.afterTool({
    exec: dirty,
    result: OK_RESULT,
    decision: { kind: 'accept' },
  });
  assert.deepEqual(store.pendingReview('agent-a')?.openNotes, [
    { target: 'src/app.ts', rules: ['debug-artifacts'] },
  ]);

  const steered: string[] = [];
  await coordinator.beforeTurnStop({
    agent: {
      id: 'agent-a',
      steer: (message) => {
        const first = message.content[0];
        steered.push(first !== undefined && 'text' in first ? first.text : '');
      },
    },
    signal: new AbortController().signal,
  });
  assert.equal(steered.length, 1);
  assert.match(steered[0], /Unresolved mechanical notes this turn/);
  assert.match(steered[0], /`src\/app\.ts`: Debug artifacts/);

  const clean = writeExec('agent-a', 'clean-1', 'export const count = 2;');
  await coordinator.beforeTool({ exec: clean, next: () => ({ kind: 'allow' }) });
  await coordinator.afterTool({
    exec: clean,
    result: OK_RESULT,
    decision: { kind: 'accept' },
  });
  assert.deepEqual(store.pendingReview('agent-a')?.openNotes, []);
});

test('exit_plan_mode skips Jev review once approved but reviews revision requests', async () => {
  const calls: string[] = [];
  const settings = { ...DEFAULTS, jev: { ...DEFAULTS.jev, enabled: true } };
  const store = createRunStore();
  const checks = createCheckTracker();
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
  const baseJev = createJev({
    settings: settings.jev,
    resolveKey: () => Promise.resolve({ key: 'k', origin: 'environment' }),
    readText: () => Promise.resolve(undefined),
    related: () => Promise.resolve({ files: [], partial: false }),
    transport: () => Promise.resolve({ status: 200, text: '{}' }),
  });
  const jev = {
    ...baseJev,
    reviewPlan: (input: { plan: string }) => {
      calls.push(input.plan);
      return Promise.resolve([
        {
          path: 'plan',
          ruleId: 'plan-verification',
          probability: 0.9,
          model: 'jev-1',
        },
      ]);
    },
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
    warn: () => undefined,
  });
  const planExec = {
    name: 'exit_plan_mode',
    callId: 'plan-1',
    arguments: { plan: '# Plan\n\nShip feature' },
    agent: { id: 'agent-a' },
  } as unknown as ToolExecution;

  await coordinator.afterTool({
    exec: planExec,
    result: {
      isError: false,
      value: { approved: true },
      content: [],
    } as unknown as Readonly<ToolExecutionResult>,
    decision: { kind: 'accept' },
  });
  assert.deepEqual(calls, []);

  const revision = await coordinator.afterTool({
    exec: { ...planExec, callId: 'plan-2' } as unknown as ToolExecution,
    result: {
      isError: true,
      error: {
        message: 'revise',
        info: { name: 'PlanError', code: 'PLAN_REVISION_REQUESTED' },
      },
      content: [],
    } as unknown as Readonly<ToolExecutionResult>,
    decision: { kind: 'accept' },
  });
  assert.equal(calls.length, 1);
  assert.equal(revision.kind, 'accept');
  assert.ok('content' in revision && revision.content !== undefined);
  assert.match(
    (revision.content[0] as { text: string }).text,
    /plan-verification/,
  );
});

test('subagent inherit mode uses full reviewMaxPasses and checks.enabled=false skips check lookup', async () => {
  const inherit = createFixture({ reviewMaxPasses: 2, reviewSubagents: 'inherit' });
  inherit.coordinator.beginStep({ agentId: 'sub-3', turn: 1 });
  const inheritMessages: string[] = [];
  const subAgent = {
    id: 'sub-3',
    session: { header: { origin: 'subagent' } },
    steer: (message: UserMessage) => {
      inheritMessages.push(JSON.stringify(message));
    },
  };
  inherit.store.armReview({
    agentId: 'sub-3',
    cwd: '/repo',
    files: ['src/a.ts'],
  });
  await inherit.coordinator.beforeTurnStop({
    agent: subAgent,
    signal: new AbortController().signal,
  });
  inherit.store.armReview({
    agentId: 'sub-3',
    cwd: '/repo',
    files: ['src/b.ts'],
  });
  await inherit.coordinator.beforeTurnStop({
    agent: subAgent,
    signal: new AbortController().signal,
  });
  assert.equal(inheritMessages.length, 2);

  const settings = { ...DEFAULTS, checks: { enabled: false } };
  const store = createRunStore();
  const checks = createCheckTracker();
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
  let refreshCalls = 0;
  const spyChecks = {
    ...checks,
    refresh: (input: Parameters<typeof checks.refresh>[0]) => {
      refreshCalls += 1;
      return checks.refresh(input);
    },
  };
  let canceled = false;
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
    checks: spyChecks,
    notes,
    inspector,
    jev: {
      ...baseJev,
      cancel: () => {
        canceled = true;
      },
    },
    inspectMutation: () => Promise.resolve(null),
    workingDirectoryOf: () => '/repo',
    warn: () => undefined,
  });
  coordinator.beginStep({ agentId: 'agent-no-checks', turn: 1 });
  store.armReview({
    agentId: 'agent-no-checks',
    cwd: '/repo',
    files: ['src/a.ts'],
  });
  const messages: string[] = [];
  await coordinator.beforeTurnStop({
    agent: {
      id: 'agent-no-checks',
      steer: (message) => {
        messages.push(JSON.stringify(message));
      },
    },
    signal: new AbortController().signal,
  });
  assert.equal(messages.length, 1);
  assert.equal(refreshCalls, 0);
  coordinator.dispose();
  assert.equal(canceled, true);
});

test('afterTool preserves explicit decision content alongside value, joins multi-file notes, and keeps openNotes on failed writes', async () => {
  const settings = { ...DEFAULTS };
  const store = createRunStore();
  const checks = createCheckTracker();
  const notes = createPendingNotes();
  const inspector = createMutationInspector({ settings, store, notes });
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
    jev: baseJev,
    inspectMutation: (exec) =>
      Promise.resolve({
        agentId: String(exec.agent?.id ?? 'agent-a'),
        toolName: 'apply_patch',
        callId: String(exec.callId),
        changes: [
          { path: 'src/a.ts', added: ['const data = 1;'] },
          { path: 'src/b.ts', added: ['console.log(count);'] },
        ],
      }),
    workingDirectoryOf: () => '/repo',
    warn: () => undefined,
  });
  coordinator.beginStep({ agentId: 'agent-a', turn: 1 });
  store.markLoaded('agent-a', 'contract');
  store.markLoaded('agent-a', 'typescript');

  const patchArgs = {
    input: '*** Begin Patch\n*** Update File: src/a.ts\n+const data = 1;\n*** End Patch',
  };
  const exec = {
    name: 'apply_patch',
    callId: 'patch-notes',
    arguments: patchArgs,
    agent: { id: 'agent-a' },
    parent: Symbol('ptc'),
  } as unknown as ToolExecution;
  await coordinator.beforeTool({ exec, next: () => ({ kind: 'allow' }) });
  const decision = await coordinator.afterTool({
    exec,
    result: OK_RESULT,
    decision: {
      kind: 'accept',
      content: [{ type: 'text', text: 'original' }],
    },
  });
  assert.equal(decision.kind, 'accept');
  assert.ok('content' in decision);
  assert.deepEqual(decision.content, [{ type: 'text', text: 'original' }]);
  assert.equal(decision.additionalContexts?.length, 1);
  const context = decision.additionalContexts?.[0];
  assert.equal(
    (context?.source as { summary?: string }).summary,
    'Sideroom notes for src/a.ts, src/b.ts',
  );
  const text = (context?.content[0] as { text: string }).text;
  assert.match(text, /src\/a\.ts[\s\S]*\n\n[\s\S]*src\/b\.ts/);

  const failingExec = {
    name: 'apply_patch',
    callId: 'patch-fail',
    arguments: patchArgs,
    agent: { id: 'agent-a' },
  } as unknown as ToolExecution;
  await coordinator.beforeTool({ exec: failingExec, next: () => ({ kind: 'allow' }) });
  await coordinator.afterTool({
    exec: failingExec,
    result: { isError: true, content: [] } as unknown as Readonly<ToolExecutionResult>,
    decision: { kind: 'accept' },
  });
  assert.equal(store.pendingReview('agent-a')?.openNotes.length, 2);

  const pendingA = {
    name: 'apply_patch',
    callId: 'pending-a',
    arguments: patchArgs,
    agent: { id: 'agent-a' },
  } as unknown as ToolExecution;
  const pendingB = {
    name: 'apply_patch',
    callId: 'pending-b',
    arguments: patchArgs,
    agent: { id: 'agent-b' },
  } as unknown as ToolExecution;
  coordinator.beginStep({ agentId: 'agent-b', turn: 1 });
  store.markLoaded('agent-b', 'contract');
  store.markLoaded('agent-b', 'typescript');
  await coordinator.beforeTool({ exec: pendingA, next: () => ({ kind: 'allow' }) });
  await coordinator.beforeTool({ exec: pendingB, next: () => ({ kind: 'allow' }) });
  coordinator.disposeAgent('agent-a');
  assert.equal(store.pendingReview('agent-a'), null);
  assert.equal(store.isLoaded('agent-b', 'typescript'), true);
});
