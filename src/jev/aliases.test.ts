import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseTsconfigAliases } from '@/jev/aliases.js';

test('parseTsconfigAliases parses JSONC wildcard and exact aliases with baseUrl', () => {
  const raw = `{
    // line comment
    "compilerOptions": {
      "baseUrl": "src",
      /* block comment */
      "paths": {
        "@/*": ["./*"],
        "config": ["config/index.ts",],
        "multi*star*": ["ignored/*"],
      },
    },
  }`;
  assert.deepEqual(parseTsconfigAliases(raw), [
    { prefix: '@/', suffix: '', wildcard: true, targets: ['src/*'] },
    { prefix: 'config', suffix: '', wildcard: false, targets: ['src/config/index.ts'] },
  ]);
});

test('parseTsconfigAliases returns empty for missing compilerOptions or paths and throws on invalid JSON', () => {
  assert.deepEqual(parseTsconfigAliases('{}'), []);
  assert.deepEqual(parseTsconfigAliases('{"compilerOptions":{}}'), []);
  assert.throws(
    () => parseTsconfigAliases('{invalid'),
    /invalid tsconfig\.json/,
  );
});

test('parseTsconfigAliases keeps exact and wildcard aliases with a normalized baseUrl', () => {
  const raw = `{
    // path aliases
    "compilerOptions": {
      "baseUrl": ".",
      "paths": {
        "@/*": ["src/*"],
        "@/index.js": ["index.ts"],
      },
    },
  }`;
  assert.deepEqual(parseTsconfigAliases(raw), [
    { prefix: '@/', suffix: '', wildcard: true, targets: ['src/*'] },
    { prefix: '@/index.js', suffix: '', wildcard: false, targets: ['index.ts'] },
  ]);
  assert.deepEqual(parseTsconfigAliases('{}'), []);
});

test('parseTsconfigAliases handles block comments, escapes, baseUrl, and malformed structures', () => {
  const withComments = `{
    /* leading block comment */
    "compilerOptions": {
      "baseUrl": "  packages/app  ",
      "paths": {
        "@/*": ["src/*", "", "   ", 123],
        "@app": ["entry/main.ts"],
        "@/*.js": ["src/*.ts"],
        "@/*/*": ["ignored/*/*"],
        "@empty": ["   "],
        "@bad": "not-an-array",
        "desc": ["http://example.com/\\"quoted\\""],
      },
    },
  }`;
  assert.deepEqual(parseTsconfigAliases(withComments), [
    { prefix: '@/', suffix: '', wildcard: true, targets: ['packages/app/src/*'] },
    { prefix: '@app', suffix: '', wildcard: false, targets: ['packages/app/entry/main.ts'] },
    { prefix: '@/', suffix: '.js', wildcard: true, targets: ['packages/app/src/*.ts'] },
    { prefix: 'desc', suffix: '', wildcard: false, targets: ['packages/app/http:/example.com/"quoted"'] },
  ]);

  assert.deepEqual(parseTsconfigAliases('null'), []);
  assert.deepEqual(parseTsconfigAliases('[]'), []);
  assert.deepEqual(parseTsconfigAliases('123'), []);
  assert.deepEqual(parseTsconfigAliases('{"compilerOptions": null}'), []);
  assert.deepEqual(parseTsconfigAliases('{"compilerOptions": []}'), []);
  assert.deepEqual(parseTsconfigAliases('{"compilerOptions": {"paths": null}}'), []);
  assert.deepEqual(parseTsconfigAliases('{"compilerOptions": {"paths": []}}'), []);
  assert.deepEqual(
    parseTsconfigAliases('{"compilerOptions": {"baseUrl": "   ", "paths": {"@/*": ["src/*"]}}}'),
    [{ prefix: '@/', suffix: '', wildcard: true, targets: ['src/*'] }],
  );
});
