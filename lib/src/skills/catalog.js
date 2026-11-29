import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isMissingPathError } from '../errors.js';
import { booleanField, parseFrontmatter } from './frontmatter.js';
function readSkillFile(path) {
    try {
        return readFileSync(path, 'utf8');
    }
    catch (error) {
        if (isMissingPathError(error)) {
            return null;
        }
        throw new Error(`sideroom-dsh: cannot read skill file ${path}`, {
            cause: error,
        });
    }
}
export function createSkillCatalog(packageRoot) {
    const directory = join(packageRoot, 'assets', 'skills');
    let entries;
    try {
        entries = readdirSync(directory, { withFileTypes: true });
    }
    catch (error) {
        if (isMissingPathError(error)) {
            return [];
        }
        throw new Error(`sideroom-dsh: cannot list ${directory}`, { cause: error });
    }
    const registrations = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) {
            continue;
        }
        const skillDirectory = join(directory, entry.name);
        const file = join(skillDirectory, 'SKILL.md');
        const text = readSkillFile(file);
        if (text === null) {
            continue;
        }
        const parsed = parseFrontmatter(text);
        const name = parsed.fields.name ?? entry.name;
        const description = parsed.fields.description;
        if (description === undefined) {
            continue;
        }
        const whenToUse = parsed.fields.whenToUse;
        registrations.push({
            name,
            description,
            ...(whenToUse !== undefined && whenToUse !== '' ? { whenToUse } : {}),
            ...(parsed.metadata !== undefined ? { metadata: parsed.metadata } : {}),
            content: parsed.body.trim(),
            path: file,
            source: 'bundled',
            resourceBase: { kind: 'directory', path: skillDirectory },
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
        });
    }
    return registrations;
}
