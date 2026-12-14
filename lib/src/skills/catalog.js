import { join } from 'node:path';
import { readDirectorySyncIfPresent, readTextSyncIfPresent, } from '../fs-read.js';
import { booleanField, parseFrontmatter } from './frontmatter.js';
export function createSkillCatalog(packageRoot) {
    const directory = join(packageRoot, 'assets', 'skills');
    const entries = readDirectorySyncIfPresent(directory);
    const registrations = [];
    for (const entry of entries) {
        if (!entry.isDirectory()) {
            continue;
        }
        const skillDirectory = join(directory, entry.name);
        const file = join(skillDirectory, 'SKILL.md');
        const text = readTextSyncIfPresent(file);
        if (text === undefined) {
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
