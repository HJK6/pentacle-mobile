// Videos in chat: availability, save from disk, the page and threads.
const mockDownload = jest.fn();
const mockCancel = jest.fn();
const mockCreateDownload = jest.fn();
const mockGetInfo = jest.fn();
const mockDelete = jest.fn();
const mockRead = jest.fn();
const mockShare = jest.fn();
const mockFetchBlobBase64 = jest.fn();
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
  getInfoAsync: (...args: unknown[]) => mockGetInfo(...args),
  deleteAsync: (...args: unknown[]) => mockDelete(...args),
  readAsStringAsync: (...args: unknown[]) => mockRead(...args),
  writeAsStringAsync: jest.fn().mockResolvedValue(undefined),
  createDownloadResumable: (...args: unknown[]) => { mockCreateDownload(...args); return { downloadAsync: mockDownload, cancelAsync: mockCancel }; },
  EncodingType: { Base64: 'base64' },
}));
jest.mock('expo-sharing', () => ({ isAvailableAsync: jest.fn().mockResolvedValue(true), shareAsync: (...args: unknown[]) => mockShare(...args) }));
let mockPolicy: unknown = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
jest.mock('../src/services/pentacleStream', () => ({
  getHostedDashboardPolicy: () => mockPolicy,
  fetchBlobBase64: (...args: unknown[]) => mockFetchBlobBase64(...args),
}));

import { chatVideoAttachment } from 'pentacle-chat-core';
import { checkFilm, clearFilmMemoryForTests, filmAvailability, rememberedFilm, saveFilm, threadFilmMedia } from '../src/services/chatFilm';
import { filmPage, readFilmPageMessage } from '../src/services/chatFilmPage';

const fixture = require('../pentacle-chat-core/tests/fixtures/chat_video_attachment_v1.json');
const film = fixture.valid[0].attachment;
const video = chatVideoAttachment(film)!;
const ORIGIN = 'https://chat.example.ts.net';

beforeEach(() => {
  jest.clearAllMocks();
  clearFilmMemoryForTests();
  mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: ORIGIN };
  mockDownload.mockResolvedValue({ status: 200, uri: 'x' });
  mockGetInfo.mockResolvedValue({ exists: true, isDirectory: false, size: film.size });
  mockDelete.mockResolvedValue(undefined);
  mockCancel.mockResolvedValue(undefined);
  mockShare.mockResolvedValue(undefined);
});

test('only 410 is gone; every other refusal and no answer is away', async () => {
  expect([200, 206, 410, 401, 404, 503, 500].map(filmAvailability)).toEqual(['ready', 'ready', 'gone', 'away', 'away', 'away', 'away']);
  await expect(checkFilm(film.upload_id, jest.fn().mockRejectedValue(new TypeError('offline')))).resolves.toBe('away');
  expect(rememberedFilm(film.upload_id)).toBe('away');
  mockPolicy = null;
  const fetcher = jest.fn();
  await expect(checkFilm(film.upload_id, fetcher)).resolves.toBe('away');
  expect(fetcher).not.toHaveBeenCalled();
  mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: ORIGIN };
  await expect(checkFilm(film.upload_id, jest.fn().mockResolvedValue({ status: 410 }))).resolves.toBe('gone');
  await checkFilm(film.upload_id, jest.fn().mockResolvedValue({ status: 200 }));
  expect(rememberedFilm(film.upload_id)).toBe('gone');
});

test('Save downloads the download form to a scratch file, shares that file and removes it, never reading it into memory', async () => {
  await saveFilm(video);
  const [address, uri] = mockCreateDownload.mock.calls[0];
  expect(address).toBe(`${ORIGIN}/api/chat/video/${film.upload_id}?download=1`);
  expect(uri).toMatch(/^file:\/\/\/cache\/pentacle-film-save\/[^/]+\/pentacle-wide\.mp4$/);
  expect(mockShare).toHaveBeenCalledWith(uri, expect.objectContaining({ mimeType: 'video/mp4' }));
  expect(mockDelete).toHaveBeenCalledWith(uri.slice(0, uri.lastIndexOf('/') + 1), { idempotent: true });
  expect(mockRead).not.toHaveBeenCalled();
});

test('Save refuses a gone, away or short film and still removes its scratch file', async () => {
  mockDownload.mockResolvedValueOnce({ status: 410 });
  await expect(saveFilm(video)).rejects.toMatchObject({ code: 'film_gone' });
  mockDownload.mockResolvedValueOnce({ status: 503 });
  await expect(saveFilm(video)).rejects.toMatchObject({ code: 'film_away' });
  mockGetInfo.mockResolvedValueOnce({ exists: true, isDirectory: false, size: film.size - 1 });
  await expect(saveFilm(video)).rejects.toMatchObject({ code: 'film_incomplete' });
  expect(mockShare).not.toHaveBeenCalled();
  expect(mockDelete).toHaveBeenCalledTimes(3);
});

test('a cancelled Save stops the native download', async () => {
  const controller = new AbortController();
  mockDownload.mockImplementationOnce(() => { controller.abort(); return Promise.resolve(undefined); });
  await expect(saveFilm(video, controller.signal)).rejects.toMatchObject({ code: 'cancelled' });
  expect(mockCancel).toHaveBeenCalled();
  expect(mockShare).not.toHaveBeenCalled();
});

