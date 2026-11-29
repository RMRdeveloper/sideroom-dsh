import { commandMatches, detectCheckCommand, } from './detect.js';
export function createCheckTracker() {
    const commands = new Map();
    const directories = new Map();
    const started = new Map();
    const turns = new Map();
    function directoryFor(agentId, cwd) {
        let byDirectory = directories.get(agentId);
        if (byDirectory === undefined) {
            byDirectory = new Map();
            directories.set(agentId, byDirectory);
        }
        let state = byDirectory.get(cwd);
        if (state === undefined) {
            state = {
                command: null,
                commandStale: false,
                green: false,
                version: 0,
                outcome: undefined,
            };
            byDirectory.set(cwd, state);
        }
        return state;
    }
    async function commandFor(cwd) {
        const cached = commands.get(cwd);
        if (cached !== undefined) {
            return cached;
        }
        const detected = await detectCheckCommand(cwd);
        commands.set(cwd, detected);
        return detected;
    }
    function beginTurn(agentId, turn) {
        if (turns.get(agentId) === turn) {
            return;
        }
        turns.set(agentId, turn);
        directories.set(agentId, new Map());
        for (const [callId, record] of started) {
            if (record.agentId === agentId) {
                started.delete(callId);
            }
        }
    }
    async function startShell({ agentId, callId, cwd, commandLine, signal, }) {
        if (isAborted(signal)) {
            return;
        }
        const detected = await commandFor(cwd);
        if (isAborted(signal)
            || detected === null
            || !commandMatches(commandLine, detected.command)) {
            return;
        }
        const state = directoryFor(agentId, cwd);
        state.command = detected.command;
        state.commandStale = false;
        started.set(callId, { agentId, cwd, version: state.version });
    }
    function observeMutation(agentId, cwd) {
        const state = directoryFor(agentId, cwd);
        state.green = false;
        state.outcome = undefined;
        state.version += 1;
        state.commandStale = true;
        commands.delete(cwd);
    }
    function observeShell({ agentId, callId, cwd, succeeded, outcome, }) {
        const record = started.get(callId);
        if (record === undefined) {
            return;
        }
        started.delete(callId);
        if (record.agentId !== agentId || record.cwd !== cwd) {
            return;
        }
        const state = directoryFor(agentId, cwd);
        if (record.version !== state.version) {
            return;
        }
        if (outcome === 'pending') {
            return;
        }
        const passed = outcome !== undefined ? outcome === 'passed' : succeeded === true;
        state.green = passed;
        state.outcome = passed ? 'passed' : 'failed';
    }
    async function refresh({ agentId, cwd, signal, }) {
        if (isAborted(signal)) {
            return;
        }
        const state = directoryFor(agentId, cwd);
        if (state.command !== null && !state.commandStale) {
            return;
        }
        const detected = await commandFor(cwd);
        if (isAborted(signal)) {
            return;
        }
        state.command = detected?.command ?? null;
        state.commandStale = false;
    }
    function statusOf(agentId, cwd) {
        const state = directories.get(agentId)?.get(cwd);
        if (state === undefined) {
            return { command: null, green: false };
        }
        return { command: state.command, green: state.green };
    }
    function outcomeOf(agentId, cwd) {
        const state = directories.get(agentId)?.get(cwd);
        if (state === undefined) {
            return { command: null, status: 'unknown' };
        }
        return { command: state.command, status: state.outcome ?? 'unknown' };
    }
    function forgetAgent(agentId) {
        directories.delete(agentId);
        turns.delete(agentId);
        for (const [callId, record] of started) {
            if (record.agentId === agentId) {
                started.delete(callId);
            }
        }
    }
    return {
        beginTurn,
        startShell,
        observeMutation,
        observeShell,
        refresh,
        statusOf,
        outcomeOf,
        forgetAgent,
    };
}
function isAborted(signal) {
    return signal?.aborted === true;
}
