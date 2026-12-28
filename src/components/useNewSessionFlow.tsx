import React, { useCallback, useRef, useState } from 'react';
import { Alert } from 'react-native';
import SummonModal, { type SummonMachine } from './SummonModal';
import { spawnChatThread, usePentacleStreamActions, type SpawnCatalog, type SpawnProvider } from '../services/pentacleStream';
import { THREAD_SPAWN_PROVIDERS, validateSpawnCatalog } from '../services/spawnCatalog';
import { createSpawnIntentKeeper, executeSpawnIntent, type SpawnIntentKeeper } from '../services/spawnIntent';
import type { ThreadLead } from '../services/threadLedger';
import type { AccountStatus } from '../services/accountStatus';

type SpawnSelection = {
  provider: SpawnProvider;
  model: string;
  effort: string;
  resolutionSource: 'profile_default' | 'explicit_override';
  objective?: string;
  // The alias to put on the wire; absent when the host's saved default applies.
  account?: string;
  prompt?: string;
};

/** The same sheet for an open thread: it asks for another agent instead of starting a session. */
export type ReplaceFlow = {
  from: string; prompt: () => string; onPrompt: (text: string) => void;
  start: (choice: Omit<SpawnSelection, 'objective'> & { host: string; catalogVersion: string; idempotencyKey: string }) => Promise<void>;
};

