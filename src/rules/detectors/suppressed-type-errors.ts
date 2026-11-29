import type { CheckContext, Finding } from '@/rules/types.js';
import { maskCode } from '@/rules/detectors/code-mask.js';
import { addedIndexSet, isAddedLine } from '@/rules/detectors/lines.js';

const SUPPRESSED = /(?:\/\/|\/\*)\s*@ts-(?:ignore|nocheck)\b/;

export function detectSuppressedTypeErrors({
  lines,
  language,
  addedIndices,
}: CheckContext): Finding[] {
  if (language !== 'typescript') {
    return [];
  }
  const masked = maskCode(lines, { keepComments: true });
  const added = addedIndexSet(addedIndices);
  const findings: Finding[] = [];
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
