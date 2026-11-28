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
export function adaptPromptSection(ctx, section) {
    const tools = ctx.tools;
    if (section.name !== 'sideroom.contract' || typeof tools.get !== 'function') {
        return section;
    }
    return {
        name: section.name,
        order: section.order,
        interpolate: section.interpolate,
        text: (assembleContext) => {
            const toolSet = assembleContext.toolSet;
            if (toolSet === undefined) {
                return section.text;
            }
            const hasMutation = MUTATION_TOOL_NAMES.some((toolName) => tools.get?.(toolName, assembleContext.scope, toolSet) !== undefined);
            return hasMutation ? section.text : '';
        },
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
