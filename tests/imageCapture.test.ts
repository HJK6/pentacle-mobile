import { Alert, Image } from 'react-native';
import * as ImageManipulator from 'expo-image-manipulator';
import * as ImagePicker from 'expo-image-picker';
import {
  ImageFileRefusedError,
  MediaTooLargeError,
  captureImageFromCamera,
  compressForUpload,
  pickImageFromFiles,
  pickImagesFromLibrary,
  type ProcessedAsset,
} from '../src/services/imageCapture';

jest.mock('expo-image-picker', () => ({
  requestMediaLibraryPermissionsAsync: jest.fn(),
  launchImageLibraryAsync: jest.fn(),
  requestCameraPermissionsAsync: jest.fn(),
  launchCameraAsync: jest.fn(),
}));

jest.mock('expo-image-manipulator', () => ({
  SaveFormat: { JPEG: 'jpeg' },
  manipulateAsync: jest.fn(),
}));

const picker = ImagePicker as jest.Mocked<typeof ImagePicker>;
const manipulator = ImageManipulator as jest.Mocked<typeof ImageManipulator>;
const alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => {});

function asset(overrides: Partial<ProcessedAsset> = {}): ProcessedAsset {
  return {
    uri: 'file:///photo.heic',
    fileName: 'photo.heic',
    mimeType: 'image/heic',
    width: 3000,
    height: 2000,
    bytes: 0,
    ...overrides,
  };
}

beforeEach(() => {
  jest.clearAllMocks();
});

test('compresses landscape, portrait, and dimensionless images as JPEG with measured bytes', async () => {
  manipulator.manipulateAsync
    .mockResolvedValueOnce({ uri: 'file:///landscape.jpg', width: 2000, height: 1333, base64: 'TWFu' })
    .mockResolvedValueOnce({ uri: 'file:///portrait.jpg', width: 1000, height: 2000, base64: 'TWE=' })
    .mockResolvedValueOnce({ uri: 'file:///unknown.jpg' } as never)
    .mockResolvedValueOnce({ uri: 'file:///wide.jpg', width: 2000 } as never)
    .mockResolvedValueOnce({ uri: 'file:///tall.jpg', height: 2000 } as never);

  await expect(compressForUpload(asset())).resolves.toEqual({
    uri: 'file:///landscape.jpg',
    fileName: 'photo.heic',
    mimeType: 'image/jpeg',
    width: 2000,
    height: 1333,
    bytes: 3,
  });
  await expect(compressForUpload(asset({ width: 1000, height: 3000 }))).resolves.toEqual(expect.objectContaining({
    uri: 'file:///portrait.jpg',
    bytes: 2,
  }));
  await expect(compressForUpload(asset({ width: null, height: null }))).resolves.toEqual(expect.objectContaining({
    uri: 'file:///unknown.jpg',
    width: null,
    height: null,
    bytes: 0,
  }));
  await compressForUpload(asset({ width: 3000, height: null }));
  await compressForUpload(asset({ width: null, height: 3000 }));

  expect(manipulator.manipulateAsync).toHaveBeenNthCalledWith(1, 'file:///photo.heic', [{ resize: { width: 2000 } }], {
    compress: 0.7,
    format: 'jpeg',
    base64: true,
  });
  expect(manipulator.manipulateAsync).toHaveBeenNthCalledWith(2, 'file:///photo.heic', [{ resize: { height: 2000 } }], expect.any(Object));
  expect(manipulator.manipulateAsync).toHaveBeenNthCalledWith(3, 'file:///photo.heic', [], expect.any(Object));
  expect(manipulator.manipulateAsync).toHaveBeenNthCalledWith(4, 'file:///photo.heic', [{ resize: { width: 2000 } }], expect.any(Object));
  expect(manipulator.manipulateAsync).toHaveBeenNthCalledWith(5, 'file:///photo.heic', [{ resize: { height: 2000 } }], expect.any(Object));
});

