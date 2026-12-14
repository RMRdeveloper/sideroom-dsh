import type { JevFailure } from '@/jev/client.js';
import { findingKey, type JevNote } from '@/jev/model.js';
import { JEV_STATUS, type JevStatus } from '@/shared/jev-contract.js';

export { JEV_STATUS, type JevStatus };

export const JEV_TRANSIENT_FAILURE_LIMIT = 3;

export interface JevState {
  halted: JevStatus | undefined;
  transientFailures: number;
  rateLimitedThisTurn: boolean;
  lastModel: string | undefined;
  lastKeyFingerprint: string | undefined;
  calls: number;
  turns: Map<string, number>;
  noted: Map<string, Set<string>>;
  reviewed: Map<string, Set<string>>;
  notes: Map<string, JevNote[]>;
}

export function createJevState(): JevState {
  return {
    halted: undefined,
    transientFailures: 0,
    rateLimitedThisTurn: false,
    lastModel: undefined,
    lastKeyFingerprint: undefined,
    calls: 0,
    turns: new Map(),
    noted: new Map(),
    reviewed: new Map(),
    notes: new Map(),
  };
}

export function beginTurn(
  state: JevState,
  agentId: string,
  turn: number,
): void {
  if (state.turns.get(agentId) === turn) {
    return;
  }
  state.turns.set(agentId, turn);
  state.rateLimitedThisTurn = false;
  state.noted.set(agentId, new Set());
  state.reviewed.set(agentId, new Set());
  state.notes.set(agentId, []);
}

export function shouldCall(state: JevState): boolean {
  return (
    state.halted === undefined
    && !state.rateLimitedThisTurn
    && state.transientFailures < JEV_TRANSIENT_FAILURE_LIMIT
  );
}

export function statusOf(state: JevState): JevStatus {
  if (state.halted !== undefined) {
    return state.halted;
  }
  if (state.rateLimitedThisTurn) {
    return JEV_STATUS.rateLimited;
  }
  return state.transientFailures > 0
    ? JEV_STATUS.unavailable
    : JEV_STATUS.ready;
}

export function registerFailure(state: JevState, failure: JevFailure): void {
  if (failure === 'cancelled') {
    return;
  }
  if (failure === 'rateLimited') {
    state.rateLimitedThisTurn = true;
    return;
  }
  if (failure === 'quota') {
    state.halted = JEV_STATUS.quota;
    return;
  }
  if (failure === 'auth') {
    state.halted = JEV_STATUS.auth;
    return;
  }
  state.transientFailures += 1;
  if (state.transientFailures >= JEV_TRANSIENT_FAILURE_LIMIT) {
    state.halted = JEV_STATUS.unavailable;
  }
}

export function registerSuccess(state: JevState): void {
  state.halted = undefined;
  state.transientFailures = 0;
}

export function syncKeyFingerprint(
  state: JevState,
  fingerprint: string,
): void {
  if (
    state.halted === JEV_STATUS.auth
    && state.lastKeyFingerprint !== undefined
    && state.lastKeyFingerprint !== fingerprint
  ) {
    state.halted = undefined;
  }
  state.lastKeyFingerprint = fingerprint;
}

export function markNoted(
  state: JevState,
  agentId: string,
  note: JevNote,
): boolean {
  const noted = state.noted.get(agentId) ?? new Set<string>();
  state.noted.set(agentId, noted);
  const key = findingKey(note.path, note.ruleId);
  if (noted.has(key)) {
    return false;
  }
  noted.add(key);
  return true;
}

export function rememberNote(
  state: JevState,
  agentId: string,
  note: JevNote,
): boolean {
  if (!markNoted(state, agentId, note)) {
    return false;
  }
  const notes = state.notes.get(agentId) ?? [];
  state.notes.set(agentId, notes);
  notes.push(note);
  return true;
}

export function markReviewed(
  state: JevState,
  agentId: string,
  path: string,
): void {
  let reviewed = state.reviewed.get(agentId);
  if (reviewed === undefined) {
    reviewed = new Set<string>();
    state.reviewed.set(agentId, reviewed);
  }
  reviewed.add(path);
}

export function clearReviewed(
  state: JevState,
  agentId: string,
  path: string,
): void {
  state.reviewed.get(agentId)?.delete(path);
}

export function hasReviewedPath(
  state: JevState,
  agentId: string,
  path: string,
): boolean {
  return state.reviewed.get(agentId)?.has(path) === true;
}

export function clearNotesForPath(
  state: JevState,
  agentId: string,
  path: string,
): void {
  const notes = state.notes.get(agentId);
  const noted = state.noted.get(agentId);
  if (notes !== undefined) {
    const kept: JevNote[] = [];
    for (const note of notes) {
      const dependsOnPath
        = note.path === path || note.dependencies?.includes(path) === true;
      if (dependsOnPath) {
        noted?.delete(findingKey(note.path, note.ruleId));
        continue;
      }
      kept.push(note);
    }
    state.notes.set(agentId, kept);
  }
  if (noted !== undefined) {
    const prefix = `${path}#`;
    for (const key of noted) {
      if (key.startsWith(prefix)) {
        noted.delete(key);
      }
    }
  }
}

export function forgetAgent(state: JevState, agentId: string): void {
  state.turns.delete(agentId);
  state.noted.delete(agentId);
  state.reviewed.delete(agentId);
  state.notes.delete(agentId);
}

export function takeNotes(state: JevState, agentId: string): JevNote[] {
  const notes = state.notes.get(agentId) ?? [];
  state.notes.set(agentId, []);
  return [...notes].sort(
    (left, right) => right.probability - left.probability,
  );
}

export function clearSession(state: JevState): void {
  state.halted = undefined;
  state.transientFailures = 0;
  state.rateLimitedThisTurn = false;
  state.lastKeyFingerprint = undefined;
  state.calls = 0;
  state.turns.clear();
  state.noted.clear();
  state.reviewed.clear();
  state.notes.clear();
}
