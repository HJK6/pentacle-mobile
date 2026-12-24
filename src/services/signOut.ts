import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { deletePentacleCredentials } from './deviceCredentialStore';
import { USER_PREFERENCES_STORAGE_KEY } from './userPreferences';

// Signing out deletes nothing while the app is alive. The confirmed tap leaves a marker in the app's
// documents and restarts the JavaScript. The next start sees the marker before it draws or starts
// anything and only deletes, so no open composer, upload or late answer can bring anything back.
// Only the marker decides. Its content does not matter.
const MARKER = 'sign-out-v1';
const DOCUMENTS = ['outbox-v1/', 'voice-takes-v1/'];
const CACHES = ['pentacle-chat-attachments/', 'pentacle-image-share/', 'pentacle-file-delivery/',
  'composer-documents/', 'ImagePicker/', 'ImageManipulator/'];
const CAPTURED_VOICE = /^pentacle-voice-.*\.m4a$/;
const RECORDING_WAIT_MS = 2000;
const RESTART_WAIT_MS = 5000;

/** `stuck`: the restart did not come. `failed`: a deletion did, and the marker is still there. */
export type SignOutPhase = 'working' | 'stuck' | 'failed' | null;
let phase: SignOutPhase = null;
const listeners = new Set<() => void>();
export const signOutPhase = () => phase;
export const subscribeSignOut = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
function show(next: SignOutPhase) {
  phase = next;
  for (const listener of listeners) listener();
}

const markerUri = () => `${FileSystem.documentDirectory}${MARKER}`;
function marker() {
  const { File } = require('expo-file-system') as typeof import('expo-file-system');
  return new File(markerUri());
}
/** Asks the disk every time, so it also holds before the root layout has run. */
export function signOutMarked(): boolean {
  try { return marker().exists; } catch { return false; }
}
/** From the marker on, no credential or address is loaded or stored. */
export function refuseWhileSigningOut() {
  if (signOutMarked()) throw new Error('Signing out is not finished.');
}

async function restart() {
  setTimeout(() => show('stuck'), RESTART_WAIT_MS);
  const { reloadAppAsync } = require('expo') as typeof import('expo');
  await reloadAppAsync('sign out').catch(() => undefined);
}

async function discardRunningRecording() {
  const { voiceRecorder } = require('./voiceRecordingEngine') as typeof import('./voiceRecordingEngine');
  if (voiceRecorder.isActive()) await voiceRecorder.discard();
}

/**
 * The confirmed tap. `dropCredential` runs in the same turn, so nothing goes out after it.
 * False means that there is no marker and nothing has changed.
 */
export function signOut(dropCredential: () => void): boolean {
  if (phase) return true;
  // A failed creation does not throw, and one that is already there does. Only the look decides.
  try { marker().create(); } catch { /* see above */ }
  if (!signOutMarked()) return false;
  try { dropCredential(); } finally {
    show('working');
    void Promise.race([
      discardRunningRecording().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, RECORDING_WAIT_MS)),
    ]).then(restart);
  }
  return true;
}

/** A start with the marker. Every step can be repeated; the marker goes last. */
export async function finishSignOut(): Promise<void> {
  show('working');
  try {
    const { documentDirectory: documents, cacheDirectory: cache } = FileSystem;
    if (!documents || !cache) throw new Error('storage_unavailable');
    // deleteAsync accepts a missing path and waits behind writes the old run had handed over.
    const remove = (uri: string) => FileSystem.deleteAsync(uri, { idempotent: true });
    await deletePentacleCredentials();
    for (const folder of DOCUMENTS) await remove(documents + folder);
    for (const folder of CACHES) await remove(cache + folder);
    const cached = (await FileSystem.getInfoAsync(cache)).exists ? await FileSystem.readDirectoryAsync(cache) : [];
    for (const name of cached) if (CAPTURED_VOICE.test(name)) await remove(cache + name);
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(keys.filter((key) => key !== USER_PREFERENCES_STORAGE_KEY));
    await remove(markerUri());
    refuseWhileSigningOut();
  } catch {
    show('failed');
    return;
  }
  // Nothing that was read at import stays in memory.
  await restart();
}
