import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  companionTestPaths,
  createRelatedSource,
  isSensitivePath,
  testedSourcePaths,
  type FsEntryLike,
  type FsTargetLike,
  type RelatedFileSystem,
} from '@/jev/context.js';

function virtualFileSystem(files: Record<string, string>): RelatedFileSystem {
  const directories = new Set<string>(['']);
  for (const path of Object.keys(files)) {
    const parts = path.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      directories.add(parts.slice(0, index).join('/'));
    }
  }
  const targetFor = (path: string): FsTargetLike => ({ targetKey: path });
  return {
    resolve: (path) =>
      Promise.resolve(targetFor(path === '.' ? '' : path.replace(/^\.\//u, ''))),
    stat: (target) => {
      const body = files[target.targetKey];
      if (body !== undefined) {
        return Promise.resolve({ type: 'file', size: body.length });
      }
      return Promise.resolve(
        directories.has(target.targetKey) ? { type: 'directory' } : undefined,
      );
    },
    readText: (target) => {
      const body = files[target.targetKey];
      return body === undefined
        ? Promise.reject(Object.assign(new Error('missing'), {
            code: 'FS_NOT_FOUND',
          }))
        : Promise.resolve(body);
    },
    listDir: (target) => {
      const prefix = target.targetKey === '' ? '' : `${target.targetKey}/`;
      const entries = new Map<string, FsEntryLike>();
      for (const path of Object.keys(files)) {
        if (!path.startsWith(prefix)) {
          continue;
        }
        const rest = path.slice(prefix.length);
        const name = rest.split('/')[0];
        if (name === undefined || name === '') {
          continue;
        }
        const isDirectory = rest.includes('/');
        entries.set(name, {
          name,
          type: isDirectory ? 'directory' : 'file',
          target: targetFor(`${prefix}${name}`),
          size: isDirectory ? undefined : files[`${prefix}${name}`]?.length,
        });
      }
      return Promise.resolve(
        [...entries.values()].sort((left, right) =>
          left.name < right.name ? -1 : 1,
        ),
      );
    },
  };
}

function collector(
  files: Record<string, string>,
  {
    maxFiles = 4,
    scanForConsumers = false,
  }: { maxFiles?: number; scanForConsumers?: boolean } = {},
): ReturnType<typeof createRelatedSource> {
  return createRelatedSource({
    fs: virtualFileSystem(files),
    settings: { maxFiles, scanForConsumers },
  });
}

test('a relative import becomes related source', async () => {
  const source = collector({
    'src/app.ts': 'import { total } from \'./util\';\nexport const doubled = total;\n',
    'src/util.ts': 'export const total = 1;\n',
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { total } from \'./util\';\nexport const doubled = total;\n',
  });
  assert.deepEqual(
    collected.files.map((file) => [file.path, file.relation]),
    [['src/util.ts', 'imported']],
  );
  assert.equal(collected.partial, false);
});

test('a directory import resolves to its index file', async () => {
  const source = collector({
    'src/app.ts': 'import { total } from \'./lib\';\n',
    'src/lib/index.ts': 'export const total = 1;\n',
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { total } from \'./lib\';\n',
  });
  assert.deepEqual(collected.files.map((file) => file.path), ['src/lib/index.ts']);
});

test('a sibling test file becomes related source', async () => {
  const source = collector({
    'src/app.ts': 'export const total = 1;\n',
    'src/app.test.ts': 'assert.equal(total, 1);\n',
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'export const total = 1;\n',
  });
  assert.deepEqual(
    collected.files.map((file) => [file.path, file.relation]),
    [['src/app.test.ts', 'test']],
  );
});

test('consumers are found only when the scan is enabled', async () => {
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/consumer.ts': 'import { total } from \'./app\';\n',
  };
  const off = await collector(files).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(off.files, []);
  const on = await collector(files, { scanForConsumers: true }).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(
    on.files.map((file) => [file.path, file.relation]),
    [['src/consumer.ts', 'consumer']],
  );
});

test('the related list is capped by the configured maximum', async () => {
  const source = collector(
    {
      'src/app.ts': 'import { total } from \'./util\';\n',
      'src/util.ts': 'export const total = 1;\n',
      'src/app.test.ts': 'assert.equal(total, 1);\n',
    },
    { maxFiles: 1 },
  );
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { total } from \'./util\';\n',
  });
  assert.equal(collected.files.length, 1);
});

