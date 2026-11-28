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
  remember(callId: string, notes: readonly PendingNote[]): void;
  rememberForAgent(input: AgentPendingNotesInput): void;
  take(callId: string): PendingNote[] | undefined;
  clear(agentId?: string): void;
}

interface StoredPendingNotes {
  agentId: string | undefined;
  notes: PendingNote[];
}

export function createPendingNotes(): PendingNotes {
  const entries = new Map<string, StoredPendingNotes>();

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

  return { remember, rememberForAgent, take, clear };
}
