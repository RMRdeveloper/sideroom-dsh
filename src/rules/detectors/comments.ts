import type { CheckContext, Finding } from '@/rules/types.js';
import { maskCode } from '@/rules/detectors/code-mask.js';
import { addedIndexSet, isAddedLine } from '@/rules/detectors/lines.js';

const STALE_MARKER = /(?:\/\/|#|\/\*)\s*(?:TODO|FIXME|XXX|HACK)\b/i;
const COMMENT_PREFIX = /^(?:\/\/|#)\s*(.*)$/;
const CODE_DECLARATION
  = /^(?:const|let|var|import|export|function|class|def|async\s+function)\s+[A-Za-z_$]/;
const CODE_STATEMENT = /^(?:if|for|while|return|throw|await|try|catch)\b/;

export function detectStaleComments({
  lines,
  language,
  addedIndices,
}: CheckContext): Finding[] {
  const masked = maskCode(lines, {
    keepComments: true,
    hashComments: language === 'python',
  });
  const added = addedIndexSet(addedIndices);
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!isAddedLine(index, added)) {
      continue;
    }
    const inspected = masked[index] ?? '';
    if (STALE_MARKER.test(inspected)) {
      findings.push({ rule: 'stale-comments', line: lines[index].trim() });
    }
  }
  return findings;
}

export function detectCommentedCode({
  lines,
  addedIndices,
}: CheckContext): Finding[] {
  const added = addedIndexSet(addedIndices);
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!isAddedLine(index, added)) {
      continue;
    }
    const trimmed = lines[index].trim();
    const match = COMMENT_PREFIX.exec(trimmed);
    if (match === null) {
      continue;
    }
    const body = match[1].trim();
    if (body === '') {
      continue;
    }
    const declaration = CODE_DECLARATION.test(body);
    const statement = CODE_STATEMENT.test(body) && /[;{)]\s*$/.test(body);
    if (declaration || statement) {
      findings.push({ rule: 'commented-code', line: trimmed });
    }
  }
  return findings;
}