test('a missing file system reports partial context', async () => {
  const source = createRelatedSource({
    fs: undefined,
    settings: { maxFiles: 4, scanForConsumers: false },
  });
  assert.deepEqual(
    await source.collect({ cwd: '/repo', path: 'src/app.ts', body: 'x' }),
    { files: [], partial: true },
  );
});

test('companion test paths cover sibling and nearby test directory conventions', () => {
  const candidates = companionTestPaths('src/app.ts');
  assert.deepEqual(candidates.slice(0, 4), [
    'src/app.test.ts',
    'src/app.spec.ts',
    'src/app_test.ts',
    'src/test_app.ts',
  ]);
  assert.ok(candidates.includes('src/__tests__/app.test.ts'));
  assert.ok(candidates.includes('src/tests/app.test.ts'));
  assert.ok(candidates.includes('src/test/app.test.ts'));
  assert.deepEqual(companionTestPaths('Makefile'), []);
});

function captureWarnings(): { messages: unknown[]; restore(): void } {
  const messages: unknown[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    messages.push(...args);
  };
  return {
    messages,
    restore: () => {
      console.warn = original;
    },
  };
}

test('a spec sibling is used when the test sibling is absent', async () => {
  const source = collector({
    'src/app.ts': 'export const total = 1;\n',
    'src/app.spec.ts': 'assert.equal(total, 1);\n',
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'export const total = 1;\n',
  });
  assert.deepEqual(
    collected.files.map((file) => [file.path, file.relation]),
    [['src/app.spec.ts', 'test']],
  );
});

test('more than eight imports report partial context', async () => {
  const imports = Array.from(
    { length: 9 },
    (_, index) => `import { value${String(index)} } from './mod${String(index)}';`,
  ).join('\n');
  const source = collector({ 'src/app.ts': imports });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: imports,
  });
  assert.equal(collected.partial, true);
});

test('the consumer scan skips hidden, sensitive and generated paths', async () => {
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/.hidden.ts': 'import { total } from \'./app\';\n',
    'src/secret.ts': 'import { total } from \'./app\';\n',
    'src/app.test.ts': 'import { total } from \'./app\';\n',
    'node_modules/dep/index.ts': 'import { total } from \'../../src/app\';\n',
    'src/README.md': 'import { total } from \'./app\';\n',
  };
  const source = collector(files, { scanForConsumers: true });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(
    collected.files.map((file) => [file.path, file.relation]),
    [['src/app.test.ts', 'test']],
  );
  assert.equal(collected.partial, false);
});

test('an oversized consumer file reports partial context', async () => {
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/big.ts': `import { total } from './app';\n${'x'.repeat(1_000)}`,
  };
  const source = createRelatedSource({
    fs: virtualFileSystem(files),
    settings: { maxFiles: 4, scanForConsumers: true },
    maxCandidateBytes: 100,
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(collected.files, []);
  assert.equal(collected.partial, true);
});

test('a listing failure reports partial context and keeps going', async () => {
  const warnings = captureWarnings();
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/consumer.ts': 'import { total } from \'./app\';\n',
  };
  const source = createRelatedSource({
    fs: {
      ...virtualFileSystem(files),
      listDir: () => Promise.reject(new Error('listing failed')),
    },
    settings: { maxFiles: 4, scanForConsumers: true },
  });
  try {
    const collected = await source.collect({
      cwd: '/repo',
      path: 'src/app.ts',
      body: files['src/app.ts'],
    });
    assert.deepEqual(collected.files, []);
    assert.equal(collected.partial, true);
  } finally {
    warnings.restore();
  }
  assert.match(String(warnings.messages[0]), /listing failed/);
});

test('a consumer read failure reports partial context', async () => {
  const warnings = captureWarnings();
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/consumer.ts': 'import { total } from \'./app\';\n',
  };
  const base = virtualFileSystem(files);
  const source = createRelatedSource({
    fs: {
      ...base,
      readText: (target) =>
        target.targetKey === 'src/consumer.ts'
          ? Promise.reject(new Error('read failed'))
          : base.readText(target),
    },
    settings: { maxFiles: 4, scanForConsumers: true },
  });
  try {
    const collected = await source.collect({
      cwd: '/repo',
      path: 'src/app.ts',
      body: files['src/app.ts'],
    });
    assert.deepEqual(collected.files, []);
    assert.equal(collected.partial, true);
  } finally {
    warnings.restore();
  }
  assert.match(String(warnings.messages[0]), /read failed/);
});

