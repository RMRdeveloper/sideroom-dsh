import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addedLines, diffAdded } from '@/mutations/added-lines.js';

test('added lines diffs a write against the previous content', () => {
  assert.deepEqual(addedLines(null, 'a\n\nb'), ['a', 'b']);
  assert.deepEqual(addedLines('a\nb', 'a\nc'), ['c']);
});

test('added lines diffs an edit between old and new text', () => {
  assert.deepEqual(addedLines('const a = 1', 'const b = 2'), ['const b = 2']);
});

test('a null previous file keeps every non-blank line', () => {
  assert.deepEqual(addedLines(null, 'one\n\n two \nthree'), [
    'one',
    ' two ',
    'three',
  ]);
});

test('blank lines are never reported as additions', () => {
  assert.deepEqual(addedLines('a', '\n  \n\t\nb\n'), ['b']);
});

test('CRLF files are compared line by line', () => {
  assert.deepEqual(addedLines('a\r\nb', 'a\r\nc'), ['c']);
});

test('existing lines are compared after trimming', () => {
  assert.deepEqual(addedLines('  a  \n b', 'a\nb\nc'), ['c']);
});

test('a newly added duplicate of an existing line is still reported', () => {
  assert.deepEqual(addedLines('a', 'a\na'), ['a']);
  assert.deepEqual(
    addedLines('return null;\n', 'return null;\ncatch (e) {\n  return null;\n}\n'),
    ['catch (e) {', '  return null;', '}'],
  );
});

test('diffAdded preserves full context lines alongside exact added indices', () => {
  assert.deepEqual(diffAdded('a\nb\nc', 'a\nx\nb\nc'), {
    added: ['x'],
    contextLines: ['a', 'x', 'b', 'c'],
    addedIndices: [1],
  });
});

test('large diffs fall back to counted multiset matching without dropping duplicates', () => {
  const before = Array.from({ length: 520 }, (_, i) => `old-${String(i)}`).join('\n');
  const after = [
    ...Array.from({ length: 520 }, (_, i) => `new-${String(i)}`),
    'old-0',
    'old-0',
  ].join('\n');
  const added = addedLines(before, after);
  assert.equal(added.length, 521);
  assert.equal(added[added.length - 1], 'old-0');
});

test('an empty result yields no additions', () => {
  assert.deepEqual(addedLines('a\nb', ''), []);
  assert.deepEqual(addedLines('', 'a'), ['a']);
});

test('a line that matches the mutation sentinel is still an addition', () => {
  assert.deepEqual(addedLines(null, 'Stryker was here'), ['Stryker was here']);
});

test('whitespace-only lines are never additions', () => {
  assert.deepEqual(addedLines(null, ' \t '), []);
});

test('diffAdded computes exact LCS matches across interleaved insertions and deletions', () => {
  assert.deepEqual(
    diffAdded(
      'head\ndel1\ndel2\nkeep1\ndel3\nkeep2\ntail',
      'head\nins1\nkeep1\nins2\nins3\nkeep2\ntail',
    ),
    {
      added: ['ins1', 'ins2', 'ins3'],
      contextLines: ['head', 'ins1', 'keep1', 'ins2', 'ins3', 'keep2', 'tail'],
      addedIndices: [1, 3, 4],
    },
  );

  assert.deepEqual(
    diffAdded('a\nb\nc\nd', 'x\ny\na\nz\nc'),
    {
      added: ['x', 'y', 'z'],
      contextLines: ['x', 'y', 'a', 'z', 'c'],
      addedIndices: [0, 1, 3],
    },
  );

  assert.deepEqual(
    diffAdded('p\nq\na\nr\nc', 'a\nx\nc'),
    {
      added: ['x'],
      contextLines: ['a', 'x', 'c'],
      addedIndices: [1],
    },
  );
});

test('diffAdded handles pure deletions, indentation trimming, and middle blank lines', () => {
  assert.deepEqual(diffAdded('a\nb\nc', 'a\nc'), {
    added: [],
    contextLines: ['a', 'c'],
    addedIndices: [],
  });
  assert.deepEqual(diffAdded('a\nb', 'a'), {
    added: [],
    contextLines: ['a'],
    addedIndices: [],
  });
  assert.deepEqual(diffAdded('  a  \n  b  ', 'a\n  x  \n   \nb'), {
    added: ['  x  '],
    contextLines: ['a', '  x  ', '   ', 'b'],
    addedIndices: [1],
  });
});

test('diffAdded multiset fallback counts exact remaining copies above MAX_LCS_CELLS', () => {
  const before = [
    ...Array.from({ length: 500 }, (_, i) => `old-${String(i)}`),
    'dup',
    'dup',
  ].join('\n');
  const after = [
    ...Array.from({ length: 500 }, (_, i) => `new-${String(i)}`),
    'dup',
    'dup',
    'dup',
  ].join('\n');
  const diff = diffAdded(before, after);
  assert.equal(diff.added.length, 501);
  assert.equal(diff.added.filter((line) => line === 'dup').length, 1);

  const fewerDups = [
    ...Array.from({ length: 500 }, (_, i) => `new-${String(i)}`),
    'dup',
  ].join('\n');
  const reduced = diffAdded(before, fewerDups);
  assert.equal(reduced.added.filter((line) => line === 'dup').length, 0);
});
