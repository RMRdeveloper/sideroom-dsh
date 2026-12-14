import type { Context } from '@deepseek-ai/cordis';
import type {
  ToolExecution,
  ToolExecutionResult,
} from '@deepseek-ai/dsh-tools';
import { DSH_SERVICE } from '@/dsh/services.js';
import { isMissingPathError } from '@/errors.js';
import {
  changesOf,
  type MutationInspection,
  type PreviousContent,
} from '@/mutations/changes.js';
import { reportError } from '@/report.js';

interface FsTargetLike {
  readonly targetKey: string;
}

interface FsInfoLike {
  readonly type: string;
}

interface FsService {
  resolve(
    path: string,
    options?: { cwd?: string; signal?: AbortSignal }
  ): Promise<FsTargetLike>;
  stat(
    target: FsTargetLike,
    signal?: AbortSignal
  ): Promise<FsInfoLike | undefined>;
  readText(target: FsTargetLike, signal?: AbortSignal): Promise<string>;
}

interface WorkingDirectoryService {
  get(session: unknown): string;
}

export interface ReadPreviousTextInput {
  ctx: Context;
  exec: ToolExecution;
  filePath: string;
}

export interface ReadFileTextInput {
  ctx: Context;
  cwd: string;
  filePath: string;
  signal?: AbortSignal;
}

export function tryWorkingDirectory(
  ctx: Context,
  exec: ToolExecution,
): string | undefined {
  try {
    const service = ctx.get(DSH_SERVICE.workingDirectory) as
      | WorkingDirectoryService
      | undefined;
    const session = (exec.agent as { session?: unknown } | undefined)?.session;
    if (service === undefined || session === undefined) {
      return undefined;
    }
    return service.get(session);
  } catch (error) {
    reportError(error);
    return undefined;
  }
}

export function workingDirectoryOf(ctx: Context, exec: ToolExecution): string {
  return tryWorkingDirectory(ctx, exec) ?? process.cwd();
}

export async function tryReadPreviousText({
  ctx,
  exec,
  filePath,
}: ReadPreviousTextInput): Promise<PreviousContent> {
  const service = ctx.get(DSH_SERVICE.fs) as FsService | undefined;
  if (service === undefined) {
    return { kind: 'absent' };
  }
  try {
    const target = await service.resolve(filePath, {
      cwd: workingDirectoryOf(ctx, exec),
      signal: exec.signal,
    });
    const entry = await service.stat(target, exec.signal);
    if (entry?.type !== 'file') {
      return { kind: 'absent' };
    }
    return { kind: 'text', text: await service.readText(target, exec.signal) };
  } catch (error) {
    if (!isMissingPathError(error)) {
      reportError(error);
    }
    return { kind: 'absent' };
  }
}

export async function readFileText({
  ctx,
  cwd,
  filePath,
  signal,
}: ReadFileTextInput): Promise<string | undefined> {
  const service = ctx.get(DSH_SERVICE.fs) as FsService | undefined;
  if (service === undefined || signal?.aborted === true) {
    return undefined;
  }
  try {
    const target = await service.resolve(filePath, { cwd, signal });
    const entry = await service.stat(target, signal);
    if (entry?.type !== 'file') {
      return undefined;
    }
    return await service.readText(target, signal);
  } catch (error) {
    if (!isMissingPathError(error)) {
      reportError(error);
    }
    return undefined;
  }
}

export function isPlanApprovedResult(
  executionResult: Readonly<ToolExecutionResult>,
): boolean {
  if (executionResult.isError || !('value' in executionResult)) {
    return false;
  }
  const value = executionResult.value;
  return (
    typeof value === 'object'
    && value !== null
    && (value as { approved?: unknown }).approved === true
  );
}

export function isPlanRevisionResult(
  executionResult: Readonly<ToolExecutionResult>,
): boolean {
  return (
    executionResult.isError
    && executionResult.error?.info?.code === 'PLAN_REVISION_REQUESTED'
  );
}

export async function mutationInspectionOf(
  ctx: Context,
  exec: ToolExecution,
): Promise<MutationInspection | null> {
  if (exec.agent === undefined) {
    return null;
  }
  const changes = await changesOf({
    toolName: exec.name,
    arguments: exec.arguments,
    readPrevious: (filePath) => tryReadPreviousText({ ctx, exec, filePath }),
  });
  if (changes === null || changes.length === 0) {
    return null;
  }
  return {
    toolName: exec.name,
    changes,
    callId: String(exec.callId),
    agentId: String(exec.agent.id),
  };
}
