import type { ComponentType } from 'react';
import { JevChip, type JevChipProps } from '@/client/components/jev-chip';
import {
  CREDENTIAL_UPDATE_EVENT,
  LOCALE_NAMESPACE,
  SLOT_ID,
  SLOT_NAME,
  SLOT_ORDER,
} from '@/client/constants';
import { DICTIONARIES } from '@/client/locale';
import { runInBackground } from '@/client/run';
import { createJevStore } from '@/client/store';
import { installStyles } from '@/client/styles/install';
import type {
  CommandOutcome,
  CommandPort,
  CredentialPort,
  JevStore,
  RemoteAnswer,
} from '@/client/types';

const BASE_INJECT = ['slots', 'locale', 'remote'] as const;
const CURRENT_INJECT = [
  ...BASE_INJECT,
  'remote:credentials',
  'remote:commands',
] as const;
const LEGACY_INJECT = [
  ...BASE_INJECT,
  'remote.credentials',
  'remote.commands',
] as const;

export const inject = BASE_INJECT;

interface CommandRemote {
  execute(
    sessionId: string,
    line: string,
    attachments: readonly unknown[],
  ): Promise<RemoteAnswer<CommandOutcome | undefined>>;
}

interface ClientRemote {
  credentials: CredentialPort;
  commands: CommandRemote;
  $on(event: string, listener: (ref: string) => void): () => void;
}

interface SlotRegistration {
  name: string;
  id: string;
  order: number;
  locale: string;
  inject(): { hooks: { jevState: JevStore }; jev: JevStore };
}

interface ClientSlots {
  inject(name: string, callback: () => () => void): void;
  register(
    definition: SlotRegistration,
    component: ComponentType<JevChipProps>,
  ): () => void;
}

interface ClientLocale {
  register(
    namespace: string,
    locale: string,
    dictionary: Record<string, string>,
  ): () => void;
}

export interface ClientContext {
  effect(body: () => (() => void) | undefined): void;
  inject(
    names: readonly string[],
    callback: (ctx: ClientContext) => void,
  ): unknown;
  remote: ClientRemote;
  locale: ClientLocale;
  slots: ClientSlots;
}

export function apply(ctx: ClientContext): void {
  let active: ClientContext | undefined;
  const start = (scoped: ClientContext): void => {
    if (active !== undefined) {
      return;
    }
    active = scoped;
    scoped.effect(() => () => {
      if (active === scoped) {
        active = undefined;
      }
    });
    applyServices(scoped);
  };
  ctx.inject(CURRENT_INJECT, start);
  ctx.inject(LEGACY_INJECT, start);
}

function applyServices(ctx: ClientContext): void {
  const credentials: CredentialPort = {
    describe: (refs) => ctx.remote.credentials.describe(refs),
    set: (ref, value) => ctx.remote.credentials.set(ref, value),
    unset: (ref) => ctx.remote.credentials.unset(ref),
  };
  const commands: CommandPort = {
    execute: (sessionId, line) =>
      ctx.remote.commands.execute(sessionId, line, []),
  };
  const store = createJevStore({ credentials, commands });

  ctx.effect(() => installStyles());

  for (const [locale, dictionary] of Object.entries(DICTIONARIES)) {
    ctx.effect(() => ctx.locale.register(LOCALE_NAMESPACE, locale, dictionary));
  }

  ctx.effect(() => ctx.remote.$on(CREDENTIAL_UPDATE_EVENT, (ref) => {
    if (ref === store.getSnapshot().keyEnv) {
      runInBackground(store.refresh());
    }
  }));

  ctx.effect(() => {
    runInBackground(store.refresh());
    return () => undefined;
  });

  ctx.slots.inject(SLOT_NAME, () => ctx.slots.register(
    {
      name: SLOT_NAME,
      id: SLOT_ID,
      order: SLOT_ORDER,
      locale: LOCALE_NAMESPACE,
      inject: () => ({ hooks: { jevState: store }, jev: store }),
    },
    JevChip,
  ));
}
