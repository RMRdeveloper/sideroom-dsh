import { stringArgument } from '../dsh/arguments.js';
import { ASK_USER_QUESTION_TOOL, EXIT_PLAN_MODE_TOOL, TODO_WRITE_TOOL, isShellTool, } from '../dsh/tool-names.js';
import { formatJevNotes } from '../jev/model.js';
import { formatPlanNotes } from '../jev/plan.js';
import { completedItems, formatQuestionnaireNotes, formatTodoNotes, readQuestionnaire, readTodoList, } from '../jev/workflow.js';
import { isMutationCall, } from '../mutations/changes.js';
import { reportError } from '../report.js';
import { reviewMessage, reviewText, } from '../review.js';
import { notesText } from '../rules/report.js';
function isAborted(signal) {
    return signal?.aborted === true;
}
export function createTurnCoordinator({ settings, store, checks, notes, inspector, jev, inspectMutation, workingDirectoryOf, warn, }) {
    const previousTodos = new Map();
    const pendingPaths = new Map();
    function clearPendingPathsForAgent(agentId) {
        for (const [callId, entry] of pendingPaths) {
            if (entry.agentId === agentId) {
                pendingPaths.delete(callId);
            }
        }
    }
    function beginStep({ agentId, turn }) {
        if (agentId !== undefined) {
            store.beginTurn(agentId, turn);
            checks.beginTurn(agentId, turn);
            jev.beginTurn(agentId, turn);
            notes.beginTurn(agentId, turn);
            return;
        }
        notes.clear();
    }
    function disposeAgent(agentId) {
        store.forgetAgent(agentId);
        checks.forgetAgent(agentId);
        jev.forgetAgent(agentId);
        notes.forgetAgent(agentId);
        previousTodos.delete(agentId);
        clearPendingPathsForAgent(agentId);
    }
    async function beforeTool({ exec, next, }) {
        if (isAborted(exec.signal)) {
            return { kind: 'cancel' };
        }
        try {
            const inspection = await inspectMutation(exec);
            if (isAborted(exec.signal)) {
                return { kind: 'cancel' };
            }
            if (inspection !== null) {
                const denial = await inspector.inspect(inspection);
                if (denial !== null) {
                    return denial;
                }
                const paths = inspection.changes
                    .map((change) => change.path)
                    .filter((path) => path !== '');
                if (paths.length > 0) {
                    pendingPaths.set(inspection.callId, {
                        agentId: inspection.agentId,
                        paths,
                    });
                }
                if (settings.review.enabled) {
                    jev.observe({
                        agentId: inspection.agentId,
                        callId: inspection.callId,
                        toolName: inspection.toolName,
                        changes: inspection.changes,
                    });
                }
            }
            else if (exec.agent !== undefined
                && settings.checks.enabled
                && isShellTool(exec.name)) {
                await checks.startShell({
                    agentId: String(exec.agent.id),
                    callId: String(exec.callId),
                    cwd: workingDirectoryOf(exec),
                    commandLine: stringArgument(exec.arguments, 'command'),
                    signal: exec.signal,
                });
            }
        }
        catch (error) {
            reportError(error, warn);
        }
        if (isAborted(exec.signal)) {
            return { kind: 'cancel' };
        }
        return next();
    }
    async function afterTool({ exec, result, decision, }) {
        const callId = String(exec.callId);
        const pending = notes.take(callId);
        const touchedPaths = pendingPaths.get(callId)?.paths ?? [];
        pendingPaths.delete(callId);
        try {
            return await augment({ exec, result, decision, pending, touchedPaths });
        }
        catch (error) {
            reportError(error, warn);
            return decision;
        }
    }
    async function augment({ exec, result, decision, pending, touchedPaths, }) {
        const agentId = exec.agent === undefined ? null : String(exec.agent.id);
        const mutation = isMutationCall(exec.name, exec.arguments);
        if (decision.kind !== 'accept') {
            if (agentId !== null && settings.review.enabled && mutation) {
                await completeMutation({
                    agentId,
                    callId: String(exec.callId),
                    cwd: workingDirectoryOf(exec),
                    succeeded: false,
                });
            }
            return decision;
        }
        const succeeded = result.isError === false;
        const cwd = agentId === null ? '' : workingDirectoryOf(exec);
        if (agentId !== null) {
            await recordToolOutcome({
                agentId,
                callId: String(exec.callId),
                toolName: exec.name,
                cwd,
                mutation,
                succeeded,
                touchedPaths,
            });
        }
        if ('value' in decision) {
            return decision;
        }
        const additions = [];
        if (pending !== undefined && succeeded) {
            additions.push({
                type: 'text',
                text: pending
                    .map((entry) => notesText({ notes: entry.notes, filePath: entry.target }))
                    .join('\n\n'),
            });
        }
        if (agentId !== null && succeeded && !isAborted(exec.signal)) {
            const workflowAdditions = await collectWorkflowNotes({
                agentId,
                cwd,
                exec,
            });
            additions.push(...workflowAdditions);
        }
        if (additions.length === 0) {
            return decision;
        }
        return {
            kind: 'accept',
            content: [...(decision.content ?? result.content ?? []), ...additions],
            ...(decision.additionalContexts === undefined
                ? {}
                : { additionalContexts: decision.additionalContexts }),
        };
    }
    async function recordToolOutcome({ agentId, callId, toolName, cwd, mutation, succeeded, touchedPaths, }) {
        if (settings.checks.enabled) {
            if (mutation) {
                if (succeeded) {
                    checks.observeMutation(agentId, cwd);
                }
            }
            else if (isShellTool(toolName)) {
                checks.observeShell({ agentId, callId, cwd, succeeded });
            }
        }
        if (!settings.review.enabled || !mutation) {
            return;
        }
        if (succeeded) {
            store.armReview(agentId, cwd, touchedPaths);
        }
        await completeMutation({ agentId, callId, cwd, succeeded });
    }
    async function completeMutation(input) {
        try {
            await jev.complete(input);
        }
        catch (error) {
            reportError(error, warn);
        }
    }
    async function collectWorkflowNotes({ agentId, cwd, exec, }) {
        const blocks = [];
        if (exec.name === ASK_USER_QUESTION_TOOL) {
            await appendSafe(blocks, async () => {
                const questions = readQuestionnaire(exec.arguments);
                if (questions === undefined) {
                    return undefined;
                }
                const found = await jev.reviewQuestionnaire({
                    agentId,
                    questions,
                    signal: exec.signal,
                });
                return found.length > 0 ? formatQuestionnaireNotes(found) : undefined;
            });
        }
        if (exec.name === TODO_WRITE_TOOL) {
            await appendSafe(blocks, async () => {
                const nextTodos = readTodoList(exec.arguments);
                if (nextTodos === undefined) {
                    return undefined;
                }
                const completed = completedItems(previousTodos.get(agentId) ?? [], nextTodos);
                previousTodos.set(agentId, nextTodos);
                const check = checks.outcomeOf(agentId, cwd);
                if (completed.length === 0 || check.status !== 'failed') {
                    return undefined;
                }
                const found = await jev.reviewTodos({
                    agentId,
                    items: completed,
                    check,
                    signal: exec.signal,
                });
                return found.length > 0 ? formatTodoNotes(found) : undefined;
            });
        }
        if (exec.name === EXIT_PLAN_MODE_TOOL) {
            await appendSafe(blocks, async () => {
                const planText = stringArgument(exec.arguments, 'plan');
                if (planText.trim() === '') {
                    return undefined;
                }
                const found = await jev.reviewPlan({
                    agentId,
                    cwd,
                    plan: planText,
                    signal: exec.signal,
                });
                return found.length > 0 ? formatPlanNotes(found) : undefined;
            });
        }
        return blocks;
    }
    async function appendSafe(blocks, loadText) {
        try {
            const text = await loadText();
            if (text !== undefined) {
                blocks.push({ type: 'text', text });
            }
        }
        catch (error) {
            reportError(error, warn);
        }
    }
    async function refreshAllChecks({ agentId, cwds, signal, }) {
        if (!settings.checks.enabled) {
            return;
        }
        await Promise.all(cwds.map(async (cwd) => {
            try {
                await checks.refresh({ agentId, cwd, signal });
            }
            catch (error) {
                reportError(error, warn);
            }
        }));
    }
    async function drainJev() {
        try {
            await jev.drain(settings.jev.timeoutMs + 500);
        }
        catch (error) {
            reportError(error, warn);
        }
    }
    async function beforeTurnStop({ agent, signal, }) {
        const agentId = String(agent.id);
        const pending = store.pendingReview(agentId);
        if (pending === null || signal.aborted) {
            return;
        }
        await Promise.all([
            refreshAllChecks({ agentId, cwds: pending.cwds, signal }),
            drainJev(),
        ]);
        if (signal.aborted) {
            return;
        }
        const directoryChecks = pending.cwds.map((cwd) => ({
            cwd,
            ...checks.statusOf(agentId, cwd),
        }));
        const jevNotes = jev.notesFor(agentId);
        jev.recordDelivered(agentId, jevNotes);
        store.markReviewSent(agentId);
        const allVerified = directoryChecks.every((entry) => entry.command !== null && entry.green);
        if (settings.review.skipWhenVerified
            && allVerified
            && jevNotes.length === 0
            && pending.degradedRules.length === 0) {
            return;
        }
        const jevText = jevNotes.length > 0 ? formatJevNotes(jevNotes) : undefined;
        const primaryCheck = checks.statusOf(agentId, pending.cwd);
        try {
            agent.steer(reviewMessage(reviewText(primaryCheck, jevText, {
                checks: directoryChecks,
                files: pending.files,
                degradedRules: pending.degradedRules,
            })));
        }
        catch (error) {
            reportError(error, warn);
        }
    }
    return {
        beginStep,
        disposeAgent,
        beforeTool,
        afterTool,
        beforeTurnStop,
        reportJev: () => jev.report(),
        dispose: () => {
            pendingPaths.clear();
            jev.cancel();
        },
    };
}
