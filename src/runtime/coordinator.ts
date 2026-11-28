import type { UserMessage } from '@deepseek-ai/dsh-llm';
import type {
  PostToolDecision,
  PreToolDecision,
  ToolExecution,
  ToolExecutionResult,
} from '@deepseek-ai/dsh-tools';
import type { CheckTracker } from '@/checks/tracker.js';
import type { SideroomConfig } from '@/config.js';
import { stringArgument } from '@/dsh/arguments.js';
import {
  ASK_USER_QUESTION_TOOL,
  EXIT_PLAN_MODE_TOOL,
  TODO_WRITE_TOOL,
  isShellTool,
} from '@/dsh/tool-names.js';
import type { Jev } from '@/jev/index.js';
import { formatJevNotes } from '@/jev/model.js';
import { formatPlanNotes } from '@/jev/plan.js';
import type { JevReport } from '@/jev/status.js';
import {
  completedItems,
  formatQuestionnaireNotes,
  formatTodoNotes,
  readQuestionnaire,
  readTodoList,
} from '@/jev/workflow.js';
import {
  isMutationCall,
  type MutationInspection,
} from '@/mutations/changes.js';
import type { MutationInspector } from '@/mutations/inspector.js';
import type { PendingNote, PendingNotes } from '@/mutations/pending-notes.js';
import { reportError, type WarningSink } from '@/report.js';
import {
  reviewMessage,
  reviewText,
  type DirectoryReviewCheck,
} from '@/review.js';
import { notesText } from '@/rules/report.js';
import type { RunStore } from '@/state/store.js';

interface TextBlock {
  type: 'text';
  text: string;
}

export interface StepStartInput {
  agentId: string | undefined;
  turn: number;
}

export interface BeforeToolInput {
  exec: ToolExecution;
  next: () => Promise<PreToolDecision> | PreToolDecision;
}

export interface AfterToolInput {
  exec: ToolExecution;
  result: Readonly<ToolExecutionResult>;
  decision: PostToolDecision;
}

export interface TurnStopAgent {
  readonly id: unknown;
  steer(message: UserMessage): void;
}

export interface TurnStopInput {
  agent: TurnStopAgent;
  signal: AbortSignal;
}

export interface TurnCoordinatorDeps {
  settings: SideroomConfig;
  store: RunStore;
  checks: CheckTracker;
  notes: PendingNotes;
  inspector: MutationInspector;
  jev: Jev;
  inspectMutation: (exec: ToolExecution) => Promise<MutationInspection | null>;
  workingDirectoryOf: (exec: ToolExecution) => string;
  warn: WarningSink;
}

