import { usesBraces } from '@/languages.js';
import type { CheckContext, Finding } from '@/rules/types.js';
import { maskCode } from '@/rules/detectors/code-mask.js';
import {
  closingParen,
  isBlank,
  nextMeaningful,
} from '@/rules/detectors/lines.js';

function conditionalRemainder(statement: string): string | null {
  const lead = /^(?:if|for|while)\s*\(/.exec(statement);
  if (lead === null) {
    return null;
  }
  const close = closingParen(statement, lead[0].length - 1);
  if (close === -1) {
    return null;
  }
  return statement.slice(close + 1).trim();
}

function elseRemainder(statement: string): string | null {
  const match = /^else\b(.*)$/.exec(statement);
  return match === null ? null : match[1].trim();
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
}: CheckContext): Finding[] {
  if (!usesBraces(language)) {
    return [];
  }
  const masked = maskCode(lines, { keepComments: false });
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    const code = (masked[index] ?? '').trim();
    if (isBlank(code)) {
      continue;
    }
    const trimmed = lines[index].trim();
    const statement = code.replace(/^\}+\s*/, '');
    const conditional = conditionalRemainder(statement);
    if (conditional !== null) {
      if (bodyBindsWithoutBraces({ remainder: conditional, lines: masked, index })) {
        findings.push({ rule: 'braced-conditionals', line: trimmed });
      }
      continue;
    }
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
