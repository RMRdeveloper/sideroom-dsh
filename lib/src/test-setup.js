import { join } from 'node:path';
import { pathExists, readTextIfPresent } from './fs-read.js';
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
};
const DIRECT_TEST_MARKERS = [
    PROJECT_FILE.pyproject,
    PROJECT_FILE.setupPy,
    PROJECT_FILE.pytestIni,
    PROJECT_FILE.goMod,
    PROJECT_FILE.cargoToml,
    PROJECT_FILE.pomXml,
    PROJECT_FILE.buildGradle,
    PROJECT_FILE.buildGradleKts,
];
async function readScripts(filePath) {
    const raw = await readTextIfPresent(filePath);
    if (raw === undefined) {
        return undefined;
    }
    let parsed;
    try {
        parsed = JSON.parse(raw.replace(/^\uFEFF/u, ''));
    }
    catch {
        return undefined;
    }
    if (typeof parsed !== 'object' || parsed === null || !('scripts' in parsed)) {
        return undefined;
    }
    const scripts = parsed.scripts;
    if (typeof scripts !== 'object' || scripts === null || Array.isArray(scripts)) {
        return undefined;
    }
    return scripts;
}
async function hasPackageTestScript(cwd) {
    const scripts = await readScripts(join(cwd, PROJECT_FILE.packageJson));
    return typeof scripts?.test === 'string';
}
async function hasComposerTestScript(cwd) {
    const scripts = await readScripts(join(cwd, PROJECT_FILE.composerJson));
    return typeof scripts?.test === 'string' || Array.isArray(scripts?.test);
}
export async function detectTestSetup(cwd) {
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
