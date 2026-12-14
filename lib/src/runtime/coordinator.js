import { stringArgument } from '../dsh/arguments.js';
import { isPlanApprovedResult, isPlanRevisionResult, } from '../dsh/execution.js';
import { isSubagent } from '../dsh/services.js';
import { ASK_USER_QUESTION_TOOL, EXIT_PLAN_MODE_TOOL, TODO_WRITE_TOOL, } from '../dsh/tool-names.js';
import { detectTestSetup } from '../test-setup.js';
import { formatJevNotes } from '../jev/model.js';
import { formatPlanNotes } from '../jev/plan.js';
import { completedItems, formatQuestionnaireNotes, formatTodoNotes, readQuestionnaire, readTodoList, } from '../jev/workflow.js';
import { isMutationCall, } from '../mutations/changes.js';
import { reportError } from '../report.js';
import { collectReviewSignals, needsTestSetup, notesMessage, reviewMessage, reviewText, shouldFireCodeReview, } from '../review.js';
import { notesText } from '../rules/report.js';
function isAborted(signal) {
    return signal?.aborted === true;
}
export function createTurnCoordinator({ settings, store, notes, inspector, jev, inspectMutation, workingDirectoryOf, hasTestSetup = detectTestSetup, warn, }) {
    const previousTodos = new Map();
    const pendingMutations = new Map();
    function clearPendingMutationsForAgent(agentId) {
        for (const [callId, entry] of pendingMutations) {
            if (entry.agentId === agentId) {
                pendingMutations.delete(callId);
            }
        }
    }
    function beginStep({ agentId, turn }) {
        if (agentId !== undefined) {
            store.beginTurn(agentId, turn);
            jev.beginTurn(agentId, turn);
            notes.beginTurn(agentId, turn);
            return;
        }
        notes.clear();
    }
    function invalidateGuidelines(agentId) {
        store.invalidateGuidelines(agentId);
    }
    function disposeAgent(agentId) {
        store.forgetAgent(agentId);
        jev.forgetAgent(agentId);
        notes.forgetAgent(agentId);
        previousTodos.delete(agentId);
        clearPendingMutationsForAgent(agentId);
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
                const mutations = inspection.changes
                    .filter((change) => change.path !== '')
                    .map((change) => ({
                    path: change.path,
                    addedLines: change.added.length,
                }));
                if (mutations.length > 0) {
                    pendingMutations.set(inspection.callId, {
                        agentId: inspection.agentId,
                        mutations,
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
        const touchedMutations = pendingMutations.get(callId)?.mutations ?? [];
        pendingMutations.delete(callId);
        try {
            return await augment({ exec, result, decision, pending, touchedMutations });
        }
        catch (error) {
            reportError(error, warn);
            return decision;
        }
    }
    async function augment({ exec, result, decision, pending, touchedMutations, }) {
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
                cwd,
                mutation,
                succeeded,
                touchedMutations,
                pending,
            });
        }
        const additions = [];
        if (pending !== undefined && succeeded) {
            const targets = pending.map((entry) => entry.target).join(', ');
            additions.push({
                text: pending
                    .map((entry) => notesText({ notes: entry.notes, filePath: entry.target }))
                    .join('\n\n'),
                summary: `Sideroom notes for ${targets}`,
            });
        }
        if (agentId !== null && !isAborted(exec.signal)) {
            const workflowAdditions = await collectWorkflowNotes({
                agentId,
                cwd,
                exec,
                result,
                succeeded,
            });
            additions.push(...workflowAdditions);
        }
        if (additions.length === 0) {
            return decision;
        }
        if ('value' in decision && decision.value !== undefined) {
            const extraContexts = additions.map((entry) => notesMessage({ text: entry.text, summary: entry.summary }));
            return {
                kind: 'accept',
                value: decision.value,
                additionalContexts: [
                    ...(decision.additionalContexts ?? []),
                    ...extraContexts,
                ],
            };
        }
        if (exec.parent !== undefined) {
            const extraContexts = additions.map((entry) => notesMessage({ text: entry.text, summary: entry.summary }));
            return {
                kind: 'accept',
                ...(decision.content === undefined ? {} : { content: decision.content }),
                additionalContexts: [
                    ...(decision.additionalContexts ?? []),
                    ...extraContexts,
                ],
            };
        }
        return {
            kind: 'accept',
            content: [
                ...(decision.content ?? result.content ?? []),
                ...additions.map((entry) => ({
                    type: 'text',
                    text: entry.text,
                })),
            ],
            ...(decision.additionalContexts === undefined
                ? {}
                : { additionalContexts: decision.additionalContexts }),
        };
    }
    async function recordToolOutcome({ agentId, callId, cwd, mutation, succeeded, touchedMutations, pending, }) {
        if (mutation && succeeded) {
            for (const touched of touchedMutations) {
                store.clearOpenNotes(agentId, touched.path);
            }
            if (pending !== undefined) {
                for (const entry of pending) {
                    const actionable = entry.notes
                        .filter((finding) => finding.advisory !== true)
                        .map((finding) => finding.rule);
                    if (actionable.length > 0) {
                        store.recordOpenNotes({
                            agentId,
                            target: entry.target,
                            rules: actionable,
                        });
                    }
                }
            }
        }
        if (!settings.review.enabled || !mutation) {
            return;
        }
        if (succeeded) {
            store.armReview({ agentId, cwd, mutations: touchedMutations });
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
    async function collectWorkflowNotes({ agentId, cwd, exec, result, succeeded, }) {
        const loads = [];
        if (exec.name === ASK_USER_QUESTION_TOOL
            && succeeded
            && settings.jev.reviewQuestions) {
            loads.push({
                summary: 'Sideroom Jev questionnaire review',
                load: async () => {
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
                },
            });
        }
        if (exec.name === TODO_WRITE_TOOL
            && succeeded
            && settings.jev.reviewWorkflows) {
            loads.push({
                summary: 'Sideroom Jev task review',
                load: async () => {
                    const nextTodos = readTodoList(exec.arguments);
                    if (nextTodos === undefined) {
                        return undefined;
                    }
                    const completed = completedItems(previousTodos.get(agentId) ?? [], nextTodos);
                    previousTodos.set(agentId, nextTodos);
                    if (completed.length === 0) {
                        return undefined;
                    }
                    const found = await jev.reviewTodos({
                        agentId,
                        items: completed,
                        signal: exec.signal,
                    });
                    return found.length > 0 ? formatTodoNotes(found) : undefined;
                },
            });
        }
        if (exec.name === EXIT_PLAN_MODE_TOOL
            && ((succeeded && !isPlanApprovedResult(result)) || isPlanRevisionResult(result))) {
            loads.push({
                summary: 'Sideroom Jev plan review',
                load: async () => {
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
                },
            });
        }
        const collected = await Promise.all(loads.map((entry) => safeNote(entry)));
        return collected.filter((entry) => entry !== undefined);
    }
    async function safeNote({ summary, load, }) {
        try {
            const text = await load();
            return text === undefined ? undefined : { text, summary };
        }
        catch (error) {
            reportError(error, warn);
            return undefined;
        }
    }
    async function drainJev(signal) {
        try {
            await jev.drain(settings.jev.timeoutMs + 500, signal);
        }
        catch (error) {
            reportError(error, warn);
        }
    }
    async function anyTestSetup(cwds) {
        const results = await Promise.all(cwds.map(async (cwd) => {
            try {
                return await hasTestSetup(cwd);
            }
            catch (error) {
                reportError(error, warn);
                return false;
            }
        }));
        return results.some((found) => found);
    }
    async function beforeTurnStop({ agent, signal, }) {
        const subagent = isSubagent(agent);
        if (subagent && settings.review.subagents === 'off') {
            return;
        }
        const maxPassesOverride = subagent && settings.review.subagents === 'once'
            ? Math.min(1, settings.review.maxPasses)
            : undefined;
        const agentId = String(agent.id);
        const pending = store.pendingReview(agentId, maxPassesOverride);
        if (pending === null || signal.aborted) {
            return;
        }
        await drainJev(signal);
        if (signal.aborted) {
            return;
        }
        const jevNotes = jev.notesFor(agentId);
        const semanticReviewed = jev.hasReviewed(agentId, pending.sourceFiles);
        const hasTests = needsTestSetup({
            sourceFiles: pending.sourceFiles,
            mutatedTest: pending.mutatedTest,
            addedSourceLines: pending.addedSourceLines,
            settings: settings.review,
        })
            ? await anyTestSetup(pending.cwds)
            : false;
        if (signal.aborted) {
            return;
        }
        const signals = collectReviewSignals({
            sourceFiles: pending.sourceFiles,
            mutatedTest: pending.mutatedTest,
            addedSourceLines: pending.addedSourceLines,
            hasTests,
            openNotes: pending.openNotes,
            degradedRules: pending.degradedRules,
            hasJevNotes: jevNotes.length > 0,
            semanticReviewed,
            settings: settings.review,
        });
        if (!shouldFireCodeReview(signals, settings.review)) {
            store.clearPendingReview(agentId);
            return;
        }
        jev.recordDelivered(agentId, jevNotes);
        store.markReviewSent(agentId);
        const jevText = jevNotes.length > 0 ? formatJevNotes(jevNotes) : undefined;
        try {
            agent.steer(reviewMessage(reviewText({
                files: pending.files,
                degradedRules: pending.degradedRules,
                openNotes: pending.openNotes,
                signals,
                jevNotes: jevText,
            })));
        }
        catch (error) {
            reportError(error, warn);
        }
    }
    return {
        beginStep,
        invalidateGuidelines,
        disposeAgent,
        beforeTool,
        afterTool,
        beforeTurnStop,
        reportJev: () => jev.report(),
        dispose: () => {
            pendingMutations.clear();
            jev.cancel();
        },
    };
}
