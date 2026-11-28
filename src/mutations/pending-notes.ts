import type { Finding } from '@/rules/types.js';

export interface PendingNote {
  notes: Finding[];
  target: string;
}

export interface AgentPendingNotesInput {
  agentId: string;
  callId: string;
  notes: readonly PendingNote[];
}

export interface PendingNotes {
  beginTurn(agentId: string, turn: number): void;
  remember(callId: string, notes: readonly PendingNote[]): void;
  rememberForAgent(input: AgentPendingNotesInput): void;
  take(callId: string): PendingNote[] | undefined;
  clear(agentId?: string): void;
  forgetAgent(agentId: string): void;
}

interface StoredPendingNotes {
  agentId: string | undefined;
  notes: PendingNote[];
}

export function createPendingNotes(): PendingNotes {
  const entries = new Map<string, StoredPendingNotes>();
  const turns = new Map<string, number>();

  function beginTurn(agentId: string, turn: number): void {
    if (turns.get(agentId) === turn) {
      return;
    }
    turns.set(agentId, turn);
    clear(agentId);
  }

  function remember(callId: string, notes: readonly PendingNote[]): void {
    entries.set(callId, { agentId: undefined, notes: [...notes] });
  }

  function rememberForAgent({
    agentId,
    callId,
    notes,
  }: AgentPendingNotesInput): void {
    entries.set(callId, { agentId, notes: [...notes] });
  }

  function take(callId: string): PendingNote[] | undefined {
    const entry = entries.get(callId);
    entries.delete(callId);
    return entry?.notes;
  }

  function clear(agentId?: string): void {
    if (agentId === undefined) {
      entries.clear();
      return;
    }
    for (const [callId, entry] of entries) {
      if (entry.agentId === agentId) {
        entries.delete(callId);
      }
    }
  }

  function forgetAgent(agentId: string): void {
    turns.delete(agentId);
    clear(agentId);
  }

  return { beginTurn, remember, rememberForAgent, take, clear, forgetAgent };
}
