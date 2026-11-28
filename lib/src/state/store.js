export function createRunStore({ guidelinesTtlTurns = 1, reviewMaxPasses = 1, } = {}) {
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
                degradedRules: new Set(),
                breakers: new Map(),
            };
            runs.set(agentId, run);
        }
        return run;
    }
    function beginTurn(agentId, turn) {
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
        run.breakers.clear();
    }
    function markLoaded(agentId, slot) {
        const run = runFor(agentId);
        run.loaded.set(slot, run.turn);
    }
    function isLoaded(agentId, slot) {
        return runFor(agentId).loaded.has(slot);
    }
    function armReview(agentId, cwd, files = []) {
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
    function markDegraded(agentId, rule) {
        runFor(agentId).degradedRules.add(rule);
    }
    function pendingReview(agentId) {
        const run = runFor(agentId);
        if (!run.reviewArmed
            || run.reviewPasses >= reviewMaxPasses
            || run.reviewCwd === null) {
            return null;
        }
        return {
            cwd: run.reviewCwd,
            cwds: [...run.reviewCwds],
            files: [...run.changedFiles],
            degradedRules: [...run.degradedRules],
        };
    }
    function markReviewSent(agentId) {
        const run = runFor(agentId);
        run.reviewArmed = false;
        run.reviewPasses += 1;
        run.reviewCwd = null;
        run.reviewCwds.clear();
        run.changedFiles.clear();
        run.degradedRules.clear();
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
        armReview,
        markDegraded,
        pendingReview,
        markReviewSent,
        breaker,
        forgetAgent,
    };
}
