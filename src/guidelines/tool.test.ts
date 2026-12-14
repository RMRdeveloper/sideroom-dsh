import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createGuidelinesTool,
  GUIDELINES_TOOL_NAME,
  LOCAL_GUIDELINES_PATH,
  LOCAL_LANGUAGES_DIR,
  type LocalGuideReader,
} from '@/guidelines/tool.js';
import { createRunStore } from '@/state/store.js';

function setup({
  withAddendum = false,
  readLocalGuide,
}: {
  withAddendum?: boolean;
  readLocalGuide?: LocalGuideReader;
} = {}): {
  definition: ReturnType<typeof createGuidelinesTool>;
  calls: string[];
  addendumCalls: string[];
  store: ReturnType<typeof createRunStore>;
} {
  const calls: string[] = [];
  const addendumCalls: string[] = [];
  const guides = {
    load: (language: string): string => {
      calls.push(language);
      return `content:${language}`;
    },
    ...(withAddendum
      ? {
          loadAddendum: (language: string): string | null => {
            addendumCalls.push(language);
            return language === 'general' ? null : `addendum:${language}`;
          },
        }
      : {}),
  };
  const store = createRunStore();
  store.beginTurn('agent-1', 1);
  return {
    definition: createGuidelinesTool({ guides, store, readLocalGuide }),
    calls,
    addendumCalls,
    store,
  };
}

test('the tool is registered under its public name', () => {
  const { definition } = setup();
  assert.equal(GUIDELINES_TOOL_NAME, 'sideroom_guidelines');
  assert.equal(definition.name, 'sideroom_guidelines');
  assert.equal(
    definition.description,
    'Load the coding guidelines before editing a source file. Returns the 20 canonical rules plus the guide '
    + 'for the target file language. Reuse loaded guides across the session; reload after compaction. '
    + 'Mutations of source files are denied until the matching guide is loaded.',
  );
});

test('the tool schema accepts path or paths', () => {
  const { definition } = setup();
  assert.deepEqual(definition.parameters, {
    type: 'object',
    additionalProperties: false,
    properties: {
      path: {
        type: 'string',
        description: 'Target file path you are about to write or edit.',
      },
      paths: {
        type: 'array',
        items: { type: 'string' },
        description:
          'Optional list of target file paths to load multiple language guides in one call.',
      },
      force: {
        type: 'boolean',
        description:
          'Optional flag to force reloading the full contract and language guides even if already active.',
      },
    },
  });
  assert.deepEqual(definition.output?.schema, {
    type: 'object',
    additionalProperties: false,
    properties: {
      language: { type: 'string' },
      languages: { type: 'array', items: { type: 'string' } },
      content: { type: 'string' },
    },
    required: ['language', 'content'],
  });
});

test('execute trims the path and marks both slots for the agent', async () => {
  const { definition, calls, store } = setup();
  const resolution = await definition.execute(
    { path: '  src/app.ts  ' },
    { agent: { id: 'agent-1' } } as never,
  );
  assert.deepEqual(resolution, {
    language: 'typescript',
    languages: ['typescript'],
    content: 'content:typescript',
  });
  assert.deepEqual(calls, ['typescript']);
  assert.equal(store.isLoaded('agent-1', 'contract'), true);
  assert.equal(store.isLoaded('agent-1', 'typescript'), true);
});

test('execute loads multiple unique languages in one call without duplicating the contract', async () => {
  const { definition, calls, addendumCalls, store } = setup({
    withAddendum: true,
  });
  const resolution = await definition.execute(
    { paths: ['src/app.ts', 'src/other.ts', 'scripts/run.py'] },
    { agent: { id: 'agent-1' } } as never,
  );
  assert.deepEqual(resolution, {
    language: 'typescript',
    languages: ['typescript', 'python'],
    content: 'content:typescript\n\n---\n\naddendum:python',
  });
  assert.deepEqual(calls, ['typescript']);
  assert.deepEqual(addendumCalls, ['python']);
  assert.equal(store.isLoaded('agent-1', 'typescript'), true);
  assert.equal(store.isLoaded('agent-1', 'python'), true);
});

test('execute returns a compact acknowledgement when requested guides are already loaded', async () => {
  const { definition, calls } = setup({ withAddendum: true });
  await definition.execute(
    { path: 'src/app.ts' },
    { agent: { id: 'agent-1' } } as never,
  );
  const second = (await definition.execute(
    { path: 'src/other.ts' },
    { agent: { id: 'agent-1' } } as never,
  )) as { content: string };
  assert.match(second.content, /already active for typescript/);
  assert.deepEqual(calls, ['typescript']);
});

test('execute loads only the missing language addendum when contract is already active', async () => {
  const { definition, calls, addendumCalls } = setup({ withAddendum: true });
  await definition.execute(
    { path: 'src/app.ts' },
    { agent: { id: 'agent-1' } } as never,
  );
  const next = (await definition.execute(
    { path: 'scripts/run.py' },
    { agent: { id: 'agent-1' } } as never,
  )) as { content: string };
  assert.equal(next.content, 'addendum:python');
  assert.deepEqual(calls, ['typescript']);
  assert.deepEqual(addendumCalls, ['python']);
});

test('execute returns the shared contract for an unknown language', async () => {
  const { definition, calls, store } = setup();
  const resolution = await definition.execute(
    { path: 'notes.md' },
    { agent: { id: 'agent-1' } } as never,
  );
  assert.deepEqual(resolution, {
    language: 'general',
    languages: ['general'],
    content: 'content:general',
  });
  assert.deepEqual(calls, ['general']);
  assert.equal(store.isLoaded('agent-1', 'general'), true);
});

