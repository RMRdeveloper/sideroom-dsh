import { posix } from 'node:path';
import type { PathAlias } from '@/jev/aliases.js';
import {
  CODE_COMMENT_PATTERN,
  IMPORT_PATTERNS,
  PYTHON_IMPORT_PATTERN,
  SPECIFIER_IMPORT_PATTERNS,
} from '@/jev/patterns.js';
import { languageOfPath } from '@/languages.js';

const IMPORT_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.py',
  '.go',
  '.rs',
  '.php',
  '.java',
] as const;

const IMPORT_INDEX_STEMS = ['/index', '/mod', '/__init__'] as const;

const TYPESCRIPT_LANGUAGES: ReadonlySet<string> = new Set([
  'typescript',
  'javascript',
]);

const RUST_USE = /^[ \t]*(?:pub\s+)?(?:use|mod)\s+(crate::)?([\w:]+)\s*[;{]/gmu;
const PHP_INCLUDE
  = /^[ \t]*(?:require|include)(?:_once)?\s*(?:\(?\s*__DIR__\s*\.\s*)?['"](\.[^'"]+|\/[^'"]+)['"]/gmu;
const JAVA_IMPORT = /^[ \t]*import\s+(?:static\s+)?([\w.]+)\s*;/gmu;
const GO_IMPORT = /^[ \t]*import\s*(?:\(([^)]*)\)|"([^"\n]+)")/gmu;
const GO_QUOTED_PATH = /"([^"\n]+)"/gu;
const RUST_SOURCE_ROOT = 'src';

export interface ModuleImportInput {
  path: string;
  body: string;
  aliases?: readonly PathAlias[];
}

export function modulePath(path: string): string {
  const extension = posix.extname(path);
  const withoutExtension
    = extension === '' ? path : path.slice(0, -extension.length);
  return withoutExtension.endsWith('/index')
    ? withoutExtension.slice(0, -'/index'.length)
    : withoutExtension;
}

export function importProbePaths(name: string): string[] {
  if (IMPORT_EXTENSIONS.some((extension) => name.endsWith(extension))) {
    return [name];
  }
  const paths: string[] = [];
  for (const extension of IMPORT_EXTENSIONS) {
    paths.push(`${name}${extension}`);
  }
  for (const extension of IMPORT_EXTENSIONS) {
    for (const stem of IMPORT_INDEX_STEMS) {
      paths.push(`${name}${stem}${extension}`);
    }
  }
  return paths;
}

function resolveAliasedSpecifier(
  specifier: string,
  aliases: readonly PathAlias[],
): string[] {
  const resolved: string[] = [];
  for (const alias of aliases) {
    if (!alias.wildcard) {
      if (specifier === alias.prefix) {
        for (const target of alias.targets) {
          resolved.push(modulePath(posix.normalize(target)));
        }
      }
      continue;
    }
    if (
      specifier.length >= alias.prefix.length + alias.suffix.length
      && specifier.startsWith(alias.prefix)
      && specifier.endsWith(alias.suffix)
    ) {
      const captured = specifier.slice(
        alias.prefix.length,
        specifier.length - alias.suffix.length,
      );
      for (const target of alias.targets) {
        resolved.push(
          modulePath(posix.normalize(target.replace('*', captured))),
        );
      }
    }
  }
  return resolved;
}

function addRelativeImports({
  path,
  code,
  names,
}: {
  path: string;
  code: string;
  names: Set<string>;
}): void {
  for (const pattern of IMPORT_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier !== undefined) {
        names.add(
          modulePath(
            posix.normalize(posix.join(posix.dirname(path), specifier)),
          ),
        );
      }
    }
  }
}

function addAliasedImports({
  code,
  aliases,
  names,
}: {
  code: string;
  aliases: readonly PathAlias[];
  names: Set<string>;
}): void {
  for (const pattern of SPECIFIER_IMPORT_PATTERNS) {
    for (const match of code.matchAll(pattern)) {
      const specifier = match[1];
      if (specifier === undefined) {
        continue;
      }
      for (const target of resolveAliasedSpecifier(specifier, aliases)) {
        names.add(target);
      }
    }
  }
}

