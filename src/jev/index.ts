import { createHash } from 'node:crypto';
import type { JevSettings } from '@/config.js';
import {
  askJevRequest,
  type JevAttempt,
  type JevTransport,
} from '@/jev/client.js';
import {
  isSensitivePath,
  type RelatedSourceInput,
  type RelatedSourceResult,
} from '@/jev/context.js';
import {
  buildPlanRequestBody,
  filePathsIn,
  type PlanEvidenceFile,
} from '@/jev/plan.js';
import {
  buildQuestionnaireRequestBody,
  buildTodoRequestBody,
  createWorkflowEvidence,
  recordFileEvidence,
  resetWorkflowEvidence,
  type WorkflowEvidence,
} from '@/jev/workflow.js';
import type { JevKey } from '@/jev/key.js';
import {
  buildFileState,
  buildRequestBody,
  formatFindingNote,
  isReviewablePath,
  requestFitsBudget,
  type JevFileState,
  type JevNote,
  type JevQuestionnaireQuestion,
  type JevRelatedFile,
  type JevRequestBody,
} from '@/jev/model.js';
import {
  createJevMetrics,
  type JevMetricsSnapshot,
} from '@/jev/metrics.js';
import { JevReviewQueue } from '@/jev/queue.js';
import {
  beginTurn as beginJevTurn,
  clearNotesForPath,
  clearReviewed,
  clearSession,
  createJevState,
  forgetAgent as forgetJevAgent,
  hasReviewedPath,
  JEV_STATUS,
  markNoted,
  markReviewed,
  registerFailure,
  registerSuccess,
  rememberNote,
  shouldCall,
  statusOf,
  syncKeyFingerprint,
  takeNotes,
} from '@/jev/state.js';
import { buildJevReport, type JevReport } from '@/jev/status.js';
import type { MutationChange } from '@/mutations/changes.js';
import { reportError } from '@/report.js';

const UNKNOWN_TURN = -1;

const JEV_SURFACE = {
  plan: 'plan',
  questionnaire: 'questionnaire',
  todos: 'todos',
} as const;

export interface PendingMutation {
  agentId: string;
  callId: string;
  toolName: string;
  changes: readonly MutationChange[];
}

export interface JevCompletion {
  agentId: string;
  callId: string;
  cwd: string;
  succeeded: boolean;
}

export interface ReadTextInput {
  path: string;
  cwd: string;
  signal?: AbortSignal;
}

export interface JevOptions {
  settings: JevSettings;
  resolveKey: () => Promise<JevKey | undefined>;
  readText: (input: ReadTextInput) => Promise<string | undefined>;
  related: (input: RelatedSourceInput) => Promise<RelatedSourceResult>;
  transport: JevTransport;
}

export interface PlanReviewInput {
  agentId: string;
  cwd: string;
  plan: string;
  signal?: AbortSignal;
}

export interface QuestionnaireReviewInput {
  agentId: string;
  questions: readonly JevQuestionnaireQuestion[];
  signal?: AbortSignal;
}

export interface TodoReviewInput {
  agentId: string;
  items: readonly string[];
  signal?: AbortSignal;
}

export interface Jev {
  beginTurn(agentId: string, turn: number): void;
  observe(observation: PendingMutation): void;
  complete(completion: JevCompletion): Promise<void>;
  reviewPlan(input: PlanReviewInput): Promise<JevNote[]>;
  reviewQuestionnaire(
    input: QuestionnaireReviewInput,
  ): Promise<JevNote[]>;
  reviewTodos(input: TodoReviewInput): Promise<JevNote[]>;
  drain(timeoutMs: number, signal?: AbortSignal): Promise<void>;
  hasReviewed(agentId: string, files: readonly string[]): boolean;
  notesFor(agentId: string): JevNote[];
  recordDelivered(agentId: string, notes: readonly JevNote[]): void;
  forgetAgent(agentId: string): void;
  metrics(): JevMetricsSnapshot;
  report(): Promise<JevReport>;
  cancel(): void;
}

