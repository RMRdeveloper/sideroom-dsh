import type { RuleId } from '@/rules/types.js';

export interface RuleCounter {
  blocks: number;
  clean: number;
}

export interface OpenNotesEntry {
  target: string;
  rules: RuleId[];
}

export interface PendingReview {
  cwd: string;
  cwds: string[];
  files: string[];
  degradedRules: RuleId[];
  openNotes: OpenNotesEntry[];
}

export interface RunStoreOptions {
  guidelinesTtlTurns?: number;
  reviewMaxPasses?: number;
}

export interface RunRecord {
  turn: number;
  loaded: Map<string, number>;
  reviewArmed: boolean;
  reviewPasses: number;
  reviewCwd: string | null;
  reviewCwds: Set<string>;
  changedFiles: Set<string>;
  degradedRules: Set<RuleId>;
  openNotes: Map<string, Set<RuleId>>;
  breakers: Map<string, RuleCounter>;
}

export interface ArmReviewInput {
  agentId: string;
  cwd: string;
  files?: readonly string[];
}

export interface RecordOpenNotesInput {
  agentId: string;
  target: string;
  rules: readonly RuleId[];
}

export interface RunStore {
  beginTurn(agentId: string, turn: number): void;
  markLoaded(agentId: string, slot: string): void;
  isLoaded(agentId: string, slot: string): boolean;
  invalidateGuidelines(agentId: string): void;
  armReview(input: ArmReviewInput): void;
  markDegraded(agentId: string, rule: RuleId): void;
  recordOpenNotes(input: RecordOpenNotesInput): void;
  clearOpenNotes(agentId: string, target: string): void;
  pendingReview(agentId: string, maxPassesOverride?: number): PendingReview | null;
  markReviewSent(agentId: string): void;
  breaker(agentId: string, rule: string): RuleCounter;
  forgetAgent(agentId: string): void;
}

export function createRunStore({
  guidelinesTtlTurns = 1,
  reviewMaxPasses = 1,
}: RunStoreOptions = {}): RunStore {
  const runs = new Map<string, RunRecord>();

  function runFor(agentId: string): RunRecord {
    let run = runs.get(agentId);
    if (run === undefined) {
      run = {
        turn: -1,
        loaded: new Map(),
        reviewArmed: false,
        reviewPasses: 0,
        reviewCwd: null,
        reviewCwds: new Set(),
        changedFiles: new Set(),
        degradedRules: new Set(),
        openNotes: new Map(),
        breakers: new Map(),
      };
      runs.set(agentId, run);
    }
    return run;
  }

  function beginTurn(agentId: string, turn: number): void {
    const run = runFor(agentId);
    if (run.turn === turn) {
      return;
    }
    run.turn = turn;
    for (const [slot, loadedAt] of run.loaded) {
      if (loadedAt < 0 || turn < loadedAt || turn - loadedAt >= guidelinesTtlTurns) {
        run.loaded.delete(slot);
      }
    }
    run.reviewArmed = false;
    run.reviewPasses = 0;
    run.reviewCwd = null;
    run.reviewCwds.clear();
    run.changedFiles.clear();
    run.degradedRules.clear();
    run.openNotes.clear();
    run.breakers.clear();
  }

  function markLoaded(agentId: string, slot: string): void {
    const run = runFor(agentId);
    run.loaded.set(slot, run.turn);
  }

  function isLoaded(agentId: string, slot: string): boolean {
    return runFor(agentId).loaded.has(slot);
  }

  function invalidateGuidelines(agentId: string): void {
    const run = runs.get(agentId);
    if (run !== undefined) {
      run.loaded.clear();
    }
  }

  function armReview({ agentId, cwd, files = [] }: ArmReviewInput): void {
    const run = runFor(agentId);
    if (run.reviewPasses >= reviewMaxPasses) {
      return;
    }
    run.reviewArmed = true;
    run.reviewCwd = cwd;
    run.reviewCwds.add(cwd);
    for (const file of files) {
      if (file !== '') {
        run.changedFiles.add(file);
      }
    }
  }

  function markDegraded(agentId: string, rule: RuleId): void {
    runFor(agentId).degradedRules.add(rule);
  }

  function recordOpenNotes({
    agentId,
    target,
    rules,
  }: RecordOpenNotesInput): void {
    if (target === '' || rules.length === 0) {
      return;
    }
    const run = runFor(agentId);
    let existing = run.openNotes.get(target);
    if (existing === undefined) {
      existing = new Set();
      run.openNotes.set(target, existing);
    }
    for (const rule of rules) {
      existing.add(rule);
    }
  }

  function clearOpenNotes(agentId: string, target: string): void {
    runs.get(agentId)?.openNotes.delete(target);
  }

  function pendingReview(
    agentId: string,
    maxPassesOverride?: number,
  ): PendingReview | null {
    const run = runFor(agentId);
    const limit = maxPassesOverride ?? reviewMaxPasses;
    if (
      !run.reviewArmed
      || run.reviewPasses >= limit
      || run.reviewCwd === null
    ) {
      return null;
    }
    const openNotes: OpenNotesEntry[] = [];
    for (const [target, rules] of run.openNotes) {
      if (rules.size > 0) {
        openNotes.push({ target, rules: [...rules] });
      }
    }
    return {
      cwd: run.reviewCwd,
      cwds: [...run.reviewCwds],
      files: [...run.changedFiles],
      degradedRules: [...run.degradedRules],
      openNotes,
    };
  }

  function markReviewSent(agentId: string): void {
    const run = runFor(agentId);
    run.reviewArmed = false;
    run.reviewPasses += 1;
    run.reviewCwd = null;
    run.reviewCwds.clear();
    run.changedFiles.clear();
    run.degradedRules.clear();
    run.openNotes.clear();
  }

  function breaker(agentId: string, rule: string): RuleCounter {
    const run = runFor(agentId);
    let counter = run.breakers.get(rule);
    if (counter === undefined) {
      counter = { blocks: 0, clean: 0 };
      run.breakers.set(rule, counter);
    }
    return counter;
  }

  function forgetAgent(agentId: string): void {
    runs.delete(agentId);
  }

  return {
    beginTurn,
    markLoaded,
    isLoaded,
    invalidateGuidelines,
    armReview,
    markDegraded,
    recordOpenNotes,
    clearOpenNotes,
    pendingReview,
    markReviewSent,
    breaker,
    forgetAgent,
  };
}
