// Documents from the Files app (wave 2 of spec_pentacle_mobile__chat_file_attachments_2026_12).
// The picker, the file system and the decoder are synthetic; all files are made up.
import { Image } from 'react-native';
import { ImageFileRefusedError, pickImageFromFiles } from '../src/services/imageCapture';
import { releaseStagedDocument, STAGED_DOCUMENTS_FOLDER } from '../src/services/stagedDocuments';

jest.mock('expo-image-picker', () => ({}));
jest.mock('expo-image-manipulator', () => ({ SaveFormat: { JPEG: 'jpeg' }, manipulateAsync: jest.fn() }));

const APP = 'file:///var/mobile/Containers/Data/Application/APP-0001/';
const CACHE = `${APP}Library/Caches/`;
const PICKED = 'file:///private/var/mobile/Containers/Data/Application/APP-0001/tmp/org.example.pentacle-Inbox/';
const MiB = 1024 * 1024;
const mockDisk = new Map<string, Buffer>();
const mockDirs = new Set<string>();
const mockPickFileAsync = jest.fn();
jest.mock('expo-file-system', () => ({ File: { pickFileAsync: (...args: unknown[]) => mockPickFileAsync(...args) } }));
jest.mock('expo-file-system/legacy', () => ({
  cacheDirectory: 'file:///var/mobile/Containers/Data/Application/APP-0001/Library/Caches/',
  EncodingType: { Base64: 'base64' },
  getInfoAsync: jest.fn(async (uri: string) => mockDirs.has(uri)
    ? { exists: true, isDirectory: true, uri, size: 0 }
    : mockDisk.has(uri)
      ? { exists: true, isDirectory: false, uri, size: mockDisk.get(uri)!.length }
      : { exists: false, isDirectory: false, uri }),
  readAsStringAsync: jest.fn(async (uri: string, options?: { position?: number; length?: number }) => {
    const bytes = mockDisk.get(uri);
    if (!bytes) throw new Error('ENOENT');
    const start = options?.position ?? 0;
    return bytes.subarray(start, options?.length === undefined ? undefined : start + options.length).toString('base64');
  }),
  makeDirectoryAsync: jest.fn(async (uri: string) => { mockDirs.add(uri); }),
  copyAsync: jest.fn(async ({ from, to }: { from: string; to: string }) => {
    const bytes = mockDisk.get(from);
    if (!bytes) throw new Error('ENOENT');
    mockDisk.set(to, Buffer.from(bytes));
  }),
  deleteAsync: jest.fn(async (uri: string) => {
    for (const key of [...mockDisk.keys()]) if (key === uri || (uri.endsWith('/') && key.startsWith(uri))) mockDisk.delete(key);
    mockDirs.delete(uri);
  }),
}));
const legacy = jest.requireMock('expo-file-system/legacy') as { deleteAsync: jest.Mock; copyAsync: jest.Mock; getInfoAsync: jest.Mock };
const getSize = jest.spyOn(Image, 'getSize').mockImplementation((() => Promise.resolve({ width: 10, height: 10 })) as never);

const PDF = Buffer.from('%PDF-1.7\nmade-up plan\n');
const CSV = Buffer.from('part,count\nbolt,4\n');
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);

function place(name: string, bytes: Buffer) {
  const uri = PICKED + encodeURIComponent(name);
  mockDisk.set(uri, bytes);
  mockPickFileAsync.mockResolvedValueOnce({ uri });
  return uri;
}

beforeEach(() => {
  mockDisk.clear();
  mockDirs.clear();
  mockPickFileAsync.mockReset();
  jest.clearAllMocks();
});

test.each([
  ['Fixture plan.pdf', PDF, 'application/pdf'],
  ['parts list.csv', CSV, 'text/csv'],
  ['notes.MD', Buffer.from('# notes\n'), 'text/markdown'],
  ['bracket.stp', Buffer.from('ISO-10303-21;'), 'model/step'],
])('a picked %s stages at its original bytes with the type chosen by extension', async (name, bytes, mime) => {
  const picked = place(name, bytes);
  const result = await pickImageFromFiles('offered');
  expect(result?.asset).toMatchObject({ fileName: name, mimeType: mime, bytes: bytes.length, width: null, height: null, document: true });
  // Its own copy in the app cache, byte for byte; never decoded as an image.
  expect(result!.asset.uri.startsWith(`${CACHE}${STAGED_DOCUMENTS_FOLDER}`)).toBe(true);
  expect(mockDisk.get(result!.asset.uri)).toEqual(bytes);
  expect(getSize).not.toHaveBeenCalled();
  // The picker's copy is released like an image's.
  await result!.release();
  expect(mockDisk.has(picked)).toBe(false);
  expect(mockDisk.get(result!.asset.uri)).toEqual(bytes);
});