test('retries oversized media once and rejects a still-oversized upload with measured evidence', async () => {
  const oversized = 'A'.repeat(5_592_408);
  manipulator.manipulateAsync
    .mockResolvedValueOnce({ uri: 'file:///large.jpg', width: 2000, height: 1500, base64: oversized })
    .mockResolvedValueOnce({ uri: 'file:///retry.jpg', width: 1280, height: 960, base64: 'TQ==' });

  await expect(compressForUpload(asset())).resolves.toEqual(expect.objectContaining({
    uri: 'file:///retry.jpg',
    width: 1280,
    height: 960,
    bytes: 1,
  }));
  expect(manipulator.manipulateAsync).toHaveBeenNthCalledWith(2, 'file:///photo.heic', [{ resize: { width: 1280 } }], {
    compress: 0.5,
    format: 'jpeg',
    base64: true,
  });

  manipulator.manipulateAsync
    .mockResolvedValueOnce({ uri: 'file:///large.jpg', width: 2000, height: 1500, base64: oversized })
    .mockResolvedValueOnce({ uri: 'file:///still-large.jpg', width: 1280, height: 960, base64: oversized });
  const rejected = compressForUpload(asset());
  await expect(rejected).rejects.toBeInstanceOf(MediaTooLargeError);
  await expect(rejected).rejects.toMatchObject({ name: 'MediaTooLargeError', bytes: 4_194_306 });
});

test('library picker enforces the remaining-slot cap and normalizes selected media', async () => {
  await expect(pickImagesFromLibrary(0)).resolves.toEqual([]);
  expect(picker.requestMediaLibraryPermissionsAsync).not.toHaveBeenCalled();

  picker.requestMediaLibraryPermissionsAsync.mockResolvedValueOnce({ granted: false } as never);
  await expect(pickImagesFromLibrary(2)).resolves.toEqual([]);
  expect(alertSpy).toHaveBeenCalledWith('Photo access needed', 'Allow photo library access to attach photos.');

  picker.requestMediaLibraryPermissionsAsync.mockResolvedValue({ granted: true } as never);
  picker.launchImageLibraryAsync
    .mockResolvedValueOnce({ canceled: true, assets: null } as never)
    .mockResolvedValueOnce({ canceled: false, assets: [] } as never)
    .mockResolvedValueOnce({
      canceled: false,
      assets: [
        { uri: 'file:///one.png', fileName: 'one.png', width: 10, height: 20 },
        { uri: 'file:///two', fileName: null, width: null, height: null },
        { uri: 'file:///three.jpg', fileName: 'three.jpg', width: 30, height: 40 },
      ],
    } as never);
  await expect(pickImagesFromLibrary(2)).resolves.toEqual([]);
  await expect(pickImagesFromLibrary(2)).resolves.toEqual([]);
  await expect(pickImagesFromLibrary(2)).resolves.toEqual([
    { uri: 'file:///one.png', fileName: 'one.jpg', mimeType: 'image/jpeg', width: 10, height: 20, bytes: 0 },
    { uri: 'file:///two', fileName: 'chat-image.jpg', mimeType: 'image/jpeg', width: null, height: null, bytes: 0 },
  ]);
  expect(picker.launchImageLibraryAsync).toHaveBeenLastCalledWith({
    mediaTypes: ['images'],
    allowsMultipleSelection: true,
    selectionLimit: 2,
    quality: 0.9,
  });
});

test('camera permission and cancellation never fabricate an attachment', async () => {
  picker.requestCameraPermissionsAsync
    .mockResolvedValueOnce({ granted: false } as never)
    .mockResolvedValue({ granted: true } as never);
  await expect(captureImageFromCamera()).resolves.toBeNull();
  expect(alertSpy).toHaveBeenCalledWith('Camera access needed', 'Allow camera access to take a photo.');

  picker.launchCameraAsync
    .mockResolvedValueOnce({ canceled: true, assets: null } as never)
    .mockResolvedValueOnce({ canceled: false, assets: [] } as never)
    .mockResolvedValueOnce({
      canceled: false,
      assets: [{ uri: 'file:///camera.jpeg', fileName: 'camera.jpeg', width: 640, height: 480 }],
    } as never);
  await expect(captureImageFromCamera()).resolves.toBeNull();
  await expect(captureImageFromCamera()).resolves.toBeNull();
  await expect(captureImageFromCamera()).resolves.toEqual({
    uri: 'file:///camera.jpeg',
    fileName: 'camera.jpg',
    mimeType: 'image/jpeg',
    width: 640,
    height: 480,
    bytes: 0,
  });
  expect(picker.launchCameraAsync).toHaveBeenLastCalledWith({ mediaTypes: ['images'], quality: 0.9 });
});

