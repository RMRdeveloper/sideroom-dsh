import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { detectTestSetup } from '@/test-setup.js';

async function withTempDir(
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'sideroom-test-setup-'));
  try {
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

test('detectTestSetup returns false for an empty directory or package.json without a test script', async () => {
  await withTempDir(async (dir) => {
    assert.equal(await detectTestSetup(dir), false);
    await writeFile(join(dir, 'package.json'), JSON.stringify({ scripts: { lint: 'eslint .' } }));
    assert.equal(await detectTestSetup(dir), false);
  });
});

test('detectTestSetup detects package.json test script and tolerates invalid JSON', async () => {
  await withTempDir(async (dir) => {
    await writeFile(join(dir, 'package.json'), '{invalid');
    assert.equal(await detectTestSetup(dir), false);
    await writeFile(join(dir, 'package.json'), '\uFEFF{"scripts":{"test":"node --test"}}');
    assert.equal(await detectTestSetup(dir), true);
  });
});

test('detectTestSetup detects language ecosystem markers and composer test scripts', async () => {
  for (const marker of ['pyproject.toml', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle.kts']) {
    await withTempDir(async (dir) => {
      await writeFile(join(dir, marker), '');
      assert.equal(await detectTestSetup(dir), true, marker);
    });
  }
  await withTempDir(async (dir) => {
    await writeFile(join(dir, 'composer.json'), JSON.stringify({ scripts: { test: ['phpunit'] } }));
    assert.equal(await detectTestSetup(dir), true);
  });
  await withTempDir(async (dir) => {
    await writeFile(join(dir, 'composer.json'), JSON.stringify({ scripts: { lint: 'phpstan' } }));
    assert.equal(await detectTestSetup(dir), false);
  });
});