test('execute does not mark slots without an agent', async () => {
  const { definition, store } = setup();
  const resolution = await definition.execute({ path: 'src/app.ts' }, {} as never);
  assert.deepEqual(resolution, {
    language: 'typescript',
    languages: ['typescript'],
    content: 'content:typescript',
  });
  assert.equal(store.isLoaded('agent-1', 'contract'), false);
});

test('execute tolerates a missing path', async () => {
  const { definition, calls } = setup();
  const resolution = await definition.execute({}, { agent: { id: 'agent-1' } } as never);
  assert.deepEqual(resolution, {
    language: 'general',
    languages: ['general'],
    content: 'content:general',
  });
  assert.deepEqual(calls, ['general']);
});

test('render returns the content as one text block', () => {
  const { definition } = setup();
  const rendered = definition.output?.render?.({}, {
    language: 'typescript',
    content: 'the content',
  });
  assert.deepEqual(rendered, [{ type: 'text', text: 'the content' }]);
});

test('presentCall describes single and multi-path reads', () => {
  const { definition } = setup();
  assert.deepEqual(definition.presentCall?.({ path: 'src/app.ts' }), {
    card: 'generic',
    title: 'Load coding guidelines',
    kind: 'read',
    rawInput: { path: 'src/app.ts' },
  });
  assert.deepEqual(
    definition.presentCall?.({ paths: ['src/app.ts', 'scripts/run.py'] }),
    {
      card: 'generic',
      title: 'Load coding guidelines',
      kind: 'read',
      rawInput: { paths: ['src/app.ts', 'scripts/run.py'] },
    },
  );
  assert.deepEqual(definition.presentCall?.({}), {
    card: 'generic',
    title: 'Load coding guidelines',
    kind: 'read',
    rawInput: { path: '' },
  });
});

test('the guidelines tool opts into parallel execution', () => {
  const { definition } = setup();
  assert.equal(definition.isConcurrencySafe?.({ path: 'src/app.ts' }), true);
});

test('execute appends project-local contract and language guides when present', async () => {
  const localFiles: Record<string, string> = {
    [LOCAL_GUIDELINES_PATH]: '  Keep domain modules pure.  ',
    [`${LOCAL_LANGUAGES_DIR}/typescript.md`]: '  Use @/* aliases.  ',
    [`${LOCAL_LANGUAGES_DIR}/php-laravel.md`]: '  Use Form Requests.  ',
  };
  const requested: string[] = [];
  const { definition } = setup({
    withAddendum: true,
    readLocalGuide: ({ relativePath }) => {
      requested.push(relativePath);
      return Promise.resolve(localFiles[relativePath]);
    },
  });

  const first = (await definition.execute(
    { path: 'src/app.ts' },
    { agent: { id: 'agent-1' } } as never,
  )) as { content: string };
  assert.equal(
    first.content,
    [
      'content:typescript',
      '## Project guidelines\n\nKeep domain modules pure.',
      '## Project typescript guidelines\n\nUse @/* aliases.',
    ].join('\n\n---\n\n'),
  );

  const second = (await definition.execute(
    { path: 'app/Order.php' },
    { agent: { id: 'agent-1' } } as never,
  )) as { content: string };
  assert.equal(
    second.content,
    [
      'addendum:php',
      '## Project php guidelines\n\nUse Form Requests.',
    ].join('\n\n---\n\n'),
  );
  assert.deepEqual(requested, [
    LOCAL_GUIDELINES_PATH,
    `${LOCAL_LANGUAGES_DIR}/typescript.md`,
    `${LOCAL_LANGUAGES_DIR}/php-laravel.md`,
  ]);
});

test('execute ignores blank or missing project-local guides and unknown languages', async () => {
  const requested: string[] = [];
  const { definition } = setup({
    withAddendum: true,
    readLocalGuide: ({ relativePath }) => {
      requested.push(relativePath);
      return Promise.resolve('   \n  ');
    },
  });
  const resolution = (await definition.execute(
    { path: 'notes.md' },
    { agent: { id: 'agent-1' } } as never,
  )) as { content: string };
  assert.equal(resolution.content, 'content:general');
  assert.deepEqual(requested, [LOCAL_GUIDELINES_PATH]);
});

test('parallel guidelines calls for one agent do not duplicate the contract', async () => {
  let releaseFirst: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => {
    releaseFirst = resolve;
  });
  const { definition } = setup({
    withAddendum: true,
    readLocalGuide: async ({ relativePath }) => {
      if (relativePath === LOCAL_GUIDELINES_PATH) {
        await gate;
      }
      return undefined;
    },
  });
  const firstPromise = definition.execute(
    { path: 'src/app.ts' },
    { agent: { id: 'agent-1' } } as never,
  ) as Promise<{ content: string }>;
  const secondPromise = definition.execute(
    { path: 'scripts/run.py' },
    { agent: { id: 'agent-1' } } as never,
  ) as Promise<{ content: string }>;
  releaseFirst?.();
  const [first, second] = await Promise.all([firstPromise, secondPromise]);
  assert.equal(first.content, 'content:typescript');
  assert.equal(second.content, 'addendum:python');
});

test('force reloads the full contract and language guide even when already active', async () => {
  const { definition, calls } = setup({ withAddendum: true });
  await definition.execute(
    { path: 'src/app.ts' },
    { agent: { id: 'agent-1' } } as never,
  );
  const reloaded = (await definition.execute(
    { path: 'src/app.ts', force: true },
    { agent: { id: 'agent-1' } } as never,
  )) as { content: string };
  assert.equal(reloaded.content, 'content:typescript');
  assert.deepEqual(calls, ['typescript', 'typescript']);
});