// Files app source. The document picker returns its own copy of the chosen file;
// the bytes decide what is accepted, never the provider's reported type.
const APP = 'file:///var/mobile/Containers/Data/Application/APP-0001/';
const PICKED = 'file:///private/var/mobile/Containers/Data/Application/APP-0001/tmp/org.example.pentacle-Inbox/';
const ICLOUD = 'file:///private/var/mobile/Library/Mobile%20Documents/com~apple~CloudDocs/';
const MiB = 1024 * 1024;
const mockDisk = new Map<string, Buffer>();
const mockDirs = new Set<string>();
const mockPickFileAsync = jest.fn();
const mockSizes = new Map<string, { width: number; height: number }>();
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
  deleteAsync: jest.fn(async (uri: string) => { mockDisk.delete(uri); mockDirs.delete(uri); }),
}));
const legacy = jest.requireMock('expo-file-system/legacy') as { readAsStringAsync: jest.Mock; deleteAsync: jest.Mock };
const getSize = jest.spyOn(Image, 'getSize').mockImplementation(((uri: string) => {
  const size = mockSizes.get(uri);
  return size ? Promise.resolve(size) : Promise.reject(new Error(`Failed to getSize of ${uri}`));
}) as never);

const FIXTURES = {
  jpeg: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]),
  png: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d]),
  heic: Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypheic\0\0\0\0mif1heic')]),
  webp: Buffer.from('RIFF\x24\x00\x00\x00WEBPVP8 synthetic', 'latin1'),
  pdf: Buffer.from('%PDF-1.7\nsynthetic receipt\n'),
  gif: Buffer.from('GIF89a\x01\x00\x01\x00synthetic', 'latin1'),
  heif: Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x18]), Buffer.from('ftypmif1\0\0\0\0mif1heic')]),
  tiff: Buffer.from('II*\x00\x08\x00\x00\x00synthetic', 'latin1'),
  bmp: Buffer.from('BM\x36\x00\x00\x00synthetic', 'latin1'),
  avif: Buffer.concat([Buffer.from([0x00, 0x00, 0x00, 0x1c]), Buffer.from('ftypavif\0\0\0\0avifmif1miaf')]),
};

function placeFile(uri: string, bytes: Buffer, size?: { width: number; height: number }) {
  mockDisk.set(uri, bytes);
  if (size) mockSizes.set(uri, size);
  mockPickFileAsync.mockResolvedValueOnce({ uri });
  return uri;
}

