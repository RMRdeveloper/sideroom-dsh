import { stringArgument } from '../dsh/arguments.js';
import { GENERAL_LANGUAGE, guideFileFor, languageOfPath } from '../languages.js';
import { CONTRACT_SLOT } from './slots.js';
export const GUIDELINES_TOOL_NAME = 'sideroom_guidelines';
export const LOCAL_GUIDELINES_PATH = '.dsh/sideroom/guidelines.md';
export const LOCAL_LANGUAGES_DIR = '.dsh/sideroom/languages';
function targetPathsOf(args) {
    const paths = [];
    const single = stringArgument(args, 'path').trim();
    if (single !== '') {
        paths.push(single);
    }
    const rawList = args?.paths;
    if (Array.isArray(rawList)) {
        for (const entry of rawList) {
            if (typeof entry === 'string' && entry.trim() !== '') {
                paths.push(entry.trim());
            }
        }
    }
    return paths;
}
function uniqueLanguagesOf(paths) {
    if (paths.length === 0) {
        return [GENERAL_LANGUAGE];
    }
    const seen = new Set();
    for (const target of paths) {
        seen.add(languageOfPath(target));
    }
    return [...seen];
}
function loadContent({ guides, languages, includeContract, }) {
    if (languages.length === 1 && includeContract) {
        return guides.load(languages[0]);
    }
    const sections = [];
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
        }
        else if (guides.loadAddendum === undefined) {
            sections.push(guides.load(language));
        }
    }
    return sections.join('\n\n---\n\n');
}
async function readLocalSections({ readLocalGuide, exec, languages, includeContract, }) {
    if (readLocalGuide === undefined) {
        return [];
    }
    const sections = [];
    if (includeContract) {
        const projectGuide = await readLocalGuide({
            relativePath: LOCAL_GUIDELINES_PATH,
            exec,
        });
        if (projectGuide !== undefined && projectGuide.trim() !== '') {
            sections.push(`## Project guidelines\n\n${projectGuide.trim()}`);
        }
    }
    for (const language of languages) {
        const guideName = guideFileFor(language);
        if (guideName === null) {
            continue;
        }
        const localLanguage = await readLocalGuide({
            relativePath: `${LOCAL_LANGUAGES_DIR}/${guideName}.md`,
            exec,
        });
        if (localLanguage !== undefined && localLanguage.trim() !== '') {
            sections.push(`## Project ${language} guidelines\n\n${localLanguage.trim()}`);
        }
    }
    return sections;
}
export function createGuidelinesTool({ guides, store, readLocalGuide, }) {
    const inflightContract = new Set();
    return {
        name: GUIDELINES_TOOL_NAME,
        description: 'Load the coding guidelines before editing a source file. Returns the 20 canonical rules plus the guide '
            + 'for the target file language. Reuse loaded guides across the session; reload after compaction. '
            + 'Mutations of source files are denied until the matching guide is loaded.',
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
                    description: 'Optional list of target file paths to load multiple language guides in one call.',
                },
                force: {
                    type: 'boolean',
                    description: 'Optional flag to force reloading the full contract and language guides even if already active.',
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
                { type: 'text', text: value.content },
            ],
        },
        isConcurrencySafe: () => true,
        async execute(args, exec) {
            const languages = uniqueLanguagesOf(targetPathsOf(args));
            const agentId = exec.agent === undefined ? undefined : String(exec.agent.id);
            const force = args?.force === true;
            const contractAlreadyActive = !force
                && agentId !== undefined
                && (store.isLoaded(agentId, CONTRACT_SLOT) || inflightContract.has(agentId));
            const missingLanguages = force || agentId === undefined
                ? languages
                : languages.filter((language) => !store.isLoaded(agentId, language));
            let reservedContract = false;
            if (agentId !== undefined && !contractAlreadyActive) {
                inflightContract.add(agentId);
                reservedContract = true;
            }
            try {
                let content;
                if (!force
                    && agentId !== undefined
                    && contractAlreadyActive
                    && missingLanguages.length === 0) {
                    content = `Sideroom guidelines already active for ${languages.join(', ')}. Follow the loaded contract and language rules.`;
                }
                else {
                    const toLoad = missingLanguages.length > 0 ? missingLanguages : languages;
                    const base = loadContent({
                        guides,
                        languages: toLoad,
                        includeContract: !contractAlreadyActive,
                    });
                    const localSections = await readLocalSections({
                        readLocalGuide,
                        exec,
                        languages: toLoad,
                        includeContract: !contractAlreadyActive,
                    });
                    content = localSections.length === 0
                        ? base
                        : [base, ...localSections].filter((part) => part !== '').join('\n\n---\n\n');
                }
                if (agentId !== undefined) {
                    store.markLoaded(agentId, CONTRACT_SLOT);
                    for (const language of languages) {
                        store.markLoaded(agentId, language);
                    }
                }
                return {
                    language: languages[0],
                    languages,
                    content,
                };
            }
            finally {
                if (reservedContract && agentId !== undefined) {
                    inflightContract.delete(agentId);
                }
            }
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
