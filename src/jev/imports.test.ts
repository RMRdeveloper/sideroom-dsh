import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  collectModuleImports,
  importProbePaths,
  importsTarget,
  modulePath,
} from '@/jev/imports.js';

test('collectModuleImports extracts imports across TypeScript, Python, Rust, PHP, Java, and Go', () => {
  const ts = collectModuleImports({
    path: 'src/app.ts',
    body: [
      'import { a } from \'./local\';',
      'import { b } from \'@/shared/util\';',
      '// import { ignored } from \'./commented\';',
    ].join('\n'),
    aliases: [{ prefix: '@/', suffix: '', wildcard: true, targets: ['src/*'] }],
  });
  assert.deepEqual([...ts], ['src/local', 'src/shared/util']);

  const py = collectModuleImports({
    path: 'pkg/sub/mod.py',
    body: 'from ..core import helpers\nfrom .local import run\n',
  });
  assert.deepEqual([...py], ['pkg/core', 'pkg/sub/local']);

  const rs = collectModuleImports({
    path: 'crates/app/src/main.rs',
    body: 'use crate::config::load;\nmod util;\n',
  });
  assert.deepEqual([...rs], ['crates/app/src/config/load', 'crates/app/src/util']);

  const php = collectModuleImports({
    path: 'app/Http/Controller.php',
    body: 'require_once __DIR__ . "/../Support/Helper.php";\n',
  });
  assert.deepEqual([...php], ['app/Support/Helper']);

  const java = collectModuleImports({
    path: 'src/main/java/com/acme/App.java',
    body: 'import com.acme.OrderService;\n',
  });
  assert.equal(importsTarget(java, 'src/main/java/com/acme/OrderService.java'), true);
  assert.equal(importsTarget(java, 'src/main/java/com/acme/Other.java'), false);

  const go = collectModuleImports({
    path: 'cmd/app/main.go',
    body: 'import (\n  "github.com/acme/repo/internal/auth"\n)\n',
  });
  assert.equal(importsTarget(go, 'pkg/internal/auth/token.go'), true);
  assert.equal(importsTarget(go, 'pkg/internal/billing/invoice.go'), false);
});

test('importProbePaths and modulePath handle extensions and index stems', () => {
  assert.equal(modulePath('src/lib/index.ts'), 'src/lib');
  assert.equal(modulePath('src/app.ts'), 'src/app');
  assert.equal(modulePath('src/README'), 'src/README');
  assert.deepEqual(importProbePaths('src/app.ts'), ['src/app.ts']);
  const probes = importProbePaths('src/lib');
  assert.ok(probes.includes('src/lib.ts'));
  assert.ok(probes.includes('src/lib/index.ts'));
  assert.ok(probes.includes('src/lib/mod.rs'));
  assert.ok(probes.includes('src/lib/__init__.py'));
});

test('collectModuleImports reads relative imports for source languages', () => {
  assert.deepEqual(
    [...collectModuleImports({
      path: 'src/app.ts',
      body: 'import x from \'./util\';\nimport \'./side-effect\';\nconst y = require(\'./legacy\');',
    })],
    ['src/util', 'src/side-effect', 'src/legacy'],
  );
  assert.deepEqual(
    [...collectModuleImports({ path: 'README.md', body: 'import x from \'./util\';' })],
    [],
  );
  assert.deepEqual(
    [...collectModuleImports({ path: 'pkg/mod.py', body: 'from .util import x\n' })],
    ['pkg/util'],
  );
});

test('a relative python import with a parent step resolves', () => {
  assert.deepEqual(
    [...collectModuleImports({ path: 'pkg/sub/mod.py', body: 'from ..pkg import x\n' })],
    ['pkg/pkg'],
  );
});

test('collectModuleImports resolves exact aliases, suffix wildcards, and rejects non-matching specifiers', () => {
  const aliases = [
    { prefix: '@app', suffix: '', wildcard: false, targets: ['src/app.ts'] },
    { prefix: '@/', suffix: '.js', wildcard: true, targets: ['src/*.ts'] },
  ];
  const body = [
    'import a from "@app";',
    'import b from "@app/other";',
    'import c from "@/util.js";',
    'import d from "@/util.css";',
    'import e from "@/.js";',
    'import f from "@/";',
  ].join('\n');
  assert.deepEqual(
    collectModuleImports({ path: 'src/entry.ts', body, aliases }),
    new Set(['src/app', 'src/util', 'src/.ts']),
  );
  assert.deepEqual(
    collectModuleImports({ path: 'src/entry.ts', body: 'import a from "@app";', aliases: [] }),
    new Set(),
  );
  assert.deepEqual(
    collectModuleImports({ path: 'src/entry.ts', body: 'import a from "@app";' }),
    new Set(),
  );
});
