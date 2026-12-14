import { DEFAULT_JEV_KEY_ENV } from '@/shared/jev-contract.js';
import {
  JEV_CUTOFF,
  JEV_ENDPOINT,
  JEV_GATE_CUTOFF,
  JEV_MODEL,
} from '@/jev/model.js';
import { RULE_IDS, type RuleId, type RulePolicy } from '@/rules/types.js';

export const GUIDELINES_SESSION_TTL = 0;
export const DEFAULT_NON_TRIVIAL_SOURCE_LINES = 15;
export const DEFAULT_UNREVIEWED_DIFF_LINES = 80;
export const DEFAULT_UNREVIEWED_DIFF_FILES = 3;
export const DEFAULT_JEV_CONCURRENCY = 2;
export const MAX_JEV_CONCURRENCY = 4;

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
  nonTrivialSourceLines: number;
  unreviewedDiffLines: number;
  unreviewedDiffFiles: number;
  subagents: SubagentReviewMode;
}

export interface PromptSettings {
  contract: boolean;
  explain: boolean;
  persona: boolean;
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
  reviewQuestions: boolean;
  concurrency: number;
  calibrate: boolean;
}

export interface SideroomConfig {
  guidelines: GuidelinesSettings;
  rules: RulesSettings;
  review: ReviewSettings;
  prompt: PromptSettings;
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
  rules: ['enabled', 'blocking', 'notes', 'hints', 'degradeAfter', 'resetAfter'],
  review: [
    'enabled',
    'maxPasses',
    'skipWhenVerified',
    'nonTrivialSourceLines',
    'unreviewedDiffLines',
    'unreviewedDiffFiles',
    'subagents',
  ],
  prompt: ['contract', 'explain', 'persona'],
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
    'reviewQuestions',
    'concurrency',
    'calibrate',
  ],
};

export const DEFAULTS: SideroomConfig = {
  guidelines: {
    enabled: true,
    gateUnrecognized: false,
    ttlTurns: GUIDELINES_SESSION_TTL,
  },
  rules: {
    enabled: true,
    blocking: ['braced-conditionals', 'explicit-any', 'swallowed-errors'],
    notes: [
      'stale-comments',
      'commented-code',
      'debug-artifacts',
      'suppressed-type-errors',
      'focused-tests',
    ],
    hints: ['clear-names'],
    degradeAfter: 3,
    resetAfter: 5,
  },
  review: {
    enabled: true,
    maxPasses: 2,
    skipWhenVerified: true,
    nonTrivialSourceLines: DEFAULT_NON_TRIVIAL_SOURCE_LINES,
    unreviewedDiffLines: DEFAULT_UNREVIEWED_DIFF_LINES,
    unreviewedDiffFiles: DEFAULT_UNREVIEWED_DIFF_FILES,
    subagents: 'once',
  },
  prompt: {
    contract: true,
    explain: true,
    persona: true,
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
    reviewQuestions: false,
    concurrency: DEFAULT_JEV_CONCURRENCY,
    calibrate: false,
  },
};

interface NumericBounds {
  minimum?: number;
  maximum?: number;
  integer: boolean;
  described: string;
}

interface SectionReader {
  flag(key: string, fallback: boolean): boolean;
  count(key: string, fallback: number): number;
  text(key: string, fallback: string): string;
  url(key: string, fallback: string): string;
  ratio(key: string, fallback: number): number;
  positive(key: string, fallback: number): number;
  between(
    key: string,
    bounds: { minimum: number; maximum: number; fallback: number },
  ): number;
  choice<T extends string>(
    key: string,
    options: { allowed: readonly T[]; fallback: T },
  ): T;
  ruleIds(key: string, fallback: RuleId[]): RuleId[];
  names(key: string, fallback: string[]): string[];
  unknown(known: readonly string[]): string[];
}

const COUNT_BOUNDS: NumericBounds = {
  minimum: 0,
  integer: true,
  described: 'a non-negative integer',
};

const POSITIVE_BOUNDS: NumericBounds = {
  minimum: 1,
  integer: true,
  described: 'a positive integer',
};

const RATIO_BOUNDS: NumericBounds = {
  minimum: 0,
  maximum: 1,
  integer: false,
  described: 'a number between 0 and 1',
};

function integerRangeBounds(
  minimum: number,
  maximum: number,
): NumericBounds {
  return {
    minimum,
    maximum,
    integer: true,
    described: `an integer between ${String(minimum)} and ${String(maximum)}`,
  };
}

