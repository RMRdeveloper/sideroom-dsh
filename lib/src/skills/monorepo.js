import { dirname, join } from 'node:path';
import { isFileIfPresent, readDirectoryIfPresent, readTextIfPresent, } from '../fs-read.js';
import { booleanField, isSkillName, parseFrontmatter, } from './frontmatter.js';
const PROVIDER_NAME = 'sideroom-monorepo';
const SKIPPED_DIRECTORIES = new Set([
    'node_modules',
    'dist',
    'build',
    'coverage',
    'vendor',
    'target',
    'out',
]);
const SKILL_ROOTS = [
    { segment: join('.dsh', 'skills'), baseRank: 120 },
    { segment: join('.agents', 'skills'), baseRank: 220 },
];
async function childDirectories(directory) {
    const entries = await readDirectoryIfPresent(directory);
    const children = [];
    for (const entry of entries) {
        if (!entry.isDirectory() || entry.isSymbolicLink()) {
            continue;
        }
        if (entry.name.startsWith('.') || SKIPPED_DIRECTORIES.has(entry.name)) {
            continue;
        }
        children.push(join(directory, entry.name));
    }
    return children;
}
function isAborted(signal) {
    return signal?.aborted === true;
}
async function directoriesAtDepth({ root, maxDepth, signal, }) {
    const visited = [];
    let frontier = [root];
    for (let depth = 1; depth <= maxDepth; depth += 1) {
        if (isAborted(signal)) {
            return { directories: visited, complete: false };
        }
        const next = [];
        for (const directory of frontier) {
            next.push(...(await childDirectories(directory)));
        }
        if (next.length === 0) {
            break;
        }
        for (const directory of next) {
            visited.push({ path: directory, depth });
        }
        frontier = next;
    }
    return { directories: visited, complete: true };
}
async function skillFiles(skillsDirectory) {
    const entries = await readDirectoryIfPresent(skillsDirectory);
    const files = [];
    for (const entry of entries) {
        if (entry.isFile() && entry.name.endsWith('.md')) {
            files.push(join(skillsDirectory, entry.name));
            continue;
        }
        if (!entry.isDirectory() || entry.isSymbolicLink()) {
            continue;
        }
        const bundle = join(skillsDirectory, entry.name, 'SKILL.md');
        if (await isFileIfPresent(bundle)) {
            files.push(bundle);
        }
    }
    return files;
}
async function candidateFor({ file, rank, warn, }) {
    const text = await readTextIfPresent(file);
    if (text === undefined) {
        return null;
    }
    const parsed = parseFrontmatter(text);
    const name = parsed.fields.name;
    const description = parsed.fields.description;
    if (name === undefined || description === undefined) {
        return null;
    }
    if (description === '') {
        warn(`skill file ${file} ignored: missing skill description`);
        return null;
    }
    if (!isSkillName(name)) {
        warn(`skill file ${file} ignored: invalid skill name "${name}"`);
        return null;
    }
    return {
        name,
        description,
        whenToUse: parsed.fields.whenToUse,
        ...(parsed.metadata !== undefined ? { metadata: parsed.metadata } : {}),
        invocation: {
            modelInvocable: !booleanField({
                fields: parsed.fields,
                key: 'disable-model-invocation',
                fallback: false,
            }),
            userInvocable: booleanField({
                fields: parsed.fields,
                key: 'user-invocable',
                fallback: true,
            }),
        },
        source: 'custom',
        provider: PROVIDER_NAME,
        path: file,
        resourceBase: { kind: 'directory', path: dirname(file) },
        rank,
        locator: { path: file, rank },
    };
}
export function createMonorepoProvider({ maxDepth, warn, }) {
    return (control) => ({
        name: PROVIDER_NAME,
        async list(options) {
            const signal = options.signal ?? control.signal;
            if (signal.aborted) {
                return { candidates: [], complete: false };
            }
            const root = options.cwd ?? process.cwd();
            const discovered = await directoriesAtDepth({ root, maxDepth, signal });
            const found = [];
            const seen = new Set();
            for (const directory of discovered.directories) {
                if (signal.aborted) {
                    return { candidates: found, complete: false };
                }
                for (const skillRoot of SKILL_ROOTS) {
                    const files = await skillFiles(join(directory.path, skillRoot.segment));
                    for (const file of files) {
                        const candidate = await candidateFor({
                            file,
                            rank: skillRoot.baseRank + directory.depth * 10,
                            warn,
                        });
                        if (candidate === null || seen.has(candidate.name)) {
                            continue;
                        }
                        seen.add(candidate.name);
                        found.push(candidate);
                    }
                }
            }
            return { candidates: found, complete: discovered.complete };
        },
        async get(candidate) {
            const locator = candidate.locator;
            const text = await readTextIfPresent(locator.path);
            if (text === undefined) {
                return undefined;
            }
            const parsed = parseFrontmatter(text);
            return {
                name: candidate.name,
                description: candidate.description,
                whenToUse: candidate.whenToUse,
                ...(parsed.metadata !== undefined ? { metadata: parsed.metadata } : {}),
                content: parsed.body.trim(),
                path: locator.path,
                resourceBase: { kind: 'directory', path: dirname(locator.path) },
                source: candidate.source,
                invocation: candidate.invocation,
                provider: PROVIDER_NAME,
            };
        },
    });
}