function addPythonImports({
  path,
  code,
  names,
}: {
  path: string;
  code: string;
  names: Set<string>;
}): void {
  for (const match of code.matchAll(PYTHON_IMPORT_PATTERN)) {
    const dots = match[1]?.length ?? 0;
    const specifier = match[2]?.replaceAll('.', '/') ?? '';
    const parent = posix.resolve(
      '/',
      posix.dirname(path),
      ...Array.from({ length: Math.max(dots - 1, 0) }, () => '..'),
    );
    names.add(modulePath(posix.join(parent.slice(1), specifier)));
  }
}

function rustSourceRoot(path: string): string {
  if (path.startsWith(`${RUST_SOURCE_ROOT}/`)) {
    return RUST_SOURCE_ROOT;
  }
  const nested = path.indexOf(`/${RUST_SOURCE_ROOT}/`);
  if (nested === -1) {
    return posix.dirname(path);
  }
  return path.slice(0, nested + RUST_SOURCE_ROOT.length + 1);
}

function addRustImports({
  path,
  code,
  names,
}: {
  path: string;
  code: string;
  names: Set<string>;
}): void {
  const sourceRoot = rustSourceRoot(path);
  for (const match of code.matchAll(RUST_USE)) {
    const specifier = match[2]?.replaceAll('::', '/');
    if (specifier !== undefined && specifier !== '') {
      const from = match[1] !== undefined ? sourceRoot : posix.dirname(path);
      names.add(modulePath(posix.join(from, specifier)));
    }
  }
}

function addPhpImports({
  path,
  code,
  names,
}: {
  path: string;
  code: string;
  names: Set<string>;
}): void {
  for (const match of code.matchAll(PHP_INCLUDE)) {
    const specifier = match[1];
    if (specifier !== undefined && specifier !== '') {
      names.add(
        modulePath(posix.normalize(posix.join(posix.dirname(path), specifier))),
      );
    }
  }
}

function addJavaImports({
  code,
  names,
}: {
  code: string;
  names: Set<string>;
}): void {
  for (const match of code.matchAll(JAVA_IMPORT)) {
    const specifier = match[1]?.replaceAll('.', '/');
    if (specifier !== undefined && specifier !== '') {
      names.add(specifier);
    }
  }
}

function addGoImports({
  code,
  names,
}: {
  code: string;
  names: Set<string>;
}): void {
  for (const declaration of code.matchAll(GO_IMPORT)) {
    const quoted = declaration[1] ?? `"${declaration[2] ?? ''}"`;
    for (const match of quoted.matchAll(GO_QUOTED_PATH)) {
      if (match[1] !== undefined && match[1] !== '') {
        names.add(match[1]);
      }
    }
  }
}

export function collectModuleImports({
  path,
  body,
  aliases = [],
}: ModuleImportInput): Set<string> {
  const language = languageOfPath(path);
  const code = body.replace(CODE_COMMENT_PATTERN, '');
  const names = new Set<string>();
  if (TYPESCRIPT_LANGUAGES.has(language)) {
    addRelativeImports({ path, code, names });
    if (aliases.length > 0) {
      addAliasedImports({ code, aliases, names });
    }
  }
  if (language === 'python') {
    addPythonImports({ path, code, names });
  }
  if (language === 'rust') {
    addRustImports({ path, code, names });
  }
  if (language === 'php') {
    addPhpImports({ path, code, names });
  }
  if (language === 'java') {
    addJavaImports({ code, names });
  }
  if (language === 'go') {
    addGoImports({ code, names });
  }
  return names;
}

function isGoPackageOf(name: string, candidatePath: string): boolean {
  const packageParts = name.split('/');
  if (packageParts.length < 2) {
    return false;
  }
  const packageSuffix = packageParts.slice(-2).join('/');
  return posix.dirname(candidatePath).endsWith(`/${packageSuffix}`);
}

export function importsTarget(
  imports: ReadonlySet<string>,
  candidatePath: string,
): boolean {
  const target = modulePath(candidatePath);
  if (imports.has(target)) {
    return true;
  }
  for (const name of imports) {
    if (candidatePath.endsWith('.java') && target.endsWith(`/${name}`)) {
      return true;
    }
    if (candidatePath.endsWith('.go') && isGoPackageOf(name, candidatePath)) {
      return true;
    }
  }
  return false;
}