interface BoundedNumberInput {
  section: Record<string, unknown>;
  path: string;
  name: string;
  bounds: NumericBounds;
  fallback: number;
}

function boundedNumber({
  section,
  path,
  name,
  bounds,
  fallback,
}: BoundedNumberInput): number {
  const candidate = section[name];
  if (candidate === undefined) {
    return fallback;
  }
  const outOfBounds
    = typeof candidate !== 'number'
      || (bounds.integer && !Number.isInteger(candidate))
      || (bounds.minimum !== undefined && candidate < bounds.minimum)
      || (bounds.maximum !== undefined && candidate > bounds.maximum);
  if (outOfBounds || !Number.isFinite(candidate)) {
    throw new Error(
      `sideroom-dsh: ${path}.${name} must be ${bounds.described}`,
    );
  }
  return candidate;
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
      return boundedNumber({
        section,
        path,
        name,
        bounds: COUNT_BOUNDS,
        fallback,
      });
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
      return boundedNumber({
        section,
        path,
        name,
        bounds: RATIO_BOUNDS,
        fallback,
      });
    },

    positive(name: string, fallback: number): number {
      return boundedNumber({
        section,
        path,
        name,
        bounds: POSITIVE_BOUNDS,
        fallback,
      });
    },

    between(
      name: string,
      { minimum, maximum, fallback }: {
        minimum: number;
        maximum: number;
        fallback: number;
      },
    ): number {
      return boundedNumber({
        section,
        path,
        name,
        bounds: integerRangeBounds(minimum, maximum),
        fallback,
      });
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
    skills: readerFor(source, 'skills'),
    jev: readerFor(source, 'jev'),
  };

  for (const key of SECTION_KEYS) {
    warnings.push(...readers[key].unknown(KNOWN_KEYS[key]));
  }

  const { guidelines, rules, review, prompt, skills, jev } = readers;

  const settings: SideroomConfig = {
    guidelines: {
      enabled: guidelines.flag('enabled', DEFAULTS.guidelines.enabled),
      gateUnrecognized: guidelines.flag(
        'gateUnrecognized',
        DEFAULTS.guidelines.gateUnrecognized,
      ),
      ttlTurns: guidelines.count('ttlTurns', DEFAULTS.guidelines.ttlTurns),
    },
    rules: {
      enabled: rules.flag('enabled', DEFAULTS.rules.enabled),
      blocking: rules.ruleIds('blocking', DEFAULTS.rules.blocking),
      notes: rules.ruleIds('notes', DEFAULTS.rules.notes),
      hints: rules.ruleIds('hints', DEFAULTS.rules.hints),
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
      nonTrivialSourceLines: review.count(
        'nonTrivialSourceLines',
        DEFAULTS.review.nonTrivialSourceLines,
      ),
      unreviewedDiffLines: review.count(
        'unreviewedDiffLines',
        DEFAULTS.review.unreviewedDiffLines,
      ),
      unreviewedDiffFiles: review.count(
        'unreviewedDiffFiles',
        DEFAULTS.review.unreviewedDiffFiles,
      ),
      subagents: review.choice('subagents', {
        allowed: SUBAGENT_REVIEW_MODES,
        fallback: DEFAULTS.review.subagents,
      }),
    },
    prompt: {
      contract: prompt.flag('contract', DEFAULTS.prompt.contract),
      explain: prompt.flag('explain', DEFAULTS.prompt.explain),
      persona: prompt.flag('persona', DEFAULTS.prompt.persona),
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
      reviewQuestions: jev.flag(
        'reviewQuestions',
        DEFAULTS.jev.reviewQuestions,
      ),
      concurrency: jev.between('concurrency', {
        minimum: 1,
        maximum: MAX_JEV_CONCURRENCY,
        fallback: DEFAULTS.jev.concurrency,
      }),
      calibrate: jev.flag('calibrate', DEFAULTS.jev.calibrate),
    },
  };

  for (const rule of settings.rules.blocking) {
    if (settings.rules.notes.includes(rule)) {
      warnings.push(
        `rule "${rule}" is configured as both blocking and a note; blocking wins`,
      );
    }
    if (settings.rules.hints.includes(rule)) {
      warnings.push(
        `rule "${rule}" is configured as both blocking and a hint; blocking wins`,
      );
    }
  }

  for (const rule of settings.rules.notes) {
    if (settings.rules.hints.includes(rule)) {
      warnings.push(
        `rule "${rule}" is configured as both a note and a hint; note wins`,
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