export interface TurnCoordinator {
  beginStep(input: StepStartInput): void;
  disposeAgent(agentId: string): void;
  beforeTool(input: BeforeToolInput): Promise<PreToolDecision>;
  afterTool(input: AfterToolInput): Promise<PostToolDecision>;
  beforeTurnStop(input: TurnStopInput): Promise<void>;
  reportJev(): Promise<JevReport>;
  dispose(): void;
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export function createTurnCoordinator({
  settings,
  store,
  checks,
  notes,
  inspector,
  jev,
  inspectMutation,
  workingDirectoryOf,
  warn,
}: TurnCoordinatorDeps): TurnCoordinator {
  const previousTodos = new Map<string, ReturnType<typeof readTodoList>>();
  const pendingPaths = new Map<string, { agentId: string; paths: string[] }>();

  function clearPendingPathsForAgent(agentId: string): void {
    for (const [callId, entry] of pendingPaths) {
      if (entry.agentId === agentId) {
        pendingPaths.delete(callId);
      }
    }
  }

  function beginStep({ agentId, turn }: StepStartInput): void {
    if (agentId !== undefined) {
      store.beginTurn(agentId, turn);
      checks.beginTurn(agentId, turn);
      jev.beginTurn(agentId, turn);
      notes.beginTurn(agentId, turn);
      return;
    }
    notes.clear();
  }

  function disposeAgent(agentId: string): void {
    store.forgetAgent(agentId);
    checks.forgetAgent(agentId);
    jev.forgetAgent(agentId);
    notes.forgetAgent(agentId);
    previousTodos.delete(agentId);
    clearPendingPathsForAgent(agentId);
  }

  async function beforeTool({
    exec,
    next,
  }: BeforeToolInput): Promise<PreToolDecision> {
    if (isAborted(exec.signal)) {
      return { kind: 'cancel' };
    }
    try {
      const inspection = await inspectMutation(exec);
      if (isAborted(exec.signal)) {
        return { kind: 'cancel' };
      }
      if (inspection !== null) {
        const denial = await inspector.inspect(inspection);
        if (denial !== null) {
          return denial;
        }
        const paths = inspection.changes
          .map((change) => change.path)
          .filter((path) => path !== '');
        if (paths.length > 0) {
          pendingPaths.set(inspection.callId, {
            agentId: inspection.agentId,
            paths,
          });
        }
        if (settings.review.enabled) {
          jev.observe({
            agentId: inspection.agentId,
            callId: inspection.callId,
            toolName: inspection.toolName,
            changes: inspection.changes,
          });
        }
      } else if (
        exec.agent !== undefined
        && settings.checks.enabled
        && isShellTool(exec.name)
      ) {
        await checks.startShell({
          agentId: String(exec.agent.id),
          callId: String(exec.callId),
          cwd: workingDirectoryOf(exec),
          commandLine: stringArgument(exec.arguments, 'command'),
          signal: exec.signal,
        });
      }
    } catch (error) {
      reportError(error, warn);
    }
    if (isAborted(exec.signal)) {
      return { kind: 'cancel' };
    }
    return next();
  }

  async function afterTool({
    exec,
    result,
    decision,
  }: AfterToolInput): Promise<PostToolDecision> {
    const callId = String(exec.callId);
    const pending = notes.take(callId);
    const touchedPaths = pendingPaths.get(callId)?.paths ?? [];
    pendingPaths.delete(callId);
    try {
      return await augment({ exec, result, decision, pending, touchedPaths });
    } catch (error) {
      reportError(error, warn);
      return decision;
    }
  }

  async function augment({
    exec,
    result,
    decision,
    pending,
    touchedPaths,
  }: {
    exec: ToolExecution;
    result: Readonly<ToolExecutionResult>;
    decision: PostToolDecision;
    pending: PendingNote[] | undefined;
    touchedPaths: readonly string[];
  }): Promise<PostToolDecision> {
    const agentId = exec.agent === undefined ? null : String(exec.agent.id);
    const mutation = isMutationCall(exec.name, exec.arguments);
    if (decision.kind !== 'accept') {
      if (agentId !== null && settings.review.enabled && mutation) {
        await completeMutation({
          agentId,
          callId: String(exec.callId),
          cwd: workingDirectoryOf(exec),
          succeeded: false,
        });
      }
      return decision;
    }

    const succeeded = result.isError === false;
    const cwd = agentId === null ? '' : workingDirectoryOf(exec);
    if (agentId !== null) {
      await recordToolOutcome({
        agentId,
        callId: String(exec.callId),
        toolName: exec.name,
        cwd,
        mutation,
        succeeded,
        touchedPaths,
      });
    }

    if ('value' in decision) {
      return decision;
    }

    const additions: TextBlock[] = [];
    if (pending !== undefined && succeeded) {
      additions.push({
        type: 'text',
        text: pending
          .map((entry) =>
            notesText({ notes: entry.notes, filePath: entry.target }),
          )
          .join('\n\n'),
      });
    }

    if (agentId !== null && succeeded && !isAborted(exec.signal)) {
      const workflowAdditions = await collectWorkflowNotes({
        agentId,
        cwd,
        exec,
      });
      additions.push(...workflowAdditions);
    }

    if (additions.length === 0) {
      return decision;
    }
    return {
      kind: 'accept',
      content: [...(decision.content ?? result.content ?? []), ...additions],
      ...(decision.additionalContexts === undefined
        ? {}
        : { additionalContexts: decision.additionalContexts }),
    };
  }

  async function recordToolOutcome({
    agentId,
    callId,
    toolName,
    cwd,
    mutation,
    succeeded,
    touchedPaths,
  }: {
    agentId: string;
    callId: string;
    toolName: string;
    cwd: string;
    mutation: boolean;
    succeeded: boolean;
    touchedPaths: readonly string[];
  }): Promise<void> {
    if (settings.checks.enabled) {
      if (mutation) {
        if (succeeded) {
          checks.observeMutation(agentId, cwd);
        }
      } else if (isShellTool(toolName)) {
        checks.observeShell({ agentId, callId, cwd, succeeded });
      }
    }
    if (!settings.review.enabled || !mutation) {
      return;
    }
    if (succeeded) {
      store.armReview(agentId, cwd, touchedPaths);
    }
    await completeMutation({ agentId, callId, cwd, succeeded });
  }

  async function completeMutation(input: {
    agentId: string;
    callId: string;
    cwd: string;
    succeeded: boolean;
  }): Promise<void> {
    try {
      await jev.complete(input);
    } catch (error) {
      reportError(error, warn);
    }
  }

  async function collectWorkflowNotes({
    agentId,
    cwd,
    exec,
  }: {
    agentId: string;
    cwd: string;
    exec: ToolExecution;
  }): Promise<TextBlock[]> {
    const blocks: TextBlock[] = [];
    if (exec.name === ASK_USER_QUESTION_TOOL) {
      await appendSafe(blocks, async () => {
        const questions = readQuestionnaire(exec.arguments);
        if (questions === undefined) {
          return undefined;
        }
        const found = await jev.reviewQuestionnaire({
          agentId,
          questions,
          signal: exec.signal,
        });
        return found.length > 0 ? formatQuestionnaireNotes(found) : undefined;
      });
    }
    if (exec.name === TODO_WRITE_TOOL) {
      await appendSafe(blocks, async () => {
        const nextTodos = readTodoList(exec.arguments);
        if (nextTodos === undefined) {
          return undefined;
        }
        const completed = completedItems(
          previousTodos.get(agentId) ?? [],
          nextTodos,
        );
        previousTodos.set(agentId, nextTodos);
        const check = checks.outcomeOf(agentId, cwd);
        if (completed.length === 0 || check.status !== 'failed') {
          return undefined;
        }
        const found = await jev.reviewTodos({
          agentId,
          items: completed,
          check,
          signal: exec.signal,
        });
        return found.length > 0 ? formatTodoNotes(found) : undefined;
      });
    }
    if (exec.name === EXIT_PLAN_MODE_TOOL) {
      await appendSafe(blocks, async () => {
        const planText = stringArgument(exec.arguments, 'plan');
        if (planText.trim() === '') {
          return undefined;
        }
        const found = await jev.reviewPlan({
          agentId,
          cwd,
          plan: planText,
          signal: exec.signal,
        });
        return found.length > 0 ? formatPlanNotes(found) : undefined;
      });
    }
    return blocks;
  }

  async function appendSafe(
    blocks: TextBlock[],
    loadText: () => Promise<string | undefined>,
  ): Promise<void> {
    try {
      const text = await loadText();
      if (text !== undefined) {
        blocks.push({ type: 'text', text });
      }
    } catch (error) {
      reportError(error, warn);
    }
  }

  async function refreshAllChecks({
    agentId,
    cwds,
    signal,
  }: {
    agentId: string;
    cwds: readonly string[];
    signal: AbortSignal;
  }): Promise<void> {
    if (!settings.checks.enabled) {
      return;
    }
    await Promise.all(
      cwds.map(async (cwd) => {
        try {
          await checks.refresh({ agentId, cwd, signal });
        } catch (error) {
          reportError(error, warn);
        }
      }),
    );
  }

  async function drainJev(): Promise<void> {
    try {
      await jev.drain(settings.jev.timeoutMs + 500);
    } catch (error) {
      reportError(error, warn);
    }
  }

  async function beforeTurnStop({
    agent,
    signal,
  }: TurnStopInput): Promise<void> {
    const agentId = String(agent.id);
    const pending = store.pendingReview(agentId);
    if (pending === null || signal.aborted) {
      return;
    }
    await Promise.all([
      refreshAllChecks({ agentId, cwds: pending.cwds, signal }),
      drainJev(),
    ]);
    if (signal.aborted) {
      return;
    }
    const directoryChecks: DirectoryReviewCheck[] = pending.cwds.map((cwd) => ({
      cwd,
      ...checks.statusOf(agentId, cwd),
    }));
    const jevNotes = jev.notesFor(agentId);
    jev.recordDelivered(agentId, jevNotes);
    store.markReviewSent(agentId);

    const allVerified = directoryChecks.every(
      (entry) => entry.command !== null && entry.green,
    );
    if (
      settings.review.skipWhenVerified
      && allVerified
      && jevNotes.length === 0
      && pending.degradedRules.length === 0
    ) {
      return;
    }

    const jevText = jevNotes.length > 0 ? formatJevNotes(jevNotes) : undefined;
    const primaryCheck = checks.statusOf(agentId, pending.cwd);
    try {
      agent.steer(
        reviewMessage(
          reviewText(primaryCheck, jevText, {
            checks: directoryChecks,
            files: pending.files,
            degradedRules: pending.degradedRules,
          }),
        ),
      );
    } catch (error) {
      reportError(error, warn);
    }
  }

  return {
    beginStep,
    disposeAgent,
    beforeTool,
    afterTool,
    beforeTurnStop,
    reportJev: () => jev.report(),
    dispose: () => {
      pendingPaths.clear();
      jev.cancel();
    },
  };
}
