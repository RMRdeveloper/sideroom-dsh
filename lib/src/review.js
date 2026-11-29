import { randomUUID } from 'node:crypto';
import { RULES } from './rules/types.js';
const CONTEXT_SUMMARY_MAX_CHARS = 120;
export function reviewText({ command, green, status }, jevNotes, details) {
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
function checkLine({ command, green, status }) {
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
function multiCheckLines(checks) {
    const lines = [];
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
