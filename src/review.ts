import { randomUUID } from 'node:crypto';
import type { UserMessage } from '@deepseek-ai/dsh-llm';
import type {} from '@deepseek-ai/dsh-llm/types';
import type { ReviewSettings } from '@/config.js';
import { RULES, type RuleId } from '@/rules/types.js';

declare module '@deepseek-ai/dsh-llm/types' {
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

export interface OpenFileNotes {
  target: string;
  rules: readonly RuleId[];
}

export interface ReviewSignals {
  hasActionableRuleIssues: boolean;
  hasJevNotes: boolean;
  missingTestsForNonTrivialSource: boolean;
  largeDiffWithoutJev: boolean;
}

export interface CollectReviewSignalsInput {
  sourceFiles: readonly string[];
  mutatedTest: boolean;
  addedSourceLines: number;
  hasTests: boolean;
  openNotes: readonly OpenFileNotes[];
  degradedRules: readonly RuleId[];
  hasJevNotes: boolean;
  semanticReviewed: boolean;
  settings: Pick<
    ReviewSettings,
    'nonTrivialSourceLines' | 'unreviewedDiffLines' | 'unreviewedDiffFiles'
  >;
}
export interface ReviewDetails {
  files?: readonly string[];
  degradedRules?: readonly RuleId[];
  openNotes?: readonly OpenFileNotes[];
  signals?: ReviewSignals;
  jevNotes?: string;
}

export interface NeedsTestSetupInput {
  sourceFiles: readonly string[];
  mutatedTest: boolean;
  addedSourceLines: number;
  settings: Pick<ReviewSettings, 'nonTrivialSourceLines'>;
}

export function needsTestSetup({
  sourceFiles,
  mutatedTest,
  addedSourceLines,
  settings,
}: NeedsTestSetupInput): boolean {
  return (
    settings.nonTrivialSourceLines > 0
    && sourceFiles.length > 0
    && !mutatedTest
    && addedSourceLines >= settings.nonTrivialSourceLines
  );
}

export function collectReviewSignals({
  sourceFiles,
  mutatedTest,
  addedSourceLines,
  hasTests,
  openNotes,
  degradedRules,
  hasJevNotes,
  semanticReviewed,
  settings,
}: CollectReviewSignalsInput): ReviewSignals {
  const hasActionableRuleIssues
    = degradedRules.length > 0 || openNotes.length > 0;
  const missingTestsForNonTrivialSource
    = hasTests
      && needsTestSetup({
        sourceFiles,
        mutatedTest,
        addedSourceLines,
        settings,
      });
  const exceedsFileLimit
    = settings.unreviewedDiffFiles > 0
      && sourceFiles.length >= settings.unreviewedDiffFiles;
  const exceedsLineLimit
    = settings.unreviewedDiffLines > 0
      && addedSourceLines >= settings.unreviewedDiffLines;
  const largeDiffWithoutJev
    = !hasJevNotes && !semanticReviewed && (exceedsFileLimit || exceedsLineLimit);

  return {
    hasActionableRuleIssues,
    hasJevNotes,
    missingTestsForNonTrivialSource,
    largeDiffWithoutJev,
  };
}

export function shouldFireCodeReview(
  signals: ReviewSignals,
  settings: Pick<ReviewSettings, 'skipWhenVerified'>,
): boolean {
  if (!settings.skipWhenVerified) {
    return true;
  }
  return (
    signals.hasActionableRuleIssues
    || signals.hasJevNotes
    || signals.missingTestsForNonTrivialSource
    || signals.largeDiffWithoutJev
  );
}

export function reviewText(details: ReviewDetails = {}): string {
  const review = `Sideroom review — before calling this done:

1. Re-read every file you changed in this run against the guidelines you loaded. Fix only demonstrated violations caused by those changes, keep every requested requirement and existing behavior, and do not refactor unrelated code.
2. Apply rule 20 (Decomposition by intent): names and contracts separate orchestration from coherent implementation details, even with one caller.
3. Reuse checks that already passed after the latest file change, and run only the missing, failed, or out-of-date formatter, linter, type checks, and tests. Report the exact commands and their outcome.`;
  return `${review}${filesBlock(details.files)}${openNotesBlock(details.openNotes)}${degradedBlock(details.degradedRules)}${missingTestsBlock(details.signals)}${largeDiffBlock(details.signals)}${notesBlock(details.jevNotes)}`;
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

function missingTestsBlock(signals: ReviewSignals | undefined): string {
  if (signals?.missingTestsForNonTrivialSource !== true) {
    return '';
  }
  return '\n\nThis run added a non-trivial amount of source code and changed no test file. Check whether the existing tests cover the new behavior, and add or update a test where they do not.';
}

function largeDiffBlock(signals: ReviewSignals | undefined): string {
  if (signals?.largeDiffWithoutJev !== true) {
    return '';
  }
  return '\n\nThis run changed several source files or many lines without a semantic review. Focus on contracts, error handling and decomposition by intent (rule 20), and do not restructure code that this run did not change.';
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