export function createJev({
  settings,
  resolveKey,
  readText,
  related,
  transport,
}: JevOptions): Jev {
  const state = createJevState();
  const queue = new JevReviewQueue(() => settings.concurrency);
  const metrics = createJevMetrics();
  const pending = new Map<string, PendingMutation>();
  const turnAdded = new Map<string, Map<string, string[]>>();
  const evidenceByAgent = new Map<string, WorkflowEvidence>();

  function agentEvidence(agentId: string): WorkflowEvidence {
    let evidence = evidenceByAgent.get(agentId);
    if (evidence === undefined) {
      evidence = createWorkflowEvidence();
      evidenceByAgent.set(agentId, evidence);
    }
    return evidence;
  }

  function beginTurn(agentId: string, turn: number): void {
    const previousTurn = state.turns.get(agentId);
    beginJevTurn(state, agentId, turn);
    if (previousTurn !== turn) {
      turnAdded.delete(agentId);
      const existingEvidence = evidenceByAgent.get(agentId);
      if (existingEvidence !== undefined) {
        resetWorkflowEvidence(existingEvidence);
      }
    }
    metrics.settle(turn, agentId);
  }

  function mergeTurnAdded({
    agentId,
    path,
    added,
  }: {
    agentId: string;
    path: string;
    added: readonly string[];
  }): string[] {
    let byPath = turnAdded.get(agentId);
    if (byPath === undefined) {
      byPath = new Map();
      turnAdded.set(agentId, byPath);
    }
    const existing = byPath.get(path) ?? [];
    const seen = new Set(existing);
    const merged = [...existing];
    for (const line of added) {
      if (!seen.has(line)) {
        seen.add(line);
        merged.push(line);
      }
    }
    byPath.set(path, merged);
    return merged;
  }

  function observe(observation: PendingMutation): void {
    if (!settings.enabled || observation.changes.length === 0) {
      return;
    }
    pending.set(observation.callId, observation);
  }

  async function resolveCallableKey(): Promise<JevKey | undefined> {
    if (!shouldCall(state) && state.halted !== JEV_STATUS.auth) {
      return undefined;
    }
    const apiKey = await resolveKey();
    if (apiKey === undefined) {
      return undefined;
    }
    syncKeyFingerprint(state, fingerprintOf(apiKey.key));
    return shouldCall(state) ? apiKey : undefined;
  }

  async function complete(completion: JevCompletion): Promise<void> {
    const observation = pending.get(completion.callId);
    pending.delete(completion.callId);
    if (!settings.enabled || !completion.succeeded || observation === undefined) {
      return;
    }
    const apiKey = await resolveCallableKey();
    if (apiKey === undefined) {
      return;
    }
    for (const change of observation.changes) {
      metrics.mutation({
        path: change.path,
        turn: state.turns.get(completion.agentId) ?? UNKNOWN_TURN,
        agentId: completion.agentId,
      });
      clearReviewed(state, observation.agentId, change.path);
      clearNotesForPath(state, observation.agentId, change.path);
      const jobKey = `${observation.agentId}\u0000${change.path}`;
      queue.invalidate(jobKey);
      if (!isEligibleChange(change)) {
        agentEvidence(observation.agentId).partial = true;
        continue;
      }
      const mergedAdded = mergeTurnAdded({
        agentId: observation.agentId,
        path: change.path,
        added: change.added,
      });
      await queue.enqueue({
        key: jobKey,
        dependencies: [jobKey],
        run: (signal) =>
          runChangeReview({
            signal,
            apiKey: apiKey.key,
            agentId: observation.agentId,
            jobKey,
            cwd: completion.cwd,
            toolName: observation.toolName,
            path: change.path,
            addedLines: mergedAdded,
          }),
      });
    }
  }

  function isEligibleChange(change: MutationChange): boolean {
    return (
      change.path !== ''
      && change.added.length > 0
      && isReviewablePath(change.path)
      && !isSensitivePath(change.path)
    );
  }

  async function evidenceFor(input: RelatedSourceInput): Promise<RelatedSourceResult> {
    try {
      return await related(input);
    } catch (error) {
      reportError(error);
      return { files: [], partial: true };
    }
  }

  async function readBody({
    path,
    cwd,
    signal,
  }: {
    path: string;
    cwd: string;
    signal: AbortSignal;
  }): Promise<string | undefined> {
    if (signal.aborted) {
      return undefined;
    }
    try {
      return await readText({ path, cwd, signal });
    } catch (error) {
      reportError(error);
      return undefined;
    }
  }

  async function runChangeReview({
    signal,
    apiKey,
    agentId,
    jobKey,
    cwd,
    toolName,
    path,
    addedLines,
  }: {
    signal: AbortSignal;
    apiKey: string;
    agentId: string;
    jobKey: string;
    cwd: string;
    toolName: string;
    path: string;
    addedLines: readonly string[];
  }): Promise<void> {
    if (!shouldCall(state) || signal.aborted) {
      return;
    }
    const body = await readBody({ path, cwd, signal });
    if (body === undefined || signal.aborted) {
      agentEvidence(agentId).partial = true;
      return;
    }
    const evidence = await evidenceFor({ cwd, path, body, signal });
    if (signal.aborted) {
      return;
    }
    const fitted = fitCodeRequest({
      path,
      body,
      kind: toolName,
      addedLines,
      relatedFiles: evidence.files,
      partial: evidence.partial,
      model: settings.model,
    });
    if (fitted === undefined) {
      agentEvidence(agentId).partial = true;
      return;
    }
    recordFileEvidence(agentEvidence(agentId), fitted.fileState);
    const dependencies = [
      path,
      ...fitted.fileState.context.files.map((entry) => entry.path),
    ];
    queue.addDependencies(
      jobKey,
      dependencies.map((depPath) => `${agentId}\u0000${depPath}`),
    );
    await runReview({
      signal,
      apiKey,
      agentId,
      path,
      request: fitted.request,
      dependencies,
    });
  }

  async function runReview({
    signal,
    apiKey,
    agentId,
    path,
    request,
    dependencies,
  }: {
    signal: AbortSignal;
    apiKey: string;
    agentId: string;
    path: string;
    request: ReturnType<typeof buildRequestBody>;
    dependencies: readonly string[];
  }): Promise<void> {
    if (!shouldCall(state) || signal.aborted) {
      return;
    }
    state.calls += 1;
    const attempt = await askJevRequest({
      transport,
      apiKey,
      requestBody: request,
      cutoff: settings.cutoff,
      gate: settings.gate,
      signal,
    });
    if (signal.aborted) {
      return;
    }
    if (!recordAttempt(attempt)) {
      return;
    }
    markReviewed(state, agentId, path);
    for (const finding of attempt.findings ?? []) {
      rememberNote(
        state,
        agentId,
        formatFindingNote({
          path,
          finding,
          model: attempt.model,
          dependencies,
        }),
      );
    }
  }

  async function classifySurface({
    agentId,
    path,
    request,
    signal,
  }: {
    agentId: string;
    path: string;
    request: JevRequestBody | undefined;
    signal: AbortSignal | undefined;
  }): Promise<JevNote[]> {
    if (request === undefined || !requestFitsBudget(request) || isAborted(signal)) {
      return [];
    }
    const apiKey = await resolveCallableKey();
    if (apiKey === undefined || isAborted(signal)) {
      return [];
    }
    state.calls += 1;
    const attempt = await askJevRequest({
      transport,
      apiKey: apiKey.key,
      requestBody: request,
      cutoff: settings.cutoff,
      gate: settings.gate,
      signal,
    });
    if (isAborted(signal) || !recordAttempt(attempt)) {
      return [];
    }
    return (attempt.findings ?? [])
      .map((finding) =>
        formatFindingNote({ path, finding, model: attempt.model }),
      )
      .filter((note) => markNoted(state, agentId, note));
  }

  async function reviewPlan({
    agentId,
    cwd,
    plan,
    signal,
  }: PlanReviewInput): Promise<JevNote[]> {
    if (!settings.enabled || !settings.reviewPlans || isAborted(signal)) {
      return [];
    }
    if (await resolveCallableKey() === undefined || isAborted(signal)) {
      return [];
    }
    const files = await planEvidence({ cwd, plan, signal });
    const request = fitPlanRequest({ plan, files, model: settings.model });
    return classifySurface({
      agentId,
      path: JEV_SURFACE.plan,
      request,
      signal,
    });
  }

  function recordAttempt(attempt: JevAttempt): boolean {
    if (attempt.failure !== undefined) {
      registerFailure(state, attempt.failure);
      return false;
    }
    registerSuccess(state);
    if (attempt.model !== undefined) {
      state.lastModel = attempt.model;
    }
    return true;
  }

  async function reviewQuestionnaire({
    agentId,
    questions,
    signal,
  }: QuestionnaireReviewInput): Promise<JevNote[]> {
    if (!settings.enabled || !settings.reviewQuestions || isAborted(signal)) {
      return [];
    }
    const request = buildQuestionnaireRequestBody({
      questions,
      model: settings.model,
    });
    return classifySurface({
      agentId,
      path: JEV_SURFACE.questionnaire,
      request,
      signal,
    });
  }

  async function reviewTodos({
    agentId,
    items,
    signal,
  }: TodoReviewInput): Promise<JevNote[]> {
    if (!settings.enabled || !settings.reviewWorkflows || isAborted(signal)) {
      return [];
    }
    const evidence = evidenceByAgent.get(agentId);
    if (evidence === undefined || evidence.files.size === 0) {
      return [];
    }
    const request = buildTodoRequestBody({
      items,
      evidence,
      model: settings.model,
    });
    return classifySurface({
      agentId,
      path: JEV_SURFACE.todos,
      request,
      signal,
    });
  }

  async function planEvidence({
    cwd,
    plan,
    signal,
  }: {
    cwd: string;
    plan: string;
    signal?: AbortSignal;
  }): Promise<PlanEvidenceFile[]> {
    const files: PlanEvidenceFile[] = [];
    for (const path of filePathsIn(plan, settings.maxRelatedFiles)) {
      if (signal?.aborted === true) {
        return files;
      }
      if (isSensitivePath(path)) {
        continue;
      }
      try {
        const body = await readText({ path, cwd, signal });
        if (body !== undefined) {
          files.push({ path, body });
        }
      } catch (error) {
        reportError(error);
      }
    }
    return files;
  }

  async function drain(timeoutMs: number, signal?: AbortSignal): Promise<void> {
    if (!settings.enabled || isAborted(signal)) {
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const stop = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, timeoutMs);
      if (signal !== undefined) {
        onAbort = resolve;
        signal.addEventListener('abort', onAbort, { once: true });
      }
    });
    try {
      await Promise.race([queue.drain(), stop]);
    } catch (error) {
      reportError(error);
    } finally {
      if (timer !== undefined) {
        clearTimeout(timer);
      }
      if (signal !== undefined && onAbort !== undefined) {
        signal.removeEventListener('abort', onAbort);
      }
    }
  }

  function hasReviewed(agentId: string, files: readonly string[]): boolean {
    const reviewable = files.filter(
      (file) => file !== '' && isReviewablePath(file) && !isSensitivePath(file),
    );
    if (reviewable.length === 0) {
      return false;
    }
    return reviewable.every((file) => hasReviewedPath(state, agentId, file));
  }

  function notesFor(agentId: string): JevNote[] {
    const notes = takeNotes(state, agentId);
    if (!settings.calibrate) {
      return notes.slice(0, settings.maxNotes);
    }
    const muted = metrics.muted();
    return notes
      .filter((note) => !muted.has(note.ruleId))
      .slice(0, settings.maxNotes);
  }

  function recordDelivered(
    agentId: string,
    notes: readonly JevNote[],
  ): void {
    metrics.delivered({
      notes,
      turn: state.turns.get(agentId) ?? UNKNOWN_TURN,
      agentId,
    });
  }

  function forgetAgent(agentId: string): void {
    forgetJevAgent(state, agentId);
    metrics.forgetAgent(agentId);
    turnAdded.delete(agentId);
    evidenceByAgent.delete(agentId);
    for (const [callId, observation] of pending) {
      if (observation.agentId === agentId) {
        pending.delete(callId);
      }
    }
  }

  function metricsSnapshot(): JevMetricsSnapshot {
    return metrics.snapshot();
  }

  function cancel(): void {
    queue.cancel();
    pending.clear();
    turnAdded.clear();
    evidenceByAgent.clear();
    clearSession(state);
  }

  async function report(): Promise<JevReport> {
    const resolvedKey = await resolveKey();
    if (resolvedKey !== undefined) {
      syncKeyFingerprint(state, fingerprintOf(resolvedKey.key));
    }
    return buildJevReport({
      enabled: settings.enabled,
      keyEnv: settings.keyEnv,
      key: resolvedKey,
      model: settings.model,
      cutoff: settings.cutoff,
      gate: settings.gate,
      runtime: statusOf(state),
      calls: state.calls,
      muted: settings.calibrate ? [...metrics.muted()] : [],
    });
  }

  return {
    beginTurn,
    observe,
    complete,
    reviewPlan,
    reviewQuestionnaire,
    reviewTodos,
    drain,
    hasReviewed,
    notesFor,
    recordDelivered,
    forgetAgent,
    metrics: metricsSnapshot,
    report,
    cancel,
  };
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function fingerprintOf(key: string): string {
  return createHash('sha256').update(key).digest('hex');
}

