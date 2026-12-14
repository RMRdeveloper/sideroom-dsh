import type { RuleId } from '@/rules/types.js';
import { isSourcePath, isTestPath } from '@/source-path.js';

export interface RuleCounter {
  blocks: number;
  clean: number;
}

export interface OpenNotesEntry {
  target: string;
  rules: RuleId[];
}

export interface ReviewMutation {
  path: string;
  addedLines: number;
}

export interface PendingReview {
  cwd: string;
  cwds: string[];
  files: string[];
  sourceFiles: string[];
  mutatedTest: boolean;
  addedSourceLines: number;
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
  sourceFiles: Set<string>;
  mutatedTest: boolean;
  addedSourceLines: number;
  degradedRules: Set<RuleId>;
  openNotes: Map<string, Set<RuleId>>;
  breakers: Map<string, RuleCounter>;
}

export interface ArmReviewInput {
  agentId: string;
  cwd: string;
  files?: readonly string[];
  mutations?: readonly ReviewMutation[];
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
  clearPendingReview(agentId: string): void;
  markReviewSent(agentId: string): void;
  breaker(agentId: string, rule: string): RuleCounter;
  forgetAgent(agentId: string): void;
}

export function createRunStore({
  guidelinesTtlTurns = 0,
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
        sourceFiles: new Set(),
        mutatedTest: false,
        addedSourceLines: 0,
        degradedRules: new Set(),
        openNotes: new Map(),
        breakers: new Map(),
      };
      runs.set(agentId, run);
    }
    return run;
  }

  function resetPendingState(run: RunRecord): void {
    run.reviewArmed = false;
    run.reviewCwd = null;
    run.reviewCwds.clear();
    run.changedFiles.clear();
    run.sourceFiles.clear();
    run.mutatedTest = false;
    run.addedSourceLines = 0;
    run.degradedRules.clear();
    run.openNotes.clear();
  }

  function beginTurn(agentId: string, turn: number): void {
    const run = runFor(agentId);
    if (run.turn === turn) {
      return;
    }
    run.turn = turn;
    if (guidelinesTtlTurns > 0) {
      for (const [slot, loadedAt] of run.loaded) {
        if (loadedAt < 0 || turn < loadedAt || turn - loadedAt >= guidelinesTtlTurns) {
          run.loaded.delete(slot);
        }
      }
    }
    resetPendingState(run);
    run.reviewPasses = 0;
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

  function armReview({
    agentId,
    cwd,
    files = [],
    mutations,
  }: ArmReviewInput): void {
    const run = runFor(agentId);
    if (run.reviewPasses >= reviewMaxPasses) {
      return;
    }
    const entries: readonly ReviewMutation[]
      = mutations ?? files.map((path) => ({ path, addedLines: 0 }));
    if (entries.length === 0) {
      run.reviewArmed = true;
      run.reviewCwd = cwd;
      run.reviewCwds.add(cwd);
      return;
    }
    let touchedCode = false;
    for (const entry of entries) {
      const path = entry.path.trim();
      if (path === '') {
        continue;
      }
      if (isTestPath(path)) {
        touchedCode = true;
        run.mutatedTest = true;
        run.changedFiles.add(path);
        continue;
      }
      if (!isSourcePath(path)) {
        continue;
      }
      touchedCode = true;
      run.changedFiles.add(path);
      run.sourceFiles.add(path);
      run.addedSourceLines += Math.max(0, entry.addedLines);
    }
    if (!touchedCode) {
      return;
    }
    run.reviewArmed = true;
    run.reviewCwd = cwd;
    run.reviewCwds.add(cwd);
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
      sourceFiles: [...run.sourceFiles],
      mutatedTest: run.mutatedTest,
      addedSourceLines: run.addedSourceLines,
      degradedRules: [...run.degradedRules],
      openNotes,
    };
  }

  function clearPendingReview(agentId: string): void {
    const run = runs.get(agentId);
    if (run !== undefined) {
      resetPendingState(run);
    }
  }

  function markReviewSent(agentId: string): void {
    const run = runFor(agentId);
    resetPendingState(run);
    run.reviewPasses += 1;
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
    clearPendingReview,
    markReviewSent,
    breaker,
    forgetAgent,
  };
}
