import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createCheckTracker } from './src/checks/tracker.js';
import { Config, normalizeConfig } from './src/config.js';
import { mutationInspectionOf, readFileText, workingDirectoryOf, } from './src/dsh/execution.js';
import { adaptPromptSection, credentialsLookup, DSH_SERVICE, fileSystemPort, PLUGIN_NAME, warningSinkOf, } from './src/dsh/services.js';
import { createGuides } from './src/guidelines/guides.js';
import { createGuidelinesTool } from './src/guidelines/tool.js';
import { createFetchTransport } from './src/jev/client.js';
import { createJevCommand } from './src/jev/command.js';
import { createRelatedSource } from './src/jev/context.js';
import { createJev } from './src/jev/index.js';
import { createKeyResolver } from './src/jev/key.js';
import { createMutationInspector } from './src/mutations/inspector.js';
import { createPendingNotes } from './src/mutations/pending-notes.js';
import { promptSections } from './src/prompt.js';
import { reportError } from './src/report.js';
import { createTurnCoordinator } from './src/runtime/coordinator.js';
import { createSkillCatalog } from './src/skills/catalog.js';
import { createMonorepoProvider } from './src/skills/monorepo.js';
import { createRunStore } from './src/state/store.js';
export { Config };
export const name = PLUGIN_NAME;
export const inject = [DSH_SERVICE.tools, DSH_SERVICE.systemPrompt];
const PACKAGE_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export function apply(ctx, config) {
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
        readText: ({ path, cwd, signal }) => readFileText({ ctx, cwd, filePath: path, signal }),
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
    ctx.effect(() => coordinator.dispose);
    ctx.effect(() => ctx.tools.register(createGuidelinesTool({ guides, store })));
    for (const section of promptSections(settings.prompt)) {
        ctx.effect(() => ctx.systemPrompt.section(adaptPromptSection(ctx, section)));
    }
    registerSkills();
    registerCommand();
    ctx.on('agent/disposed', (payload) => {
        coordinator.disposeAgent(String(payload.agent.id));
    });
    ctx.on('agent/pre-step', (payload, next) => {
        coordinator.beginStep({
            agentId: payload?.agent === undefined ? undefined : String(payload.agent.id),
            turn: payload?.turn ?? -1,
        });
        return next();
    });
    ctx.on('tools/pre-execute', (exec, next) => coordinator.beforeTool({ exec, next }));
    ctx.on('tools/post-execute', async (exec, result, next) => coordinator.afterTool({ exec, result, decision: await next() }));
    ctx.on('agent/turn-stopping', (payload) => coordinator.beforeTurnStop({
        agent: payload.agent,
        signal: payload.signal,
    }));
    return Promise.resolve();
    function registerSkills() {
        if (!settings.skills.enabled) {
            return;
        }
        ctx.inject([DSH_SERVICE.skills], (skillsContext) => {
            const skills = skillsContext.get(DSH_SERVICE.skills);
            if (skills === undefined) {
                return;
            }
            if (settings.skills.packaged) {
                for (const skill of createSkillCatalog(PACKAGE_ROOT)) {
                    skillsContext.effect(() => skills.register(skill));
                }
            }
            if (settings.skills.monorepo) {
                skillsContext.effect(() => skills.registerProvider(createMonorepoProvider(settings.skills.maxDepth)));
            }
        });
    }
    function registerCommand() {
        ctx.inject([DSH_SERVICE.commands], (commandContext) => {
            const commands = commandContext.get(DSH_SERVICE.commands);
            if (commands === undefined) {
                return;
            }
            commandContext.effect(() => {
                try {
                    return commands.register(createJevCommand({ report: () => coordinator.reportJev() }));
                }
                catch (error) {
                    reportError(error, warn);
                    return () => undefined;
                }
            });
        });
    }
}
