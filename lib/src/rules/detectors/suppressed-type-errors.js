import { maskCode } from './code-mask.js';
import { addedIndexSet, isAddedLine } from './lines.js';
const SUPPRESSED = /(?:\/\/|\/\*)\s*@ts-(?:ignore|nocheck)\b/;
export function detectSuppressedTypeErrors({ lines, language, addedIndices, }) {
    if (language !== 'typescript') {
        return [];
    }
    const masked = maskCode(lines, { keepComments: true });
    const added = addedIndexSet(addedIndices);
    const findings = [];
    for (let index = 0; index < lines.length; index += 1) {
        if (!isAddedLine(index, added)) {
            continue;
        }
        if (SUPPRESSED.test(masked[index] ?? '')) {
            findings.push({
                rule: 'suppressed-type-errors',
                line: lines[index].trim(),
            });
        }
    }
    return findings;
}
