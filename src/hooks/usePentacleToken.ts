import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { getBackendWsUrl } from '../config/local';
import { getPentacleWsUrl, setPentacleAuthToken, setPentacleWsUrl, voiceTransportSnapshot } from '../services/pentacleStream';
import { getPentacleDeviceToken, setPentacleDeviceToken, WS_URL_KEY, WS_URL_STORE_OPTIONS } from '../services/deviceCredentialStore';
import { refuseWhileSigningOut, signOut, signOutMarked } from '../services/signOut';
import { threadListCache } from '../services/threadListCache';
import { threadChatCache } from '../services/threadChatCache';
import { savedThreads } from '../services/savedThreads';
import { voiceScopeHash } from '../services/voiceTakeStore';

let tokenHarness: typeof import('./usePentacleTokenHarness') | null = null;
if (process.env.EXPO_PUBLIC_HARNESS === '1') {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  tokenHarness = require('./usePentacleTokenHarness');
}

type Snapshot = {
  token: string | null;
  wsUrl: string;
  isReady: boolean;
  // Never retain native error messages or codes, which may include private data.
  error: 'token_read_failed' | null;
};

let snapshot: Snapshot = {
  token: null,
  wsUrl: '',
  isReady: false,
  error: null,
};

let loadPromise: Promise<void> | null = null;
let harnessLoadGeneration = 0;
let tokenReadBackgrounded = false;
// Bumped by every explicit write so a slower load that started earlier cannot overwrite it.
let writeGeneration = 0;
const listeners = new Set<() => void>();

// A read that failed or found nothing is re-read on every foreground: the credential may have
// become readable (unlock, restored copy) while the app was away, and the screen has no other exit.
// The same goes for the stored address: until it was read the phone talks to the default one.
let addressUnread = false;
function credentialMissing() {
  return snapshot.isReady && (!snapshot.token || addressUnread);
}

/** The account and server the saved threads belong to, as just given to the stream. */
function openSavedThreads() {
  const { serverIdentity, credentialId } = voiceTransportSnapshot();
  savedThreads.start(serverIdentity && credentialId ? voiceScopeHash({ serverIdentity, credentialId }) : undefined);
}

function emit() {
  listeners.forEach((listener) => listener());
}

function updateSnapshot(next: Partial<Snapshot>) {
  snapshot = { ...snapshot, ...next };
  emit();
}

async function loadFromSecureStore(force = false, harnessGeneration: number | null = null) {
  if (signOutMarked()) return;
  const startedAtWrite = writeGeneration;
  const defaultWsUrl = getBackendWsUrl();
  const harnessWsUrl =
    process.env.EXPO_PUBLIC_HARNESS === '1' ? tokenHarness?.getHarnessWsUrl() : null;
  const defaultOrHarnessWsUrl = harnessWsUrl || defaultWsUrl;
  if (process.env.EXPO_PUBLIC_HARNESS === '1') {
    // A daemon-issued device credential installed via the -PentacleDeviceToken
    // launch arg is persisted and then consumed by the normal device-credential
    // path below, so an enrolled simulator authenticates against the live daemon
    // exactly like a real phone. It deliberately outranks disable_pentacle_auth:
    // a live-daemon run must present the real credential, not a null token.
    const installDeviceToken = tokenHarness?.getHarnessInstallDeviceToken?.();
    if (installDeviceToken) {
      await setPentacleDeviceToken(installDeviceToken);
      // fall through to the device-credential read below (no early return).
    } else {
      const harnessParamToken = tokenHarness?.getHarnessTokenParam();
      if (harnessParamToken) {
        setPentacleAuthToken(harnessParamToken);
        setPentacleWsUrl(defaultOrHarnessWsUrl);
        updateSnapshot({
          token: harnessParamToken,
          wsUrl: getPentacleWsUrl() as string,
          isReady: true,
          error: null,
        });
        return;
      }
      if (tokenHarness?.shouldDisablePentacleAuth()) {
        setPentacleAuthToken(null);
        setPentacleWsUrl(defaultOrHarnessWsUrl);
        updateSnapshot({
          token: tokenHarness.pentacleAuthDisabledToken(),
          wsUrl: getPentacleWsUrl() as string,
          isReady: true,
          error: null,
        });
        return;
      }
      const harnessToken = tokenHarness?.getBakedHarnessToken();
      if (harnessToken) {
        setPentacleAuthToken(harnessToken);
        setPentacleWsUrl(defaultOrHarnessWsUrl);
        updateSnapshot({
          token: harnessToken,
          wsUrl: getPentacleWsUrl() as string,
          isReady: true,
          error: null,
        });
        return;
      }
    }
  }
  try {
    const tokenValue = await getPentacleDeviceToken(force);
    // An ancillary endpoint read must not discard a successfully read token.
    let addressRead = true;
    const storedWsUrl = await SecureStore.getItemAsync(WS_URL_KEY, WS_URL_STORE_OPTIONS).catch(() => { addressRead = false; return null; });
    if (harnessGeneration !== null && harnessGeneration !== harnessLoadGeneration) return;
    if (startedAtWrite !== writeGeneration) return;
    const wsUrl = harnessWsUrl || storedWsUrl?.trim() || defaultWsUrl;
    // Either setter can reconnect an active subscriber. Restore the address
    // first, dropping any previous credential before a change of server.
    if (snapshot.token && snapshot.wsUrl !== wsUrl) setPentacleAuthToken(null);
    setPentacleWsUrl(wsUrl);
    setPentacleAuthToken(tokenValue);
    addressUnread = !addressRead && !harnessWsUrl;
    if (!tokenValue) savedThreads.start(null);
    else if (addressUnread) savedThreads.start(undefined);
    else openSavedThreads();
    updateSnapshot({
      token: tokenValue,
      wsUrl: getPentacleWsUrl() as string,
      isReady: true,
      error: null,
    });
  } catch {
    if (harnessGeneration !== null && harnessGeneration !== harnessLoadGeneration) return;
    if (startedAtWrite !== writeGeneration) return;
    setPentacleAuthToken(null);
    setPentacleWsUrl(defaultOrHarnessWsUrl);
    // Not readable is not signed out: the saved threads are hidden and stay.
    savedThreads.start(undefined);
    updateSnapshot({
      token: null,
      wsUrl: getPentacleWsUrl() as string,
      isReady: true,
      error: 'token_read_failed',
    });
  }
}

