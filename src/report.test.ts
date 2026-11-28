import assert from 'node:assert/strict';
import { test } from 'node:test';
import { reportError } from '@/report.js';

test('reportError formats Error instances and primitive values with prefix', () => {
  const seen: string[] = [];
  reportError(new Error('disk full'), (message) => {
    seen.push(message);
  });
  reportError('plain failure', (message) => {
    seen.push(message);
  });
  assert.deepEqual(seen, [
    'sideroom-dsh: disk full',
    'sideroom-dsh: plain failure',
  ]);
});

test('reportError defaults to console.warn', () => {
  const seen: unknown[] = [];
  const original = console.warn;
  console.warn = (...args: unknown[]) => {
    seen.push(...args);
  };
  try {
    reportError(new Error('fallback'));
  } finally {
    console.warn = original;
  }
  assert.deepEqual(seen, ['sideroom-dsh: fallback']);
});
