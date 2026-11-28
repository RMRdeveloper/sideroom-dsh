export const DEFAULT_JEV_KEY_ENV = 'TYPESAFE_API_KEY';
export const JEV_STATUS_COMMAND = '/jev status';
export const JEV_NO_MUTED_RULES = 'none';
export const JEV_KEY_SOURCE = {
    environment: 'environment',
    credentials: 'credentials',
    missing: 'missing',
};
export const JEV_STATUS = {
    ready: 'ready',
    noKey: 'noKey',
    quota: 'quota',
    auth: 'auth',
    rateLimited: 'rateLimited',
    unavailable: 'unavailable',
};
export const JEV_OFF_STATUS = 'off';
export const JEV_REPORT_STATUS = {
    ...JEV_STATUS,
    off: JEV_OFF_STATUS,
};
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
};
export const JEV_REPORT_FIELD_ORDER = [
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
