import {
  readdirSync,
  readFileSync,
  type Dirent,
} from 'node:fs';
import { access, lstat, readdir, readFile } from 'node:fs/promises';
import { isMissingPathError } from '@/errors.js';

interface TolerantRead<T> {
  action: () => T | Promise<T>;
  absent: T;
  failure: string;
}

interface TolerantSyncRead<T> {
  action: () => T;
  absent: T;
  failure: string;
}

function failureError(failure: string, error: unknown): Error {
  return new Error(`sideroom-dsh: ${failure}`, { cause: error });
}

async function unlessAbsent<T>({
  action,
  absent,
  failure,
}: TolerantRead<T>): Promise<T> {
  try {
    return await action();
  } catch (error) {
    if (isMissingPathError(error)) {
      return absent;
    }
    throw failureError(failure, error);
  }
}

function unlessAbsentSync<T>({
  action,
  absent,
  failure,
}: TolerantSyncRead<T>): T {
  try {
    return action();
  } catch (error) {
    if (isMissingPathError(error)) {
      return absent;
    }
    throw failureError(failure, error);
  }
}

export function pathExists(path: string): Promise<boolean> {
  return unlessAbsent({
    action: async () => {
      await access(path);
      return true;
    },
    absent: false,
    failure: `cannot inspect ${path}`,
  });
}

export function readTextIfPresent(path: string): Promise<string | undefined> {
  return unlessAbsent({
    action: () => readFile(path, 'utf8'),
    absent: undefined,
    failure: `cannot read ${path}`,
  });
}

export function readDirectoryIfPresent(path: string): Promise<Dirent[]> {
  return unlessAbsent({
    action: () => readdir(path, { withFileTypes: true }),
    absent: [],
    failure: `cannot list ${path}`,
  });
}

export function isFileIfPresent(path: string): Promise<boolean> {
  return unlessAbsent({
    action: async () => (await lstat(path)).isFile(),
    absent: false,
    failure: `cannot inspect ${path}`,
  });
}

export function readTextSyncIfPresent(path: string): string | undefined {
  return unlessAbsentSync({
    action: () => readFileSync(path, 'utf8'),
    absent: undefined,
    failure: `cannot read ${path}`,
  });
}

export function readDirectorySyncIfPresent(path: string): Dirent[] {
  return unlessAbsentSync({
    action: () => readdirSync(path, { withFileTypes: true }),
    absent: [],
    failure: `cannot list ${path}`,
  });
}
