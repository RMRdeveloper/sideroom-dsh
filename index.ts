import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Context } from '@deepseek-ai/cordis';
import type {
  PostToolDecision,
  PreToolDecision,
  ToolExecutionResult,
} from '@deepseek-ai/dsh-tools';
import { createCheckTracker } from '@/checks/tracker.js';
import { Config, normalizeConfig } from '@/config.js';
import {
  mutationInspectionOf,
  readFileText,
  workingDirectoryOf,
} from '@/dsh/execution.js';
import {
  adaptPromptSection,
  credentialsLookup,
  DSH_SERVICE,
  fileSystemPort,
  hasToolLookup,
  hasVisibleMutationTool,
  PLUGIN_NAME,
  warningSinkOf,
  type CommandsService,
  type SkillsService,
} from '@/dsh/services.js';
import { createGuides } from '@/guidelines/guides.js';
import { createGuidelinesTool } from '@/guidelines/tool.js';
import { createFetchTransport } from '@/jev/client.js';
import { createJevCommand } from '@/jev/command.js';
import { createRelatedSource } from '@/jev/context.js';
import { createJev } from '@/jev/index.js';
import { createKeyResolver } from '@/jev/key.js';
import { createMutationInspector } from '@/mutations/inspector.js';
import { createPendingNotes } from '@/mutations/pending-notes.js';
import { promptSections } from '@/prompt.js';
import { reportError } from '@/report.js';
import { createTurnCoordinator } from '@/runtime/coordinator.js';
import { createSkillCatalog } from '@/skills/catalog.js';
import { createMonorepoProvider } from '@/skills/monorepo.js';
import { createRunStore } from '@/state/store.js';

export { Config };

export const name = PLUGIN_NAME;

export const inject = [DSH_SERVICE.tools, DSH_SERVICE.systemPrompt];

const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

