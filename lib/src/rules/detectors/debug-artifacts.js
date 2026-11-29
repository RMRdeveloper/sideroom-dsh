import { maskCode } from './code-mask.js';
import { addedIndexSet, isAddedLine } from './lines.js';
const DEBUG_PATTERNS = {
    typescript: [/console\.(?:log|debug|trace)\s*\(/, /^\s*debugger\s*;?\s*$/],
    javascript: [/console\.(?:log|debug|trace)\s*\(/, /^\s*debugger\s*;?\s*$/],
    python: [/^\s*print\s*\(/, /\bbreakpoint\(\)/],
    go: [/\bfmt\.Print(?:ln|f)?\(/],
    rust: [/\bdbg!\(/],
    java: [/\bSystem\.out\.print/],
    php: [/\bvar_dump\(|\bdd\(|\bdump\(/],
};
export function detectDebugArtifacts({ lines, language, addedIndices, }) {
    const active = DEBUG_PATTERNS[language] ?? [];
    if (active.length === 0) {
        return [];
    }
    const inspected = maskCode(lines, {
        keepComments: false,
        hashComments: language === 'python',
    });
    const added = addedIndexSet(addedIndices);
    const findings = [];
    for (let index = 0; index < lines.length; index += 1) {
        if (!isAddedLine(index, added)) {
            continue;
        }
        const code = inspected[index] ?? '';
        if (active.some((pattern) => pattern.test(code))) {
            findings.push({ rule: 'debug-artifacts', line: lines[index].trim() });
        }
    }
    return findings;
}
