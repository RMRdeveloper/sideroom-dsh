import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Context } from '@deepseek-ai/cordis';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
import type { ToolStep } from '@deepseek-ai/dsh-tools';
import {
  DSH_SERVICE,
  PLUGIN_NAME,
  adaptPromptSection,
  credentialsLookup,
  fileSystemPort,
  hasToolLookup,
  hasVisibleMutationCapability,
  isSubagent,
  warningSinkOf,
} from '@/dsh/services.js';
import { promptSections } from '@/prompt.js';

const [CONTRACT_SECTION, EXPLAIN_SECTION] = promptSections({
  contract: true,
  explain: true,
  persona: true,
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

test('adaptPromptSection leaves unknown sections and contract without tools.get unchanged', () => {
  const ctxWithGet = fakeContext({ tools: { get: () => ({}) } });
  const custom = { name: 'sideroom.other', order: 1, text: 'hi', interpolate: false as const };
  assert.equal(adaptPromptSection(ctxWithGet, custom), custom);

  const ctxWithoutGet = fakeContext({ tools: {} });
  assert.equal(adaptPromptSection(ctxWithoutGet, CONTRACT_SECTION), CONTRACT_SECTION);
  assert.equal(hasToolLookup(ctxWithoutGet), false);
  assert.equal(hasVisibleMutationCapability({ ctx: ctxWithoutGet }), true);
});

function stepWith(...names: string[]): ToolStep {
  return {
    declarations: names.map((name) => ({ name })),
  } as unknown as ToolStep;
}

test('adaptPromptSection hides explain section for subagents and read-only steps', () => {
  const ctx = fakeContext({ tools: { get: () => undefined } });
  const adapted = adaptPromptSection(ctx, EXPLAIN_SECTION);
  assert.equal(typeof adapted.text, 'function');
  const render = adapted.text as (context: AssembleContext) => string;

  assert.equal(render({ scope: 's' } as unknown as AssembleContext), EXPLAIN_SECTION.text);
  assert.equal(
    render({
      scope: 's',
      agent: { session: { header: { origin: 'subagent' } } },
    } as unknown as AssembleContext),
    '',
  );
  assert.equal(
    render({ scope: 's', toolStep: stepWith() } as unknown as AssembleContext),
    '',
  );
  assert.equal(
    render({ scope: 's', toolStep: stepWith('write') } as unknown as AssembleContext),
    EXPLAIN_SECTION.text,
  );
  assert.equal(isSubagent({ session: { header: { origin: 'subagent' } } }), true);
  assert.equal(isSubagent({ session: { header: {} } }), false);
  assert.equal(isSubagent(undefined), false);

  const withoutGet = adaptPromptSection(fakeContext({ tools: {} }), EXPLAIN_SECTION);
  const renderWithoutGet = withoutGet.text as (context: AssembleContext) => string;
  assert.equal(
    renderWithoutGet({ scope: 's', toolStep: stepWith() } as unknown as AssembleContext),
    EXPLAIN_SECTION.text,
  );
});

test('adaptPromptSection hides contract section only when step toolStep omits mutation tools', () => {
  const ctx = fakeContext({ tools: { get: () => undefined } });
  const adapted = adaptPromptSection(ctx, CONTRACT_SECTION);
  assert.equal(typeof adapted.text, 'function');
  const render = adapted.text as (context: AssembleContext) => string;

  assert.equal(render({ scope: 's' } as unknown as AssembleContext), CONTRACT_SECTION.text);
  assert.equal(
    render({ scope: 's', toolStep: stepWith() } as unknown as AssembleContext),
    '',
  );
  assert.equal(
    render({ scope: 's', toolStep: stepWith('edit') } as unknown as AssembleContext),
    CONTRACT_SECTION.text,
  );
  assert.equal(
    render({ scope: 's', toolStep: stepWith('run_code') } as unknown as AssembleContext),
    CONTRACT_SECTION.text,
  );
  assert.equal(hasVisibleMutationCapability({ ctx, toolStep: stepWith('write') }), true);
  assert.equal(hasVisibleMutationCapability({ ctx, toolStep: stepWith() }), false);
});

test('adaptPromptSection falls back to the legacy toolSet filter when a step carries no toolStep', () => {
  const ctx = fakeContext({
    tools: {
      get: (name: string, _scope: unknown, toolSet: unknown) =>
        (toolSet as { allow?: string[] } | undefined)?.allow?.includes(name)
          ? { name }
          : undefined,
    },
  });
  const adapted = adaptPromptSection(ctx, CONTRACT_SECTION);
  assert.equal(typeof adapted.text, 'function');
  const render = adapted.text as (context: AssembleContext) => string;

  assert.equal(
    render({ scope: 's', toolSet: { allow: [] } } as unknown as AssembleContext),
    '',
  );
  assert.equal(
    render({ scope: 's', toolSet: { allow: ['edit'] } } as unknown as AssembleContext),
    CONTRACT_SECTION.text,
  );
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
