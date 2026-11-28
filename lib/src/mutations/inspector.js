import { isMutationTool } from '../dsh/tool-names.js';
import { GENERAL_LANGUAGE, languageOfPath } from '../languages.js';
import { gateDecision, } from '../guidelines/gate.js';
import { collectFindings, evaluate } from '../rules/index.js';
import { blockedReason } from '../rules/report.js';
export const RULE_ERROR_INFO = {
    name: 'SideroomRuleError',
    code: 'SIDEROOM_RULE_BLOCKED',
};
export function createMutationInspector({ settings, store, notes, }) {
    function targetsOf(call) {
        return call.changes
            .filter((change) => change.path !== '')
            .map((change) => ({
            target: change.path,
            language: languageOfPath(change.path),
        }));
    }
    function inspectRules(call) {
        const outcome = {
            blockedFilePath: null,
            blocks: [],
            notes: [],
        };
        const collected = [];
        for (const change of call.changes) {
            if (change.path === '' || change.added.length === 0) {
                continue;
            }
            const language = languageOfPath(change.path);
            if (language === GENERAL_LANGUAGE) {
                continue;
            }
            collected.push({
                path: change.path,
                findings: collectFindings({ lines: change.added, language }),
            });
        }
        const blockingSet = new Set(settings.rules.blocking);
        const ordered = [
            ...collected.filter((entry) => entry.findings.some((finding) => blockingSet.has(finding.rule))),
            ...collected.filter((entry) => !entry.findings.some((finding) => blockingSet.has(finding.rule))),
        ];
        for (const entry of ordered) {
            const evaluation = evaluate({
                findings: entry.findings,
                config: settings.rules,
                breaker: store.breaker,
                agentId: call.agentId,
            });
            if (evaluation.blocks.length > 0) {
                outcome.blockedFilePath = entry.path;
                outcome.blocks = evaluation.blocks;
                return outcome;
            }
            if (evaluation.notes.length > 0) {
                for (const finding of evaluation.notes) {
                    if (finding.degraded === true) {
                        store.markDegraded(call.agentId, finding.rule);
                    }
                }
                outcome.notes.push({ target: entry.path, notes: evaluation.notes });
            }
        }
        return outcome;
    }
    function decide(call) {
        if (!isMutationTool(call.toolName)) {
            return null;
        }
        const targets = targetsOf(call);
        if (targets.length === 0) {
            return null;
        }
        const denial = gateDecision({
            store,
            settings: settings.guidelines,
            agentId: call.agentId,
            toolName: call.toolName,
            targets,
        });
        if (denial !== null || !settings.rules.enabled) {
            return denial;
        }
        const outcome = inspectRules(call);
        if (outcome.blockedFilePath !== null) {
            return {
                kind: 'deny',
                reason: blockedReason({
                    toolName: call.toolName,
                    filePath: outcome.blockedFilePath,
                    blocks: outcome.blocks,
                }),
                info: RULE_ERROR_INFO,
            };
        }
        if (outcome.notes.length > 0) {
            notes.rememberForAgent({
                agentId: call.agentId,
                callId: call.callId,
                notes: outcome.notes,
            });
        }
        return null;
    }
    function inspect(call) {
        return Promise.resolve(decide(call));
    }
    return { inspect };
}
