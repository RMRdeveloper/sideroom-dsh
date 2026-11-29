import type { JevNote } from '@/jev/model.js';

export const CALIBRATION_MIN_SAMPLES = 10;
export const CALIBRATION_ACCEPTANCE_FLOOR = 0.2;
const ACCEPTANCE_WINDOW_TURNS = 1;

export interface RuleMetric {
  emitted: number;
  accepted: number;
  rate: number;
}

export interface JevMetricsSnapshot {
  rules: Record<string, RuleMetric>;
}

interface PendingNote {
  agentId: string;
  path: string;
  ruleId: string;
  turn: number;
}

const DEFAULT_AGENT = '';

export interface DeliveredNotesInput {
  notes: readonly JevNote[];
  turn: number;
  agentId?: string;
}

export interface MutationAcceptedInput {
  path: string;
  turn: number;
  agentId?: string;
}

export interface JevMetrics {
  delivered(input: DeliveredNotesInput): void;
  mutation(input: MutationAcceptedInput): void;
  settle(turn: number, agentId?: string): void;
  forgetAgent(agentId: string): void;
  muted(
    minSamples?: number,
    floor?: number,
  ): ReadonlySet<string>;
  snapshot(): JevMetricsSnapshot;
}

export function createJevMetrics(): JevMetrics {
  const emitted = new Map<string, number>();
  const accepted = new Map<string, number>();
  let pending: PendingNote[] = [];

  function delivered({
    notes,
    turn,
    agentId = DEFAULT_AGENT,
  }: DeliveredNotesInput): void {
    for (const note of notes) {
      emitted.set(note.ruleId, (emitted.get(note.ruleId) ?? 0) + 1);
      pending.push({ agentId, path: note.path, ruleId: note.ruleId, turn });
    }
  }

  function mutation({
    path,
    turn,
    agentId = DEFAULT_AGENT,
  }: MutationAcceptedInput): void {
    const kept: PendingNote[] = [];
    for (const entry of pending) {
      if (entry.agentId === agentId && entry.path === path && turn >= entry.turn) {
        accepted.set(entry.ruleId, (accepted.get(entry.ruleId) ?? 0) + 1);
        continue;
      }
      kept.push(entry);
    }
    pending = kept;
  }

  function settle(turn: number, agentId: string = DEFAULT_AGENT): void {
    pending = pending.filter(
      (entry) =>
        entry.agentId !== agentId
        || entry.turn >= turn - ACCEPTANCE_WINDOW_TURNS,
    );
  }

  function forgetAgent(agentId: string): void {
    pending = pending.filter((entry) => entry.agentId !== agentId);
  }

  function muted(
    minSamples: number = CALIBRATION_MIN_SAMPLES,
    floor: number = CALIBRATION_ACCEPTANCE_FLOOR,
  ): ReadonlySet<string> {
    const rules = new Set<string>();
    for (const [ruleId, total] of emitted) {
      if (total < minSamples) {
        continue;
      }
      const rate = (accepted.get(ruleId) ?? 0) / total;
      if (rate < floor) {
        rules.add(ruleId);
      }
    }
    return rules;
  }

  function snapshot(): JevMetricsSnapshot {
    const rules: Record<string, RuleMetric> = {};
    for (const [ruleId, total] of emitted) {
      const hits = accepted.get(ruleId) ?? 0;
      rules[ruleId] = {
        emitted: total,
        accepted: hits,
        rate: total === 0 ? 0 : hits / total,
      };
    }
    return { rules };
  }

  return { delivered, mutation, settle, forgetAgent, muted, snapshot };
}
