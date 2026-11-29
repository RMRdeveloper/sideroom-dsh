import { DEFAULT_JEV_KEY_ENV } from '@/shared/jev-contract.js';
import {
  JEV_CUTOFF,
  JEV_ENDPOINT,
  JEV_GATE_CUTOFF,
  JEV_MODEL,
} from '@/jev/model.js';
import { RULE_IDS, type RuleId, type RulePolicy } from '@/rules/types.js';

export interface GuidelinesSettings {
  enabled: boolean;
  gateUnrecognized: boolean;
  ttlTurns: number;
}

export interface RulesSettings extends RulePolicy {
  enabled: boolean;
}

export type SubagentReviewMode = 'off' | 'once' | 'inherit';

export interface ReviewSettings {
  enabled: boolean;
  maxPasses: number;
  skipWhenVerified: boolean;
  subagents: SubagentReviewMode;
}

export interface PromptSettings {
  contract: boolean;
  explain: boolean;
}

export interface ChecksSettings {
  enabled: boolean;
}

export interface SkillsSettings {
  enabled: boolean;
  packaged: boolean;
  monorepo: boolean;
  maxDepth: number;
  include: string[];
  exclude: string[];
}

export interface JevSettings {
  enabled: boolean;
  keyEnv: string;
  endpoint: string;
  model: string;
  cutoff: number;
  gate: number;
  maxNotes: number;
  timeoutMs: number;
  maxRelatedFiles: number;
  scanForConsumers: boolean;
  reviewPlans: boolean;
  reviewWorkflows: boolean;
  calibrate: boolean;
}

export interface SideroomConfig {
  guidelines: GuidelinesSettings;
  rules: RulesSettings;
  review: ReviewSettings;
  prompt: PromptSettings;
  checks: ChecksSettings;
  skills: SkillsSettings;
  jev: JevSettings;
}

export interface NormalizedConfig {
  settings: SideroomConfig;
  warnings: string[];
}

const SECTION_KEYS = [
  'guidelines',
  'rules',
  'review',
  'prompt',
  'checks',
  'skills',
  'jev',
] as const;

type SectionKey = (typeof SECTION_KEYS)[number];

const SUBAGENT_REVIEW_MODES: readonly SubagentReviewMode[] = [
  'off',
  'once',
  'inherit',
];

const KNOWN_KEYS: Record<SectionKey, readonly string[]> = {
  guidelines: ['enabled', 'gateUnrecognized', 'ttlTurns'],
  rules: ['enabled', 'blocking', 'notes', 'degradeAfter', 'resetAfter'],
  review: ['enabled', 'maxPasses', 'skipWhenVerified', 'subagents'],
  prompt: ['contract', 'explain'],
  checks: ['enabled'],
  skills: ['enabled', 'packaged', 'monorepo', 'maxDepth', 'include', 'exclude'],
  jev: [
    'enabled',
    'keyEnv',
    'endpoint',
    'model',
    'cutoff',
    'gate',
    'maxNotes',
    'timeoutMs',
    'maxRelatedFiles',
    'scanForConsumers',
    'reviewPlans',
    'reviewWorkflows',
    'calibrate',
  ],
};

export const DEFAULTS: SideroomConfig = {
  guidelines: {
    enabled: true,
    gateUnrecognized: false,
    ttlTurns: 1,
  },
  rules: {
    enabled: true,
    blocking: ['braced-conditionals', 'explicit-any', 'swallowed-errors'],
    notes: [
      'clear-names',
      'stale-comments',
      'commented-code',
      'debug-artifacts',
      'suppressed-type-errors',
    ],
    degradeAfter: 3,
    resetAfter: 5,
  },
  review: {
    enabled: true,
    maxPasses: 2,
    skipWhenVerified: false,
    subagents: 'once',
  },
  prompt: {
    contract: true,
    explain: true,
  },
  checks: {
    enabled: true,
  },
  skills: {
    enabled: true,
    packaged: true,
    monorepo: true,
    maxDepth: 3,
    include: [],
    exclude: [],
  },
  jev: {
    enabled: false,
    keyEnv: DEFAULT_JEV_KEY_ENV,
    endpoint: JEV_ENDPOINT,
    model: JEV_MODEL,
    cutoff: JEV_CUTOFF,
    gate: JEV_GATE_CUTOFF,
    maxNotes: 3,
    timeoutMs: 3_000,
    maxRelatedFiles: 4,
    scanForConsumers: false,
    reviewPlans: true,
    reviewWorkflows: true,
    calibrate: false,
  },
};

interface SectionReader {
  flag(key: string, fallback: boolean): boolean;
  count(key: string, fallback: number): number;
  text(key: string, fallback: string): string;
  url(key: string, fallback: string): string;
  ratio(key: string, fallback: number): number;
  positive(key: string, fallback: number): number;
  choice<T extends string>(
    key: string,
    options: { allowed: readonly T[]; fallback: T },
  ): T;
  ruleIds(key: string, fallback: RuleId[]): RuleId[];
  names(key: string, fallback: string[]): string[];
  unknown(known: readonly string[]): string[];
}

