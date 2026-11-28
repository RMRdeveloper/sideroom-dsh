import type { Context } from '@deepseek-ai/cordis';
import type {
  SkillProvider,
  SkillProviderControl,
  SkillRegistration,
} from '@deepseek-ai/dsh-skill';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
import type { ResolvedToolSet } from '@deepseek-ai/dsh-tools';
import {
  APPLY_PATCH_TOOL,
  EDIT_TOOL,
  STR_REPLACE_EDITOR_TOOL,
  WRITE_TOOL,
} from '@/dsh/tool-names.js';
import type { JevCommandDefinition } from '@/jev/command.js';
import type { RelatedFileSystem } from '@/jev/context.js';
import type { CredentialLookup } from '@/jev/key.js';
import type { PromptSection } from '@/prompt.js';
import type { WarningSink } from '@/report.js';

export const PLUGIN_NAME = 'sideroom-dsh';

export const DSH_SERVICE = {
  tools: 'tools',
  systemPrompt: 'systemPrompt',
  skills: 'skills',
  commands: 'commands',
  credentials: 'credentials',
  fs: 'fs',
  workingDirectory: 'workingDirectory',
} as const;

const MUTATION_TOOL_NAMES = [
  WRITE_TOOL,
  EDIT_TOOL,
  APPLY_PATCH_TOOL,
  STR_REPLACE_EDITOR_TOOL,
] as const;

export interface SkillsService {
  register(skill: SkillRegistration): () => void;
  registerProvider(
    create: (control: SkillProviderControl) => SkillProvider,
  ): () => void;
}

export interface CommandsService {
  register(definition: JevCommandDefinition): () => void;
}

interface ToolLookupService {
  get?(
    name: string,
    scope?: unknown,
    toolSet?: ResolvedToolSet,
  ): unknown;
}

export interface AdaptedPromptSection {
  name: string;
  order: number;
  text: string | ((context: AssembleContext) => string);
  interpolate: false;
}

export function adaptPromptSection(
  ctx: Context,
  section: PromptSection,
): AdaptedPromptSection {
  const tools = ctx.tools as ToolLookupService;
  if (section.name !== 'sideroom.contract' || typeof tools.get !== 'function') {
    return section;
  }
  return {
    name: section.name,
    order: section.order,
    interpolate: section.interpolate,
    text: (assembleContext: AssembleContext): string => {
      const toolSet = (assembleContext as { toolSet?: ResolvedToolSet }).toolSet;
      if (toolSet === undefined) {
        return section.text;
      }
      const hasMutation = MUTATION_TOOL_NAMES.some(
        (toolName) =>
          tools.get?.(toolName, assembleContext.scope, toolSet) !== undefined,
      );
      return hasMutation ? section.text : '';
    },
  };
}

export function warningSinkOf(ctx: Context): WarningSink {
  const candidate = (ctx as { logger?: unknown }).logger;
  if (typeof candidate === 'function') {
    const named = (
      candidate as (loggerName: string) => { warn?: (message: string) => void }
    )(PLUGIN_NAME);
    if (typeof named?.warn === 'function') {
      return (message: string): void => {
        named.warn?.(message);
      };
    }
  }
  return console.warn;
}

export function credentialsLookup(ctx: Context): CredentialLookup | undefined {
  return ctx.get(DSH_SERVICE.credentials) as CredentialLookup | undefined;
}

export function fileSystemPort(ctx: Context): RelatedFileSystem | undefined {
  return ctx.get(DSH_SERVICE.fs) as RelatedFileSystem | undefined;
}
