export function createPendingNotes() {
    const entries = new Map();
    const turns = new Map();
    function beginTurn(agentId, turn) {
        if (turns.get(agentId) === turn) {
            return;
        }
        turns.set(agentId, turn);
        clear(agentId);
    }
    function remember(callId, notes) {
        entries.set(callId, { agentId: undefined, notes: [...notes] });
    }
    function rememberForAgent({ agentId, callId, notes, }) {
        entries.set(callId, { agentId, notes: [...notes] });
    }
    function take(callId) {
        const entry = entries.get(callId);
        entries.delete(callId);
        return entry?.notes;
    }
    function clear(agentId) {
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
    function forgetAgent(agentId) {
        turns.delete(agentId);
        clear(agentId);
    }
    return { beginTurn, remember, rememberForAgent, take, clear, forgetAgent };
}