function sourceObjectOf(config: unknown): Record<string, unknown> {
  if (config === undefined || config === null) {
    return {};
  }
  if (typeof config !== 'object' || Array.isArray(config)) {
    throw new Error('sideroom-dsh: the bundle config must be an object');
  }
  return config as Record<string, unknown>;
}

function sectionOf(
  source: Record<string, unknown>,
  key: SectionKey,
): Record<string, unknown> {
  const section = source[key];
  if (section === undefined || section === null) {
    return {};
  }
  if (typeof section !== 'object' || Array.isArray(section)) {
    throw new Error(`sideroom-dsh: config.${key} must be an object`);
  }
  return section as Record<string, unknown>;
}

function readerFor(
  source: Record<string, unknown>,
  key: SectionKey,
): SectionReader {
  const section = sectionOf(source, key);
  const path = `config.${key}`;
  return {
    flag(name: string, fallback: boolean): boolean {
      const candidate = section[name];
      if (candidate === undefined) {
        return fallback;
      }
      if (typeof candidate !== 'boolean') {
        throw new Error(`sideroom-dsh: ${path}.${name} must be a boolean`);
      }
      return candidate;
    },

    count(name: string, fallback: number): number {
      const candidate = section[name];
      if (candidate === undefined) {
        return fallback;
      }
      if (
        typeof candidate !== 'number'
        || !Number.isInteger(candidate)
        || candidate < 0
      ) {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a non-negative integer`,
        );
      }
      return candidate;
    },

    text(name: string, fallback: string): string {
      const candidate = section[name];
      if (candidate === undefined) {
        return fallback;
      }
      if (typeof candidate !== 'string' || candidate.trim() === '') {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a non-empty string`,
        );
      }
      return candidate.trim();
    },

    url(name: string, fallback: string): string {
      const candidate = section[name];
      if (candidate === undefined) {
        return fallback;
      }
      if (typeof candidate !== 'string' || candidate.trim() === '') {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a non-empty string`,
        );
      }
      const trimmed = candidate.trim();
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a valid http or https URL`,
        );
      }
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a valid http or https URL`,
        );
      }
      return trimmed;
    },

    ratio(name: string, fallback: number): number {
      const candidate = section[name];
      if (candidate === undefined) {
        return fallback;
      }
      if (
        typeof candidate !== 'number'
        || !Number.isFinite(candidate)
        || candidate < 0
        || candidate > 1
      ) {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a number between 0 and 1`,
        );
      }
      return candidate;
    },

    positive(name: string, fallback: number): number {
      const candidate = section[name];
      if (candidate === undefined) {
        return fallback;
      }
      if (
        typeof candidate !== 'number'
        || !Number.isInteger(candidate)
        || candidate < 1
      ) {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a positive integer`,
        );
      }
      return candidate;
    },

    choice<T extends string>(
      name: string,
      { allowed, fallback }: { allowed: readonly T[]; fallback: T },
    ): T {
      const candidate = section[name];
      if (candidate === undefined) {
        return fallback;
      }
      if (typeof candidate !== 'string' || !allowed.includes(candidate as T)) {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be one of: ${allowed.join(', ')}`,
        );
      }
      return candidate as T;
    },

    ruleIds(name: string, fallback: RuleId[]): RuleId[] {
      const candidate = section[name];
      if (candidate === undefined) {
        return [...fallback];
      }
      if (!Array.isArray(candidate)) {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a list of rule ids`,
        );
      }
      const unknown = candidate.filter(
        (entry) =>
          typeof entry !== 'string' || !RULE_IDS.includes(entry as RuleId),
      );
      if (unknown.length > 0) {
        throw new Error(
          `sideroom-dsh: ${path}.${name} has unknown rule ids: ${unknown
            .map((entry) => String(entry))
            .join(', ')}`,
        );
      }
      return candidate as RuleId[];
    },

    names(name: string, fallback: string[]): string[] {
      const candidate = section[name];
      if (candidate === undefined) {
        return [...fallback];
      }
      if (!Array.isArray(candidate)) {
        throw new Error(
          `sideroom-dsh: ${path}.${name} must be a list of non-empty strings`,
        );
      }
      const normalized: string[] = [];
      for (const entry of candidate) {
        if (typeof entry !== 'string' || entry.trim() === '') {
          throw new Error(
            `sideroom-dsh: ${path}.${name} must be a list of non-empty strings`,
          );
        }
        normalized.push(entry.trim());
      }
      return normalized;
    },

    unknown(known: readonly string[]): string[] {
      return Object.keys(section)
        .filter((entry) => !known.includes(entry))
        .map((entry) => `${path}.${entry} is not a known setting`);
    },
  };
}

export function normalizeConfig(config: unknown): NormalizedConfig {
  const source = sourceObjectOf(config);
  const warnings: string[] = [];
  for (const key of Object.keys(source)) {
    if (!SECTION_KEYS.includes(key as SectionKey)) {
      warnings.push(`config.${key} is not a known section`);
    }
  }

  const readers: Record<SectionKey, SectionReader> = {
    guidelines: readerFor(source, 'guidelines'),
    rules: readerFor(source, 'rules'),
    review: readerFor(source, 'review'),
    prompt: readerFor(source, 'prompt'),
    checks: readerFor(source, 'checks'),
    skills: readerFor(source, 'skills'),
    jev: readerFor(source, 'jev'),
  };

  for (const key of SECTION_KEYS) {
    warnings.push(...readers[key].unknown(KNOWN_KEYS[key]));
  }

  const { guidelines, rules, review, prompt, checks, skills, jev } = readers;

  const settings: SideroomConfig = {
    guidelines: {
      enabled: guidelines.flag('enabled', DEFAULTS.guidelines.enabled),
      gateUnrecognized: guidelines.flag(
        'gateUnrecognized',
        DEFAULTS.guidelines.gateUnrecognized,
      ),
      ttlTurns: guidelines.positive('ttlTurns', DEFAULTS.guidelines.ttlTurns),
    },
    rules: {
      enabled: rules.flag('enabled', DEFAULTS.rules.enabled),
      blocking: rules.ruleIds('blocking', DEFAULTS.rules.blocking),
      notes: rules.ruleIds('notes', DEFAULTS.rules.notes),
      degradeAfter: rules.count('degradeAfter', DEFAULTS.rules.degradeAfter),
      resetAfter: rules.count('resetAfter', DEFAULTS.rules.resetAfter),
    },
    review: {
      enabled: review.flag('enabled', DEFAULTS.review.enabled),
      maxPasses: review.positive('maxPasses', DEFAULTS.review.maxPasses),
      skipWhenVerified: review.flag(
        'skipWhenVerified',
        DEFAULTS.review.skipWhenVerified,
      ),
      subagents: review.choice('subagents', {
        allowed: SUBAGENT_REVIEW_MODES,
        fallback: DEFAULTS.review.subagents,
      }),
    },
    prompt: {
      contract: prompt.flag('contract', DEFAULTS.prompt.contract),
      explain: prompt.flag('explain', DEFAULTS.prompt.explain),
    },
    checks: {
      enabled: checks.flag('enabled', DEFAULTS.checks.enabled),
    },
    skills: {
      enabled: skills.flag('enabled', DEFAULTS.skills.enabled),
      packaged: skills.flag('packaged', DEFAULTS.skills.packaged),
      monorepo: skills.flag('monorepo', DEFAULTS.skills.monorepo),
      maxDepth: skills.count('maxDepth', DEFAULTS.skills.maxDepth),
      include: skills.names('include', DEFAULTS.skills.include),
      exclude: skills.names('exclude', DEFAULTS.skills.exclude),
    },
    jev: {
      enabled: jev.flag('enabled', DEFAULTS.jev.enabled),
      keyEnv: jev.text('keyEnv', DEFAULTS.jev.keyEnv),
      endpoint: jev.url('endpoint', DEFAULTS.jev.endpoint),
      model: jev.text('model', DEFAULTS.jev.model),
      cutoff: jev.ratio('cutoff', DEFAULTS.jev.cutoff),
      gate: jev.ratio('gate', DEFAULTS.jev.gate),
      maxNotes: jev.count('maxNotes', DEFAULTS.jev.maxNotes),
      timeoutMs: jev.positive('timeoutMs', DEFAULTS.jev.timeoutMs),
      maxRelatedFiles: jev.count(
        'maxRelatedFiles',
        DEFAULTS.jev.maxRelatedFiles,
      ),
      scanForConsumers: jev.flag(
        'scanForConsumers',
        DEFAULTS.jev.scanForConsumers,
      ),
      reviewPlans: jev.flag('reviewPlans', DEFAULTS.jev.reviewPlans),
      reviewWorkflows: jev.flag(
        'reviewWorkflows',
        DEFAULTS.jev.reviewWorkflows,
      ),
      calibrate: jev.flag('calibrate', DEFAULTS.jev.calibrate),
    },
  };

  for (const rule of settings.rules.blocking) {
    if (settings.rules.notes.includes(rule)) {
      warnings.push(
        `rule "${rule}" is configured as both blocking and a note; blocking wins`,
      );
    }
  }

  for (const skill of settings.skills.include) {
    if (settings.skills.exclude.includes(skill)) {
      warnings.push(
        `skill "${skill}" is configured in both skills.include and skills.exclude; exclude wins`,
      );
    }
  }

  return { settings, warnings };
}

export interface StandardSchemaIssue {
  readonly message: string;
}

export type StandardSchemaResult<T>
  = | { readonly value: T; readonly issues?: undefined }
    | { readonly issues: readonly StandardSchemaIssue[] };

export interface ConfigSchema {
  readonly '~standard': {
    readonly version: 1;
    readonly vendor: string;
    validate(value: unknown): StandardSchemaResult<unknown>;
  };
}

export const Config: ConfigSchema = {
  '~standard': {
    version: 1,
    vendor: 'sideroom-dsh',
    validate(value: unknown): StandardSchemaResult<unknown> {
      try {
        normalizeConfig(value);
        return { value };
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        return { issues: [{ message }] };
      }
    },
  },
};
