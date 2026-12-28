import AsyncStorage from '@react-native-async-storage/async-storage';
import * as FileSystem from 'expo-file-system/legacy';
import { deletePentacleCredentials } from './deviceCredentialStore';
import { getNativeNotifications } from './nativeNotifications';
import { USER_PREFERENCES_STORAGE_KEY } from './userPreferences';

// Signing out deletes nothing while the app is alive. The confirmed tap leaves a marker in the app's
// documents and restarts the JavaScript. The next start sees the marker before it draws or starts
// anything and only deletes, so no open composer, upload or late answer can bring anything back.
// Only the marker decides. Its content does not matter.
const MARKER = 'sign-out-v1';
const DOCUMENTS = ['outbox-v1/', 'voice-takes-v1/'];
const CACHES = ['pentacle-chat-attachments/', 'pentacle-image-share/', 'pentacle-file-delivery/',
  'composer-documents/', 'ImagePicker/', 'ImageManipulator/', 'saved-threads-v1/'];
const CAPTURED_VOICE = /^pentacle-voice-.*\.m4a$/;
const RECORDING_WAIT_MS = 2000;
const RESTART_WAIT_MS = 5000;
const DELETION_WAIT_MS = 20_000;

/** `stuck`: the restart or the end of the deletion did not come. `failed`: a step failed, or nobody can tell whether the marker is there. */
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
/**
 * Asks the disk every time, so it also holds before the root layout has run. Only a listed folder proves
 * that the marker is absent: `exists` also answers false for a file that cannot be looked up.
 * Limit: on Android a folder that cannot be read is listed as empty, without an error.
 */
export function signOutMarker(): 'there' | 'absent' | 'unknown' {
  // No documents folder on this platform, so no sign-out was ever left in it.
  if (!FileSystem.documentDirectory) return 'absent';
  try {
    const { Directory } = require('expo-file-system') as typeof import('expo-file-system');
    return new Directory(FileSystem.documentDirectory).list().some(({ name }) => name === MARKER) ? 'there' : 'absent';
  } catch { return 'unknown'; }
}
export const signOutMarked = () => signOutMarker() === 'there';
/** No credential or address is loaded or stored unless the marker is proved absent. */
export function refuseWhileSigningOut() {
  if (signOutMarker() !== 'absent') throw new Error('Signing out is not finished.');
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
  try {
    const { File } = require('expo-file-system') as typeof import('expo-file-system');
    new File(markerUri()).create();
  } catch { /* see above */ }
  // Unknown goes on to the restart: a marker may be there, and the next start asks again.
  if (signOutMarker() === 'absent') return false;
  try { dropCredential(); } finally {
    show('working');
    void Promise.race([
      discardRunningRecording().catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, RECORDING_WAIT_MS)),
    ]).then(restart);
  }
  return true;
}

/** The first thing of a start. True: this start only deletes, or cannot tell yet whether it has to. */
export function resumeSignOut(): boolean {
  const marker = signOutMarker();
  if (marker === 'there') void finishSignOut();
  if (marker === 'unknown') show('failed');
  return marker !== 'absent';
}
/** Try again: asks the disk anew. With the marker proved absent the app starts normally. */
export function retrySignOut() {
  if (phase !== 'failed' || resumeSignOut()) return;
  show('working');
  void restart();
}

/** A start with the marker. Every step can be repeated; the marker goes last. */
export async function finishSignOut(): Promise<void> {
  show('working');
  const slow = setTimeout(() => show('stuck'), DELETION_WAIT_MS);
  try {
    const { documentDirectory: documents, cacheDirectory: cache } = FileSystem;
    if (!documents || !cache) throw new Error('storage_unavailable');
    // deleteAsync accepts a missing path and waits behind writes the old run had handed over.
    const remove = (uri: string) => FileSystem.deleteAsync(uri, { idempotent: true });
    await deletePentacleCredentials();
    for (const folder of DOCUMENTS) await remove(documents + folder);
    for (const folder of CACHES) await remove(cache + folder);
    const list = async (folder: string) => (await FileSystem.getInfoAsync(folder)).exists ? FileSystem.readDirectoryAsync(folder) : [];
    for (const name of await list(cache)) if (CAPTURED_VOICE.test(name)) await remove(cache + name);
    // iOS puts the copy of a file picked in Files into an inbox in the app's own temporary folder.
    const temporary = cache.replace(/Library\/Caches\/$/, 'tmp/');
    if (temporary !== cache) for (const name of await list(temporary)) if (name.endsWith('-Inbox')) await remove(`${temporary}${name}/`);
    const keys = await AsyncStorage.getAllKeys();
    await AsyncStorage.multiRemove(keys.filter((key) => key !== USER_PREFERENCES_STORAGE_KEY));
    // Late, so that a push or a tap that came in during the deletion goes, too.
    await getNativeNotifications()?.dismissAllNotificationsAsync();
    await getNativeNotifications()?.clearLastNotificationResponseAsync();
    await remove(markerUri());
    refuseWhileSigningOut();
  } catch {
    show('failed');
    return;
  } finally { clearTimeout(slow); }
  // Nothing that was read at import stays in memory.
  await restart();
}
