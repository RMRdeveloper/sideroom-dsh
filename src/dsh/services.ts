import type { Context } from '@deepseek-ai/cordis';
import type {
  SkillProvider,
  SkillProviderControl,
  SkillRegistration,
} from '@deepseek-ai/dsh-skill';
import type { AssembleContext } from '@deepseek-ai/dsh-system-prompt';
import type { ToolStep } from '@deepseek-ai/dsh-tools';
import {
  APPLY_PATCH_TOOL,
  EDIT_TOOL,
  RUN_CODE_TOOL,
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

const MUTATION_CAPABILITY_NAMES: readonly string[] = [
  WRITE_TOOL,
  EDIT_TOOL,
  APPLY_PATCH_TOOL,
  STR_REPLACE_EDITOR_TOOL,
  RUN_CODE_TOOL,
];

export interface SkillsService {
  register(skill: SkillRegistration): () => void;
  registerProvider(
    create: (control: SkillProviderControl) => SkillProvider,
  ): () => void;
}

export interface CommandsService {
  register(definition: JevCommandDefinition): () => void;
}

interface ToolDefinitionLike {
  readonly name: string;
}

interface ToolLookupService {
  get?(
    name: string,
    scope?: unknown,
    toolSet?: unknown,
  ): ToolDefinitionLike | undefined;
}

interface MutationVisibilityInput {
  ctx: Context;
  scope?: unknown;
  toolStep?: ToolStep;
  toolSet?: unknown;
}

export interface AdaptedPromptSection {
  name: string;
  order: number;
  text: string | ((context: AssembleContext) => string);
  interpolate: false;
}

export function isSubagent(agent: unknown): boolean {
  const origin = (
    agent as { session?: { header?: { origin?: unknown } } } | undefined
  )?.session?.header?.origin;
  return origin === 'subagent';
}

export function hasToolLookup(ctx: Context): boolean {
  const tools = ctx.tools as ToolLookupService | undefined;
  return typeof tools?.get === 'function';
}

export function hasVisibleMutationTool({
  ctx,
  scope,
  toolStep,
  toolSet,
}: MutationVisibilityInput): boolean {
  if (toolStep !== undefined) {
    return toolStep.declarations.some((definition) =>
      MUTATION_CAPABILITY_NAMES.includes(definition.name),
    );
  }
  const tools = ctx.tools as ToolLookupService | undefined;
  if (typeof tools?.get !== 'function') {
    return true;
  }
  return MUTATION_CAPABILITY_NAMES.some(
    (toolName) => tools.get?.(toolName, scope, toolSet) !== undefined,
  );
}

interface VisibleSectionInput {
  ctx: Context;
  text: string;
  assembleContext: AssembleContext;
}

function visibleSectionText({
  ctx,
  text,
  assembleContext,
}: VisibleSectionInput): string {
  const legacyToolSet = (assembleContext as { toolSet?: unknown }).toolSet;
  if (assembleContext.toolStep === undefined && legacyToolSet === undefined) {
    return text;
  }
  const visible = hasVisibleMutationTool({
    ctx,
    scope: assembleContext.scope,
    toolStep: assembleContext.toolStep,
    toolSet: legacyToolSet,
  });
  return visible ? text : '';
}

export function adaptPromptSection(
  ctx: Context,
  section: PromptSection,
): AdaptedPromptSection {
  if (section.name === 'sideroom.explain') {
    return {
      name: section.name,
      order: section.order,
      interpolate: section.interpolate,
      text: (assembleContext: AssembleContext): string => {
        if (isSubagent((assembleContext as { agent?: unknown }).agent)) {
          return '';
        }
        if (!hasToolLookup(ctx)) {
          return section.text;
        }
        return visibleSectionText({
          ctx,
          text: section.text,
          assembleContext,
        });
      },
    };
  }
  if (section.name !== 'sideroom.contract' || !hasToolLookup(ctx)) {
    return section;
  }
  return {
    name: section.name,
    order: section.order,
    interpolate: section.interpolate,
    text: (assembleContext: AssembleContext): string =>
      visibleSectionText({ ctx, text: section.text, assembleContext }),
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
