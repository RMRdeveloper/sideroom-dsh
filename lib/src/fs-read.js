import { readdirSync, readFileSync, } from 'node:fs';
import { access, lstat, readdir, readFile } from 'node:fs/promises';
import { isMissingPathError } from './errors.js';
function failureError(failure, error) {
    return new Error(`sideroom-dsh: ${failure}`, { cause: error });
}
async function unlessAbsent({ action, absent, failure, }) {
    try {
        return await action();
    }
    catch (error) {
        if (isMissingPathError(error)) {
            return absent;
        }
        throw failureError(failure, error);
    }
}
function unlessAbsentSync({ action, absent, failure, }) {
    try {
        return action();
    }
    catch (error) {
        if (isMissingPathError(error)) {
            return absent;
        }
        throw failureError(failure, error);
    }
}
export function pathExists(path) {
    return unlessAbsent({
        action: async () => {
            await access(path);
            return true;
        },
        absent: false,
        failure: `cannot inspect ${path}`,
    });
}
export function readTextIfPresent(path) {
    return unlessAbsent({
        action: () => readFile(path, 'utf8'),
        absent: undefined,
        failure: `cannot read ${path}`,
    });
}
export function readDirectoryIfPresent(path) {
    return unlessAbsent({
        action: () => readdir(path, { withFileTypes: true }),
        absent: [],
        failure: `cannot list ${path}`,
    });
}
export function isFileIfPresent(path) {
    return unlessAbsent({
        action: async () => (await lstat(path)).isFile(),
        absent: false,
        failure: `cannot inspect ${path}`,
    });
}
export function readTextSyncIfPresent(path) {
    return unlessAbsentSync({
        action: () => readFileSync(path, 'utf8'),
        absent: undefined,
        failure: `cannot read ${path}`,
    });
}
export function readDirectorySyncIfPresent(path) {
    return unlessAbsentSync({
        action: () => readdirSync(path, { withFileTypes: true }),
        absent: [],
        failure: `cannot list ${path}`,
    });
}
