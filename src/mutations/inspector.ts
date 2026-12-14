import type { ToolErrorInfo } from '@deepseek-ai/dsh-tools';
import type { RulesSettings } from '@/config.js';
import { isMutationTool } from '@/dsh/tool-names.js';
import { GENERAL_LANGUAGE, languageOfPath } from '@/languages.js';
import { isTestPath } from '@/source-path.js';
import type { RunStore } from '@/state/store.js';
import {
  gateDecision,
  type Denial,
  type GateSettings,
  type GateTarget,
} from '@/guidelines/gate.js';
import { collectFindings, evaluate } from '@/rules/index.js';
import {
  blockedFilesReason,
  type BlockedFileEntry,
} from '@/rules/report.js';
import type { Finding } from '@/rules/types.js';
import type { MutationInspection } from '@/mutations/changes.js';
import type { PendingNote, PendingNotes } from '@/mutations/pending-notes.js';

export const RULE_ERROR_INFO: ToolErrorInfo = {
  name: 'SideroomRuleError',
  code: 'SIDEROOM_RULE_BLOCKED',
};

export interface InspectorSettings {
  guidelines: GateSettings;
  rules: RulesSettings;
}

export interface MutationInspectorDeps {
  settings: InspectorSettings;
  store: RunStore;
  notes: PendingNotes;
}

export interface MutationInspector {
  inspect(call: MutationInspection): Promise<Denial | null>;
}

interface RuleOutcome {
  blockedFiles: BlockedFileEntry[];
  notes: PendingNote[];
}

export function createMutationInspector({
  settings,
  store,
  notes,
}: MutationInspectorDeps): MutationInspector {
  function targetsOf(call: MutationInspection): GateTarget[] {
    return call.changes
      .filter((change) => change.path !== '')
      .map((change) => ({
        target: change.path,
        language: languageOfPath(change.path),
      }));
  }

  function inspectRules(call: MutationInspection): RuleOutcome {
    const outcome: RuleOutcome = {
      blockedFiles: [],
      notes: [],
    };
    const collected: Array<{ path: string; findings: Finding[] }> = [];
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
        findings: collectFindings({
          lines: change.contextLines ?? change.added,
          language,
          testFile: isTestPath(change.path),
          ...(change.addedIndices === undefined
            ? {}
            : { addedIndices: change.addedIndices }),
        }),
      });
    }
    if (collected.length === 0) {
      return outcome;
    }
    const evaluation = evaluate({
      findings: collected.flatMap((entry) => entry.findings),
      config: settings.rules,
      breaker: store.breaker,
      agentId: call.agentId,
    });
    const blockedRules = new Set(evaluation.blocks.map((finding) => finding.rule));
    const degradedRules = new Set(
      evaluation.notes
        .filter((finding) => finding.degraded === true)
        .map((finding) => finding.rule),
    );
    const notedRules = new Set(
      evaluation.notes
        .filter((finding) => finding.degraded !== true && finding.advisory !== true)
        .map((finding) => finding.rule),
    );
    const hintedRules = new Set(
      evaluation.notes
        .filter((finding) => finding.advisory === true)
        .map((finding) => finding.rule),
    );
    for (const entry of collected) {
      const fileBlocks = entry.findings.filter((finding) =>
        blockedRules.has(finding.rule),
      );
      if (fileBlocks.length > 0) {
        outcome.blockedFiles.push({ filePath: entry.path, blocks: fileBlocks });
      }
      const fileNotes: Finding[] = [];
      for (const finding of entry.findings) {
        if (degradedRules.has(finding.rule)) {
          fileNotes.push({ ...finding, degraded: true });
        } else if (notedRules.has(finding.rule)) {
          fileNotes.push(finding);
        } else if (hintedRules.has(finding.rule)) {
          fileNotes.push({ ...finding, advisory: true });
        }
      }
      if (fileNotes.length > 0) {
        outcome.notes.push({ target: entry.path, notes: fileNotes });
      }
    }
    if (outcome.blockedFiles.length === 0) {
      for (const rule of degradedRules) {
        store.markDegraded(call.agentId, rule);
      }
    }
    return outcome;
  }

  function decide(call: MutationInspection): Denial | null {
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
    if (outcome.blockedFiles.length > 0) {
      return {
        kind: 'deny',
        reason: blockedFilesReason({
          toolName: call.toolName,
          files: outcome.blockedFiles,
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

  function inspect(call: MutationInspection): Promise<Denial | null> {
    return Promise.resolve(decide(call));
  }

  return { inspect };
}
