import { RULES } from './types.js';
const LABELS = {
    blocked: 'blocked',
    note: 'note',
    hint: 'hint',
    degraded: 'note (rule keeps firing)',
};
export function describeFinding(finding, label = 'note') {
    const meta = RULES[finding.rule];
    const identifier = meta.number === null ? `rule ${meta.name}` : `rule ${meta.number} ${meta.name}`;
    return `- [${LABELS[label]}] ${identifier}: ${meta.fix}. Line: \`${finding.line}\``;
}
export function blockedReason({ toolName, filePath, blocks, }) {
    const lines = blocks
        .map((finding) => describeFinding(finding, 'blocked'))
        .join('\n');
    const plural = blocks.length === 1 ? '' : 's';
    return `Sideroom blocked this ${toolName} of ${filePath}: the lines you added break ${blocks.length} guideline rule${plural}.
${lines}
Fix those lines and retry the same call. A rule that keeps firing degrades to a note instead of blocking again.`;
}
export function blockedFilesReason({ toolName, files, }) {
    if (files.length === 1) {
        return blockedReason({
            toolName,
            filePath: files[0].filePath,
            blocks: files[0].blocks,
        });
    }
    const total = files.reduce((sum, entry) => sum + entry.blocks.length, 0);
    const plural = total === 1 ? '' : 's';
    const sections = files.map((entry) => {
        const lines = entry.blocks
            .map((finding) => describeFinding(finding, 'blocked'))
            .join('\n');
        return `${entry.filePath}:\n${lines}`;
    });
    return `Sideroom blocked this ${toolName} across ${files.length} files: the lines you added break ${total} guideline rule${plural}.
${sections.join('\n')}
Fix those lines and retry the same call. A rule that keeps firing degrades to a note instead of blocking again.`;
}
export function notesText({ notes, filePath }) {
    const lines = notes
        .map((finding) => {
        if (finding.degraded === true) {
            return describeFinding(finding, 'degraded');
        }
        return describeFinding(finding, finding.advisory === true ? 'hint' : 'note');
    })
        .join('\n');
    return `Sideroom notes for ${filePath}:
${lines}`;
}
