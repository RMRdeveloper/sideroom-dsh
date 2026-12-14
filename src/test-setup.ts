import { join } from 'node:path';
import { pathExists, readTextIfPresent } from '@/fs-read.js';

const PROJECT_FILE = {
  packageJson: 'package.json',
  pyproject: 'pyproject.toml',
  setupPy: 'setup.py',
  pytestIni: 'pytest.ini',
  goMod: 'go.mod',
  cargoToml: 'Cargo.toml',
  composerJson: 'composer.json',
  pomXml: 'pom.xml',
  buildGradle: 'build.gradle',
  buildGradleKts: 'build.gradle.kts',
} as const;

const DIRECT_TEST_MARKERS: readonly string[] = [
  PROJECT_FILE.pyproject,
  PROJECT_FILE.setupPy,
  PROJECT_FILE.pytestIni,
  PROJECT_FILE.goMod,
  PROJECT_FILE.cargoToml,
  PROJECT_FILE.pomXml,
  PROJECT_FILE.buildGradle,
  PROJECT_FILE.buildGradleKts,
];

async function readScripts(
  filePath: string,
): Promise<Record<string, unknown> | undefined> {
  const raw = await readTextIfPresent(filePath);
  if (raw === undefined) {
    return undefined;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.replace(/^\uFEFF/u, ''));
  } catch {
    return undefined;
  }
  if (typeof parsed !== 'object' || parsed === null || !('scripts' in parsed)) {
    return undefined;
  }
  const scripts = (parsed as { scripts?: unknown }).scripts;
  if (typeof scripts !== 'object' || scripts === null || Array.isArray(scripts)) {
    return undefined;
  }
  return scripts as Record<string, unknown>;
}

async function hasPackageTestScript(cwd: string): Promise<boolean> {
  const scripts = await readScripts(join(cwd, PROJECT_FILE.packageJson));
  return typeof scripts?.test === 'string';
}

async function hasComposerTestScript(cwd: string): Promise<boolean> {
  const scripts = await readScripts(join(cwd, PROJECT_FILE.composerJson));
  return typeof scripts?.test === 'string' || Array.isArray(scripts?.test);
}

export async function detectTestSetup(cwd: string): Promise<boolean> {
  if (await hasPackageTestScript(cwd)) {
    return true;
  }
  for (const marker of DIRECT_TEST_MARKERS) {
    if (await pathExists(join(cwd, marker))) {
      return true;
    }
  }
  return hasComposerTestScript(cwd);
}
