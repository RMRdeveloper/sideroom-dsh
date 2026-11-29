import {
  commandMatches,
  detectCheckCommand,
  type CheckCommand,
} from '@/checks/detect.js';
import type {
  CheckOutcomeStatus,
  CheckVerdict,
  ShellResultOutcome,
} from '@/checks/status.js';

export interface CheckStatus {
  command: string | null;
  green: boolean;
}

export interface CheckOutcome {
  command: string | null;
  status: CheckOutcomeStatus;
}

export interface ShellStart {
  agentId: string;
  callId: string;
  cwd: string;
  commandLine: string;
  signal?: AbortSignal;
}

export interface ShellObservation {
  agentId: string;
  callId: string;
  cwd: string;
  succeeded?: boolean;
  outcome?: ShellResultOutcome;
}

export interface CheckRefreshInput {
  agentId: string;
  cwd: string;
  signal?: AbortSignal;
}

export interface CheckTracker {
  beginTurn(agentId: string, turn: number): void;
  startShell(start: ShellStart): Promise<void>;
  observeMutation(agentId: string, cwd: string): void;
  observeShell(observation: ShellObservation): void;
  refresh(input: CheckRefreshInput): Promise<void>;
  statusOf(agentId: string, cwd: string): CheckStatus;
  outcomeOf(agentId: string, cwd: string): CheckOutcome;
  forgetAgent(agentId: string): void;
}

interface DirectoryCheck {
  command: string | null;
  commandStale: boolean;
  green: boolean;
  version: number;
  outcome: CheckVerdict | undefined;
}

interface StartedCheck {
  agentId: string;
  cwd: string;
  version: number;
}

export function createCheckTracker(): CheckTracker {
  const commands = new Map<string, CheckCommand | null>();
  const directories = new Map<string, Map<string, DirectoryCheck>>();
  const started = new Map<string, StartedCheck>();
  const turns = new Map<string, number>();

  function directoryFor(agentId: string, cwd: string): DirectoryCheck {
    let byDirectory = directories.get(agentId);
    if (byDirectory === undefined) {
      byDirectory = new Map();
      directories.set(agentId, byDirectory);
    }
    let state = byDirectory.get(cwd);
    if (state === undefined) {
      state = {
        command: null,
        commandStale: false,
        green: false,
        version: 0,
        outcome: undefined,
      };
      byDirectory.set(cwd, state);
    }
    return state;
  }

  async function commandFor(cwd: string): Promise<CheckCommand | null> {
    const cached = commands.get(cwd);
    if (cached !== undefined) {
      return cached;
    }
    const detected = await detectCheckCommand(cwd);
    commands.set(cwd, detected);
    return detected;
  }

  function beginTurn(agentId: string, turn: number): void {
    if (turns.get(agentId) === turn) {
      return;
    }
    turns.set(agentId, turn);
    directories.set(agentId, new Map());
    for (const [callId, record] of started) {
      if (record.agentId === agentId) {
        started.delete(callId);
      }
    }
  }

  async function startShell({
    agentId,
    callId,
    cwd,
    commandLine,
    signal,
  }: ShellStart): Promise<void> {
    if (isAborted(signal)) {
      return;
    }
    const detected = await commandFor(cwd);
    if (
      isAborted(signal)
      || detected === null
      || !commandMatches(commandLine, detected.command)
    ) {
      return;
    }
    const state = directoryFor(agentId, cwd);
    state.command = detected.command;
    state.commandStale = false;
    started.set(callId, { agentId, cwd, version: state.version });
  }

  function observeMutation(agentId: string, cwd: string): void {
    const state = directoryFor(agentId, cwd);
    state.green = false;
    state.outcome = undefined;
    state.version += 1;
    state.commandStale = true;
    commands.delete(cwd);
  }

  function observeShell({
    agentId,
    callId,
    cwd,
    succeeded,
    outcome,
  }: ShellObservation): void {
    const record = started.get(callId);
    if (record === undefined) {
      return;
    }
    started.delete(callId);
    if (record.agentId !== agentId || record.cwd !== cwd) {
      return;
    }
    const state = directoryFor(agentId, cwd);
    if (record.version !== state.version) {
      return;
    }
    if (outcome === 'pending') {
      return;
    }
    const passed = outcome !== undefined ? outcome === 'passed' : succeeded === true;
    state.green = passed;
    state.outcome = passed ? 'passed' : 'failed';
  }

  async function refresh({
    agentId,
    cwd,
    signal,
  }: CheckRefreshInput): Promise<void> {
    if (isAborted(signal)) {
      return;
    }
    const state = directoryFor(agentId, cwd);
    if (state.command !== null && !state.commandStale) {
      return;
    }
    const detected = await commandFor(cwd);
    if (isAborted(signal)) {
      return;
    }
    state.command = detected?.command ?? null;
    state.commandStale = false;
  }

  function statusOf(agentId: string, cwd: string): CheckStatus {
    const state = directories.get(agentId)?.get(cwd);
    if (state === undefined) {
      return { command: null, green: false };
    }
    return { command: state.command, green: state.green };
  }

  function outcomeOf(agentId: string, cwd: string): CheckOutcome {
    const state = directories.get(agentId)?.get(cwd);
    if (state === undefined) {
      return { command: null, status: 'unknown' };
    }
    return { command: state.command, status: state.outcome ?? 'unknown' };
  }

  function forgetAgent(agentId: string): void {
    directories.delete(agentId);
    turns.delete(agentId);
    for (const [callId, record] of started) {
      if (record.agentId === agentId) {
        started.delete(callId);
      }
    }
  }

  return {
    beginTurn,
    startShell,
    observeMutation,
    observeShell,
    refresh,
    statusOf,
    outcomeOf,
    forgetAgent,
  };
}

function isAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}
