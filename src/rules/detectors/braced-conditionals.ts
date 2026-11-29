import { usesBraces } from '@/languages.js';
import type { CheckContext, Finding } from '@/rules/types.js';
import { maskCode } from '@/rules/detectors/code-mask.js';
import {
  addedIndexSet,
  closingParenAcrossLines,
  isAddedLine,
  isBlank,
  nextMeaningful,
} from '@/rules/detectors/lines.js';

interface ConditionalMatch {
  endLine: number;
  remainder: string;
}

function conditionalRemainder({
  masked,
  lineIndex,
}: {
  masked: readonly string[];
  lineIndex: number;
}): ConditionalMatch | null {
  const rawMasked = masked[lineIndex] ?? '';
  const lead = /^\s*(?:\}+\s*)?(?:if|for|while)\s*\(/.exec(rawMasked);
  if (lead === null) {
    return null;
  }
  const openColumn = lead[0].length - 1;
  const close = closingParenAcrossLines({
    lines: masked,
    startLine: lineIndex,
    openColumn,
  });
  if (close === null) {
    return null;
  }
  const closingLine = masked[close.lineIndex] ?? '';
  return {
    endLine: close.lineIndex,
    remainder: closingLine.slice(close.column + 1).trim(),
  };
}

function elseRemainder(statement: string): string | null {
  const match = /^else\b(.*)$/.exec(statement);
  return match === null ? null : match[1].trim();
}

function hasAddedInRange({
  start,
  end,
  added,
}: {
  start: number;
  end: number;
  added: ReadonlySet<number> | null;
}): boolean {
  if (added === null) {
    return true;
  }
  for (let index = start; index <= end; index += 1) {
    if (added.has(index)) {
      return true;
    }
  }
  return false;
}

function bodyBindsWithoutBraces({
  remainder,
  lines,
  index,
}: {
  remainder: string;
  lines: string[];
  index: number;
}): boolean {
  if (remainder.startsWith('{')) {
    return false;
  }
  if (remainder !== '') {
    return true;
  }
  const following = nextMeaningful(lines, index + 1);
  return following !== null && !following.startsWith('{');
}

export function detectBracedConditionals({
  lines,
  language,
  addedIndices,
}: CheckContext): Finding[] {
  if (!usesBraces(language)) {
    return [];
  }
  const masked = maskCode(lines, { keepComments: false });
  const added = addedIndexSet(addedIndices);
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const code = (masked[index] ?? '').trim();
    if (isBlank(code)) {
      continue;
    }
    const trimmed = lines[index].trim();
    const conditional = conditionalRemainder({ masked, lineIndex: index });
    if (conditional !== null) {
      if (
        hasAddedInRange({ start: index, end: conditional.endLine, added })
        && bodyBindsWithoutBraces({
          remainder: conditional.remainder,
          lines: masked,
          index: conditional.endLine,
        })
      ) {
        findings.push({ rule: 'braced-conditionals', line: trimmed });
      }
      continue;
    }
    if (!isAddedLine(index, added)) {
      continue;
    }
    const statement = code.replace(/^\}+\s*/, '');
    const alternative = elseRemainder(statement);
    if (alternative === null) {
      continue;
    }
    if (alternative === '') {
      const following = nextMeaningful(masked, index + 1);
      if (
        following !== null
        && !following.startsWith('{')
        && !following.startsWith('if')
      ) {
        findings.push({ rule: 'braced-conditionals', line: trimmed });
      }
      continue;
    }
    if (!alternative.startsWith('{') && !alternative.startsWith('if')) {
      findings.push({ rule: 'braced-conditionals', line: trimmed });
    }
  }
  return findings;
}
