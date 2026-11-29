import { randomUUID } from 'node:crypto';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import type { CheckOutcomeStatus } from '@/checks/status.js';
import { RULES, type RuleId } from '@/rules/types.js';

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'sideroom-review': {
      kind: 'sideroom-review';
    };
    'sideroom-notes': {
      kind: 'sideroom-notes';
      form: 'notice';
      summary: string;
    };
  }
}

const CONTEXT_SUMMARY_MAX_CHARS = 120;

export interface ReviewCheck {
  command: string | null;
  green: boolean;
  status?: CheckOutcomeStatus;
}

export interface DirectoryReviewCheck extends ReviewCheck {
  cwd: string;
}

export interface OpenFileNotes {
  target: string;
  rules: readonly RuleId[];
}

export interface ReviewDetails {
  checks?: readonly DirectoryReviewCheck[];
  files?: readonly string[];
  degradedRules?: readonly RuleId[];
  openNotes?: readonly OpenFileNotes[];
}

export function reviewText(
  { command, green, status }: ReviewCheck,
  jevNotes?: string,
  details?: ReviewDetails,
): string {
  const review = `Sideroom review — before calling this done:

1. Re-read every file you changed in this run against the guidelines you loaded. Structural rules
   3, 4, 7, 8, 9, 10 and 20 and architectural rules 11-18 need judgment, not a linter.
2. Run the project formatter, linter, type checks, and tests that apply to the files you touched.
3. Report the exact commands and their outcome. If a check fails, fix it before you finish.`;
  const checksSection = details?.checks !== undefined && details.checks.length > 1
    ? multiCheckLines(details.checks)
    : checkLine({ command, green, status });
  return `${review}${filesBlock(details?.files)}${openNotesBlock(details?.openNotes)}${degradedBlock(details?.degradedRules)}${checksSection}${notesBlock(jevNotes)}`;
}

function filesBlock(files: readonly string[] | undefined): string {
  if (files === undefined || files.length === 0) {
    return '';
  }
  const unique = [...new Set(files)].sort();
  return `\n\nChanged files this turn: ${unique.map((file) => `\`${file}\``).join(', ')}.`;
}

function openNotesBlock(openNotes: readonly OpenFileNotes[] | undefined): string {
  if (openNotes === undefined || openNotes.length === 0) {
    return '';
  }
  const lines = [...openNotes]
    .sort((left, right) => (left.target < right.target ? -1 : left.target > right.target ? 1 : 0))
    .map((entry) => {
      const labels = [...new Set(entry.rules)].map((id) => RULES[id].name).join(', ');
      return `- \`${entry.target}\`: ${labels}`;
    });
  return `\n\nUnresolved mechanical notes this turn (verify or fix):\n${lines.join('\n')}`;
}

function degradedBlock(rules: readonly RuleId[] | undefined): string {
  if (rules === undefined || rules.length === 0) {
    return '';
  }
  const labels = rules.map((id) => RULES[id].name);
  return `\n\nRules degraded by circuit breaker this turn (re-check manually): ${labels.join(', ')}.`;
}

function checkLine({ command, green, status }: ReviewCheck): string {
  if (green && command !== null) {
    return `

Checks already green this run: \`${command}\`. Reuse that result instead of running it again; rerun only what this edit could have affected.`;
  }
  if (status === 'failed' && command !== null) {
    return `

Last check failed: \`${command}\`. Fix the failure and rerun it before finishing.`;
  }
  if (command !== null) {
    return `

Detected check command: \`${command}\`.`;
  }
  return '';
}

function multiCheckLines(checks: readonly DirectoryReviewCheck[]): string {
  const lines: string[] = [];
  for (const entry of checks) {
    if (entry.command === null) {
      continue;
    }
    const status = entry.green
      ? 'green'
      : entry.status === 'failed'
        ? 'failed'
        : 'not yet green';
    lines.push(`- \`${entry.cwd}\`: \`${entry.command}\` (${status})`);
  }
  if (lines.length === 0) {
    return '';
  }
  return `\n\nProject checks by directory:\n${lines.join('\n')}`;
}

function notesBlock(jevNotes: string | undefined): string {
  if (jevNotes === undefined || jevNotes === '') {
    return '';
  }
  return `\n\n${jevNotes}`;
}

function boundSummary(summary: string): string {
  const compact = summary.replace(/\s+/g, ' ').trim();
  if (compact.length <= CONTEXT_SUMMARY_MAX_CHARS) {
    return compact;
  }
  return `${compact.slice(0, CONTEXT_SUMMARY_MAX_CHARS - 1)}…`;
}

export function reviewMessage(text: string): UserMessage {
  const content = Object.freeze([
    Object.freeze({ type: 'text' as const, text }),
  ]);
  const message: UserMessage = {
    id: randomUUID() as UserMessage['id'],
    role: 'user',
    content,
    source: Object.freeze({ kind: 'sideroom-review' as const }),
  };
  return Object.freeze(message);
}

export function notesMessage({
  text,
  summary,
}: {
  text: string;
  summary: string;
}): UserMessage {
  const content = Object.freeze([
    Object.freeze({ type: 'text' as const, text }),
  ]);
  const message: UserMessage = {
    id: randomUUID() as UserMessage['id'],
    role: 'user',
    content,
    source: Object.freeze({
      kind: 'sideroom-notes' as const,
      form: 'notice' as const,
      summary: boundSummary(summary),
    }),
  };
  return Object.freeze(message);
}