interface FittedCodeRequest {
  fileState: JevFileState;
  request: JevRequestBody;
}

function fitCodeRequest({
  path,
  body,
  kind,
  addedLines,
  relatedFiles,
  partial,
  model,
}: {
  path: string;
  body: string;
  kind: string;
  addedLines: readonly string[];
  relatedFiles: readonly JevRelatedFile[];
  partial: boolean;
  model: string;
}): FittedCodeRequest | undefined {
  for (let count = relatedFiles.length; count >= 0; count -= 1) {
    const trimmed = count < relatedFiles.length;
    const fileState = buildFileState({
      path,
      body,
      kind,
      addedLines,
      relatedFiles: relatedFiles.slice(0, count),
      partial: partial || trimmed,
    });
    const request = buildRequestBody(fileState, model);
    if (requestFitsBudget(request)) {
      return { fileState, request };
    }
  }
  return undefined;
}

function fitPlanRequest({
  plan,
  files,
  model,
}: {
  plan: string;
  files: readonly PlanEvidenceFile[];
  model: string;
}): JevRequestBody | undefined {
  for (let count = files.length; count >= 0; count -= 1) {
    const request = buildPlanRequestBody({
      plan,
      files: files.slice(0, count),
      model,
    });
    if (requestFitsBudget(request)) {
      return request;
    }
  }
  return undefined;
}
