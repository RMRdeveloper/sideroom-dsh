export const CALIBRATION_MIN_SAMPLES = 10;
export const CALIBRATION_ACCEPTANCE_FLOOR = 0.2;
const ACCEPTANCE_WINDOW_TURNS = 1;
const DEFAULT_AGENT = '';
export function createJevMetrics() {
    const emitted = new Map();
    const accepted = new Map();
    let pending = [];
    function delivered({ notes, turn, agentId = DEFAULT_AGENT, }) {
        for (const note of notes) {
            emitted.set(note.ruleId, (emitted.get(note.ruleId) ?? 0) + 1);
            pending.push({ agentId, path: note.path, ruleId: note.ruleId, turn });
        }
    }
    function mutation({ path, turn, agentId = DEFAULT_AGENT, }) {
        const kept = [];
        for (const entry of pending) {
            if (entry.agentId === agentId && entry.path === path && turn >= entry.turn) {
                accepted.set(entry.ruleId, (accepted.get(entry.ruleId) ?? 0) + 1);
                continue;
            }
            kept.push(entry);
        }
        pending = kept;
    }
    function settle(turn, agentId = DEFAULT_AGENT) {
        pending = pending.filter((entry) => entry.agentId !== agentId
            || entry.turn >= turn - ACCEPTANCE_WINDOW_TURNS);
    }
    function forgetAgent(agentId) {
        pending = pending.filter((entry) => entry.agentId !== agentId);
    }
    function muted(minSamples = CALIBRATION_MIN_SAMPLES, floor = CALIBRATION_ACCEPTANCE_FLOOR) {
        const rules = new Set();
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
    function snapshot() {
        const rules = {};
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
