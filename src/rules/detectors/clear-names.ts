import type { CheckContext, Finding } from '@/rules/types.js';
import { maskCode } from '@/rules/detectors/code-mask.js';
import {
  addedIndexSet,
  isAddedLine,
  isBlank,
} from '@/rules/detectors/lines.js';

const VAGUE_NAMES: ReadonlySet<string> = new Set([
  'data',
  'info',
  'temp',
  'tmp',
  'result',
  'obj',
  'val',
  'x',
  'arr',
]);

const DECLARATION
  = /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*[:=]/;
const FUNCTION_HEADER
  = /^(?:export\s+)?(?:async\s+)?function\s*[A-Za-z_$\w]*\s*\(([^)]*)\)/;
const PYTHON_FUNCTION
  = /^(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(([^)]*)\)/;

function parameterNames(header: string): string[] {
  return header
    .split(',')
    .map((parameter) => parameter.split(/[:=]/)[0].trim().replace(/^\*+/, ''))
    .filter((name) => name !== '');
}

export function detectClearNames({
  lines,
  language,
  addedIndices,
}: CheckContext): Finding[] {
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
    const trimmed = lines[index].trim();
    const declared = DECLARATION.exec(code);
    if (declared !== null && VAGUE_NAMES.has(declared[1])) {
      findings.push({ rule: 'clear-names', line: trimmed });
      continue;
    }
    const parameters
      = language === 'python'
        ? PYTHON_FUNCTION.exec(code)
        : FUNCTION_HEADER.exec(code);
    if (parameters === null) {
      continue;
    }
    if (parameterNames(parameters[1]).some((name) => VAGUE_NAMES.has(name))) {
      findings.push({ rule: 'clear-names', line: trimmed });
    }
  }
  return findings;
}