test('a picked name never carries a folder into the name that is sent', async () => {
  place('folder/inner\\Fixture plan.pdf', PDF);
  const result = await pickImageFromFiles('offered');
  // The outbox, the upload and the send all take this name.
  expect(result!.asset.fileName).toBe('folder_inner_Fixture plan.pdf');
  expect(result!.asset.fileName).not.toMatch(/[\\/]/);
  expect(result!.asset.uri.slice(`${CACHE}${STAGED_DOCUMENTS_FOLDER}`.length)).toMatch(/^[0-9a-z]+-[0-9a-z]+\.pdf$/);
});

test('the type comes from the extension, never from bytes that look like an image', async () => {
  place('looks-like.pdf', JPEG);
  await expect(pickImageFromFiles('offered')).resolves.toMatchObject({ asset: { mimeType: 'application/pdf', document: true } });
});

test('other files are refused with the type sentence while documents are offered, and nothing is staged', async () => {
  const uri = place('tool.exe', Buffer.from('MZ synthetic'));
  await expect(pickImageFromFiles('offered')).rejects.toThrow(new ImageFileRefusedError('This file type cannot be attached.'));
  expect(mockDisk.has(uri)).toBe(false);
  expect(legacy.copyAsync).not.toHaveBeenCalled();
});

test('an empty document is refused', async () => {
  place('empty.txt', Buffer.alloc(0));
  await expect(pickImageFromFiles('offered')).rejects.toThrow('Empty files cannot be attached.');
  expect(legacy.copyAsync).not.toHaveBeenCalled();
});

test('a document over 20 MiB is refused before it is copied', async () => {
  place('large.zip', Buffer.alloc(20 * MiB + 1, 1));
  await expect(pickImageFromFiles('offered')).rejects.toThrow('Files in one message must total 20 MiB or less.');
  expect(legacy.copyAsync).not.toHaveBeenCalled();
  place('exact.zip', Buffer.alloc(20 * MiB, 1));
  await expect(pickImageFromFiles('offered')).resolves.toMatchObject({ asset: { bytes: 20 * MiB } });
});

test('in a thread chat a document is refused by name and images still work', async () => {
  place('Fixture plan.pdf', PDF);
  await expect(pickImageFromFiles('thread')).rejects.toThrow('Only images can be attached in a thread.');
  place('photo.jpg', JPEG);
  await expect(pickImageFromFiles('thread')).resolves.toMatchObject({ asset: { mimeType: 'image/jpeg' } });
  expect(legacy.copyAsync).not.toHaveBeenCalled();
});

test('without the ability a document keeps wave 1 behaviour', async () => {
  place('Fixture plan.pdf', PDF);
  await expect(pickImageFromFiles()).rejects.toThrow('Only images can be attached.');
  expect(legacy.copyAsync).not.toHaveBeenCalled();
});

