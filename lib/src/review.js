import { randomUUID } from 'node:crypto';
import { RULES } from './rules/types.js';
const CONTEXT_SUMMARY_MAX_CHARS = 120;
export function needsTestSetup({ sourceFiles, mutatedTest, addedSourceLines, settings, }) {
    return (settings.nonTrivialSourceLines > 0
        && sourceFiles.length > 0
        && !mutatedTest
        && addedSourceLines >= settings.nonTrivialSourceLines);
}
export function collectReviewSignals({ sourceFiles, mutatedTest, addedSourceLines, hasTests, openNotes, degradedRules, hasJevNotes, semanticReviewed, settings, }) {
    const hasActionableRuleIssues = degradedRules.length > 0 || openNotes.length > 0;
    const missingTestsForNonTrivialSource = hasTests
        && needsTestSetup({
            sourceFiles,
            mutatedTest,
            addedSourceLines,
            settings,
        });
    const exceedsFileLimit = settings.unreviewedDiffFiles > 0
        && sourceFiles.length >= settings.unreviewedDiffFiles;
    const exceedsLineLimit = settings.unreviewedDiffLines > 0
        && addedSourceLines >= settings.unreviewedDiffLines;
    const largeDiffWithoutJev = !hasJevNotes && !semanticReviewed && (exceedsFileLimit || exceedsLineLimit);
    return {
        hasActionableRuleIssues,
        hasJevNotes,
        missingTestsForNonTrivialSource,
        largeDiffWithoutJev,
    };
}
export function shouldFireCodeReview(signals, settings) {
    if (!settings.skipWhenVerified) {
        return true;
    }
    return (signals.hasActionableRuleIssues
        || signals.hasJevNotes
        || signals.missingTestsForNonTrivialSource
        || signals.largeDiffWithoutJev);
}
export function reviewText(details = {}) {
    const review = `Sideroom review — before calling this done:

1. Re-read every file you changed in this run against the guidelines you loaded. Fix only demonstrated violations caused by those changes, keep every requested requirement and existing behavior, and do not refactor unrelated code.
2. Apply rule 20 (Decomposition by intent): names and contracts separate orchestration from coherent implementation details, even with one caller.
3. Reuse checks that already passed after the latest file change, and run only the missing, failed, or out-of-date formatter, linter, type checks, and tests. Report the exact commands and their outcome.`;
    return `${review}${filesBlock(details.files)}${openNotesBlock(details.openNotes)}${degradedBlock(details.degradedRules)}${missingTestsBlock(details.signals)}${largeDiffBlock(details.signals)}${notesBlock(details.jevNotes)}`;
}
function filesBlock(files) {
    if (files === undefined || files.length === 0) {
        return '';
    }
    const unique = [...new Set(files)].sort();
    return `\n\nChanged files this turn: ${unique.map((file) => `\`${file}\``).join(', ')}.`;
}
function openNotesBlock(openNotes) {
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
function degradedBlock(rules) {
    if (rules === undefined || rules.length === 0) {
        return '';
    }
    const labels = rules.map((id) => RULES[id].name);
    return `\n\nRules degraded by circuit breaker this turn (re-check manually): ${labels.join(', ')}.`;
}
function missingTestsBlock(signals) {
    if (signals?.missingTestsForNonTrivialSource !== true) {
        return '';
    }
    return '\n\nThis run added a non-trivial amount of source code and changed no test file. Check whether the existing tests cover the new behavior, and add or update a test where they do not.';
}
function largeDiffBlock(signals) {
    if (signals?.largeDiffWithoutJev !== true) {
        return '';
    }
    return '\n\nThis run changed several source files or many lines without a semantic review. Focus on contracts, error handling and decomposition by intent (rule 20), and do not restructure code that this run did not change.';
}
function notesBlock(jevNotes) {
    if (jevNotes === undefined || jevNotes === '') {
        return '';
    }
    return `\n\n${jevNotes}`;
}
function boundSummary(summary) {
    const compact = summary.replace(/\s+/g, ' ').trim();
    if (compact.length <= CONTEXT_SUMMARY_MAX_CHARS) {
        return compact;
    }
    return `${compact.slice(0, CONTEXT_SUMMARY_MAX_CHARS - 1)}…`;
}
export function reviewMessage(text) {
    const content = Object.freeze([
        Object.freeze({ type: 'text', text }),
    ]);
    const message = {
        id: randomUUID(),
        role: 'user',
        content,
        source: Object.freeze({ kind: 'sideroom-review' }),
    };
    return Object.freeze(message);
}
export function notesMessage({ text, summary, }) {
    const content = Object.freeze([
        Object.freeze({ type: 'text', text }),
    ]);
    const message = {
        id: randomUUID(),
        role: 'user',
        content,
        source: Object.freeze({
            kind: 'sideroom-notes',
            form: 'notice',
            summary: boundSummary(summary),
        }),
    };
    return Object.freeze(message);
}
