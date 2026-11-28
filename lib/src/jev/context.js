import { posix } from 'node:path';
import { isTestPath } from './model.js';
import { CODE_COMMENT_PATTERN, IMPORT_PATTERNS, PROBE_EXTENSIONS, PROBE_INDEXES, PYTHON_IMPORT_PATTERN, SENSITIVE_NAME, SKIP_DIRECTORIES, } from './patterns.js';
import { GENERAL_LANGUAGE, languageOfPath } from '../languages.js';
import { reportError } from '../report.js';
const DEFAULT_MAX_CANDIDATE_BYTES = 32_000;
const DEFAULT_MAX_SCAN_FILES = 1_024;
const DEFAULT_MAX_SCAN_DEPTH = 10;
const MAX_RELATED_PROBES = 8;
const TYPESCRIPT_LANGUAGES = new Set([
    'typescript',
    'javascript',
]);
const PYTHON_LANGUAGE = 'python';
export function isSensitivePath(path) {
    for (const segment of path.split(/[/\\]/u)) {
        if (segment === '' || segment === '.' || segment === '..') {
            continue;
        }
        if (segment.startsWith('.') || SENSITIVE_NAME.test(segment)) {
            return true;
        }
    }
    return false;
}
function isAborted(signal) {
    return signal?.aborted === true;
}
export function createRelatedSource({ fs, settings, maxCandidateBytes = DEFAULT_MAX_CANDIDATE_BYTES, maxScanFiles = DEFAULT_MAX_SCAN_FILES, maxScanDepth = DEFAULT_MAX_SCAN_DEPTH, }) {
    async function collect({ cwd, path, body, signal, }) {
        if (fs === undefined) {
            return { files: [], partial: true };
        }
        if (isAborted(signal)) {
            return { files: [], partial: true };
        }
        const imported = await collectImports({
            cwd,
            path,
            body,
            fs,
            maxBytes: maxCandidateBytes,
            signal,
        });
        const files = [...imported.files];
        let partial = imported.partial;
        if (files.length < settings.maxFiles && !isAborted(signal)) {
            const testOutcome = await collectCompanionTest({
                cwd,
                path,
                fs,
                maxBytes: maxCandidateBytes,
                signal,
            });
            if (testOutcome.file !== undefined) {
                files.push(testOutcome.file);
            }
            partial = partial || testOutcome.partial;
        }
        if (settings.scanForConsumers
            && files.length < settings.maxFiles
            && !isAborted(signal)) {
            const consumers = await collectConsumers({
                cwd,
                path,
                fs,
                maxBytes: maxCandidateBytes,
                maxFiles: maxScanFiles,
                maxDepth: maxScanDepth,
                limit: settings.maxFiles - files.length,
                signal,
            });
            files.push(...consumers.files);
            partial = partial || consumers.partial;
        }
        return { files: files.slice(0, settings.maxFiles), partial };
    }
    return { collect };
}
async function collectImports({ cwd, path, body, fs, maxBytes, signal, }) {
    const candidates = [...references(path, body)];
    const files = [];
    let partial = candidates.length > MAX_RELATED_PROBES;
    for (const candidate of candidates) {
        if (signal?.aborted === true) {
            return { files, partial: true };
        }
        if (isSensitivePath(candidate)) {
            continue;
        }
        if (files.length >= MAX_RELATED_PROBES) {
            return { files, partial: true };
        }
        const resolved = await resolveModule({
            cwd,
            requested: candidate,
            fs,
            maxBytes,
            signal,
        });
        if (resolved.oversized) {
            partial = true;
        }
        if (resolved.file === undefined || resolved.file.path === path) {
            continue;
        }
        files.push({ ...resolved.file, relation: 'imported' });
    }
    return { files, partial };
}
async function collectCompanionTest({ cwd, path, fs, maxBytes, signal, }) {
    let partial = false;
    for (const candidate of companionTestPaths(path)) {
        if (signal?.aborted === true) {
            return { file: undefined, partial: true };
        }
        if (isSensitivePath(candidate)) {
            continue;
        }
        const resolved = await readCandidate({
            cwd,
            path: candidate,
            fs,
            maxBytes,
            signal,
        });
        if (resolved.oversized) {
            partial = true;
            continue;
        }
        if (resolved.file === undefined) {
            continue;
        }
        return { file: { ...resolved.file, relation: 'test' }, partial };
    }
    return { file: undefined, partial };
}
async function collectConsumers({ cwd, path, fs, maxBytes, maxFiles, maxDepth, limit, signal, }) {
    const requested = modulePath(path);
    const files = [];
    let visited = 0;
    let partial = false;
    const root = await fs.resolve('.', { cwd });
    const queue = [{ target: root, relative: '', depth: 0 }];
    while (queue.length > 0) {
        if (isAborted(signal)) {
            return { files, partial: true };
        }
        const directory = queue.shift();
        if (directory === undefined) {
            break;
        }
        if (directory.depth > maxDepth) {
            partial = true;
            continue;
        }
        const entries = await listOrReport({ fs, target: directory.target, signal });
        if (entries === undefined) {
            partial = true;
            continue;
        }
        for (const entry of entries) {
            if (isAborted(signal) || visited >= maxFiles) {
                return { files, partial: true };
            }
            if (entry.name.startsWith('.') || SENSITIVE_NAME.test(entry.name)) {
                continue;
            }
            const relative = directory.relative === ''
                ? entry.name
                : `${directory.relative}/${entry.name}`;
            if (entry.type === 'directory') {
                if (!SKIP_DIRECTORIES.has(entry.name)) {
                    queue.push({
                        target: entry.target,
                        relative,
                        depth: directory.depth + 1,
                    });
                }
                continue;
            }
            if (entry.type !== 'file' || relative === path) {
                continue;
            }
            if (languageOfPath(relative) === GENERAL_LANGUAGE
                || isTestPath(relative)) {
                continue;
            }
            visited += 1;
            if ((entry.size ?? 0) > maxBytes) {
                partial = true;
                continue;
            }
            const consumerBody = await textOrReport({ fs, target: entry.target, signal });
            if (consumerBody === undefined) {
                partial = true;
                continue;
            }
            if (!references(relative, consumerBody).has(requested)) {
                continue;
            }
            files.push({ path: relative, body: consumerBody, relation: 'consumer' });
            if (files.length >= limit) {
                return { files, partial };
            }
        }
    }
    return { files, partial };
}
async function listOrReport({ fs, target, signal, }) {
    try {
        return await fs.listDir(target, signal);
    }
    catch (error) {
        reportError(error);
        return undefined;
    }
}
async function textOrReport({ fs, target, signal, }) {
    try {
        return await fs.readText(target, signal);
    }
    catch (error) {
        reportError(error);
        return undefined;
    }
}
async function resolveModule({ cwd, requested, fs, maxBytes, signal, }) {
    const probes = [
        ...PROBE_EXTENSIONS.map((extension) => `${requested}${extension}`),
        ...PROBE_INDEXES.map((index) => `${requested}/${index}`),
    ];
    let oversized = false;
    for (const probe of probes) {
        if (signal?.aborted === true) {
            return { file: undefined, oversized };
        }
        const candidate = await readCandidate({
            cwd,
            path: probe,
            fs,
            maxBytes,
            signal,
        });
        if (candidate.oversized) {
            oversized = true;
            continue;
        }
        if (candidate.file !== undefined) {
            return { file: candidate.file, oversized };
        }
    }
    return { file: undefined, oversized };
}
async function readCandidate({ cwd, path, fs, maxBytes, signal, }) {
    try {
        return await readFile({ cwd, path, fs, maxBytes, signal });
    }
    catch (error) {
        if (!isAbsentError(error)) {
            throw error;
        }
        return { file: undefined, oversized: false };
    }
}
async function readFile({ cwd, path, fs, maxBytes, signal, }) {
    const target = await fs.resolve(path, { cwd });
    const metadata = await fs.stat(target, signal);
    if (metadata?.type !== 'file') {
        return { file: undefined, oversized: false };
    }
    if ((metadata.size ?? 0) > maxBytes) {
        return { file: undefined, oversized: true };
    }
    const body = await fs.readText(target, signal);
    if (Buffer.byteLength(body) > maxBytes) {
        return { file: undefined, oversized: true };
    }
    return { file: { path, body }, oversized: false };
}
function isAbsentError(error) {
    if (typeof error !== 'object' || error === null || !('code' in error)) {
        return false;
    }
    const code = error.code;
    return (code === 'ENOENT'
        || code === 'ENOTDIR'
        || code === 'FS_NOT_FOUND'
        || code === 'FS_NOT_REGULAR_FILE');
}
export function references(path, body) {
    const names = new Set();
    const language = languageOfPath(path);
    const code = body.replace(CODE_COMMENT_PATTERN, '');
    if (TYPESCRIPT_LANGUAGES.has(language)) {
        for (const pattern of IMPORT_PATTERNS) {
            for (const match of code.matchAll(pattern)) {
                const specifier = match[1];
                if (specifier !== undefined) {
                    names.add(modulePath(posix.normalize(posix.join(posix.dirname(path), specifier))));
                }
            }
        }
    }
    if (language === PYTHON_LANGUAGE) {
        for (const match of code.matchAll(PYTHON_IMPORT_PATTERN)) {
            const dots = match[1]?.length ?? 0;
            const specifier = match[2]?.replaceAll('.', '/') ?? '';
            const parent = posix.resolve('/', posix.dirname(path), ...Array.from({ length: Math.max(dots - 1, 0) }, () => '..'));
            names.add(modulePath(posix.join(parent.slice(1), specifier)));
        }
    }
    return names;
}
export function modulePath(path) {
    const extension = posix.extname(path);
    const withoutExtension = extension === '' ? path : path.slice(0, -extension.length);
    return withoutExtension.endsWith('/index')
        ? withoutExtension.slice(0, -'/index'.length)
        : withoutExtension;
}
export function companionTestPaths(path) {
    const extension = posix.extname(path);
    if (extension === '') {
        return [];
    }
    const base = path.slice(0, -extension.length);
    return [
        `${base}.test${extension}`,
        `${base}.spec${extension}`,
        `${base}_test${extension}`,
        posix.join(posix.dirname(path), `test_${posix.basename(path)}`),
    ];
}
