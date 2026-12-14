import { maskCode } from '@/rules/detectors/code-mask.js';
import {
  addedIndexSet,
  isAddedLine,
  isBlank,
} from '@/rules/detectors/lines.js';
import type { CheckContext, Finding } from '@/rules/types.js';

const FOCUSED_TEST
  = /(?:^|[^\w.$])(?:it|test|describe|context|suite)\.only\s*\(|(?:^|[^\w.$])(?:fit|fdescribe|fcontext)\s*\(/;

export function detectFocusedTests({
  lines,
  language,
  addedIndices,
  testFile,
}: CheckContext): Finding[] {
  if (testFile !== true) {
    return [];
  }
  const masked = maskCode(lines, {
    keepComments: false,
    hashComments: language === 'python',
  });
  const added = addedIndexSet(addedIndices);
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!isAddedLine(index, added)) {
      continue;
    }
    const code = (masked[index] ?? '').trim();
    if (isBlank(code)) {
      continue;
    }
    if (FOCUSED_TEST.test(code)) {
      findings.push({ rule: 'focused-tests', line: lines[index].trim() });
    }
  }
  return findings;
}
