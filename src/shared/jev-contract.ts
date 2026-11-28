export const DEFAULT_JEV_KEY_ENV = 'TYPESAFE_API_KEY';

export const JEV_STATUS_COMMAND = '/jev status';

export const JEV_NO_MUTED_RULES = 'none';

export const JEV_KEY_SOURCE = {
  environment: 'environment',
  credentials: 'credentials',
  missing: 'missing',
} as const;

export type JevKeySource = (typeof JEV_KEY_SOURCE)[keyof typeof JEV_KEY_SOURCE];

export const JEV_STATUS = {
  ready: 'ready',
  noKey: 'noKey',
  quota: 'quota',
  auth: 'auth',
  rateLimited: 'rateLimited',
  unavailable: 'unavailable',
} as const;

export type JevStatus = (typeof JEV_STATUS)[keyof typeof JEV_STATUS];

export const JEV_OFF_STATUS = 'off';

export const JEV_REPORT_STATUS = {
  ...JEV_STATUS,
  off: JEV_OFF_STATUS,
} as const;

export type JevReportStatus
  = (typeof JEV_REPORT_STATUS)[keyof typeof JEV_REPORT_STATUS];

export const JEV_REPORT_FIELD = {
  enabled: 'enabled',
  keyEnv: 'keyEnv',
  key: 'key',
  model: 'model',
  status: 'status',
  calls: 'calls',
  cutoff: 'cutoff',
  gate: 'gate',
  muted: 'muted',
  hint: 'hint',
} as const;

export const JEV_REPORT_FIELD_ORDER: readonly string[] = [
  JEV_REPORT_FIELD.enabled,
  JEV_REPORT_FIELD.keyEnv,
  JEV_REPORT_FIELD.key,
  JEV_REPORT_FIELD.model,
  JEV_REPORT_FIELD.status,
  JEV_REPORT_FIELD.calls,
  JEV_REPORT_FIELD.cutoff,
  JEV_REPORT_FIELD.gate,
  JEV_REPORT_FIELD.muted,
];
