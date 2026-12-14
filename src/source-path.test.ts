import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCodePath, isSourcePath, isTestPath } from '@/source-path.js';

test('isTestPath recognizes test directories and file naming conventions', () => {
  for (const path of [
    'src/app.test.ts',
    'src/app.spec.tsx',
    'src/app_test.go',
    'pkg/test_auth.py',
    'src/main/OrderTest.java',
    'src/main/OrderTests.java',
    'src/__tests__/helper.ts',
    'tests/fixture.js',
    'test/setup.ts',
    'specs/order.ts',
    'src\\__tests__\\win.ts',
  ]) {
    assert.equal(isTestPath(path), true, path);
  }
  for (const path of ['src/app.ts', 'README.md', 'package.json', 'src/contest.ts']) {
    assert.equal(isTestPath(path), false, path);
  }
});

test('isSourcePath recognizes source extensions and rejects docs or config', () => {
  for (const path of [
    'src/app.ts',
    'src/view.tsx',
    'src/index.mjs',
    'src/main.py',
    'cmd/server.go',
    'src/lib.rs',
    'src/App.java',
    'app/Controller.php',
  ]) {
    assert.equal(isSourcePath(path), true, path);
    assert.equal(isCodePath(path), true, path);
  }
  for (const path of ['README.md', 'package.json', 'cordis.patch.yml', 'notes.txt']) {
    assert.equal(isSourcePath(path), false, path);
    assert.equal(isCodePath(path), false, path);
  }
  assert.equal(isCodePath('tests/fixtures/data.json'), true);
});