test('the scan stops at the configured depth', async () => {
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/deep/consumer.ts': 'import { total } from \'../app\';\n',
  };
  const source = createRelatedSource({
    fs: virtualFileSystem(files),
    settings: { maxFiles: 4, scanForConsumers: true },
    maxScanDepth: 0,
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(collected.files, []);
  assert.equal(collected.partial, true);
});

test('the scan stops at the file budget', async () => {
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/consumer.ts': 'import { total } from \'./app\';\n',
  };
  const source = createRelatedSource({
    fs: virtualFileSystem(files),
    settings: { maxFiles: 4, scanForConsumers: true },
    maxScanFiles: 0,
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(collected.files, []);
  assert.equal(collected.partial, true);
});

test('a non-absent file system error is rethrown', async () => {
  const files = {
    'src/app.ts': 'import { total } from \'./util\';\n',
  };
  const source = createRelatedSource({
    fs: {
      ...virtualFileSystem(files),
      stat: () =>
        Promise.reject(Object.assign(new Error('denied'), { code: 'EACCES' })),
    },
    settings: { maxFiles: 4, scanForConsumers: false },
  });
  await assert.rejects(
    source.collect({
      cwd: '/repo',
      path: 'src/app.ts',
      body: files['src/app.ts'],
    }),
    /denied/,
  );
});

test('a matching consumer stops at the remaining slot', async () => {
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/first.ts': 'import { total } from \'./app\';\n',
    'src/second.ts': 'import { total } from \'./app\';\n',
  };
  const source = createRelatedSource({
    fs: virtualFileSystem(files),
    settings: { maxFiles: 1, scanForConsumers: true },
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.equal(collected.files.length, 1);
});

test('a consumer without a matching reference is skipped', async () => {
  const files = {
    'src/app.ts': 'export const total = 1;\n',
    'src/other.ts': 'import { other } from \'./unrelated\';\n',
  };
  const source = collector(files, { scanForConsumers: true });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(collected.files, []);
});

test('an import that resolves to no file adds nothing', async () => {
  const source = collector({ 'src/app.ts': 'import { x } from \'./missing\';\n' });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { x } from \'./missing\';\n',
  });
  assert.deepEqual(collected.files, []);
  assert.equal(collected.partial, false);
});

test('nine resolvable imports report partial context', async () => {
  const files: Record<string, string> = { 'src/app.ts': '' };
  const imports: string[] = [];
  for (let index = 0; index < 9; index += 1) {
    files[`src/mod${String(index)}.ts`] = 'export const value = 1;\n';
    imports.push(`import { value${String(index)} } from './mod${String(index)}';`);
  }
  const body = imports.join('\n');
  files['src/app.ts'] = body;
  const source = collector(files, { maxFiles: 8 });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body,
  });
  assert.equal(collected.files.length, 8);
  assert.equal(collected.partial, true);
});

test('sensitive and hidden imports are never collected', async () => {
  const files = {
    'src/app.ts': 'import { a } from \'./secret\';\nimport { b } from \'./.env\';\nimport { c } from \'./safe\';\n',
    'src/secret.ts': 'export const a = 1;\n',
    'src/.env.ts': 'export const b = 2;\n',
    'src/safe.ts': 'export const c = 3;\n',
  };
  const collected = await collector(files).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(collected.files.map((file) => file.path), ['src/safe.ts']);
  assert.equal(isSensitivePath('src/credentials.ts'), true);
  assert.equal(isSensitivePath('.hidden/app.ts'), true);
  assert.equal(isSensitivePath('src/app.ts'), false);
});

test('an oversized import is skipped and marks context partial', async () => {
  const files = {
    'src/app.ts': 'import { huge } from \'./huge\';\n',
    'src/huge.ts': `export const huge = '${'x'.repeat(200)}';\n`,
  };
  const source = createRelatedSource({
    fs: virtualFileSystem(files),
    settings: { maxFiles: 4, scanForConsumers: false },
    maxCandidateBytes: 50,
  });
  const collected = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(collected.files, []);
  assert.equal(collected.partial, true);
});