test('removing a staged document deletes only its own file in the app cache, never a folder', async () => {
  const result = await (place('Fixture plan.pdf', PDF), pickImageFromFiles('offered'));
  const own = result!.asset.uri;
  // Its own file directly in the staging folder; the picked name stays on the asset.
  expect(own.slice(`${CACHE}${STAGED_DOCUMENTS_FOLDER}`.length)).toMatch(/^[0-9a-z]+-[0-9a-z]+\.pdf$/);
  expect(result!.asset.fileName).toBe('Fixture plan.pdf');
  await releaseStagedDocument(result!.asset);
  expect(mockDisk.has(own)).toBe(false);
  expect(legacy.deleteAsync).toHaveBeenCalledTimes(1);
  expect(legacy.deleteAsync).toHaveBeenLastCalledWith(own, { idempotent: true });

  const folder = `${CACHE}${STAGED_DOCUMENTS_FOLDER}`;
  mockDirs.add(folder);
  mockDirs.add(`${folder}k1-ab12.pdf`);
  for (const uri of [
    `${APP}Documents/k1-ab12.pdf`,
    `${folder}plan.pdf`,
    `${folder}a/k1-ab12.pdf`,
    `${folder}a/../k1-ab12.pdf`,
    `${CACHE}other/k1-ab12.pdf`,
    `${CACHE}k1-ab12.pdf`,
  ]) {
    mockDisk.set(uri, PDF);
    legacy.deleteAsync.mockClear();
    await releaseStagedDocument({ uri, document: true });
    expect(mockDisk.get(uri)).toEqual(PDF);
    expect(legacy.deleteAsync).not.toHaveBeenCalled();
  }
  // Neither the staging folder nor a folder that carries a staged name is deleted.
  for (const uri of [folder, `${folder}k1-ab12.pdf`]) {
    legacy.deleteAsync.mockClear();
    await releaseStagedDocument({ uri, document: true });
    expect(legacy.deleteAsync).not.toHaveBeenCalled();
    expect(mockDirs.has(uri)).toBe(true);
  }
  // A photo is never treated as a staged document.
  const photo = `${folder}k2-cd34.jpg`;
  mockDisk.set(photo, JPEG);
  legacy.deleteAsync.mockClear();
  await releaseStagedDocument({ uri: photo });
  expect(mockDisk.get(photo)).toEqual(JPEG);
  expect(legacy.deleteAsync).not.toHaveBeenCalled();
});

test('a copy that does not match the picked size is removed as a file and the pick is refused', async () => {
  const picked = place('Fixture plan.pdf', PDF);
  legacy.copyAsync.mockImplementationOnce(async ({ to }: { to: string }) => { mockDisk.set(to, PDF.subarray(0, 4)); });
  await expect(pickImageFromFiles('offered')).rejects.toThrow();
  const left = [...mockDisk.keys()].filter((uri) => uri.startsWith(`${CACHE}${STAGED_DOCUMENTS_FOLDER}`));
  expect(left).toEqual([]);
  for (const [uri] of legacy.deleteAsync.mock.calls) expect(String(uri).endsWith('/')).toBe(false);
  expect(mockDisk.has(picked)).toBe(false);
});

// Review finding 10: the message's remaining bytes are checked before any copy; a failed copy leaves nothing owned.
const stagedFiles = () => [...mockDisk.keys()].filter((k) => k.startsWith(`${CACHE}${STAGED_DOCUMENTS_FOLDER}`));
test('with files already staged, a document over the remaining bytes is refused before any copy; exactly the rest passes', async () => {
  place('Fixture plan.pdf', PDF);
  await expect(pickImageFromFiles('offered', PDF.length - 1)).rejects.toThrow('Files in one message must total 20 MiB or less.');
  expect(legacy.copyAsync).not.toHaveBeenCalled();
  expect(stagedFiles()).toEqual([]);
  place('Fixture plan.pdf', PDF);
  await expect(pickImageFromFiles('offered', PDF.length)).resolves.toMatchObject({ asset: { bytes: PDF.length } });
});

test('a full disk while keeping a document gives the storage sentence and leaves no copy', async () => {
  const picked = place('Fixture plan.pdf', PDF);
  legacy.copyAsync.mockImplementationOnce(async ({ to }: { to: string }) => {
    mockDisk.set(to, PDF.subarray(0, 4));
    throw new Error(`ENOSPC: no space left writing ${to}`);
  });
  const refused = pickImageFromFiles('offered');
  await expect(refused).rejects.toBeInstanceOf(ImageFileRefusedError);
  await expect(refused).rejects.toThrow('Could not keep this file. Free storage and retry.');
  expect(stagedFiles()).toEqual([]);
  expect(mockDisk.has(picked)).toBe(false);
});

test('a stat that throws after the copy leaves no owned file', async () => {
  place('Fixture plan.pdf', PDF);
  const info = legacy.getInfoAsync as unknown as jest.Mock;
  const real = info.getMockImplementation()!;
  info.mockImplementation(async (uri: string) => {
    if (uri.startsWith(`${CACHE}${STAGED_DOCUMENTS_FOLDER}`) && mockDisk.has(uri)) throw new Error(`stat failed for ${uri}`);
    return real(uri);
  });
  try {
    await expect(pickImageFromFiles('offered')).rejects.toThrow('Could not keep this file. Free storage and retry.');
  } finally { info.mockImplementation(real); }
  expect(stagedFiles()).toEqual([]);
});