// The one new-session flow (summon sheet, spawn catalog, idempotent spawn intent). Shared by
// the Chats + button and the assistant home drawer's + button (docs/assistant_home_contracts.md).
// The caller renders `modal` once and calls `start()`; a spawned session is handed to `onOpened`.
export function useNewSessionFlow({ machines, onOpened, threadIntent, replace }: {
  machines: SummonMachine[];
  onOpened: (id: string, chat?: ThreadLead) => void;
  threadIntent?: SpawnIntentKeeper;
  replace?: ReplaceFlow;
}) {
  const actions = usePentacleStreamActions();
  const [spawning, setSpawning] = useState<{ host: string; provider: SpawnProvider } | null>(null);
  const [summonVisible, setSummonVisible] = useState(false);
  const [spawnCatalog, setSpawnCatalog] = useState<SpawnCatalog | null>(null);
  const [spawnCatalogLoading, setSpawnCatalogLoading] = useState(false);
  const [spawnCatalogError, setSpawnCatalogError] = useState<string | null>(null);
  const [spawnSubmitError, setSpawnSubmitError] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<AccountStatus | null>(null);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState<'refused' | 'unavailable' | null>(null);
  const accountsRequestRef = useRef(0);
  const spawnCatalogRequestRef = useRef(0);
  const spawnCatalogConflictRefreshedRef = useRef(false);
  // `spawning` is React state, so it is stale for every tap that lands before its commit — which
  // is exactly the window the slow chats re-render opens. The synchronous ref is the guard that
  // actually holds; the state stays for rendering.
  // spec_example_2026_01.
  const spawnInFlightRef = useRef(false);
  const spawnIntentKeeperRef = useRef(createSpawnIntentKeeper());
  const onOpenedRef = useRef(onOpened);
  onOpenedRef.current = onOpened;
  const activeMachines = machines.filter((machine) => machine.online);

  const loadSpawnCatalog = useCallback(async () => {
    const request = ++spawnCatalogRequestRef.current;
    setSpawnCatalogLoading(true);
    setSpawnCatalogError(null);
    try {
      const catalog = validateSpawnCatalog(await actions.getSpawnCatalog());
      if (request !== spawnCatalogRequestRef.current) return;
      setSpawnCatalog(catalog);
    } catch (error) {
      if (request !== spawnCatalogRequestRef.current) return;
      setSpawnCatalog(null);
      setSpawnCatalogError(error instanceof Error ? error.message : 'Spawn catalog unavailable.');
    } finally {
      if (request === spawnCatalogRequestRef.current) setSpawnCatalogLoading(false);
    }
  }, [actions]);

  // An answered refusal carries an error code (`account.error`, or the stream layer's protocol
  // code for an unusable reply); a timeout or a dropped socket carries none.
  const loadAccounts = useCallback(async () => {
    const request = ++accountsRequestRef.current;
    setAccountsLoading(true);
    setAccountsError(null);
    try {
      const status = await actions.getAccountStatus();
      if (request !== accountsRequestRef.current) return;
      setAccounts(status);
    } catch (error) {
      if (request !== accountsRequestRef.current) return;
      setAccounts(null);
      setAccountsError((error as { errorCode?: string })?.errorCode ? 'refused' : 'unavailable');
    } finally {
      if (request === accountsRequestRef.current) setAccountsLoading(false);
    }
  }, [actions]);

  const handleSpawn = async (host: string, selection: SpawnSelection) => {
    if (!spawnCatalog || spawnInFlightRef.current) return;
    if (threadIntent && !THREAD_SPAWN_PROVIDERS.includes(selection.provider)) return;
    spawnInFlightRef.current = true;
    const intentSelection = {
      host,
      provider: selection.provider,
      model: selection.model,
      effort: selection.effort,
      catalogVersion: spawnCatalog.catalog_version,
      account: selection.account,
      ...(selection.prompt && { prompt: selection.prompt }),
    };
    try {
      const result = await executeSpawnIntent<{ id: string; chat?: ThreadLead }>(
        threadIntent ?? spawnIntentKeeperRef.current,
        intentSelection,
        (idempotencyKey) => {
          setSpawnSubmitError(null);
          setSpawning({ host, provider: selection.provider });
          const launch = {
            host,
            provider: selection.provider,
            model: selection.model,
            effort: selection.effort,
            spawnProfile: 'desktop_manual' as const,
            catalogVersion: spawnCatalog.catalog_version,
            resolutionSource: selection.resolutionSource,
            account: selection.account,
            // Top-level operator spawn: no objective; the daemon derives it. Serializer
            // omits the key when this is undefined.
            objective: selection.objective,
            idempotencyKey,
          };
          if (replace) return replace.start({ ...launch, prompt: selection.prompt }).then(() => ({ id: '' }));
          return threadIntent ? spawnChatThread(launch) : actions.spawnSessionV2(launch).then(result => ({ id: result.session.stream_id }));
        },
      );
      setSummonVisible(false);
      if (replace) return;
      if (result.chat) onOpenedRef.current(result.id, result.chat);
      else onOpenedRef.current(result.id);
    } catch (error) {
      // A daemon-answered rejection is safe to retry under a fresh id; a transport or
      // indeterminate failure is not, because the chat may already exist.
      const message = error instanceof Error ? error.message : 'Failed to start session';
      setSpawnSubmitError(message);
      if ((error as { errorCode?: string })?.errorCode === 'spawn_catalog_version_conflict') {
        setSpawnCatalog(null);
        if (!spawnCatalogConflictRefreshedRef.current) {
          spawnCatalogConflictRefreshedRef.current = true;
          void loadSpawnCatalog();
        }
      }
    } finally {
      spawnInFlightRef.current = false;
      setSpawning(null);
    }
  };

  const start = () => {
    if (spawnInFlightRef.current) return;
    spawnIntentKeeperRef.current.reset();
    if (!activeMachines.length) {
      Alert.alert('Pentacle', 'No live machines are available.');
      return;
    }
    spawnCatalogConflictRefreshedRef.current = false;
    setSpawnSubmitError(null);
    setSummonVisible(true);
    void loadSpawnCatalog();
    void loadAccounts();
  };

  const modal = (
    <SummonModal
      visible={summonVisible}
      machines={machines}
      catalog={spawnCatalog}
      catalogLoading={spawnCatalogLoading}
      catalogError={spawnCatalogError}
      replace={replace}
      allowedProviders={threadIntent ? THREAD_SPAWN_PROVIDERS : undefined}
      accounts={accounts}
      accountsLoading={accountsLoading}
      accountsError={accountsError}
      submitting={spawning !== null}
      submitError={spawnSubmitError}
      onRetryCatalog={() => {
        spawnCatalogConflictRefreshedRef.current = false;
        void loadSpawnCatalog();
      }}
      onRetryAccounts={() => { void loadAccounts(); }}
      onClose={() => {
        if (spawning) return;
        spawnCatalogRequestRef.current += 1;
        accountsRequestRef.current += 1;
        // Closing the sheet cannot cancel a pending thread launch. Its owner keeps
        // the same key until a definitive outcome, changed selection or account.
        spawnIntentKeeperRef.current.reset();
        setSummonVisible(false);
      }}
      onPick={handleSpawn}
    />
  );

  return {
    start,
    spawning,
    visible: summonVisible,
    canStart: Boolean(activeMachines.length && spawning === null),
    modal,
  };
}
