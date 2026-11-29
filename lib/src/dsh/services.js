import { APPLY_PATCH_TOOL, EDIT_TOOL, STR_REPLACE_EDITOR_TOOL, WRITE_TOOL, } from './tool-names.js';
export const PLUGIN_NAME = 'sideroom-dsh';
export const DSH_SERVICE = {
    tools: 'tools',
    systemPrompt: 'systemPrompt',
    skills: 'skills',
    commands: 'commands',
    credentials: 'credentials',
    fs: 'fs',
    workingDirectory: 'workingDirectory',
};
const MUTATION_TOOL_NAMES = [
    WRITE_TOOL,
    EDIT_TOOL,
    APPLY_PATCH_TOOL,
    STR_REPLACE_EDITOR_TOOL,
];
export function isSubagent(agent) {
    const origin = agent?.session?.header?.origin;
    return origin === 'subagent';
}
export function hasToolLookup(ctx) {
    const tools = ctx.tools;
    return typeof tools?.get === 'function';
}
export function hasVisibleMutationTool({ ctx, scope, toolSet, }) {
    const tools = ctx.tools;
    if (typeof tools?.get !== 'function') {
        return true;
    }
    return MUTATION_TOOL_NAMES.some((toolName) => tools.get?.(toolName, scope, toolSet) !== undefined);
}
function visibleSectionText({ ctx, text, assembleContext, }) {
    const toolSet = assembleContext.toolSet;
    if (toolSet === undefined) {
        return text;
    }
    const visible = hasVisibleMutationTool({
        ctx,
        scope: assembleContext.scope,
        toolSet,
    });
    return visible ? text : '';
}
export function adaptPromptSection(ctx, section) {
    if (section.name === 'sideroom.explain') {
        return {
            name: section.name,
            order: section.order,
            interpolate: section.interpolate,
            text: (assembleContext) => {
                if (isSubagent(assembleContext.agent)) {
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
        text: (assembleContext) => visibleSectionText({ ctx, text: section.text, assembleContext }),
    };
}
export function warningSinkOf(ctx) {
    const candidate = ctx.logger;
    if (typeof candidate === 'function') {
        const named = candidate(PLUGIN_NAME);
        if (typeof named?.warn === 'function') {
            return (message) => {
                named.warn?.(message);
            };
        }
    }
    return console.warn;
}
export function credentialsLookup(ctx) {
    return ctx.get(DSH_SERVICE.credentials);
}
export function fileSystemPort(ctx) {
    return ctx.get(DSH_SERVICE.fs);
}