test('the page holds one video at the film address, allows only the Web host, and its messages are checked', () => {
  const html = filmPage({ origin: ORIGIN, src: `${ORIGIN}/api/chat/video/${film.upload_id}`, start: 0, length: '1:00' });
  expect(html.match(/<video/g)).toHaveLength(1);
  expect(html).toContain(`media-src ${ORIGIN};`);
  expect(html).toContain("default-src 'none'");
  expect(html.match(/https?:\/\/[^\s"'<;]+/g)!.every(url => url.startsWith(ORIGIN))).toBe(true);
  expect(readFilmPageMessage('{"state":"playing","t":3.5}')).toEqual({ state: 'playing', t: 3.5 });
  for (const junk of ['{"state":"navigate","t":0}', '{"state":"playing","t":-1}', 'x', 5, '{"state":"playing"}']) {
    expect(readFilmPageMessage(junk)).toBeNull();
  }
});

test('threads keep one checked film and nothing else that is not a picture', () => {
  expect(threadFilmMedia({ attachments: [film] })).toEqual({ attachments: [video] });
  expect(threadFilmMedia({ attachments: [film, film] })).toEqual({});
  expect(threadFilmMedia({ attachments: [{ ...film, upload_id: 'nope' }] })).toEqual({});
  expect(threadFilmMedia({ attachments: [{ key: 'a'.repeat(64), mime: 'application/pdf', size: 3 }] })).toEqual({});
  expect(threadFilmMedia(null)).toEqual({});
});

// Run the actual inline page with a pending HEAD, including the injected stop
// command. Unmounting the native view and completing the fetch can race.
test('a released page ignores both a late 200 and its own play button', async () => {
  const html = filmPage({ origin: ORIGIN, src: ORIGIN+'/api/chat/video/'+film.upload_id, start: 0, length: '1:00' });
  const play = jest.fn(async () => {});
  const video = { play, pause:jest.fn(), paused:true, addEventListener:jest.fn(), removeAttribute:jest.fn(), load:jest.fn() };
  const button = { setAttribute:jest.fn(), onclick:()=>{} };
  const document = { getElementById:(id:string) => id==='v' ? video : id==='p' ? button : {setAttribute:jest.fn()} };
  const window = { ReactNativeWebView:{postMessage:jest.fn()} };
  let resolve!: (result:{status:number})=>void;
  const pending = new Promise<{status:number}>(done=>{resolve=done;});
  const head = jest.fn(()=>pending);
  const script = html.split('<script>')[1].split('</script>')[0];
  new Function('window','document','fetch',script)(window,document,head);
  expect(head).toHaveBeenCalledWith(expect.any(String),expect.objectContaining({method:'HEAD'}));
  new Function('window',require('../src/services/chatFilmPage').FILM_PAGE_PAUSE)(window);
  resolve({status:200});
  await pending;
  button.onclick();
  expect(play).not.toHaveBeenCalled();
});

test('a film can turn and change sound without reloading, then close at the actual seek time', async () => {
  const src = ORIGIN + '/api/chat/video/' + film.upload_id;
  const html = filmPage({ origin: ORIGIN, src, start: 0, length: '4:48' });
  const media = { play: jest.fn(async () => {}), paused: false, muted: false, currentTime: 0,
    duration: 288, addEventListener: jest.fn() };
  const buttons: Record<string, {
    onclick?: () => void; onchange?: () => void; value: string; setAttribute: jest.Mock;
  }> = {};
  const toggle = jest.fn(() => true);
  const document = { body: { classList: { toggle } }, getElementById: (id: string) =>
    id === 'v' ? media : (buttons[id] ??= { setAttribute: jest.fn(), value: '' }) };
  const postMessage = jest.fn();
  const head = jest.fn(async () => ({ status: 200 }));
  new Function('window', 'document', 'fetch', html.split('<script>')[1].split('</script>')[0])(
    { ReactNativeWebView: { postMessage } }, document, head);
  await Promise.resolve();
  expect(media.play).toHaveBeenCalledTimes(1);
  expect(media.muted).toBe(false);
  buttons.m.onclick!();
  expect(media.muted).toBe(true);
  buttons.s.value = '500';
  buttons.s.onchange!();
  buttons.r.onclick!();
  expect(toggle).toHaveBeenCalledWith('rotated');
  expect(media.currentTime).toBe(144);
  expect(head).toHaveBeenCalledTimes(1);
  buttons.c.onclick!();
  expect(readFilmPageMessage(postMessage.mock.calls.at(-1)![0])).toEqual({ state: 'closed', t: 144 });
});

test('refused autoplay keeps the saved time until metadata loads, then a seek to zero wins', async () => {
  const html = filmPage({ origin: ORIGIN, src: ORIGIN + '/film', start: 144, length: '4:48' });
  const events: Record<string, () => void> = {};
  const media = {
    currentTime: 0, duration: 288, paused: true,
    play: jest.fn().mockRejectedValue(new Error('Gesture required')),
    addEventListener: (name: string, callback: () => void) => { events[name] = callback; },
  };
  const buttons: Record<string, { onclick?: () => void; onchange?: () => void; value: string; setAttribute: jest.Mock }> = {};
  const document = { getElementById: (id: string) =>
    id === 'v' ? media : (buttons[id] ??= { setAttribute: jest.fn(), value: '' }) };
  const postMessage = jest.fn();
  new Function('window', 'document', 'fetch', html.split('<script>')[1].split('</script>')[0])(
    { ReactNativeWebView: { postMessage } }, document, async () => ({ status: 200 }));
  await Promise.resolve();
  await Promise.resolve();
  const last = () => readFilmPageMessage(postMessage.mock.calls.at(-1)![0]);
  expect(last()).toEqual({ state: 'paused', t: 144 });
  buttons.c.onclick!();
  expect(last()).toEqual({ state: 'closed', t: 144 });
  events.loadedmetadata();
  expect(media.currentTime).toBe(144);
  buttons.s.value = '0';
  buttons.s.onchange!();
  buttons.c.onclick!();
  expect(last()).toEqual({ state: 'closed', t: 0 });
});
