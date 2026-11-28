import { randomUUID } from 'node:crypto';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import { RULES, type RuleId } from '@/rules/types.js';

declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    'sideroom-review': {
      kind: 'sideroom-review';
    };
  }
}

export interface ReviewCheck {
  command: string | null;
  green: boolean;
}

export interface DirectoryReviewCheck extends ReviewCheck {
  cwd: string;
}

export interface ReviewDetails {
  checks?: readonly DirectoryReviewCheck[];
  files?: readonly string[];
  degradedRules?: readonly RuleId[];
}

export function reviewText(
  { command, green }: ReviewCheck,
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
    : checkLine({ command, green });
  return `${review}${filesBlock(details?.files)}${degradedBlock(details?.degradedRules)}${checksSection}${notesBlock(jevNotes)}`;
}

function filesBlock(files: readonly string[] | undefined): string {
  if (files === undefined || files.length === 0) {
    return '';
  }
  const unique = [...new Set(files)].sort();
  return `\n\nChanged files this turn: ${unique.map((file) => `\`${file}\``).join(', ')}.`;
}

function degradedBlock(rules: readonly RuleId[] | undefined): string {
  if (rules === undefined || rules.length === 0) {
    return '';
  }
  const labels = rules.map((id) => RULES[id].name);
  return `\n\nRules degraded by circuit breaker this turn (re-check manually): ${labels.join(', ')}.`;
}

function checkLine({ command, green }: ReviewCheck): string {
  if (green && command !== null) {
    return `

Checks already green this run: \`${command}\`. Reuse that result instead of running it again; rerun only what this edit could have affected.`;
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
    const status = entry.green ? 'green' : 'not yet green';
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