// Review finding 13: ownership is the set of files this composer issued, not a name pattern.
test('a file with a staged name that this app never issued is never deleted', async () => {
  const folder = `${CACHE}${STAGED_DOCUMENTS_FOLDER}`;
  const sibling = `${folder}k1-ab12.pdf`;
  mockDisk.set(sibling, PDF);
  await releaseStagedDocument({ uri: sibling, document: true });
  expect(mockDisk.get(sibling)).toEqual(PDF);
  expect(legacy.deleteAsync).not.toHaveBeenCalled();
  // An issued copy beside it is released; the sibling stays.
  const result = await (place('Fixture plan.pdf', PDF), pickImageFromFiles('offered'));
  await releaseStagedDocument(result!.asset);
  expect(mockDisk.has(result!.asset.uri)).toBe(false);
  expect(mockDisk.get(sibling)).toEqual(PDF);
});

test('a reset releases the staged documents it drops and keeps a scoped thread\'s', async () => {
  const { resetStagedAttachments, setStagedAttachments } = require('../src/services/composerAttachments') as typeof import('../src/services/composerAttachments');
  const direct = await (place('Fixture plan.pdf', PDF), pickImageFromFiles('offered'));
  const thread = await (place('parts list.csv', CSV), pickImageFromFiles('offered'));
  setStagedAttachments('hostc:codex:one', [direct!.asset]);
  setStagedAttachments('thread:made-up', [thread!.asset], true);
  resetStagedAttachments(true);
  await new Promise((resolve) => setImmediate(resolve));
  expect(mockDisk.has(direct!.asset.uri)).toBe(false);
  expect(mockDisk.get(thread!.asset.uri)).toEqual(CSV);
  resetStagedAttachments();
  await new Promise((resolve) => setImmediate(resolve));
  expect(mockDisk.has(thread!.asset.uri)).toBe(false);
});

// Finding 18: the extension decides in every mode, before any byte is decoded.
// A decodable image renamed with a document suffix, and document bytes renamed
// with an image suffix; an ordinary photo stays a photo in all three modes.
describe('the extension rule takes precedence over the bytes in every mode', () => {
  const reads = () => (jest.requireMock('expo-file-system/legacy') as { readAsStringAsync: jest.Mock }).readAsStringAsync;
  const MODES = [['offered'], ['off'], ['thread']] as const;
  const mode = (name: (typeof MODES)[number][0]) => (name === 'off' ? undefined : name);

  test.each(MODES)('%s: image bytes named .pdf follow the extension, never the decoder', async (name) => {
    const picked = place('holiday photo.pdf', JPEG);
    const outcome = pickImageFromFiles(mode(name));
    if (name === 'offered') {
      await expect(outcome).resolves.toMatchObject({ asset: { mimeType: 'application/pdf', document: true, bytes: JPEG.length } });
    } else {
      await expect(outcome).rejects.toThrow(new ImageFileRefusedError(
        name === 'thread' ? 'Only images can be attached in a thread.' : 'Only images can be attached.'));
      expect(legacy.copyAsync).not.toHaveBeenCalled();
      expect(reads()).not.toHaveBeenCalled();
      expect(mockDisk.has(picked)).toBe(false);
    }
    expect(getSize).not.toHaveBeenCalled();
  });

  test.each(MODES)('%s: document bytes named .jpg are checked as an image and refused', async (name) => {
    const picked = place('Fixture plan.jpg', PDF);
    await expect(pickImageFromFiles(mode(name))).rejects.toThrow(new ImageFileRefusedError(
      name === 'offered' ? 'This file type cannot be attached.' : 'Only images can be attached.'));
    expect(legacy.copyAsync).not.toHaveBeenCalled();
    expect(getSize).not.toHaveBeenCalled();
    expect(mockDisk.has(picked)).toBe(false);
  });

  test.each(MODES)('%s: an ordinary JPEG stays a photo', async (name) => {
    const picked = place('IMG_0001.JPG', JPEG);
    const result = await pickImageFromFiles(mode(name));
    expect(result?.asset.document).toBeFalsy();
    expect(result?.asset.uri).toBe(picked);
    expect(getSize).toHaveBeenCalledTimes(1);
    expect(legacy.copyAsync).not.toHaveBeenCalled();
  });
});
