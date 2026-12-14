import { isSourcePath, isTestPath } from '../source-path.js';
export function createRunStore({ guidelinesTtlTurns = 0, reviewMaxPasses = 1, } = {}) {
    const runs = new Map();
    function runFor(agentId) {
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
    function resetPendingState(run) {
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
    function beginTurn(agentId, turn) {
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
    function markLoaded(agentId, slot) {
        const run = runFor(agentId);
        run.loaded.set(slot, run.turn);
    }
    function isLoaded(agentId, slot) {
        return runFor(agentId).loaded.has(slot);
    }
    function invalidateGuidelines(agentId) {
        const run = runs.get(agentId);
        if (run !== undefined) {
            run.loaded.clear();
        }
    }
    function armReview({ agentId, cwd, files = [], mutations, }) {
        const run = runFor(agentId);
        if (run.reviewPasses >= reviewMaxPasses) {
            return;
        }
        const entries = mutations ?? files.map((path) => ({ path, addedLines: 0 }));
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
    function markDegraded(agentId, rule) {
        runFor(agentId).degradedRules.add(rule);
    }
    function recordOpenNotes({ agentId, target, rules, }) {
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
    function clearOpenNotes(agentId, target) {
        runs.get(agentId)?.openNotes.delete(target);
    }
    function pendingReview(agentId, maxPassesOverride) {
        const run = runFor(agentId);
        const limit = maxPassesOverride ?? reviewMaxPasses;
        if (!run.reviewArmed
            || run.reviewPasses >= limit
            || run.reviewCwd === null) {
            return null;
        }
        const openNotes = [];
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
    function clearPendingReview(agentId) {
        const run = runs.get(agentId);
        if (run !== undefined) {
            resetPendingState(run);
        }
    }
    function markReviewSent(agentId) {
        const run = runFor(agentId);
        resetPendingState(run);
        run.reviewPasses += 1;
    }
    function breaker(agentId, rule) {
        const run = runFor(agentId);
        let counter = run.breakers.get(rule);
        if (counter === undefined) {
            counter = { blocks: 0, clean: 0 };
            run.breakers.set(rule, counter);
        }
        return counter;
    }
    function forgetAgent(agentId) {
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