export function apply(ctx: Context, config: unknown): Promise<void> {
  const warn = warningSinkOf(ctx);
  const { settings, warnings } = normalizeConfig(config);
  for (const warning of warnings) {
    warn(`${PLUGIN_NAME}: ${warning}`);
  }

  const store = createRunStore({
    guidelinesTtlTurns: settings.guidelines.ttlTurns,
    reviewMaxPasses: settings.review.maxPasses,
  });
  const checks = createCheckTracker();
  const notes = createPendingNotes();
  const guides = createGuides(PACKAGE_ROOT);
  const inspector = createMutationInspector({ settings, store, notes });
  const relatedSource = createRelatedSource({
    fs: fileSystemPort(ctx),
    settings: {
      maxFiles: settings.jev.maxRelatedFiles,
      scanForConsumers: settings.jev.scanForConsumers,
    },
  });
  const jev = createJev({
    settings: settings.jev,
    resolveKey: createKeyResolver({
      environment: process.env,
      envName: settings.jev.keyEnv,
      credentials: () => credentialsLookup(ctx),
    }),
    readText: ({ path, cwd, signal }) =>
      readFileText({ ctx, cwd, filePath: path, signal }),
    related: (input) => relatedSource.collect(input),
    transport: createFetchTransport({
      endpoint: settings.jev.endpoint,
      timeoutMs: settings.jev.timeoutMs,
    }),
  });
  const coordinator = createTurnCoordinator({
    settings,
    store,
    checks,
    notes,
    inspector,
    jev,
    inspectMutation: (exec) => mutationInspectionOf(ctx, exec),
    workingDirectoryOf: (exec) => workingDirectoryOf(ctx, exec),
    warn,
  });

  const registerOptions = hasToolLookup(ctx)
    ? {
        when: ({ agent }: { agent: unknown }): boolean =>
          hasVisibleMutationTool({ ctx, scope: agent }),
      }
    : undefined;

  ctx.effect(() => coordinator.dispose);
  ctx.effect(() =>
    ctx.tools.register(
      createGuidelinesTool({
        guides,
        store,
        readLocalGuide: ({ relativePath, exec }) =>
          readFileText({
            ctx,
            cwd: workingDirectoryOf(ctx, exec),
            filePath: relativePath,
            signal: exec.signal,
          }),
      }),
      registerOptions,
    ),
  );

  for (const section of promptSections(settings.prompt)) {
    ctx.effect(() => ctx.systemPrompt.section(adaptPromptSection(ctx, section)));
  }

  registerSkills();
  registerCommand();

  ctx.on('agent/created', (payload) => {
    if (
      payload.source === 'compact'
      || payload.source === 'clear'
      || payload.source === 'resume'
    ) {
      coordinator.invalidateGuidelines(String(payload.agent.id));
    }
    return undefined;
  });

  ctx.on('session/event', (session, event) => {
    const eventType = (event as { type?: unknown }).type;
    const surfaceOp = (event as { surfaceOp?: unknown }).surfaceOp;
    const isSurfaceReplace
      = typeof surfaceOp === 'object'
        && surfaceOp !== null
        && (surfaceOp as { op?: unknown }).op === 'replace';
    if (
      isSurfaceReplace
      || eventType === 'compaction/summary'
      || eventType === 'compaction/end'
    ) {
      coordinator.invalidateGuidelines(String(session.id));
    }
  });

  ctx.on('agent/disposed', (payload) => {
    coordinator.disposeAgent(String(payload.agent.id));
  });

  ctx.on('agent/pre-step', (payload, next) => {
    const start = (): void => {
      coordinator.beginStep({
        agentId: payload?.agent === undefined ? undefined : String(payload.agent.id),
        turn: payload?.turn ?? -1,
      });
    };
    const decision = next();
    if (
      decision !== null
      && typeof decision === 'object'
      && 'then' in decision
    ) {
      return Promise.resolve(decision).then((resolved) => {
        if ((resolved as { kind?: unknown } | undefined)?.kind !== 'reject') {
          start();
        }
        return resolved;
      });
    }
    if ((decision as { kind?: unknown } | undefined)?.kind !== 'reject') {
      start();
    }
    return decision;
  });

  ctx.on(
    'tools/pre-execute',
    (exec, next): Promise<PreToolDecision> =>
      coordinator.beforeTool({ exec, next }),
  );

  ctx.on(
    'tools/post-execute',
    async (
      exec,
      executionResult: Readonly<ToolExecutionResult>,
      next,
    ): Promise<PostToolDecision> =>
      coordinator.afterTool({
        exec,
        result: executionResult,
        decision: await next(),
      }),
  );

  ctx.on('agent/turn-stopping', (payload): Promise<void> =>
    coordinator.beforeTurnStop({
      agent: payload.agent,
      signal: payload.signal,
    }),
  );

  return Promise.resolve();

  function registerSkills(): void {
    if (!settings.skills.enabled) {
      return;
    }
    ctx.inject([DSH_SERVICE.skills], (skillsContext: Context) => {
      const skills = skillsContext.get(DSH_SERVICE.skills) as
        | SkillsService
        | undefined;
      if (skills === undefined) {
        return;
      }
      if (settings.skills.packaged) {
        const include = settings.skills.include;
        const exclude = new Set(settings.skills.exclude);
        for (const skill of createSkillCatalog(PACKAGE_ROOT)) {
          if (include.length > 0 && !include.includes(skill.name)) {
            continue;
          }
          if (exclude.has(skill.name)) {
            continue;
          }
          skillsContext.effect(() => skills.register(skill));
        }
      }
      if (settings.skills.monorepo) {
        skillsContext.effect(() =>
          skills.registerProvider(
            createMonorepoProvider(settings.skills.maxDepth),
          ),
        );
      }
    });
  }

  function registerCommand(): void {
    ctx.inject([DSH_SERVICE.commands], (commandContext: Context) => {
      const commands = commandContext.get(DSH_SERVICE.commands) as
        | CommandsService
        | undefined;
      if (commands === undefined) {
        return;
      }
      commandContext.effect(() => {
        try {
          return commands.register(
            createJevCommand({ report: () => coordinator.reportJev() }),
          );
        } catch (error) {
          reportError(error, warn);
          return () => undefined;
        }
      });
    });
  }
}
