import { readFile, access } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { isMissingPathError } from '@/errors.js';

export interface CheckCommand {
  command: string;
  source: string;
}

const SCRIPT_PRIORITY = ['check', 'test', 'lint', 'typecheck', 'types'];
const MAX_LOCKFILE_ASCENT = 8;

const MANAGERS: Array<{ lockfile: string; prefix: string }> = [
  { lockfile: 'pnpm-lock.yaml', prefix: 'pnpm' },
  { lockfile: 'yarn.lock', prefix: 'yarn' },
  { lockfile: 'bun.lockb', prefix: 'bun run' },
  { lockfile: 'bun.lock', prefix: 'bun run' },
  { lockfile: 'package-lock.json', prefix: 'npm run' },
];

async function fileExists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (isMissingPathError(error)) {
      return false;
    }
    throw new Error(`sideroom-dsh: cannot inspect ${path}`, { cause: error });
  }
}

async function readText(path: string): Promise<string | null> {
  try {
    const text = await readFile(path, 'utf8');
    return text.replace(/^\uFEFF/, '');
  } catch (error) {
    if (isMissingPathError(error)) {
      return null;
    }
    throw new Error(`sideroom-dsh: cannot read ${path}`, { cause: error });
  }
}

async function managerPrefix(cwd: string): Promise<string> {
  let current = cwd;
  for (let depth = 0; depth <= MAX_LOCKFILE_ASCENT; depth += 1) {
    for (const manager of MANAGERS) {
      if (await fileExists(join(current, manager.lockfile))) {
        return manager.prefix;
      }
    }
    if (await fileExists(join(current, '.git'))) {
      break;
    }
    const parent = dirname(current);
    if (parent === current) {
      break;
    }
    current = parent;
  }
  return 'npm run';
}

function collapseHorizontalSpace(value: string): string {
  return value.replace(/[ \t]+/g, ' ').trim();
}

function normalizeEquivalentCommand(command: string): string {
  const collapsed = collapseHorizontalSpace(command);
  if (collapsed === 'npm test') {
    return 'npm run test';
  }
  if (collapsed === 'bun test') {
    return 'bun run test';
  }
  if (
    collapsed === 'pytest'
    || collapsed === 'uv run pytest'
    || collapsed === 'uv run pytest -q'
    || collapsed === 'poetry run pytest'
    || collapsed === 'poetry run pytest -q'
  ) {
    return 'pytest -q';
  }
  const pnpmRun = /^pnpm run ([A-Za-z0-9:_-]+)$/.exec(collapsed);
  if (pnpmRun !== null) {
    return `pnpm ${pnpmRun[1]}`;
  }
  const yarnRun = /^yarn run ([A-Za-z0-9:_-]+)$/.exec(collapsed);
  if (yarnRun !== null) {
    return `yarn ${yarnRun[1]}`;
  }
  return collapsed;
}

export function commandMatches(text: string, command: string): boolean {
  return (
    normalizeEquivalentCommand(text) === normalizeEquivalentCommand(command)
  );
}

async function packageScriptCommand(cwd: string): Promise<CheckCommand | null> {
  const raw = await readText(join(cwd, 'package.json'));
  if (raw === null) {
    return null;
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    throw new Error(`sideroom-dsh: invalid package.json in ${cwd}`, {
      cause: error,
    });
  }
  const scripts
    = typeof manifest === 'object' && manifest !== null
      ? (manifest as { scripts?: unknown }).scripts
      : undefined;
  if (typeof scripts !== 'object' || scripts === null) {
    return null;
  }
  const available = scripts as Record<string, unknown>;
  for (const name of SCRIPT_PRIORITY) {
    if (typeof available[name] === 'string') {
      const prefix = await managerPrefix(cwd);
      return { command: `${prefix} ${name}`, source: 'package.json' };
    }
  }
  return null;
}

async function composerCommand(cwd: string): Promise<CheckCommand | null> {
  const raw = await readText(join(cwd, 'composer.json'));
  if (raw === null) {
    return null;
  }
  let manifest: unknown;
  try {
    manifest = JSON.parse(raw);
  } catch (error) {
    throw new Error(`sideroom-dsh: invalid composer.json in ${cwd}`, {
      cause: error,
    });
  }
  const scripts
    = typeof manifest === 'object' && manifest !== null
      ? (manifest as { scripts?: unknown }).scripts
      : undefined;
  if (typeof scripts === 'object' && scripts !== null) {
    const available = scripts as Record<string, unknown>;
    for (const name of ['check', 'test']) {
      if (typeof available[name] === 'string' || Array.isArray(available[name])) {
        return { command: `composer ${name}`, source: 'composer.json' };
      }
    }
  }
  return null;
}

export async function detectCheckCommand(
  cwd: string,
): Promise<CheckCommand | null> {
  const fromScripts = await packageScriptCommand(cwd);
  if (fromScripts !== null) {
    return fromScripts;
  }
  if (await fileExists(join(cwd, 'go.mod'))) {
    return { command: 'go test ./...', source: 'go.mod' };
  }
  if (await fileExists(join(cwd, 'Cargo.toml'))) {
    return { command: 'cargo test', source: 'Cargo.toml' };
  }
  const pyproject = await fileExists(join(cwd, 'pyproject.toml'));
  const setupPy = await fileExists(join(cwd, 'setup.py'));
  const pytestIni = await fileExists(join(cwd, 'pytest.ini'));
  if (pyproject || setupPy || pytestIni) {
    return { command: 'pytest -q', source: 'python' };
  }
  const fromComposer = await composerCommand(cwd);
  if (fromComposer !== null) {
    return fromComposer;
  }
  if (await fileExists(join(cwd, 'pom.xml'))) {
    return { command: 'mvn test', source: 'pom.xml' };
  }
  if (
    await fileExists(join(cwd, 'build.gradle'))
    || await fileExists(join(cwd, 'build.gradle.kts'))
  ) {
    const command = (await fileExists(join(cwd, 'gradlew')))
      ? './gradlew test'
      : 'gradle test';
    return { command, source: 'gradle' };
  }
  const makefile = await readText(join(cwd, 'Makefile'));
  if (makefile !== null && /^check:/m.test(makefile)) {
    return { command: 'make check', source: 'Makefile' };
  }
  return null;
}
