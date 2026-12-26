// Videos in chat: a film row loads only its still before the tap (not yet run).
const mockFetchBlobBase64 = jest.fn();
const mockGetInfo = jest.fn();
jest.mock('../src/services/pentacleStream', () => ({
  fetchBlobBase64: (...args: unknown[]) => mockFetchBlobBase64(...args),
}));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///cache/',
  makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
  getInfoAsync: (...args: unknown[]) => mockGetInfo(...args),
  writeAsStringAsync: jest.fn().mockResolvedValue(undefined),
  EncodingType: { Base64: 'base64' },
}));

import { clearAttachmentFetchCacheForTests, fetchRenderAttachments, renderAttachmentsWithLocalUris } from '../src/services/attachmentFetch';

const fixture = require('../pentacle-chat-core/tests/fixtures/chat_video_attachment_v1.json');
const film = fixture.valid[0].attachment;

beforeEach(() => { jest.clearAllMocks(); clearAttachmentFetchCacheForTests(); });

test('a film row loads its still like any chat picture and fetches no film data', async () => {
  mockGetInfo.mockResolvedValue({ exists: false });
  mockFetchBlobBase64.mockResolvedValue({ content_b64: 'aGVsbG8=' });
  expect(renderAttachmentsWithLocalUris([film])).toEqual([{ kind: 'video', uri: '', attachment: film }]);
  const rows = await fetchRenderAttachments([film]);
  expect(rows).toEqual([{ kind: 'video', attachment: film, uri: `file:///cache/pentacle-chat-attachments/${film.still.key}.jpg` }]);
  expect(mockFetchBlobBase64).toHaveBeenCalledWith(film.still.key);
  expect(mockFetchBlobBase64).not.toHaveBeenCalledWith(film.key);
});

test('a film whose still cannot load is still drawn as a film', async () => {
  mockGetInfo.mockResolvedValue({ exists: false });
  mockFetchBlobBase64.mockRejectedValue(new Error('missing'));
  await expect(fetchRenderAttachments([film])).resolves.toEqual([{ kind: 'video', attachment: film, uri: '' }]);
});

test('a film the checker refuses stays a file row', async () => {
  const bad = { ...film, upload_id: 'vid-short' };
  await expect(fetchRenderAttachments([bad])).resolves.toEqual([{ kind: 'file', uri: '', attachment: bad }]);
  expect(mockFetchBlobBase64).not.toHaveBeenCalled();
});
