import type { JevKey } from '@/jev/key.js';
import {
  JEV_KEY_SOURCE,
  JEV_NO_MUTED_RULES,
  JEV_OFF_STATUS,
  JEV_REPORT_FIELD,
  JEV_STATUS,
  type JevKeySource,
  type JevReportStatus,
  type JevStatus,
} from '@/shared/jev-contract.js';

export const NO_KEY_SOURCE = JEV_KEY_SOURCE.missing;
export { JEV_OFF_STATUS, type JevKeySource, type JevReportStatus };

export interface JevReportInput {
  enabled: boolean;
  keyEnv: string;
  key: JevKey | undefined;
  model: string;
  cutoff: number;
  gate: number;
  runtime: JevStatus;
  calls: number;
  muted: readonly string[];
}

export interface JevReport {
  enabled: boolean;
  keyEnv: string;
  keySource: JevKeySource;
  model: string;
  status: JevReportStatus;
  calls: number;
  cutoff: number;
  gate: number;
  muted: string[];
}

export function buildJevReport({
  enabled,
  keyEnv,
  key,
  model,
  cutoff,
  gate,
  runtime,
  calls,
  muted,
}: JevReportInput): JevReport {
  return {
    enabled,
    keyEnv,
    keySource: key?.origin ?? NO_KEY_SOURCE,
    model,
    status: reportStatusOf({ enabled, key, runtime }),
    calls,
    cutoff,
    gate,
    muted: [...muted].sort(),
  };
}

function reportStatusOf({
  enabled,
  key,
  runtime,
}: Pick<JevReportInput, 'enabled' | 'key' | 'runtime'>): JevReportStatus {
  if (!enabled) {
    return JEV_OFF_STATUS;
  }
  return key === undefined ? JEV_STATUS.noKey : runtime;
}

export function formatJevReport(report: JevReport): string {
  const lines = [
    'Jev review',
    `${JEV_REPORT_FIELD.enabled}: ${report.enabled}`,
    `${JEV_REPORT_FIELD.keyEnv}: ${report.keyEnv}`,
    `${JEV_REPORT_FIELD.key}: ${report.keySource}`,
    `${JEV_REPORT_FIELD.model}: ${report.model}`,
    `${JEV_REPORT_FIELD.status}: ${report.status}`,
    `${JEV_REPORT_FIELD.calls}: ${report.calls}`,
    `${JEV_REPORT_FIELD.cutoff}: ${report.cutoff}`,
    `${JEV_REPORT_FIELD.gate}: ${report.gate}`,
    `${JEV_REPORT_FIELD.muted}: ${report.muted.length === 0 ? JEV_NO_MUTED_RULES : report.muted.join(', ')}`,
  ];
  const hint = hintFor(report);
  return hint === undefined ? lines.join('\n') : [...lines, hint].join('\n');
}

function hintFor(report: JevReport): string | undefined {
  if (!report.enabled) {
    return 'hint: set jev.enabled to true in the profile config to review changes';
  }
  if (report.keySource === NO_KEY_SOURCE) {
    return `hint: store a key for ${report.keyEnv} or export that environment variable`;
  }
  return undefined;
}