test('an aborted signal stops related source collection', async () => {
  const controller = new AbortController();
  controller.abort();
  const collected = await collector({
    'src/app.ts': 'import { x } from \'./util\';\n',
    'src/util.ts': 'export const x = 1;\n',
  }).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { x } from \'./util\';\n',
    signal: controller.signal,
  });
  assert.deepEqual(collected, { files: [], partial: true });
});

test('aliased imports and consumers resolve through tsconfig paths', async () => {
  const files = {
    'tsconfig.json': JSON.stringify({
      compilerOptions: {
        baseUrl: '.',
        paths: { '@/*': ['src/*'] },
      },
    }),
    'src/app.ts': 'import { total } from \'@/util.js\';\nexport const doubled = total * 2;\n',
    'src/util.ts': 'export const total = 1;\n',
    'src/consumer.ts': 'import { doubled } from \'@/app.js\';\nexport const out = doubled;\n',
  };
  const collected = await collector(files, { scanForConsumers: true }).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: files['src/app.ts'],
  });
  assert.deepEqual(
    collected.files.map((file) => [file.path, file.relation]),
    [
      ['src/util.ts', 'imported'],
      ['src/consumer.ts', 'consumer'],
    ],
  );
});

test('createRelatedSource caches tsconfig reads, tolerates read failures, and skips absent error codes', async () => {
  let tsconfigReads = 0;
  const baseFs = virtualFileSystem({
    'tsconfig.json': JSON.stringify({
      compilerOptions: { paths: { '@/*': ['src/*'] } },
    }),
    'src/app.ts': 'import { x } from \'@/util.js\';\n',
    'src/util.ts': 'export const x = 1;\n',
  });
  const countingFs: RelatedFileSystem = {
    ...baseFs,
    readText: (target, signal) => {
      if (target.targetKey === 'tsconfig.json') {
        tsconfigReads += 1;
      }
      return baseFs.readText(target, signal);
    },
  };
  const source = createRelatedSource({
    fs: countingFs,
    settings: { maxFiles: 4, scanForConsumers: false },
  });
  const first = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { x } from \'@/util.js\';\n',
  });
  const second = await source.collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { x } from \'@/util.js\';\n',
  });
  assert.equal(tsconfigReads, 1);
  assert.deepEqual(first.files.map((file) => file.path), ['src/util.ts']);
  assert.deepEqual(second.files.map((file) => file.path), ['src/util.ts']);

  const throwingTsconfigFs: RelatedFileSystem = {
    ...baseFs,
    readText: (target, signal) => {
      if (target.targetKey === 'tsconfig.json') {
        return Promise.reject(new Error('permission denied'));
      }
      return baseFs.readText(target, signal);
    },
  };
  const fallback = await createRelatedSource({
    fs: throwingTsconfigFs,
    settings: { maxFiles: 4, scanForConsumers: false },
  }).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { x } from \'./util\';\n',
  });
  assert.deepEqual(fallback.files.map((file) => file.path), ['src/util.ts']);

  const undefinedFsResult = await createRelatedSource({
    fs: undefined,
    settings: { maxFiles: 4, scanForConsumers: false },
  }).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { x } from \'./util\';\n',
  });
  assert.deepEqual(undefinedFsResult, { files: [], partial: true });
});

