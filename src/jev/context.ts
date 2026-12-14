import { posix } from 'node:path';
import { parseTsconfigAliases, type PathAlias } from '@/jev/aliases.js';
import {
  collectModuleImports,
  importProbePaths,
  importsTarget,
} from '@/jev/imports.js';
import { type JevRelatedFile } from '@/jev/model.js';
import { SENSITIVE_NAME, SKIP_DIRECTORIES } from '@/jev/patterns.js';
import { GENERAL_LANGUAGE, languageOfPath } from '@/languages.js';
import { reportError } from '@/report.js';
import { isTestPath } from '@/source-path.js';

const DEFAULT_MAX_CANDIDATE_BYTES = 32_000;
const DEFAULT_MAX_SCAN_FILES = 1_024;
const DEFAULT_MAX_SCAN_DEPTH = 10;
const MAX_RELATED_PROBES = 8;
const TYPESCRIPT_LANGUAGES: ReadonlySet<string> = new Set([
  'typescript',
  'javascript',
]);
const TEST_DIRECTORIES = ['__tests__', 'tests', 'test'] as const;
const TEST_DIRECTORY_SET: ReadonlySet<string> = new Set(TEST_DIRECTORIES);

export interface FsTargetLike {
  targetKey: string;
}

export interface FsInfoLike {
  type: string;
  size?: number;
  mtimeMs?: number;
}

export interface FsEntryLike {
  name: string;
  type: string;
  target: FsTargetLike;
  size?: number;
}

export interface RelatedFileSystem {
  resolve(
    path: string,
    options?: { cwd?: string },
  ): Promise<FsTargetLike>;
  stat(
    target: FsTargetLike,
    signal?: AbortSignal,
  ): Promise<FsInfoLike | undefined>;
  readText(target: FsTargetLike, signal?: AbortSignal): Promise<string>;
  listDir(target: FsTargetLike, signal?: AbortSignal): Promise<FsEntryLike[]>;
}

export interface RelatedSourceSettings {
  maxFiles: number;
  scanForConsumers: boolean;
}

export interface RelatedSourceOptions {
  fs: RelatedFileSystem | undefined;
  settings: RelatedSourceSettings;
  maxCandidateBytes?: number;
  maxScanFiles?: number;
  maxScanDepth?: number;
}

export interface RelatedSourceInput {
  cwd: string;
  path: string;
  body: string;
  signal?: AbortSignal;
}

export interface RelatedSourceResult {
  files: JevRelatedFile[];
  partial: boolean;
}

export interface RelatedSource {
  collect(input: RelatedSourceInput): Promise<RelatedSourceResult>;
}

interface CachedAliases {
  size: number | undefined;
  mtimeMs: number | undefined;
  aliases: readonly PathAlias[];
}

