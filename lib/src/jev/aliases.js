import { posix } from 'node:path';
function stripJsonComments(text) {
    let output = '';
    let inString = false;
    let inLineComment = false;
    let inBlockComment = false;
    for (let index = 0; index < text.length; index += 1) {
        const character = text[index];
        const next = text[index + 1];
        if (inLineComment) {
            if (character === '\n') {
                inLineComment = false;
                output += character;
            }
            continue;
        }
        if (inBlockComment) {
            if (character === '*' && next === '/') {
                inBlockComment = false;
                index += 1;
            }
            continue;
        }
        if (inString) {
            output += character;
            if (character === '\\' && next !== undefined) {
                output += next;
                index += 1;
            }
            else if (character === '"') {
                inString = false;
            }
            continue;
        }
        if (character === '"') {
            inString = true;
            output += character;
            continue;
        }
        if (character === '/' && next === '/') {
            inLineComment = true;
            index += 1;
            continue;
        }
        if (character === '/' && next === '*') {
            inBlockComment = true;
            index += 1;
            continue;
        }
        output += character;
    }
    return output.replace(/,\s*([}\]])/gu, '$1');
}
export function parseTsconfigAliases(raw) {
    let parsed;
    try {
        parsed = JSON.parse(stripJsonComments(raw));
    }
    catch (error) {
        throw new Error('sideroom-dsh: invalid tsconfig.json', { cause: error });
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
        return [];
    }
    const compilerOptions = parsed.compilerOptions;
    if (typeof compilerOptions !== 'object'
        || compilerOptions === null
        || Array.isArray(compilerOptions)) {
        return [];
    }
    const baseUrlRaw = compilerOptions.baseUrl;
    const baseUrl = typeof baseUrlRaw === 'string' && baseUrlRaw.trim() !== ''
        ? baseUrlRaw.trim()
        : '.';
    const pathsRaw = compilerOptions.paths;
    if (typeof pathsRaw !== 'object'
        || pathsRaw === null
        || Array.isArray(pathsRaw)) {
        return [];
    }
    const aliases = [];
    for (const [pattern, targetList] of Object.entries(pathsRaw)) {
        if (!Array.isArray(targetList)) {
            continue;
        }
        const targets = targetList
            .filter((entry) => typeof entry === 'string' && entry.trim() !== '')
            .map((entry) => posix.normalize(posix.join(baseUrl, entry.trim())));
        if (targets.length === 0) {
            continue;
        }
        const starIndex = pattern.indexOf('*');
        if (starIndex === -1) {
            aliases.push({ prefix: pattern, suffix: '', wildcard: false, targets });
        }
        else if (pattern.indexOf('*', starIndex + 1) === -1) {
            aliases.push({
                prefix: pattern.slice(0, starIndex),
                suffix: pattern.slice(starIndex + 1),
                wildcard: true,
                targets,
            });
        }
    }
    return aliases;
}