test('absent fs error codes skip silently while oversized UTF-8 body marks partial', async () => {
  for (const code of ['ENOENT', 'ENOTDIR', 'FS_NOT_FOUND', 'FS_NOT_REGULAR_FILE']) {
    const fs: RelatedFileSystem = {
      resolve: (path) => Promise.resolve({ targetKey: path }),
      stat: () => Promise.resolve({ type: 'file', size: 10 }),
      readText: () => Promise.reject(Object.assign(new Error(code), { code })),
      listDir: () => Promise.resolve([]),
    };
    const collected = await createRelatedSource({
      fs,
      settings: { maxFiles: 4, scanForConsumers: false },
    }).collect({
      cwd: '/repo',
      path: 'src/app.ts',
      body: 'import { x } from \'./missing\';\n',
    });
    assert.deepEqual(collected, { files: [], partial: false });
  }

  const oversizedBodyFs: RelatedFileSystem = {
    resolve: (path) => Promise.resolve({ targetKey: path }),
    stat: (target) =>
      Promise.resolve(
        target.targetKey === 'src/wide.ts' ? { type: 'file', size: 5 } : undefined,
      ),
    readText: () => Promise.resolve('é'.repeat(20)),
    listDir: () => Promise.resolve([]),
  };
  const oversized = await createRelatedSource({
    fs: oversizedBodyFs,
    settings: { maxFiles: 4, scanForConsumers: false },
    maxCandidateBytes: 15,
  }).collect({
    cwd: '/repo',
    path: 'src/app.ts',
    body: 'import { x } from \'./wide\';\n',
  });
  assert.deepEqual(oversized, { files: [], partial: true });

  const errorFs: RelatedFileSystem = {
    resolve: (path) => Promise.resolve({ targetKey: path }),
    stat: (target) =>
      Promise.resolve(
        target.targetKey === 'src/fail.ts' ? { type: 'file', size: 10 } : undefined,
      ),
    readText: () => Promise.reject(new Error('permission denied')),
    listDir: () => Promise.resolve([]),
  };
  await assert.rejects(
    createRelatedSource({
      fs: errorFs,
      settings: { maxFiles: 4, scanForConsumers: false },
    }).collect({
      cwd: '/repo',
      path: 'src/app.ts',
      body: 'import { x } from \'./fail\';\n',
    }),
  );

  assert.equal(isSensitivePath('./../src/app.ts'), false);
  assert.equal(isSensitivePath('src/.secret/app.ts'), true);
});

test('companionTestPaths lists every sibling and nearby test convention', () => {
  assert.deepEqual(companionTestPaths('src/app.ts'), [
    'src/app.test.ts',
    'src/app.spec.ts',
    'src/app_test.ts',
    'src/test_app.ts',
    'src/__tests__/app.test.ts',
    'src/__tests__/app.spec.ts',
    'src/__tests__/app_test.ts',
    'src/__tests__/test_app.ts',
    'src/tests/app.test.ts',
    'src/tests/app.spec.ts',
    'src/tests/app_test.ts',
    'src/tests/test_app.ts',
    'src/test/app.test.ts',
    'src/test/app.spec.ts',
    'src/test/app_test.ts',
    'src/test/test_app.ts',
  ]);
  assert.deepEqual(companionTestPaths('src/README'), []);
});

test('companionTestPaths adds the java Test suffix only for .java files', () => {
  const java = companionTestPaths('src/main/Order.java');
  assert.equal(java.length, 20);
  assert.equal(java[4], 'src/main/OrderTest.java');
  assert.equal(java.includes('src/main/__tests__/OrderTest.java'), true);
  assert.equal(companionTestPaths('src/main/Order.ts').includes('src/main/OrderTest.ts'), false);
});

test('testedSourcePaths maps a test file back to its source', () => {
  assert.deepEqual(testedSourcePaths('src/app.test.ts'), ['src/app.ts']);
  assert.deepEqual(testedSourcePaths('src/app.spec.tsx'), ['src/app.tsx']);
  assert.deepEqual(testedSourcePaths('src/app_test.py'), ['src/app.py']);
  assert.deepEqual(testedSourcePaths('pkg/test_auth.py'), ['pkg/auth.py']);
  assert.deepEqual(
    testedSourcePaths('src/main/OrderTest.java'),
    ['src/main/Order.java'],
  );
  assert.deepEqual(testedSourcePaths('src/__tests__/app.test.ts'), [
    'src/__tests__/app.ts',
    'src/app.ts',
  ]);
  assert.deepEqual(testedSourcePaths('tests/app.spec.js'), [
    'tests/app.js',
    'app.js',
  ]);
  assert.deepEqual(testedSourcePaths('src/app.ts'), []);
  assert.deepEqual(testedSourcePaths('src/app'), []);
  assert.deepEqual(testedSourcePaths('src/test_.py'), []);
  assert.deepEqual(testedSourcePaths('src/main/Test.java'), []);
  assert.deepEqual(testedSourcePaths('src/main/OrderTest.ts'), []);
});
