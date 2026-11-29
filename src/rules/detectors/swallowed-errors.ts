import type { CheckContext, Finding } from '@/rules/types.js';
import { maskCode } from '@/rules/detectors/code-mask.js';
import {
  addedIndexSet,
  blockBody,
  indentedBlockBody,
  isAddedLine,
  isBlank,
} from '@/rules/detectors/lines.js';

interface FindingLines {
  lines: readonly string[];
  masked: readonly string[];
  added: ReadonlySet<number> | null;
}

const PYTHON_SWALLOW = /^(?:pass|continue|return\s+None)\s*$/;
const NON_EMPTY_STRING = /'[^']+'|"[^"]+"|`[^`]+`/;

function pythonFindings({
  lines,
  masked,
  added,
}: FindingLines): Finding[] {
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!isAddedLine(index, added)) {
      continue;
    }
    const code = (masked[index] ?? '').trim();
    const header = /^except\b[^:]*:(.*)$/.exec(code);
    if (header === null) {
      continue;
    }
    const trimmed = lines[index].trim();
    const inline = header[1].trim();
    if (inline !== '') {
      if (PYTHON_SWALLOW.test(inline)) {
        findings.push({ rule: 'swallowed-errors', line: trimmed });
      }
      continue;
    }
    const body = indentedBlockBody({
      rawLines: lines,
      maskedLines: masked,
      headerIndex: index,
    });
    if (
      body.length === 0
      || body.every((entry) => PYTHON_SWALLOW.test(entry))
    ) {
      findings.push({ rule: 'swallowed-errors', line: trimmed });
    }
  }
  return findings;
}

function goFindings({
  lines,
  masked,
  added,
}: FindingLines): Finding[] {
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!isAddedLine(index, added)) {
      continue;
    }
    const code = (masked[index] ?? '').trim();
    const trimmed = lines[index].trim();
    if (/^if\s+err\s*!=\s*nil\s*\{\s*\}\s*$/.test(code)) {
      findings.push({ rule: 'swallowed-errors', line: trimmed });
      continue;
    }
    if (!/^if\s+err\s*!=\s*nil\s*\{\s*$/.test(code)) {
      continue;
    }
    const body = blockBody(masked, index + 1);
    if (body.length > 0 && body.every((entry) => entry === '_ = err')) {
      findings.push({ rule: 'swallowed-errors', line: trimmed });
    }
  }
  return findings;
}

function rustFindings({
  lines,
  masked,
  added,
}: FindingLines): Finding[] {
  const findings: Finding[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!isAddedLine(index, added)) {
      continue;
    }
    const code = (masked[index] ?? '').trim();
    if (isBlank(code)) {
      continue;
    }
    const discardedBinding = /^let\s+_\s*=/.test(code);
    const discardedOk
      = /^(?!let\b|return\b|const\b|static\b)[^=]*\.ok\(\)\s*;\s*$/.test(code);
    if (discardedBinding || discardedOk) {
      findings.push({ rule: 'swallowed-errors', line: lines[index].trim() });
    }
  }
  return findings;
}

const EMPTY_OR_DEFAULT
  = /catch\s*(?:\([^)]*\))?\s*\{\s*(?:return(?:\s+(?:null|undefined|false|0))?\s*;?\s*)?\}\s*;?\s*$/;
const OPENS_BLOCK = /catch\s*(?:\([^)]*\))?\s*\{\s*$/;
const PROMISE_SWALLOW
  = /\.catch\(\s*(?:\(\s*\w*\s*\)\s*=>|\(\s*\)\s*=>)\s*(?:\{\s*\}|null|undefined|false)\s*\)/;
const RETURN_SWALLOW = /^return\s+(?:null|undefined|false|void|0)\s*;?$/;
const ONLY_LOG_OUTPUT = /^console\.(?:log|debug|info|warn|error)\(.*\);?$/;

function isEmptyOrDefaultCatch(maskedLine: string, rawLine: string): boolean {
  if (!EMPTY_OR_DEFAULT.test(maskedLine)) {
    return false;
  }
  return !NON_EMPTY_STRING.test(rawLine);
}

function braceFindings({
  lines,
  masked,
  added,
}: FindingLines): Finding[] {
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
    if (isEmptyOrDefaultCatch(code, trimmed) || PROMISE_SWALLOW.test(code)) {
      findings.push({ rule: 'swallowed-errors', line: trimmed });
      continue;
    }
    if (!OPENS_BLOCK.test(code)) {
      continue;
    }
    const body = blockBody(masked, index + 1);
    if (body.length === 0) {
      findings.push({ rule: 'swallowed-errors', line: trimmed });
      continue;
    }
    if (body.every((entry) => RETURN_SWALLOW.test(entry))) {
      findings.push({ rule: 'swallowed-errors', line: trimmed });
      continue;
    }
    if (body.every((entry) => ONLY_LOG_OUTPUT.test(entry))) {
      findings.push({ rule: 'swallowed-errors', line: trimmed });
    }
  }
  return findings;
}

export function detectSwallowedErrors({
  lines,
  language,
  addedIndices,
}: CheckContext): Finding[] {
  const masked = maskCode(lines, {
    keepComments: false,
    hashComments: language === 'python',
  });
  const added = addedIndexSet(addedIndices);
  if (language === 'python') {
    return pythonFindings({ lines, masked, added });
  }
  if (language === 'go') {
    return goFindings({ lines, masked, added });
  }
  if (language === 'rust') {
    return rustFindings({ lines, masked, added });
  }
  return braceFindings({ lines, masked, added });
}