async function ensureLoaded(force = false) {
  if (!force && snapshot.isReady) {
    return;
  }
  if (!force && loadPromise) {
    return loadPromise;
  }
  const harnessGeneration = process.env.EXPO_PUBLIC_HARNESS === '1'
    ? ++harnessLoadGeneration
    : null;
  const pending = loadFromSecureStore(force, harnessGeneration);
  loadPromise = pending;
  return pending.finally(() => {
    if (loadPromise === pending) loadPromise = null;
  });
}

export function reloadPentacleToken() {
  return ensureLoaded(true);
}

export default function usePentacleToken() {
  const [state, setState] = useState(snapshot);

  useEffect(() => {
    const sync = () => setState(snapshot);
    listeners.add(sync);
    setState(snapshot);
    // The local biometric lock can unmount every token consumer in background.
    // Preserve that transition until a consumer mounts after the normal unlock.
    const foregroundRetry = AppState.currentState === 'active'
      && tokenReadBackgrounded && credentialMissing();
    if (AppState.currentState === 'active') tokenReadBackgrounded = false;
    if (AppState.currentState === 'background') tokenReadBackgrounded = true;
    void ensureLoaded(foregroundRetry && !loadPromise);

    const foregroundSub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'background') tokenReadBackgrounded = true;
      const foreground = nextState === 'active' && tokenReadBackgrounded;
      if (nextState === 'active') tokenReadBackgrounded = false;
      // Face ID inactivity is not a background return. Shared load ownership
      // also prevents multiple consumers from starting additional reads.
      if (foreground && credentialMissing() && !loadPromise) {
        void ensureLoaded(true);
      }
    });

    return () => {
      listeners.delete(sync);
      foregroundSub.remove();
    };
  }, []);

  const reload = useCallback(async () => {
    await ensureLoaded(true);
  }, []);

  const setToken = useCallback(async (value: string) => {
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      if (tokenHarness?.shouldDisablePentacleAuth()) {
        setPentacleAuthToken(null);
        updateSnapshot({ token: tokenHarness.pentacleAuthDisabledToken(), isReady: true, error: null });
        return;
      }
    }
    writeGeneration += 1;
    await setPentacleDeviceToken(value);
    writeGeneration += 1;
    // Stored just before the tap on Sign out: it must not come back into use.
    refuseWhileSigningOut();
    setPentacleAuthToken(value);
    openSavedThreads();
    updateSnapshot({ token: value, isReady: true, error: null });
  }, []);

  /** Signs out and restarts. False when it could not begin and nothing has changed. */
  const clearToken = useCallback(() => {
    if (process.env.EXPO_PUBLIC_HARNESS === '1') {
      if (tokenHarness?.shouldDisablePentacleAuth()) {
        setPentacleAuthToken(null);
        updateSnapshot({ token: tokenHarness.pentacleAuthDisabledToken(), isReady: true, error: null });
        return true;
      }
    }
    return signOut(() => {
      // The kept Threads list and chats belong to the sign-in.
      threadListCache.clear();
      threadChatCache.clear();
      savedThreads.signOut();
      writeGeneration += 1;
      setPentacleAuthToken(null);
      updateSnapshot({ token: null, isReady: true, error: null });
    });
  }, []);

  const setWsUrl = useCallback(async (value: string) => {
    refuseWhileSigningOut();
    const normalized = value.trim();
    writeGeneration += 1;
    if (!normalized) {
      const defaultWsUrl = getBackendWsUrl();
      await SecureStore.deleteItemAsync(WS_URL_KEY, WS_URL_STORE_OPTIONS);
      setPentacleWsUrl(defaultWsUrl);
      if (snapshot.token) openSavedThreads();
      updateSnapshot({ wsUrl: getPentacleWsUrl() as string, isReady: true });
      return;
    }
    await SecureStore.setItemAsync(WS_URL_KEY, normalized, WS_URL_STORE_OPTIONS);
    setPentacleWsUrl(normalized);
    if (snapshot.token) openSavedThreads();
    updateSnapshot({ wsUrl: normalized, isReady: true });
  }, []);

  return {
    token: state.token,
    wsUrl: state.wsUrl,
    isReady: state.isReady,
    error: state.error,
    reload,
    setToken,
    clearToken,
    setWsUrl,
  };
}
