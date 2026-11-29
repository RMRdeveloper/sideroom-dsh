import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  addedIndexSet,
  blockBody,
  closingParen,
  closingParenAcrossLines,
  indentedBlockBody,
  isAddedLine,
  isBlank,
  isLineComment,
  nextMeaningful,
} from '@/rules/detectors/lines.js';

test('blank lines are detected', () => {
  assert.equal(isBlank(''), true);
  assert.equal(isBlank('   '), true);
  assert.equal(isBlank('\t'), true);
  assert.equal(isBlank('x'), false);
});

test('line comments start with a slash pair or a hash', () => {
  assert.equal(isLineComment('// note'), true);
  assert.equal(isLineComment('# note'), true);
  assert.equal(isLineComment('/* note'), false);
  assert.equal(isLineComment('code // note'), false);
});

test('closingParen finds the matching parenthesis', () => {
  assert.equal(closingParen('f(a)', 1), 3);
  assert.equal(closingParen('f(g(a))', 1), 6);
  assert.equal(closingParen('f(a', 1), -1);
  assert.equal(closingParen('f)', 1), -1);
});

test('nextMeaningful skips blank lines', () => {
  assert.equal(nextMeaningful(['', '  ', 'value'], 0), 'value');
  assert.equal(nextMeaningful(['value'], 0), 'value');
  assert.equal(nextMeaningful(['', '  '], 0), null);
  assert.equal(nextMeaningful(['first', 'second'], 1), 'second');
});

test('blockBody collects meaningful lines until a closing brace', () => {
  assert.deepEqual(
    blockBody(['  one', '', '  // comment', '  * doc', '  two', '}'], 0),
    ['one', 'two'],
  );
});

test('blockBody stops at the first closing brace', () => {
  assert.deepEqual(blockBody(['  one', '  }', '  two'], 0), ['one']);
});

test('blockBody can return an empty body', () => {
  assert.deepEqual(blockBody(['  // only', '}'], 0), []);
  assert.deepEqual(blockBody([], 0), []);
});

test('blockBody tracks nested braces instead of stopping early', () => {
  assert.deepEqual(
    blockBody(
      [
        '  if (shouldLog) {',
        '    log(error);',
        '  }',
        '  throw error;',
        '}',
      ],
      0,
    ),
    ['if (shouldLog) {', 'log(error);', '}', 'throw error;'],
  );
  assert.deepEqual(blockBody(['  return null; }'], 0), ['return null;']);
});

test('indentedBlockBody stops at dedented Python lines', () => {
  const raw = [
    '    except ValueError:',
    '        pass',
    '    return fallback',
  ];
  assert.deepEqual(
    indentedBlockBody({ rawLines: raw, maskedLines: raw, headerIndex: 0 }),
    ['pass'],
  );
  const withTab = ['\texcept ValueError:', '\t\tpass', '\treturn x'];
  assert.deepEqual(
    indentedBlockBody({ rawLines: withTab, maskedLines: withTab, headerIndex: 0 }),
    ['pass'],
  );
});

test('closingParenAcrossLines finds matching parens across multiple lines', () => {
  assert.deepEqual(
    closingParenAcrossLines({
      lines: ['if (', '  ready && (count > 0)', ') return;'],
      startLine: 0,
      openColumn: 3,
    }),
    { lineIndex: 2, column: 0 },
  );
  assert.equal(
    closingParenAcrossLines({
      lines: ['if (', '  ready'],
      startLine: 0,
      openColumn: 3,
    }),
    null,
  );
});

test('addedIndexSet and isAddedLine filter indices when provided', () => {
  assert.equal(addedIndexSet(undefined), null);
  assert.equal(isAddedLine(5, null), true);
  const set = addedIndexSet([1, 3]);
  assert.equal(isAddedLine(1, set), true);
  assert.equal(isAddedLine(2, set), false);
});
