import type { ToolDefinition } from '@deepseek-ai/dsh-tools';
import { stringArgument } from '@/dsh/arguments.js';
import { GENERAL_LANGUAGE, languageOfPath } from '@/languages.js';
import type { RunStore } from '@/state/store.js';
import type { Guides } from '@/guidelines/guides.js';
import { CONTRACT_SLOT } from '@/guidelines/slots.js';

export const GUIDELINES_TOOL_NAME = 'sideroom_guidelines';

export interface GuidelinesToolDeps {
  guides: Guides;
  store: RunStore;
}

function targetPathsOf(args: unknown): string[] {
  const paths: string[] = [];
  const single = stringArgument(args, 'path').trim();
  if (single !== '') {
    paths.push(single);
  }
  const rawList = (args as { paths?: unknown } | null)?.paths;
  if (Array.isArray(rawList)) {
    for (const entry of rawList) {
      if (typeof entry === 'string' && entry.trim() !== '') {
        paths.push(entry.trim());
      }
    }
  }
  return paths;
}

function uniqueLanguagesOf(paths: readonly string[]): string[] {
  if (paths.length === 0) {
    return [GENERAL_LANGUAGE];
  }
  const seen = new Set<string>();
  for (const target of paths) {
    seen.add(languageOfPath(target));
  }
  return [...seen];
}

function loadContent({
  guides,
  languages,
  includeContract,
}: {
  guides: Guides;
  languages: readonly string[];
  includeContract: boolean;
}): string {
  if (languages.length === 1 && includeContract) {
    return guides.load(languages[0]);
  }
  const sections: string[] = [];
  if (includeContract) {
    sections.push(guides.load(languages[0]));
    for (const language of languages.slice(1)) {
      const addendum = guides.loadAddendum?.(language);
      sections.push(addendum ?? guides.load(language));
    }
    return sections.join('\n\n---\n\n');
  }
  for (const language of languages) {
    const addendum = guides.loadAddendum?.(language);
    if (addendum !== null && addendum !== undefined) {
      sections.push(addendum);
    } else if (guides.loadAddendum === undefined) {
      sections.push(guides.load(language));
    }
  }
  return sections.join('\n\n---\n\n');
}

export function createGuidelinesTool({
  guides,
  store,
}: GuidelinesToolDeps): ToolDefinition {
  return {
    name: GUIDELINES_TOOL_NAME,
    description:
      'Load the coding guidelines before editing. Returns the 20 canonical rules plus the guide '
      + 'for the target file language. Call this once per run before the first write/edit: '
      + 'mutations are denied until the matching guide is loaded.',
    parameters: {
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
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          language: { type: 'string' },
          languages: { type: 'array', items: { type: 'string' } },
          content: { type: 'string' },
        },
        required: ['language', 'content'],
      },
      render: (_args, value) => [
        { type: 'text', text: (value as { content: string }).content },
      ],
    },
    isConcurrencySafe: () => true,
    execute(args, exec): Promise<unknown> {
      const languages = uniqueLanguagesOf(targetPathsOf(args));
      const agentId = exec.agent === undefined ? undefined : String(exec.agent.id);
      const contractLoaded = agentId !== undefined && store.isLoaded(agentId, CONTRACT_SLOT);
      const missingLanguages = agentId === undefined
        ? languages
        : languages.filter((language) => !store.isLoaded(agentId, language));

      let content: string;
      if (agentId !== undefined && contractLoaded && missingLanguages.length === 0) {
        content = `Sideroom guidelines already active for ${languages.join(', ')}. Follow the loaded contract and language rules.`;
      } else {
        const toLoad = missingLanguages.length > 0 ? missingLanguages : languages;
        content = loadContent({
          guides,
          languages: toLoad,
          includeContract: !contractLoaded,
        });
      }

      if (agentId !== undefined) {
        store.markLoaded(agentId, CONTRACT_SLOT);
        for (const language of languages) {
          store.markLoaded(agentId, language);
        }
      }
      return Promise.resolve({
        language: languages[0],
        languages,
        content,
      });
    },
    presentCall: (args) => {
      const paths = targetPathsOf(args);
      return {
        card: 'generic',
        title: 'Load coding guidelines',
        kind: 'read',
        rawInput: paths.length > 1 ? { paths } : { path: paths[0] ?? '' },
      };
    },
  };
}