describe('pickImageFromFiles', () => {
  beforeEach(() => {
    mockDisk.clear();
    mockDirs.clear();
    mockSizes.clear();
    mockPickFileAsync.mockReset();
  });

  test.each([
    ['JPEG', 'receipt.jpg', FIXTURES.jpeg],
    ['PNG', 'diagram.png', FIXTURES.png],
    ['HEIC', 'portrait.heic', FIXTURES.heic],
    ['WebP', 'sticker.webp', FIXTURES.webp],
    ['GIF', 'loop.gif', FIXTURES.gif],
    ['HEIF', 'burst.heif', FIXTURES.heif],
  ])('a picked %s returns one raw asset with measured width and height', async (_kind, name, bytes) => {
    const uri = placeFile(PICKED + name, bytes, { width: 4000, height: 3000 });
    const picked = await pickImageFromFiles();
    expect(mockPickFileAsync).toHaveBeenCalledTimes(1);
    // No type filter: every file is selectable and the app decides.
    expect(mockPickFileAsync.mock.calls[0]).toEqual([]);
    expect(picked?.asset).toEqual({
      uri,
      fileName: name.replace(/\.[^.]+$/, '.jpg'),
      mimeType: 'image/jpeg',
      width: 4000,
      height: 3000,
      bytes: 0,
    });
    // The helper only measures; the composer's pick path compresses once.
    expect(manipulator.manipulateAsync).not.toHaveBeenCalled();
  });

  test('a file with no type or extension but image bytes is accepted', async () => {
    const uri = placeFile(PICKED + 'scan', FIXTURES.png, { width: 640, height: 480 });
    await expect(pickImageFromFiles()).resolves.toMatchObject({ asset: { uri, fileName: 'scan.jpg', width: 640, height: 480 } });
  });

  test('compressing a picked image once gives a JPEG within the long-edge and 4 MiB limits', async () => {
    placeFile(PICKED + 'wide.png', FIXTURES.png, { width: 4000, height: 3000 });
    const picked = await pickImageFromFiles();
    manipulator.manipulateAsync.mockResolvedValueOnce({ uri: 'file:///cache/ImageManipulator/out.jpg', width: 2000, height: 1500, base64: 'TWFu' });
    const compressed = await compressForUpload(picked!.asset);
    expect(manipulator.manipulateAsync).toHaveBeenCalledTimes(1);
    expect(manipulator.manipulateAsync).toHaveBeenCalledWith(PICKED + 'wide.png', [{ resize: { width: 2000 } }], expect.objectContaining({ format: 'jpeg' }));
    expect(compressed).toMatchObject({ mimeType: 'image/jpeg', fileName: 'wide.jpg', width: 2000, height: 1500 });
    expect(compressed.bytes).toBeLessThanOrEqual(4 * MiB);
  });

  test.each([
    ['a PDF', 'invoice.pdf', FIXTURES.pdf, { width: 612, height: 792 }],
    ['bytes that are no image', 'notes.jpg', Buffer.from('plain synthetic text'), { width: 10, height: 10 }],
    ['an image header the decoder cannot read', 'broken.jpg', FIXTURES.jpeg, undefined],
    ['an image the decoder measures as empty', 'empty.png', FIXTURES.png, { width: 0, height: 0 }],
    ['an empty file', 'zero.png', Buffer.alloc(0), undefined],
    ['a TIFF the decoder could open', 'scan.tiff', FIXTURES.tiff, { width: 10, height: 10 }],
    ['a BMP the decoder could open', 'paint.bmp', FIXTURES.bmp, { width: 10, height: 10 }],
    ['an AVIF the decoder could open', 'photo.avif', FIXTURES.avif, { width: 10, height: 10 }],
  ])('%s is refused with the fixed message', async (_kind, name, bytes, size) => {
    const uri = placeFile(PICKED + name, bytes, size);
    const result = pickImageFromFiles();
    await expect(result).rejects.toBeInstanceOf(ImageFileRefusedError);
    await expect(result).rejects.toThrow('Only images can be attached.');
    expect(mockDisk.has(uri)).toBe(false);
  });

  test('a source of exactly 25 MiB passes the size check and one byte more is refused before decoding', async () => {
    const limit = Buffer.alloc(25 * MiB);
    FIXTURES.jpeg.copy(limit);
    placeFile(PICKED + 'limit.jpg', limit, { width: 8000, height: 6000 });
    await expect(pickImageFromFiles()).resolves.toMatchObject({ asset: { width: 8000, height: 6000 } });

    legacy.readAsStringAsync.mockClear();
    getSize.mockClear();
    const over = Buffer.alloc(25 * MiB + 1);
    FIXTURES.jpeg.copy(over);
    const uri = placeFile(PICKED + 'over.jpg', over, { width: 8000, height: 6000 });
    await expect(pickImageFromFiles()).rejects.toThrow('Each image must be 25 MiB or smaller.');
    expect(legacy.readAsStringAsync).not.toHaveBeenCalled();
    expect(getSize).not.toHaveBeenCalled();
    expect(mockDisk.has(uri)).toBe(false);
  });

  test('a cancelled pick returns nothing', async () => {
    mockPickFileAsync.mockRejectedValueOnce(Object.assign(new Error('File picking was cancelled by the user'), { code: 'ERR_FILE_PICKING_CANCELLED' }));
    await expect(pickImageFromFiles()).resolves.toBeNull();
    expect(getSize).not.toHaveBeenCalled();
  });

  test('a picked copy inside the app cache or temporary folder is deleted on success, refusal and error', async () => {
    const success = placeFile(PICKED + 'ok.jpg', FIXTURES.jpeg, { width: 10, height: 10 });
    const picked = await pickImageFromFiles();
    expect(mockDisk.has(success)).toBe(true);
    await picked!.release();
    expect(mockDisk.has(success)).toBe(false);

    const cached = placeFile(`${APP}Library/Caches/DocumentPicker/ok.png`, FIXTURES.png, { width: 10, height: 10 });
    await (await pickImageFromFiles())!.release();
    expect(mockDisk.has(cached)).toBe(false);

    const refused = placeFile(PICKED + 'refused.pdf', FIXTURES.pdf);
    await expect(pickImageFromFiles()).rejects.toThrow('Only images can be attached.');
    expect(mockDisk.has(refused)).toBe(false);

    const failed = placeFile(PICKED + 'failed.jpg', FIXTURES.jpeg);
    legacy.readAsStringAsync.mockRejectedValueOnce(new Error('EIO'));
    await expect(pickImageFromFiles()).rejects.toThrow('EIO');
    expect(mockDisk.has(failed)).toBe(false);
  });

  test('a folder is never deleted, even inside the app cache', async () => {
    const folder = `${APP}Library/Caches/DocumentPicker/`;
    mockDirs.add(folder);
    mockPickFileAsync.mockResolvedValueOnce({ uri: folder });
    await expect(pickImageFromFiles()).rejects.toThrow('Picked file is not readable');
    expect(mockDirs.has(folder)).toBe(true);
    expect(legacy.deleteAsync).not.toHaveBeenCalled();
  });

  test.each([
    ['iCloud Drive', `${ICLOUD}receipt.jpg`],
    ['another app', 'file:///private/var/mobile/Containers/Data/Application/APP-0002/tmp/receipt.jpg'],
    ['this app’s documents', `${APP}Documents/receipt.jpg`],
    ['a path that climbs out of tmp', `${APP}tmp/../Documents/receipt.jpg`],
    ['an encoded climb out of tmp', `${APP}tmp/%2E%2E/Documents/receipt.jpg`],
  ])('a picked path in %s is never deleted', async (_where, uri) => {
    placeFile(uri, FIXTURES.jpeg, { width: 10, height: 10 });
    await (await pickImageFromFiles())!.release();
    expect(mockDisk.get(uri)).toEqual(FIXTURES.jpeg);

    placeFile(uri, FIXTURES.pdf);
    await expect(pickImageFromFiles()).rejects.toThrow('Only images can be attached.');
    expect(mockDisk.get(uri)).toEqual(FIXTURES.pdf);
    expect(legacy.deleteAsync).not.toHaveBeenCalled();
  });

  test('a binary without the Files picker reports unavailable', async () => {
    jest.resetModules();
    jest.doMock('expo-file-system', () => ({ File: {} }));
    const fresh = require('../src/services/imageCapture') as typeof import('../src/services/imageCapture');
    await expect(fresh.pickImageFromFiles()).rejects.toBeInstanceOf(fresh.FilesUnavailableError);

    jest.resetModules();
    jest.doMock('expo-file-system', () => { throw new Error("Cannot find native module 'FileSystem'"); });
    const missing = require('../src/services/imageCapture') as typeof import('../src/services/imageCapture');
    await expect(missing.pickImageFromFiles()).rejects.toBeInstanceOf(missing.FilesUnavailableError);
    jest.dontMock('expo-file-system');
  });
});
