import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Context } from '@deepseek-ai/cordis';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
import type { ResolvedToolSet } from '@deepseek-ai/dsh-tools';
import {
  DSH_SERVICE,
  PLUGIN_NAME,
  adaptPromptSection,
  credentialsLookup,
  fileSystemPort,
  warningSinkOf,
} from '@/dsh/services.js';
import { promptSections } from '@/prompt.js';

const [CONTRACT_SECTION, EXPLAIN_SECTION] = promptSections({
  contract: true,
  explain: true,
});

function fakeContext(overrides: Record<string, unknown> = {}): Context {
  const services = new Map<string, unknown>(
    Object.entries(overrides.services as Record<string, unknown> ?? {}),
  );
  return {
    tools: overrides.tools ?? {},
    logger: overrides.logger,
    get: (name: string) => services.get(name),
  } as unknown as Context;
}

test('adaptPromptSection returns non-contract sections and sections without tools.get unchanged', () => {
  const ctxWithGet = fakeContext({ tools: { get: () => ({}) } });
  assert.equal(adaptPromptSection(ctxWithGet, EXPLAIN_SECTION), EXPLAIN_SECTION);

  const ctxWithoutGet = fakeContext({ tools: {} });
  assert.equal(adaptPromptSection(ctxWithoutGet, CONTRACT_SECTION), CONTRACT_SECTION);
});

test('adaptPromptSection hides contract section only when step toolSet omits mutation tools', () => {
  const seen: string[] = [];
  const ctx = fakeContext({
    tools: {
      get: (name: string, _scope: unknown, toolSet: ResolvedToolSet) => {
        seen.push(name);
        return (toolSet as unknown as { allow?: string[] }).allow?.includes(name)
          ? { name }
          : undefined;
      },
    },
  });
  const adapted = adaptPromptSection(ctx, CONTRACT_SECTION);
  assert.equal(typeof adapted.text, 'function');
  const render = adapted.text as (context: AssembleContext) => string;

  assert.equal(render({ scope: 's' } as unknown as AssembleContext), CONTRACT_SECTION.text);
  assert.equal(
    render({ scope: 's', toolSet: { allow: [] } } as unknown as AssembleContext),
    '',
  );
  assert.equal(
    render({ scope: 's', toolSet: { allow: ['edit'] } } as unknown as AssembleContext),
    CONTRACT_SECTION.text,
  );
  assert.ok(seen.includes('write'));
  assert.ok(seen.includes('edit'));
});

test('warningSinkOf routes through named Cordis logger when available and falls back to console.warn', () => {
  const names: string[] = [];
  const logged: string[] = [];
  const withLogger = fakeContext({
    logger: (name: string) => {
      names.push(name);
      return {
        warn: (message: string) => {
          logged.push(message);
        },
      };
    },
  });
  const sink = warningSinkOf(withLogger);
  sink('hello');
  assert.deepEqual(names, [PLUGIN_NAME]);
  assert.deepEqual(logged, ['hello']);

  const withoutWarn = fakeContext({
    logger: () => ({}),
  });
  assert.equal(warningSinkOf(withoutWarn), console.warn);

  const withoutLogger = fakeContext({});
  assert.equal(warningSinkOf(withoutLogger), console.warn);
});

test('service ports look up DSH credentials and fs services by canonical names', () => {
  const creds = { get: () => Promise.resolve(undefined) };
  const fs = { readText: () => Promise.resolve('') };
  const ctx = fakeContext({
    services: {
      [DSH_SERVICE.credentials]: creds,
      [DSH_SERVICE.fs]: fs,
    },
  });
  assert.equal(credentialsLookup(ctx), creds);
  assert.equal(fileSystemPort(ctx), fs);
});