export function isSensitivePath(path: string): boolean {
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

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

export function createRelatedSource({
  fs,
  settings,
  maxCandidateBytes = DEFAULT_MAX_CANDIDATE_BYTES,
  maxScanFiles = DEFAULT_MAX_SCAN_FILES,
  maxScanDepth = DEFAULT_MAX_SCAN_DEPTH,
}: RelatedSourceOptions): RelatedSource {
  const aliasCache = new Map<string, CachedAliases>();

  async function aliasesFor(
    cwd: string,
    signal: AbortSignal | undefined,
  ): Promise<readonly PathAlias[]> {
    if (fs === undefined || isAborted(signal)) {
      return [];
    }
    try {
      const target = await fs.resolve('tsconfig.json', { cwd });
      const metadata = await fs.stat(target, signal);
      if (metadata?.type !== 'file') {
        aliasCache.delete(cwd);
        return [];
      }
      if ((metadata.size ?? 0) > maxCandidateBytes) {
        return [];
      }
      const cached = aliasCache.get(cwd);
      if (
        cached !== undefined
        && cached.size === metadata.size
        && cached.mtimeMs === metadata.mtimeMs
      ) {
        return cached.aliases;
      }
      const raw = await fs.readText(target, signal);
      if (Buffer.byteLength(raw) > maxCandidateBytes) {
        return [];
      }
      const parsed = parseTsconfigAliases(raw);
      aliasCache.set(cwd, {
        size: metadata.size,
        mtimeMs: metadata.mtimeMs,
        aliases: parsed,
      });
      return parsed;
    } catch (error) {
      if (isAbsentError(error)) {
        aliasCache.delete(cwd);
        return [];
      }
      reportError(error);
      aliasCache.set(cwd, { size: undefined, mtimeMs: undefined, aliases: [] });
      return [];
    }
  }

  async function collect({
    cwd,
    path,
    body,
    signal,
  }: RelatedSourceInput): Promise<RelatedSourceResult> {
    if (fs === undefined || isAborted(signal)) {
      return { files: [], partial: true };
    }
    const aliases = TYPESCRIPT_LANGUAGES.has(languageOfPath(path))
      ? await aliasesFor(cwd, signal)
      : [];
    if (isAborted(signal)) {
      return { files: [], partial: true };
    }
    const imported = await collectImports({
      cwd,
      path,
      body,
      fs,
      maxBytes: maxCandidateBytes,
      aliases,
      signal,
    });
    const files = [...imported.files];
    const seenPaths = new Set<string>([
      path,
      ...files.map((entry) => entry.path),
    ]);
    let partial = imported.partial;
    if (files.length < settings.maxFiles && !isAborted(signal)) {
      const nearby = await collectNearbyCompanion({
        cwd,
        path,
        fs,
        maxBytes: maxCandidateBytes,
        seenPaths,
        signal,
      });
      if (nearby.file !== undefined) {
        files.push(nearby.file);
        seenPaths.add(nearby.file.path);
      }
      partial = partial || nearby.partial;
    }
    if (
      settings.scanForConsumers
      && files.length < settings.maxFiles
      && !isAborted(signal)
    ) {
      const consumers = await collectConsumers({
        cwd,
        path,
        fs,
        maxBytes: maxCandidateBytes,
        maxFiles: maxScanFiles,
        maxDepth: maxScanDepth,
        limit: settings.maxFiles - files.length,
        aliases,
        signal,
      });
      for (const consumer of consumers.files) {
        if (!seenPaths.has(consumer.path)) {
          files.push(consumer);
          seenPaths.add(consumer.path);
        }
      }
      partial = partial || consumers.partial;
    }
    return { files: files.slice(0, settings.maxFiles), partial };
  }

  return { collect };
}

async function collectImports({
  cwd,
  path,
  body,
  fs,
  maxBytes,
  aliases,
  signal,
}: {
  cwd: string;
  path: string;
  body: string;
  fs: RelatedFileSystem;
  maxBytes: number;
  aliases: readonly PathAlias[];
  signal?: AbortSignal;
}): Promise<{ files: JevRelatedFile[]; partial: boolean }> {
  const candidates = [...collectModuleImports({ path, body, aliases })];
  const files: JevRelatedFile[] = [];
  const seen = new Set<string>([path]);
  let partial = candidates.length > MAX_RELATED_PROBES;
  for (const candidate of candidates) {
    if (signal?.aborted === true) {
      return { files, partial: true };
    }
    if (
      candidate === ''
      || candidate.startsWith('..')
      || candidate.startsWith('/')
      || isSensitivePath(candidate)
    ) {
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
    if (resolved.file === undefined || seen.has(resolved.file.path)) {
      continue;
    }
    seen.add(resolved.file.path);
    files.push({ ...resolved.file, relation: 'imported' });
  }
  return { files, partial };
}

async function collectNearbyCompanion({
  cwd,
  path,
  fs,
  maxBytes,
  seenPaths,
  signal,
}: {
  cwd: string;
  path: string;
  fs: RelatedFileSystem;
  maxBytes: number;
  seenPaths: ReadonlySet<string>;
  signal?: AbortSignal;
}): Promise<{ file: JevRelatedFile | undefined; partial: boolean }> {
  const candidates = isTestPath(path)
    ? testedSourcePaths(path)
    : companionTestPaths(path);
  const relation: JevRelatedFile['relation'] = isTestPath(path)
    ? 'imported'
    : 'test';
  let partial = false;
  for (const candidate of candidates) {
    if (signal?.aborted === true) {
      return { file: undefined, partial: true };
    }
    if (seenPaths.has(candidate) || isSensitivePath(candidate)) {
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
    return { file: { ...resolved.file, relation }, partial };
  }
  return { file: undefined, partial };
}

async function collectConsumers({
  cwd,
  path,
  fs,
  maxBytes,
  maxFiles,
  maxDepth,
  limit,
  aliases,
  signal,
}: {
  cwd: string;
  path: string;
  fs: RelatedFileSystem;
  maxBytes: number;
  maxFiles: number;
  maxDepth: number;
  limit: number;
  aliases: readonly PathAlias[];
  signal?: AbortSignal;
}): Promise<{ files: JevRelatedFile[]; partial: boolean }> {
  const files: JevRelatedFile[] = [];
  let visited = 0;
  let partial = false;
  const root = await fs.resolve('.', { cwd });
  const queue: Array<{ target: FsTargetLike; relative: string; depth: number }>
    = [{ target: root, relative: '', depth: 0 }];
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
      const relative
        = directory.relative === ''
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
      if (
        languageOfPath(relative) === GENERAL_LANGUAGE
        || isTestPath(relative)
      ) {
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
      const imports = collectModuleImports({
        path: relative,
        body: consumerBody,
        aliases,
      });
      if (!importsTarget(imports, path)) {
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

async function listOrReport({
  fs,
  target,
  signal,
}: {
  fs: RelatedFileSystem;
  target: FsTargetLike;
  signal?: AbortSignal;
}): Promise<FsEntryLike[] | undefined> {
  try {
    return await fs.listDir(target, signal);
  } catch (error) {
    reportError(error);
    return undefined;
  }
}

async function textOrReport({
  fs,
  target,
  signal,
}: {
  fs: RelatedFileSystem;
  target: FsTargetLike;
  signal?: AbortSignal;
}): Promise<string | undefined> {
  try {
    return await fs.readText(target, signal);
  } catch (error) {
    reportError(error);
    return undefined;
  }
}

interface CandidateOutcome {
  file: { path: string; body: string } | undefined;
  oversized: boolean;
}

async function resolveModule({
  cwd,
  requested,
  fs,
  maxBytes,
  signal,
}: {
  cwd: string;
  requested: string;
  fs: RelatedFileSystem;
  maxBytes: number;
  signal?: AbortSignal;
}): Promise<CandidateOutcome> {
  const probes = importProbePaths(requested);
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

async function readCandidate({
  cwd,
  path,
  fs,
  maxBytes,
  signal,
}: {
  cwd: string;
  path: string;
  fs: RelatedFileSystem;
  maxBytes: number;
  signal?: AbortSignal;
}): Promise<CandidateOutcome> {
  try {
    return await readFile({ cwd, path, fs, maxBytes, signal });
  } catch (error) {
    if (!isAbsentError(error)) {
      throw error;
    }
    return { file: undefined, oversized: false };
  }
}

async function readFile({
  cwd,
  path,
  fs,
  maxBytes,
  signal,
}: {
  cwd: string;
  path: string;
  fs: RelatedFileSystem;
  maxBytes: number;
  signal?: AbortSignal;
}): Promise<CandidateOutcome> {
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

function isAbsentError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null || !('code' in error)) {
    return false;
  }
  const code = (error as { code?: unknown }).code;
  return (
    code === 'ENOENT'
    || code === 'ENOTDIR'
    || code === 'FS_NOT_FOUND'
    || code === 'FS_NOT_REGULAR_FILE'
  );
}

export function companionTestPaths(path: string): string[] {
  const extension = posix.extname(path);
  if (extension === '') {
    return [];
  }
  const directory = posix.dirname(path);
  const stem = posix.basename(path, extension);
  const fileNames = [
    `${stem}.test${extension}`,
    `${stem}.spec${extension}`,
    `${stem}_test${extension}`,
    `test_${stem}${extension}`,
    ...(extension === '.java' ? [`${stem}Test${extension}`] : []),
  ];
  const candidates: string[] = [];
  for (const name of fileNames) {
    candidates.push(posix.join(directory, name));
  }
  for (const testDir of TEST_DIRECTORIES) {
    for (const name of fileNames) {
      candidates.push(posix.join(directory, testDir, name));
    }
  }
  return candidates;
}

export function testedSourcePaths(path: string): string[] {
  const extension = posix.extname(path);
  if (extension === '') {
    return [];
  }
  const directory = posix.dirname(path);
  const rawStem = posix.basename(path, extension);
  const sourceStem = stripTestStem(rawStem, extension);
  if (sourceStem === undefined) {
    return [];
  }
  const sourceFile = `${sourceStem}${extension}`;
  const candidates: string[] = [posix.join(directory, sourceFile)];
  const dirName = posix.basename(directory);
  if (TEST_DIRECTORY_SET.has(dirName)) {
    const parent = posix.dirname(directory);
    candidates.push(posix.join(parent, sourceFile));
  }
  return candidates;
}

function stripTestStem(stem: string, extension: string): string | undefined {
  if (stem.endsWith('.test')) {
    return stem.slice(0, -'.test'.length);
  }
  if (stem.endsWith('.spec')) {
    return stem.slice(0, -'.spec'.length);
  }
  if (stem.endsWith('_test')) {
    return stem.slice(0, -'_test'.length);
  }
  if (stem.startsWith('test_') && stem.length > 'test_'.length) {
    return stem.slice('test_'.length);
  }
  if (extension === '.java' && stem.endsWith('Test') && stem.length > 'Test'.length) {
    return stem.slice(0, -'Test'.length);
  }
  return undefined;
}
