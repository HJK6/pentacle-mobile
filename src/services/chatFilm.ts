import * as FileSystem from 'expo-file-system/legacy';
import { chatVideoAttachment, chatVideoFilename, type ChatVideo, type ThreadMedia } from 'pentacle-chat-core';
import { hostedDashboardOrigin } from '../features/dashboards/catalogLoader';
import { getHostedDashboardPolicy } from './pentacleStream';

/** A film is not thread media: one that the shared checker accepts is drawn by the same bubble as in chat. */
export function threadFilmMedia(entry: unknown): ThreadMedia {
  const attachments = (entry as { attachments?: unknown } | null)?.attachments;
  const video = Array.isArray(attachments) && attachments.length === 1 ? chatVideoAttachment(attachments[0]) : null;
  return video ? { attachments: [video] } : {};
}

/** What the Web host says about a film. Only 410 means it is gone; everything else that is not 200 is "away". */
export type FilmAvailability = 'ready' | 'away' | 'gone';
export const FILM_AWAY_TEXT = 'Not available right now';
export const FILM_GONE_TEXT = 'No longer stored';
export const FILM_UNPLAYABLE_TEXT = 'Cannot be played here';

const VIDEO_ID = /^vid-[0-9a-f]{32}$/;
let operation = 0;

function refusal(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}

/** The Web host the dashboards use, or null while the chat is not connected. */
export function filmOrigin(): string | null {
  try { return hostedDashboardOrigin(getHostedDashboardPolicy()).origin; } catch { return null; }
}
export function filmAddress(origin: string, uploadId: string): string {
  if (!VIDEO_ID.test(uploadId)) throw refusal('film_invalid');
  return `${origin}/api/chat/video/${uploadId}`;
}
export function filmDownloadAddress(origin: string, uploadId: string): string {
  return `${filmAddress(origin, uploadId)}?download=1`;
}
export function filmAvailability(status: number): FilmAvailability {
  return status === 200 || status === 206 ? 'ready' : status === 410 ? 'gone' : 'away';
}

// Remembered for the app session, by video id. "Gone" never changes back; "away" is
// asked once more on the next tap and when a chat holding it opens. Nothing polls.
const remembered = new Map<string, 'away' | 'gone'>();
const positions = new Map<string, number>();
export function rememberedFilm(uploadId: string) { return remembered.get(uploadId); }
export function rememberFilm(uploadId: string, availability: FilmAvailability): FilmAvailability {
  // A late answer from an earlier request cannot undo a 410.
  if (remembered.get(uploadId) === 'gone') return 'gone';
  if (availability === 'ready') remembered.delete(uploadId);
  else remembered.set(uploadId, availability);
  return availability;
}
/** Where a film was when another one took the player, so a new tap goes on from there. */
export function filmPosition(uploadId: string) { return positions.get(uploadId) ?? 0; }
export function rememberFilmPosition(uploadId: string, seconds: number) {
  if (Number.isFinite(seconds) && seconds > 0) positions.set(uploadId, seconds); else positions.delete(uploadId);
}
export function clearFilmMemoryForTests() { remembered.clear(); positions.clear(); }

/** One HEAD, no film data. No connection or no answer counts as away. */
export async function checkFilm(uploadId: string, fetcher: typeof fetch = fetch): Promise<FilmAvailability> {
  const origin = filmOrigin();
  if (!origin) return rememberFilm(uploadId, 'away');
  let availability: FilmAvailability;
  try {
    const response = await fetcher(filmAddress(origin, uploadId), { method: 'HEAD', cache: 'no-store' });
    availability = filmAvailability(response.status);
  } catch { availability = 'away'; }
  return rememberFilm(uploadId, availability);
}

function savedName(video: ChatVideo) {
  const name = chatVideoFilename(video.filename).replace(/[‪-‮⁦-⁩<>:"|?*]/g, '_');
  return /\.mp4$/i.test(name) ? name : `${name}.mp4`;
}

/** Save or share from a file on disk: the native downloader writes it, the share sheet reads it, then it is removed. */
export async function saveFilm(video: ChatVideo, signal?: AbortSignal): Promise<void> {
  const current = () => { if (signal?.aborted) throw refusal('cancelled'); };
  current();
  let Sharing: typeof import('expo-sharing');
  try { Sharing = require('expo-sharing') as typeof import('expo-sharing'); } catch { throw refusal('sharing_unavailable'); }
  if (!FileSystem.cacheDirectory || !await Sharing.isAvailableAsync()) throw refusal('sharing_unavailable');
  const origin = filmOrigin();
  if (!origin) throw refusal('film_away');
  current();
  const directory = `${FileSystem.cacheDirectory}pentacle-film-save/${Date.now()}-${++operation}/`;
  const uri = directory + savedName(video);
  const task = FileSystem.createDownloadResumable(filmDownloadAddress(origin, video.upload_id), uri, { cache: false });
  const cancel = () => { void task.cancelAsync().catch(() => undefined); };
  signal?.addEventListener('abort', cancel);
  try {
    await FileSystem.makeDirectoryAsync(directory, { intermediates: true });
    let result;
    try { result = await task.downloadAsync(); } catch { current(); throw refusal('film_away'); }
    current();
    if (!result) throw refusal('cancelled');
    const availability = filmAvailability(result.status);
    rememberFilm(video.upload_id, availability);
    if (availability === 'gone') throw refusal('film_gone');
    if (availability === 'away' || result.status !== 200) throw refusal('film_away');
    const info = await FileSystem.getInfoAsync(uri);
    if (!info.exists || info.isDirectory || info.size !== video.size) throw refusal('film_incomplete');
    current();
    await Sharing.shareAsync(uri, { mimeType: 'video/mp4', UTI: 'public.mpeg-4', dialogTitle: savedName(video) });
  } finally {
    signal?.removeEventListener('abort', cancel);
    // Only this operation's scratch directory.
    await FileSystem.deleteAsync(directory, { idempotent: true }).catch(() => undefined);
  }
}
