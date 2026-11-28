import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_JEV_KEY_ENV,
  JEV_KEY_SOURCE,
  JEV_NO_MUTED_RULES,
  JEV_REPORT_FIELD,
  JEV_REPORT_FIELD_ORDER,
  JEV_REPORT_STATUS,
  JEV_STATUS,
  JEV_STATUS_COMMAND,
} from '@/shared/jev-contract.js';
import { buildJevReport, formatJevReport } from '@/jev/status.js';

test('shared Jev contract fields match the formatted host status report', () => {
  const report = formatJevReport(
    buildJevReport({
      enabled: true,
      keyEnv: DEFAULT_JEV_KEY_ENV,
      key: { key: 'secret', origin: JEV_KEY_SOURCE.credentials },
      model: 'jev-latest',
      cutoff: 0.8,
      gate: 0.6,
      runtime: JEV_STATUS.ready,
      calls: 1,
      muted: [],
    }),
  );
  for (const field of JEV_REPORT_FIELD_ORDER) {
    assert.match(report, new RegExp(`^${field}:`, 'mu'));
  }
  assert.match(report, new RegExp(`^${JEV_REPORT_FIELD.muted}: ${JEV_NO_MUTED_RULES}$`, 'mu'));
  assert.deepEqual(JEV_KEY_SOURCE, {
    environment: 'environment',
    credentials: 'credentials',
    missing: 'missing',
  });
  assert.deepEqual(JEV_STATUS, {
    ready: 'ready',
    noKey: 'noKey',
    quota: 'quota',
    auth: 'auth',
    rateLimited: 'rateLimited',
    unavailable: 'unavailable',
  });
  assert.deepEqual(JEV_REPORT_STATUS, {
    ready: 'ready',
    noKey: 'noKey',
    quota: 'quota',
    auth: 'auth',
    rateLimited: 'rateLimited',
    unavailable: 'unavailable',
    off: 'off',
  });
  assert.equal(JEV_REPORT_FIELD.hint, 'hint');
  assert.deepEqual(JEV_REPORT_FIELD_ORDER, [
    'enabled',
    'keyEnv',
    'key',
    'model',
    'status',
    'calls',
    'cutoff',
    'gate',
    'muted',
  ]);
  assert.equal(JEV_STATUS_COMMAND, '/jev status');
});
