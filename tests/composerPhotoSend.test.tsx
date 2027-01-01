// Photo/camera send — compose/preview/remove/limit/payload/bubble/viewer.
// Drives the SessionScreen render path with the picker + upload services
// mocked (no native ImagePicker / no upload service). Covers the public behavior:
// select up to 5 + camera, 5-limit, per-photo remove, type-alongside,
// HEIC→JPEG compress invoked, send payload = text + ChatAttachment[] (FIFO,
// localPath never sent), media bubble render, tap-to-view.

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import SessionScreen from '../app/pentacle/session/[streamId]';
import usePentacleToken from '../src/hooks/usePentacleToken';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../src/services/pentacleStream';
import { useUserPreference } from '../src/services/userPreferences';
import type { PentacleEvent, PentacleSessionSummary, PentacleStreamState } from 'pentacle-chat-core';
import type { ProcessedAsset } from '../src/services/imageCapture';
import type { ChatAttachment } from 'pentacle-chat-core';
import { INITIAL_PENTACLE_LIMITS } from 'pentacle-chat-core';
import { resetStagedAttachments } from '../src/services/composerAttachments';

let mockParams: Record<string, unknown> = { streamId: 'hostc%3Acodex%3Aone' };
let mockState: PentacleStreamState;
const mockKeyboardDismiss = jest.fn();
const mockInputFocus = jest.fn();
const mockInputBlur = jest.fn();
const mockActions = {
  sendMessage: jest.fn(),
  sendTurn: jest.fn(),
  appendOptimisticUserMessage: jest.fn(),
  markOptimisticFailed: jest.fn(),
  retainUploadForRetry: jest.fn(),
  replaceOptimisticAttachments: jest.fn(),
  retryOptimisticSend: jest.fn(),
  discardFailedOptimisticSend: jest.fn(),
  clearDraft: jest.fn(),
  closeSession: jest.fn(),
  renameSession: jest.fn(),
};

jest.mock('react-native', () => {
  const ReactForMock = require('react');
  const actual = jest.requireActual('react-native');
  const MockTextInput = ReactForMock.forwardRef((props: any, ref: any) => {
    ReactForMock.useImperativeHandle(ref, () => ({ focus: mockInputFocus, blur: mockInputBlur, clear: jest.fn() }));
    return ReactForMock.createElement(actual.TextInput, props);
  });
  return new Proxy(actual, {
    get(target, prop) {
      if (prop === 'Keyboard') return { dismiss: mockKeyboardDismiss, addListener: jest.fn(() => ({ remove: jest.fn() })) };
      if (prop === 'InteractionManager') {
        return { runAfterInteractions: (cb: () => void) => { cb(); return { cancel: jest.fn() }; } };
      }
      if (prop === 'TextInput') return MockTextInput;
      return target[prop as keyof typeof target];
    },
  });
});
jest.mock('expo-router', () => {
  const mock = require('./helpers/mocks/expoRouter').makeMock();
  return { ...mock, useLocalSearchParams: () => mockParams };
});
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@expo/vector-icons', () => ({ FontAwesome: 'FontAwesome' }));
let mockFocused = true;
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => mockFocused }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('../src/hooks/usePentacleToken', () => jest.fn());
const mockUploadBlobBase64 = jest.fn();
const mockFetchBlobBase64 = jest.fn();
const mockGetInfoAsync = jest.fn();
jest.mock('expo-file-system/legacy', () => ({
  readAsStringAsync: jest.fn(async (uri: string) => `b64:${uri}`),
  writeAsStringAsync: jest.fn(),
  cacheDirectory: 'file:///cache/',
  documentDirectory: 'file:///docs/',
  EncodingType: { Base64: 'base64' },
  getInfoAsync: (...args: unknown[]) => mockGetInfoAsync(...args),
  makeDirectoryAsync: jest.fn().mockResolvedValue(undefined),
  deleteAsync: jest.fn(async () => undefined),
}));
jest.mock('../src/services/pentacleStream', () => ({
  chatRegistrationError:()=> 'The thread’s agent changed.',
  listNotifications: jest.fn(async () => []),
  onComposerSaved: (_id: string, saved: () => void) => saved(),
  dropUnsavedComposer: () => false,
  uploadBlobBase64: (...args: unknown[]) => mockUploadBlobBase64(...args),
  fetchBlobBase64: (...args: unknown[]) => mockFetchBlobBase64(...args),
  sendPhotoOutbox: (_id: string, assets: unknown[]) => require('../src/services/attachmentUpload').uploadStagedAttachments(assets),
  usePentacleStreamActions: jest.fn(),
  usePentacleStreamSelectorWhen: jest.fn(),
  selectOptimisticQuestionAnswerIdentities: jest.fn(() => []),
  selectPentacleConnectionSlice: jest.fn((state) => ({ connected: state.connected, connecting: state.connecting })),
  samePentacleConnectionSlice: jest.fn((a, b) => a.connected === b.connected && a.connecting === b.connecting),
  selectStreamEventsLoadState: jest.fn(() => ({ currentGenerationComplete: true, fresh: true, requestStatus: 'ready' })),
  sameStreamEventsLoadState: jest.fn((a, b) => a.currentGenerationComplete === b.currentGenerationComplete && a.fresh === b.fresh && a.requestStatus === b.requestStatus),
  selectStreamSlice: jest.fn((state, streamId, options = {}) => {
    const core = require('pentacle-chat-core');
    return {
      connecting: state.connecting,
      hasHydrated: state.hasHydrated,
      session: state.sessions.find((item: any) => item.stream_id === streamId) || null,
      detail: streamId ? core.selectSessionDetail(state, streamId, options) : null,
      workingState: state.workingStates?.[streamId],
      turn: state.workingByStream?.[streamId] ?? core.IDLE_TURN,
    };
  }),
  requestStreamEvents: jest.fn().mockResolvedValue([]),
  getPentacleStreamState: jest.fn(() => mockState),
  registerFocusedPentacleStream: jest.fn(() => jest.fn()),
  requestFocusedPentacleLivenessProbe: jest.fn(),
  consumeStreamOpenEntrySource: jest.fn(() => 'cold-jump'),
}));
jest.mock('../src/services/userPreferences', () => ({ useUserPreference: jest.fn() }));

// Picker + compress service — mocked so a button press exercises the wiring
// without the native ImagePicker. `compressForUpload` re-encodes to image/jpeg
// (HEIC→JPEG) — we assert it is invoked before staging.
jest.mock('../src/services/imageCapture', () => ({
  pickImagesFromLibrary: jest.fn(),
  filesPickerOffered: jest.requireActual('../src/services/imageCapture').filesPickerOffered,
  pickImageFromFiles: jest.fn(),
  captureImageFromCamera: jest.fn(),
  compressForUpload: jest.fn(),
  MediaTooLargeError: class MediaTooLargeError extends Error {},
  ImageFileRefusedError: class ImageFileRefusedError extends Error {},
}));
// Upload leg — mocked so send produces blob-backed wire keys without daemon I/O.
jest.mock('../src/services/attachmentUpload', () => ({
  uploadStagedAttachments: jest.fn(),
}));

const imageCapture = require('../src/services/imageCapture');
const attachmentUpload = require('../src/services/attachmentUpload');

function session(overrides: Partial<PentacleSessionSummary> = {}): PentacleSessionSummary {
  return {
    stream_id: 'hostc:codex:one',
    host: 'hostc',
    provider: 'codex',
    session_name: 'one',
    title: 'Composer',
    last_event_at: '2026-05-13T12:00:00.000Z',
    last_text: '',
    last_kind: '',
    draft: '',
    pending: false,
    working: false,
    online: true,
    ...overrides,
  };
}

function event(overrides: Partial<PentacleEvent> = {}): PentacleEvent {
  return {
    daemon_seq: 1,
    host: 'hostc',
    provider: 'codex',
    session_id: 'hostc:codex:one',
    session_name: 'one',
    stream_id: 'hostc:codex:one',
    timestamp: '2026-05-13T12:00:00.000Z',
    kind: 'ASSIST_TEXT',
    text: 'server event',
    ...overrides,
  };
}

// A library asset as the (mocked) picker returns it, pre-compress.
function libraryAsset(i: number): ProcessedAsset {
  return {
    uri: `file:///tmp/lib-${i}.heic`,
    fileName: `lib-${i}.heic`,
    mimeType: 'image/heic',
    width: 100 + i,
    height: 200 + i,
    bytes: 0,
  };
}

function resetState() {
  mockParams = { streamId: 'hostc%3Acodex%3Aone' };
  mockState = {
    connected: true,
    connecting: false,
    hasHydrated: true,
    lastError: undefined,
    hosts: {},
    sessions: [session()],
    drafts: {},
    events: [],
    machineStats: {},
    limits: INITIAL_PENTACLE_LIMITS,
    updates: [],
    notifications: [],
    workingStates: {},
  };
}

beforeEach(() => {
  jest.useFakeTimers({ now: new Date('2026-05-13T12:00:00.000Z') });
  resetState();
  require('../src/services/attachmentFetch').clearAttachmentFetchCacheForTests();
  mockGetInfoAsync.mockResolvedValue({ exists: true, size: 100 });
  mockFetchBlobBase64.mockResolvedValue({ content_b64: 'aGVsbG8=', size_bytes: 5 });
  resetStagedAttachments();
  (usePentacleToken as jest.Mock).mockReturnValue({ isReady: true, token: 'test' });
  (usePentacleStreamActions as jest.Mock).mockReturnValue(mockActions);
  (usePentacleStreamSelectorWhen as jest.Mock).mockImplementation((_enabled, selector) => selector(mockState));
  (useUserPreference as jest.Mock).mockReturnValue([false, jest.fn()]);

  // compress: stamp image/jpeg + a byte size, keep the uri (the local thumb).
  imageCapture.compressForUpload.mockImplementation(async (a: ProcessedAsset) => ({
    uri: a.uri,
    fileName: a.fileName.replace(/\.[^.]+$/, '.jpg'),
    mimeType: 'image/jpeg',
    width: a.width,
    height: a.height,
    bytes: 1000 + (a.width ?? 0),
  }));
  // library pick: return exactly `selectionLimit` assets (so the cap math shows).
  imageCapture.pickImagesFromLibrary.mockImplementation(async (limit: number) =>
    Array.from({ length: limit }, (_, i) => libraryAsset(i)),
  );
  imageCapture.captureImageFromCamera.mockResolvedValue(libraryAsset(99));
  // upload: echo a deterministic blob sha key per staged asset, FIFO.
  attachmentUpload.uploadStagedAttachments.mockImplementation(async (assets: ProcessedAsset[]) =>
    assets.map((a, i) => ({
      key: `${i}`.repeat(64),
      mime: 'image/jpeg',
      width: a.width ?? undefined,
      height: a.height ?? undefined,
      bytes: a.bytes,
    })) as ChatAttachment[],
  );

  // sendTurn: append the optimistic USER event + flip phase, return its id
  // (mirrors the real reducer enough for the screen to render the bubble).
  mockActions.sendTurn.mockImplementation((streamId: string, text: string, attachments?: ChatAttachment[]) => {
    const optimisticId = 'optimistic_hostc_codex_one_1';
    mockState = {
      ...mockState,
      events: [
        ...mockState.events,
        event({
          daemon_seq: Number.NaN,
          kind: 'USER',
          text,
          client_origin: true,
          optimistic_id: optimisticId,
          pending: true,
          created_at: Date.now(),
          ...(attachments?.length ? { attachments } : {}),
        }),
      ],
      workingByStream: {
        ...(mockState.workingByStream ?? {}),
        [streamId]: { phase: 'pending', optimisticId, sentAt: Date.now() },
      },
    };
    return optimisticId;
  });
  mockActions.replaceOptimisticAttachments.mockImplementation((optimisticId: string, attachments: ChatAttachment[]) => {
    mockState = {
      ...mockState,
      events: mockState.events.map((item) => (
        item.optimistic_id === optimisticId ? { ...item, attachments } : item
      )),
    };
  });
  mockActions.sendMessage.mockResolvedValue(true);
  mockInputFocus.mockClear();
  mockKeyboardDismiss.mockClear();
});

test('a delivered image recovers a removed preview through the daemon attachment path', async () => {
  const key = 'd'.repeat(64);
  mockGetInfoAsync.mockResolvedValue({ exists: false });
  mockState.events = [event({ kind: 'USER', text: 'Sent image',
    attachments: [{ key, mime: 'image/jpeg', width: 120, height: 240,
      uri: 'file:///documents/outbox/finished/image-0.asset' } as any] })];
  render(<SessionScreen />);
  await act(async () => {});
  expect(mockFetchBlobBase64).toHaveBeenCalledWith(key);
  expect(screen.getByTestId('message-image-0-img').props.source.uri)
    .toBe(`file:///cache/pentacle-chat-attachments/${key}.jpg`);
});

test('an older photo stays on the screen when its chat is read again', async () => {
  const sent = (key: string) => [event({ kind: 'USER', text: 'Sent image',
    attachments: [{ key, mime: 'image/jpeg', width: 120, height: 240 }] })];
  const cached = (key: string) => `file:///cache/pentacle-chat-attachments/${key}.jpg`;
  const [key, other] = ['a'.repeat(64), 'b'.repeat(64)];
  mockState.events = sent(key);
  const view = render(<SessionScreen />);
  await act(async () => {});
  expect(screen.getByTestId('message-image-0-img').props.source.uri).toBe(cached(key));
  mockState = { ...mockState, events: sent(key) };
  view.rerender(<SessionScreen />);
  expect(screen.getByTestId('message-image-0-img').props.source.uri).toBe(cached(key));
  await act(async () => {});
  expect(screen.getByTestId('message-image-0-img').props.source.uri).toBe(cached(key));
  // Another photo in the same place never stands under the earlier picture.
  mockState = { ...mockState, events: sent(other) };
  view.rerender(<SessionScreen />);
  expect(screen.queryByTestId('message-image-0-img')).toBeNull();
  await act(async () => {});
  expect(screen.getByTestId('message-image-0-img').props.source.uri).toBe(cached(other));
});

test('a preview lost after the existence check recovers once after native image failure', async () => {
  const key = 'e'.repeat(64);
  const uri = 'file:///preview.jpg';
  mockState.events = [event({ kind: 'USER', text: 'Sent image',
    attachments: [{ key, mime: 'image/jpeg', uri } as any] })];
  render(<SessionScreen />);
  await act(async () => {});
  expect(screen.getByTestId('message-image-0-img').props.source.uri).toBe(uri);
  expect(mockFetchBlobBase64).not.toHaveBeenCalled();
  mockGetInfoAsync.mockResolvedValue({ exists: false });
  await act(async () => { fireEvent(screen.getByTestId('message-image-0-img'), 'error'); });
  expect(mockFetchBlobBase64).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('message-image-0-img').props.source.uri)
    .toBe(`file:///cache/pentacle-chat-attachments/${key}.jpg`);
  await act(async () => { fireEvent(screen.getByTestId('message-image-0-img'), 'error'); });
  expect(mockFetchBlobBase64).toHaveBeenCalledTimes(1);
});

afterEach(() => {
  jest.useRealTimers();
});

// Expand the more-menu and tap the photo action; await the async pick+compress.
async function stagePhotosViaLibrary() {
  act(() => {
    fireEvent.press(screen.getByTestId('composer-plus-button'));
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-photo-button'));
  });
}

test('selects up to 5 library photos, previews them, and removes one', async () => {
  render(<SessionScreen />);
  await stagePhotosViaLibrary();

  // Picker launched with the full remaining budget (5).
  expect(imageCapture.pickImagesFromLibrary).toHaveBeenCalledWith(5);
  // Each picked asset is compressed (HEIC→JPEG) before staging.
  expect(imageCapture.compressForUpload).toHaveBeenCalledTimes(5);
  // Five removable thumbs render.
  for (let i = 0; i < 5; i += 1) {
    expect(screen.getByTestId(`composer-attachment-thumb-${i}`)).toBeTruthy();
  }

  // Remove one → four remain.
  act(() => {
    fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
  });
  expect(screen.queryByTestId('composer-attachment-thumb-4')).toBeNull();
  expect(screen.getByTestId('composer-attachment-thumb-3')).toBeTruthy();
});

test('enforces the 5-photo cap (no overshoot, picker not relaunched at the cap)', async () => {
  render(<SessionScreen />);
  await stagePhotosViaLibrary(); // stages 5
  expect(screen.getByTestId('composer-attachment-thumb-4')).toBeTruthy();

  imageCapture.pickImagesFromLibrary.mockClear();
  // Press photo again at the cap → no pick, surfaces a limit message.
  await stagePhotosViaLibrary();
  expect(imageCapture.pickImagesFromLibrary).not.toHaveBeenCalled();
  // Still exactly 5 — never a 6th.
  expect(screen.queryByTestId('composer-attachment-thumb-5')).toBeNull();
});

test('camera adds one photo, respecting the running cap', async () => {
  render(<SessionScreen />);
  act(() => {
    fireEvent.press(screen.getByTestId('composer-plus-button'));
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-camera-button'));
  });
  expect(imageCapture.captureImageFromCamera).toHaveBeenCalled();
  expect(imageCapture.compressForUpload).toHaveBeenCalledTimes(1);
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
  expect(screen.queryByTestId('composer-attachment-thumb-1')).toBeNull();
});

test('text is typeable alongside staged photos', async () => {
  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'caption text');
  expect(screen.getByTestId('composer-input').props.value).toBe('caption text');
  // Photos still staged alongside the text.
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
});

test('send delivers text + ChatAttachment[] together (FIFO, no localPath) and clears the draft', async () => {
  // Stage exactly 2 by limiting the library pick to 2.
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0), libraryAsset(1)]);
  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'look at these');

  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
  });

  // Upload ran over the 2 staged assets (FIFO).
  expect(attachmentUpload.uploadStagedAttachments).toHaveBeenCalledTimes(1);
  const uploadedAssets = attachmentUpload.uploadStagedAttachments.mock.calls[0][0];
  expect(uploadedAssets.map((a: ProcessedAsset) => a.uri)).toEqual([
    'file:///tmp/lib-0.heic',
    'file:///tmp/lib-1.heic',
  ]);

  // The send carries text + the wire ChatAttachment[] in FIFO order.
  expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
  const sendArg = mockActions.sendMessage.mock.calls[0][0];
  expect(sendArg.streamId).toBe('hostc:codex:one');
  expect(sendArg.text).toBe('look at these');
  expect(sendArg.attachments.map((a: ChatAttachment) => a.key)).toEqual([
    '0'.repeat(64),
    '1'.repeat(64),
  ]);
  // localPath is daemon-side only — never on the wire.
  expect(JSON.stringify(sendArg.attachments)).not.toContain('localPath');
  // sendTurn also saw the attachments (optimistic path).
  expect(mockActions.sendTurn).toHaveBeenCalledWith('hostc:codex:one', 'look at these', expect.any(Array));

  // Draft cleared (text + thumb strip gone).
  expect(screen.getByTestId('composer-input').props.value).toBe('');
  expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
});

test('photo send inserts the optimistic row before upload resolves, then sends blob refs', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  let resolveUpload!: (attachments: ChatAttachment[]) => void;
  const uploadDeferred = new Promise<ChatAttachment[]>((resolve) => {
    resolveUpload = resolve;
  });
  attachmentUpload.uploadStagedAttachments.mockReturnValueOnce(uploadDeferred);

  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'slow upload');

  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
  });

  expect(mockActions.sendTurn).toHaveBeenCalledTimes(1);
  const optimisticAttachments = mockActions.sendTurn.mock.calls[0][2] as Array<ChatAttachment & { uri?: string }>;
  expect(optimisticAttachments[0].key).toContain('local:');
  expect(optimisticAttachments[0].uri).toBe('file:///tmp/lib-0.heic');
  expect(mockActions.sendMessage).not.toHaveBeenCalled();

  await act(async () => {
    resolveUpload([{ key: 'f'.repeat(64), mime: 'image/jpeg', width: 100, height: 200, bytes: 1100 }]);
    await uploadDeferred;
  });

  expect(mockActions.replaceOptimisticAttachments).toHaveBeenCalledWith(
    'optimistic_hostc_codex_one_1',
    [expect.objectContaining({ key: 'f'.repeat(64), uri: 'file:///tmp/lib-0.heic' })],
  );
  expect(mockActions.sendMessage).toHaveBeenCalledWith(expect.objectContaining({
    attachments: [expect.objectContaining({ key: 'f'.repeat(64) })],
  }));
});

test('photo upload failure marks the already-visible optimistic row failed', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  attachmentUpload.uploadStagedAttachments.mockRejectedValueOnce(new Error('upload_blob_disk_full'));

  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'will fail');

  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await Promise.resolve();
  });

  expect(mockActions.sendTurn).toHaveBeenCalledTimes(1);
  expect(mockActions.markOptimisticFailed).toHaveBeenCalledWith(
    'optimistic_hostc_codex_one_1',
    'upload_blob_disk_full',
  );
  expect(mockActions.sendMessage).not.toHaveBeenCalled();
});

// A socket drop during the upload leg is not a "keep pending" case — no `send`
// was dispatched, so nothing
// can ever reconcile the row. It must end failed (retryable), never "sending".
test('a socket drop during the upload leg fails the row visibly and dispatches no send', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  attachmentUpload.uploadStagedAttachments.mockRejectedValueOnce(new Error('Pentacle stream disconnected'));

  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'dropped mid-upload');

  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await Promise.resolve();
  });

  expect(mockActions.sendTurn).toHaveBeenCalledTimes(1);
  expect(mockActions.markOptimisticFailed).toHaveBeenCalledWith(
    'optimistic_hostc_codex_one_1',
    'Pentacle stream disconnected',
  );
  expect(mockActions.sendMessage).not.toHaveBeenCalled();
  expect(screen.getByTestId('composer-input').props.value).toBe('');
  expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
  // The staged asset is retained for Retry (re-upload without re-picking).
  expect(mockActions.retainUploadForRetry).toHaveBeenCalledWith(
    'optimistic_hostc_codex_one_1',
    expect.any(Function),
  );
});

// Through the composer + `uploadStagedAttachments`: only
// `uploadBlobBase64` is mocked. The socket drops during the blob upload ⇒ the
// row is failed (retryable), no send RPC is dispatched.
test('a blob upload rejection mid-upload fails the row through the compose path', async () => {
  const actualUpload = jest.requireActual('../src/services/attachmentUpload') as typeof import('../src/services/attachmentUpload');
  attachmentUpload.uploadStagedAttachments.mockImplementation(actualUpload.uploadStagedAttachments);
  mockUploadBlobBase64.mockRejectedValueOnce(new Error('Pentacle stream disconnected'));
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);

  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'seam drop');

  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await Promise.resolve();
    await Promise.resolve();
  });

  expect(mockUploadBlobBase64).toHaveBeenCalledTimes(1);
  expect(mockActions.sendTurn).toHaveBeenCalledTimes(1);
  expect(mockActions.markOptimisticFailed).toHaveBeenCalledWith('optimistic_hostc_codex_one_1', 'Pentacle stream disconnected');
  expect(mockActions.sendMessage).not.toHaveBeenCalled();
  expect(mockActions.retainUploadForRetry).toHaveBeenCalledWith('optimistic_hostc_codex_one_1', expect.any(Function));
});

// The send leg after a successful upload keeps the existing contract: a
// pre-dispatch rejection (socket not open) leaves the row queued for the
// once-on-reconnect resubmit (`tests/sessionScreenDisconnectSurvive.test.tsx`),
// a post-dispatch drop stays pending for the stamped echo. Only the UPLOAD leg
// is terminal, because it is the only leg nothing can replay or reconcile.
test('upload ok, then send rejected before dispatch (socket not open) keeps the row for the reconnect resubmit', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  mockActions.sendMessage.mockRejectedValueOnce(new Error('Pentacle stream is not connected'));

  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'socket closed after upload');
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await Promise.resolve();
  });

  expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
  expect(mockActions.markOptimisticFailed).not.toHaveBeenCalled();
});

test('upload ok, then a drop after the send frame left keeps the row pending (ambiguous)', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  mockActions.sendMessage.mockRejectedValueOnce(new Error('Pentacle stream disconnected'));

  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'dropped after dispatch');
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await Promise.resolve();
  });

  expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
  expect(mockActions.markOptimisticFailed).not.toHaveBeenCalled();
});

test('a photo-only message (no text) still sends', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  render(<SessionScreen />);
  await stagePhotosViaLibrary();

  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
  });

  expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
  const sendArg = mockActions.sendMessage.mock.calls[0][0];
  expect(sendArg.text).toBe('');
  expect(sendArg.attachments).toHaveLength(1);
});

// Note: the user bubble's media render + tap-to-view are covered deterministically
// at the component level in tests/mediaBubble.test.tsx (TranscriptRow +
// ImageViewerModal) — driving them through the async upload→optimistic→transcript
// path couples the assertion to selectSessionDetail's content-version cache and
// the transcript-ready timer, which is render-timing noise, not the contract.

test('attaching a photo preserves accessible voice entry', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  render(<SessionScreen />);
  await stagePhotosViaLibrary();
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
  expect(screen.getByTestId('composer-mic-button')).toBeTruthy();
});

// Staged photos live per chat for the process lifetime (like the text draft):
// leaving a chat and coming back keeps them; another chat never sees them.
const STREAM_B = 'hostc%3Acodex%3Aone';
const STREAM_C = 'hostc%3Acodex%3Atwo';
function openStream(param: string) {
  mockParams = { streamId: param };
  mockState = { ...mockState, sessions: [session(), session({ stream_id: 'hostc:codex:two', session_name: 'two', title: 'Other' })] };
  return render(<SessionScreen />);
}

test('a staged photo survives leaving the chat and coming back', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  const b = openStream(STREAM_B);
  await stagePhotosViaLibrary();
  fireEvent.changeText(screen.getByTestId('composer-input'), 'keep both');
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
  b.unmount();

  const c = openStream(STREAM_C);
  expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
  c.unmount();

  openStream(STREAM_B);
  expect(screen.getByTestId('composer-input').props.value).toBe('keep both');
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
  expect(screen.queryByTestId('composer-attachment-thumb-1')).toBeNull();
});

test('a successful send clears the staged photo for later visits', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  const b = openStream(STREAM_B);
  await stagePhotosViaLibrary();
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await Promise.resolve();
  });
  expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
  b.unmount();
  openStream(STREAM_B);
  expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
});

test('a send that fails before row admission keeps the staged photo in its chat', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
  mockActions.sendTurn.mockImplementationOnce(() => { throw new Error('send_failed'); });
  const b = openStream(STREAM_B);
  await stagePhotosViaLibrary();
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-send-button'));
    await Promise.resolve();
  });
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
  b.unmount();
  openStream(STREAM_B);
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
});

test('a removed photo stays removed after leaving the chat', async () => {
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0), libraryAsset(1)]);
  const b = openStream(STREAM_B);
  await stagePhotosViaLibrary();
  act(() => {
    fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
  });
  b.unmount();
  openStream(STREAM_B);
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
  expect(screen.queryByTestId('composer-attachment-thumb-1')).toBeNull();
});

test.each([false, true])('a pick returning after navigation stays with its original chat and account (account reset %s)', async reset => {
  let finishPick: (assets: ProcessedAsset[]) => void = () => {};
  imageCapture.pickImagesFromLibrary.mockImplementationOnce(() => new Promise<ProcessedAsset[]>((resolve) => { finishPick = resolve; }));
  const b = openStream(STREAM_B);
  await stagePhotosViaLibrary();
  b.unmount();

  if (reset) resetStagedAttachments();
  const c = openStream(STREAM_C);
  await act(async () => {
    finishPick([libraryAsset(0)]);
    await Promise.resolve();
  });
  expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
  c.unmount();

  openStream(STREAM_B);
  expect(!!screen.queryByTestId('composer-attachment-thumb-0')).toBe(!reset);
});

test('a camera capture that finishes after navigation stages into the chat it started in', async () => {
  let finishShot: (asset: ProcessedAsset) => void = () => {};
  imageCapture.captureImageFromCamera.mockImplementationOnce(() => new Promise<ProcessedAsset>((resolve) => { finishShot = resolve; }));
  const b = openStream(STREAM_B);
  act(() => {
    fireEvent.press(screen.getByTestId('composer-plus-button'));
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-camera-button'));
  });
  b.unmount();

  const c = openStream(STREAM_C);
  await act(async () => {
    finishShot(libraryAsset(99));
    await Promise.resolve();
  });
  expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
  c.unmount();

  openStream(STREAM_B);
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
});

test('the 5-photo cap still applies to a chat after leaving and coming back', async () => {
  const b = openStream(STREAM_B);
  await stagePhotosViaLibrary(); // stages 5
  b.unmount();
  openStream(STREAM_B);
  expect(screen.getByTestId('composer-attachment-thumb-4')).toBeTruthy();
  imageCapture.pickImagesFromLibrary.mockClear();
  await stagePhotosViaLibrary();
  expect(imageCapture.pickImagesFromLibrary).not.toHaveBeenCalled();
  expect(screen.queryByTestId('composer-attachment-thumb-5')).toBeNull();
  screen.unmount();

  // Another chat below the cap is unaffected by B's five.
  imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(7)]);
  openStream(STREAM_C);
  await stagePhotosViaLibrary();
  expect(imageCapture.pickImagesFromLibrary).toHaveBeenCalledWith(5);
  expect(screen.getByTestId('composer-attachment-thumb-0')).toBeTruthy();
  expect(screen.queryByTestId('composer-attachment-thumb-1')).toBeNull();
});

// Files app source: the staged item is the same kind of item as a library photo,
// so everything after the pick is the photo path. Compression writes a new JPEG
// and releasing the pick deletes the picker's copy, so everything after the pick
// must use the JPEG.
const { Alert } = require('react-native');
const core = require('pentacle-chat-core');
const PICKER = 'file:///tmp/org.example-Inbox/';
const COMPRESSED = 'file:///cache/ImageManipulator/';
const deletedPickerCopies = new Set<string>();

function filesAsset(i: number) {
  const uri = `${PICKER}scan-${i}.png`;
  return {
    asset: { uri, fileName: `scan-${i}.jpg`, mimeType: 'image/jpeg', width: 4000 + i, height: 3000 + i, bytes: 0 } as ProcessedAsset,
    release: jest.fn(async () => { deletedPickerCopies.add(uri); }),
  };
}
const jpegFor = (i: number) => `${COMPRESSED}scan-${i}.jpg`;

async function stageViaFiles() {
  act(() => {
    fireEvent.press(screen.getByTestId('composer-plus-button'));
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-file-button'));
  });
}

describe('Files app attachments', () => {
  let alertSpy: jest.SpyInstance;
  beforeEach(() => {
    deletedPickerCopies.clear();
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    imageCapture.compressForUpload.mockImplementation(async (a: ProcessedAsset) => {
      if (deletedPickerCopies.has(a.uri)) throw new Error('source deleted before compression');
      const files = a.uri.startsWith(PICKER);
      return {
        uri: files ? a.uri.replace(PICKER, COMPRESSED).replace(/\.[^.]+$/, '.jpg') : a.uri,
        fileName: a.fileName.replace(/\.[^.]+$/, '.jpg'),
        mimeType: 'image/jpeg',
        width: files ? 2000 : a.width,
        height: files ? 1500 : a.height,
        bytes: 1000 + (a.width ?? 0),
      };
    });
  });
  afterEach(() => alertSpy.mockRestore());

  const expectNoPickerUri = (assets: ProcessedAsset[]) =>
    expect(assets.filter((a) => a.uri.startsWith(PICKER) || deletedPickerCopies.has(a.uri))).toEqual([]);

  test('a Files pick stages the compressed JPEG, compresses once, releases the copy once, and X removes it', async () => {
    const file = filesAsset(0);
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(file);
    render(<SessionScreen />);
    await stageViaFiles();

    expect(imageCapture.pickImageFromFiles).toHaveBeenCalledTimes(1);
    expect(imageCapture.compressForUpload).toHaveBeenCalledTimes(1);
    expect(imageCapture.compressForUpload).toHaveBeenCalledWith(file.asset);
    expect(file.release).toHaveBeenCalledTimes(1);
    expect(deletedPickerCopies.has(file.asset.uri)).toBe(true);
    expect(screen.queryByTestId('composer-file-button')).toBeNull();
    expect(screen.getByTestId('composer-attachment-thumb-0').props.source).toEqual({ uri: jpegFor(0) });
    expect(screen.queryByTestId('composer-attachment-thumb-1')).toBeNull();

    act(() => {
      fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
    });
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
  });

  test('a fifth item from Files is accepted and a sixth refused with the photo limit message', async () => {
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([0, 1, 2, 3].map(libraryAsset));
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(filesAsset(4));
    render(<SessionScreen />);
    await stagePhotosViaLibrary();
    await stageViaFiles();
    expect(screen.getByTestId('composer-attachment-thumb-4').props.source).toEqual({ uri: jpegFor(4) });

    imageCapture.pickImageFromFiles.mockClear();
    await stageViaFiles();
    expect(imageCapture.pickImageFromFiles).not.toHaveBeenCalled();
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'You can attach up to 5 photos.');
    expect(screen.queryByTestId('composer-attachment-thumb-5')).toBeNull();
  });

  test.each([
    ['a refused file', () => Promise.reject(new imageCapture.ImageFileRefusedError('Only images can be attached.')), 'Only images can be attached.'],
    ['an oversized file', () => Promise.reject(new imageCapture.ImageFileRefusedError('Each image must be 25 MiB or smaller.')), 'Each image must be 25 MiB or smaller.'],
    ['a binary without the picker', () => Promise.reject(new Error('files_unavailable')), 'Could not open Files.'],
  ])('%s shows its message and stages nothing', async (_kind, outcome, message) => {
    imageCapture.pickImageFromFiles.mockImplementationOnce(outcome);
    render(<SessionScreen />);
    await stageViaFiles();
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', message);
    expect(imageCapture.compressForUpload).not.toHaveBeenCalled();
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
    expect(mockActions.sendTurn).not.toHaveBeenCalled();
  });

  test('a cancelled Files pick does nothing', async () => {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(null);
    render(<SessionScreen />);
    await stageViaFiles();
    expect(alertSpy).not.toHaveBeenCalled();
    expect(imageCapture.compressForUpload).not.toHaveBeenCalled();
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
  });

  test('a damaged image that measured but will not decode is refused, released once, and never staged or sent', async () => {
    const file = filesAsset(0);
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(file);
    imageCapture.compressForUpload.mockRejectedValueOnce(new Error('Could not decode image'));
    render(<SessionScreen />);
    await stageViaFiles();
    expect(file.asset.width).toBeGreaterThan(0);
    expect(alertSpy).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'Only images can be attached.');
    expect(file.release).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
    expect(screen.queryByTestId('composer-send-button')).toBeNull();
    expect(mockActions.sendTurn).not.toHaveBeenCalled();
    expect(mockActions.sendMessage).not.toHaveBeenCalled();
  });

  test('a Files image the compressor cannot shrink keeps the too-large message and is still released', async () => {
    const file = filesAsset(0);
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(file);
    imageCapture.compressForUpload.mockRejectedValueOnce(new imageCapture.MediaTooLargeError());
    render(<SessionScreen />);
    await stageViaFiles();
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'That photo is too large to send.');
    expect(file.release).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
  });

  test('a library photo that will not decode keeps its photo message', async () => {
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
    imageCapture.compressForUpload.mockRejectedValueOnce(new Error('Could not decode image'));
    render(<SessionScreen />);
    await stagePhotosViaLibrary();
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'Could not process that photo.');
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
  });

  test('a mixed library and Files message uploads the library photo and the compressed JPEG in order', async () => {
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(filesAsset(1));
    render(<SessionScreen />);
    await stagePhotosViaLibrary();
    await stageViaFiles();
    fireEvent.changeText(screen.getByTestId('composer-input'), 'library and files');

    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-send-button'));
    });

    const uploaded = attachmentUpload.uploadStagedAttachments.mock.calls[0][0] as ProcessedAsset[];
    expect(uploaded.map((a) => a.uri)).toEqual(['file:///tmp/lib-0.heic', jpegFor(1)]);
    expectNoPickerUri(uploaded);
    expect(uploaded.every((a) => a.mimeType === 'image/jpeg')).toBe(true);
    const optimistic = mockActions.sendTurn.mock.calls[0][2] as Array<ChatAttachment & { uri?: string }>;
    expect(optimistic.map((a) => a.uri)).toEqual(['file:///tmp/lib-0.heic', jpegFor(1)]);
    expect(mockActions.sendMessage).toHaveBeenCalledTimes(1);
    const sendArg = mockActions.sendMessage.mock.calls[0][0];
    expect(sendArg.text).toBe('library and files');
    expect(sendArg.attachments.map((a: ChatAttachment) => a.key)).toEqual(['0'.repeat(64), '1'.repeat(64)]);
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
  });

  // A failed Files send, shown through the real reducer's optimistic projection.
  async function failFilesSend(optimisticId: string) {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(filesAsset(0));
    attachmentUpload.uploadStagedAttachments.mockRejectedValueOnce(new Error('upload_blob_disk_full'));
    mockActions.sendTurn.mockImplementation((streamId: string, text: string, attachments?: ChatAttachment[]) => {
      mockState = core.sendOptimisticMessage(mockState, { streamId, text, optimisticId, requestId: `request-${optimisticId}`, createdAt: Date.now(), attachments });
      return optimisticId;
    });
    mockActions.markOptimisticFailed.mockImplementation((id: string, reason: string) => {
      mockState = core.markOptimisticFailedByOptimisticId(mockState, id, reason);
    });
    const view = render(<SessionScreen />);
    await stageViaFiles();
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-send-button'));
      await Promise.resolve();
    });
    expect(mockActions.markOptimisticFailed).toHaveBeenCalledWith(optimisticId, 'upload_blob_disk_full');
    view.rerender(<SessionScreen />);
    await act(async () => { jest.runOnlyPendingTimers(); });
    expect(screen.getByTestId('user-send-failed')).toBeTruthy();
    return view;
  }

  test('after a failed upload, Retry re-uploads the compressed JPEG and sends exactly once without a new pick', async () => {
    const optimisticId = 'optimistic_hostc_codex_one_1';
    const retained = new Map<string, () => Promise<ChatAttachment[]>>();
    mockActions.retainUploadForRetry.mockImplementation((id: string, reupload: () => Promise<ChatAttachment[]>) => retained.set(id, reupload));
    // Fake transport: Retry re-runs the retained upload, then dispatches one send frame.
    const transport = { send: jest.fn(async (_frame: { optimisticId: string; attachments: ChatAttachment[] }) => true) };
    mockActions.retryOptimisticSend.mockImplementation(async (id: string) => {
      const reupload = retained.get(id);
      if (!reupload) return false;
      return transport.send({ optimisticId: id, attachments: await reupload() });
    });
    await failFilesSend(optimisticId);
    const failedRow = (mockState.events.find((item) => item.optimistic_id === optimisticId)?.attachments ?? []) as Array<ChatAttachment & { uri?: string }>;
    expect(failedRow.map((a) => a.uri)).toEqual([jpegFor(0)]);

    imageCapture.pickImageFromFiles.mockClear();
    imageCapture.compressForUpload.mockClear();
    attachmentUpload.uploadStagedAttachments.mockClear();
    await act(async () => {
      fireEvent.press(screen.getByTestId('user-send-retry'));
    });
    expect(mockActions.retryOptimisticSend).toHaveBeenCalledWith(optimisticId);
    expect(attachmentUpload.uploadStagedAttachments).toHaveBeenCalledTimes(1);
    const reuploaded = attachmentUpload.uploadStagedAttachments.mock.calls[0][0] as ProcessedAsset[];
    expect(reuploaded.map((a) => a.uri)).toEqual([jpegFor(0)]);
    expectNoPickerUri(reuploaded);
    expect(transport.send).toHaveBeenCalledTimes(1);
    expect(transport.send).toHaveBeenCalledWith({ optimisticId, attachments: [expect.objectContaining({ key: '0'.repeat(64), mime: 'image/jpeg' })] });
    expect(imageCapture.pickImageFromFiles).not.toHaveBeenCalled();
    expect(imageCapture.compressForUpload).not.toHaveBeenCalled();
  });

  test('discard removes a failed Files row', async () => {
    const optimisticId = 'optimistic_hostc_codex_one_2';
    mockActions.discardFailedOptimisticSend.mockImplementation(async (id: string) => {
      mockState = { ...mockState, events: mockState.events.filter((item) => item.optimistic_id !== id) };
    });
    const view = await failFilesSend(optimisticId);
    await act(async () => {
      fireEvent.press(screen.getByTestId('user-send-discard'));
    });
    expect(mockActions.discardFailedOptimisticSend).toHaveBeenCalledWith(optimisticId);
    expect(mockActions.retryOptimisticSend).not.toHaveBeenCalled();
    view.rerender(<SessionScreen />);
    expect(screen.queryByTestId('user-send-failed')).toBeNull();
    expect(imageCapture.pickImageFromFiles).toHaveBeenCalledTimes(1);
  });

  test('in a thread chat the Files button follows the media gate', async () => {
    const { ComposerBar } = require('../src/components/chat/Chat');
    const chrome = { header: '#000000', accent: '#22aa66', surface: '#111111', border: '#222222', title: 'Synthetic thread' };
    const thread = (enabled: boolean) => <ComposerBar host="hostc" chrome={chrome} disabled={false} dismissToken={0} refocusToken={0}
      onFocus={() => undefined} onError={() => undefined}
      record={{ value: '', edit: jest.fn(), send: jest.fn(), media: { stagingKey: 'thread:synthetic', revision: 1, currentRevision: () => 1, enabled, remove: jest.fn() } }} />;
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(filesAsset(0));
    const view = render(thread(true));
    act(() => {
      fireEvent.press(screen.getByTestId('composer-plus-button'));
    });
    expect(screen.getByTestId('composer-camera-button')).toBeTruthy();
    expect(screen.getByTestId('composer-photo-button')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-file-button'));
    });
    expect(screen.getByTestId('composer-attachment-thumb-0').props.source).toEqual({ uri: jpegFor(0) });
    view.unmount();

    render(thread(false));
    expect(screen.getByTestId('composer-plus-button')).toBeDisabled();
    fireEvent.press(screen.getByTestId('composer-plus-button'));
    expect(screen.queryByTestId('composer-camera-button')).toBeNull();
    expect(screen.queryByTestId('composer-file-button')).toBeNull();
  });

  test('camera and photo buttons behave as before alongside Files', async () => {
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([libraryAsset(0)]);
    render(<SessionScreen />);
    await stagePhotosViaLibrary();
    expect(imageCapture.pickImagesFromLibrary).toHaveBeenCalledWith(5);
    act(() => {
      fireEvent.press(screen.getByTestId('composer-plus-button'));
    });
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-camera-button'));
    });
    expect(imageCapture.captureImageFromCamera).toHaveBeenCalledTimes(1);
    expect(imageCapture.pickImageFromFiles).not.toHaveBeenCalled();
    expect(imageCapture.compressForUpload).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('composer-attachment-thumb-1')).toBeTruthy();
  });
});

test('a single library video takes its caption on Send and leaves the next edit alone', async () => {
  const worker = require('../src/services/operatorVideoSend') as typeof import('../src/services/operatorVideoSend');
  const offer = {scope:'account',maxBytes:200000000,
    target:{kind:'agent' as const,id:'hostc:codex:one',host:'hostc',session:'one',generation:'one'}};
  const video = {offer,uri:'file:///clip.mov',file:{name:'clip.mov',durationMs:23000,bytes:40000000}};
  const available = jest.spyOn(worker,'videoOffer').mockResolvedValue(offer);
  const current = jest.spyOn(worker,'recordingStays').mockReturnValue(true);
  let saved!: () => void;
  const send = jest.spyOn(worker,'sendVideo').mockImplementation(async (_video,_text,admitted) => {
    admitted();
    await new Promise<void>(resolve => { saved = resolve; });
  });
  try {
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([{...libraryAsset(0),video,uri:video.uri,
      fileName:video.file.name,bytes:video.file.bytes,mimeType:'video/quicktime'}]);
    render(<SessionScreen />);
    await stagePhotosViaLibrary();
    expect(screen.getByTestId('composer-attachment-remove-0')).toBeTruthy();
    expect(screen.getByText('0:23 · 40 MB')).toBeTruthy();
    const caption='  Cafe\u0301  ';
    send.mockRejectedValueOnce(new Error('copy failed'));
    fireEvent.changeText(screen.getByTestId('composer-input'), caption);
    await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
    expect(screen.getByTestId('composer-input').props.value).toBe(caption);
    expect(screen.getByTestId('composer-attachment-remove-0')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByText('Retry')); });
    expect(send).toHaveBeenCalledTimes(2);
    expect(send).toHaveBeenLastCalledWith(video,caption,expect.any(Function),undefined,{streamId:'hostc:codex:one'});
    expect(screen.getByTestId('composer-input').props.value).toBe('');
    fireEvent.changeText(screen.getByTestId('composer-input'), 'New text');
    await act(async () => saved());
    expect(screen.getByTestId('composer-input').props.value).toBe('New text');
    expect(screen.queryByTestId('composer-attachment-remove-0')).toBeNull();
    expect(imageCapture.compressForUpload).not.toHaveBeenCalled();
    expect(attachmentUpload.uploadStagedAttachments).not.toHaveBeenCalled();
  } finally { send.mockRestore(); current.mockRestore(); available.mockRestore(); }
});
test.each(['cancel','fail','read'])('library export shows progress and keeps the exact caption on %s', async outcome => {
  const caption='  Cafe\u0301  ';
  const worker=require('../src/services/operatorVideoSend');
  const available=jest.spyOn(worker,'videoOffer').mockResolvedValue({maxBytes:200000000});
  const alert=jest.spyOn(require('react-native').Alert,'alert').mockImplementation(()=>undefined);
  let finish!: () => void;
  imageCapture.pickImagesFromLibrary.mockImplementationOnce(() => new Promise((resolve,reject) => {
    finish=() => outcome==='cancel' ? resolve([]) : outcome==='read' ? reject(new Error('read interrupted'))
      : reject(new imageCapture.ImageFileRefusedError('This video cannot be played in chat. Try another video.'));
  }));
  try {
    render(<SessionScreen />);
    fireEvent.changeText(screen.getByTestId('composer-input'),caption);
    await stagePhotosViaLibrary();
    expect(screen.getByTestId('composer-picker-progress')).toBeTruthy();
    const send=screen.getByTestId('composer-send-button');
    expect(send.props.accessibilityState.disabled).toBe(true);
    fireEvent.press(send);
    fireEvent.press(send);
    await act(async () => finish());
    expect(screen.queryByTestId('composer-picker-progress')).toBeNull();
    expect(screen.getByTestId('composer-input').props.value).toBe(caption);
    expect(screen.getByTestId('composer-send-button').props.accessibilityState.disabled).toBe(false);
    expect(mockActions.sendTurn).not.toHaveBeenCalled();
    expect(attachmentUpload.uploadStagedAttachments).not.toHaveBeenCalled();
    if (outcome==='cancel') expect(alert).not.toHaveBeenCalled();
    else if (outcome==='read') expect(alert).toHaveBeenCalledWith('Pentacle','Could not open the photo library.');
    else expect(alert).toHaveBeenCalledWith('Pentacle','This video cannot be played in chat. Try another video.');
  } finally { available.mockRestore(); alert.mockRestore(); }
});

test('a recorded video goes out to the recipient it was made for', async () => {
  const worker=require('../src/services/operatorVideoSend');
  const offer={scope:'account',maxBytes:200000000,
    target:{kind:'agent' as const,id:'hostc:codex:one',host:'hostc',session:'one',generation:'one'}};
  const video={offer,uri:'file:///shot.mov',file:{name:'shot.mov',durationMs:23000,bytes:40000000}};
  const available=jest.spyOn(worker,'videoOffer').mockResolvedValue(offer);
  const current=jest.spyOn(worker,'recordingStays').mockReturnValue(true);
  const send=jest.spyOn(worker,'sendVideo').mockResolvedValue(undefined);
  const shoot = async () => {
    act(() => { fireEvent.press(screen.getByTestId('composer-plus-button')); });
    await act(async () => { fireEvent.press(screen.getByTestId('composer-camera-button')); });
  };
  try {
    imageCapture.captureImageFromCamera.mockResolvedValue({...libraryAsset(0),video,uri:video.uri,
      fileName:video.file.name,bytes:video.file.bytes,mimeType:'video/quicktime'});
    render(<SessionScreen />);
    await shoot();
    expect(imageCapture.captureImageFromCamera).toHaveBeenCalledWith(offer);
    expect(current.mock.calls).toEqual([[offer]]);
    expect(screen.getByText('0:23 · 40 MB')).toBeTruthy();
    expect(imageCapture.compressForUpload).not.toHaveBeenCalled();
    await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
    expect(send).toHaveBeenCalledWith(video,expect.any(String),expect.any(Function),undefined,{streamId:'hostc:codex:one'});
  } finally { send.mockRestore(); current.mockRestore(); available.mockRestore(); }
});

test('a recording finished after the tab was left waits in its chat, and its files go once the message is saved', async () => {
  const worker=require('../src/services/operatorVideoSend'), files=require('expo-file-system/legacy');
  const offer={scope:'account',maxBytes:200000000,
    target:{kind:'agent' as const,id:'hostc:codex:one',host:'hostc',session:'one',generation:'one'}};
  const video={offer,uri:'file:///cache/recording-1.mp4',file:{name:'recording.mp4',durationMs:23000,bytes:40000000}};
  const available=jest.spyOn(worker,'videoOffer').mockResolvedValue(offer);
  const current=jest.spyOn(worker,'recordingStays').mockReturnValue(true);
  const gone:string[]=[];
  const remove=jest.spyOn(files,'deleteAsync').mockImplementation(async uri=>{ gone.push(String(uri)); });
  const send=jest.spyOn(worker,'sendVideo').mockImplementation(async (_video,_text,admitted)=>{ (admitted as () => void)(); });
  let finish!:(asset:unknown)=>void;
  imageCapture.captureImageFromCamera.mockReturnValue(new Promise(resolve=>{ finish=resolve; }));
  try {
    const view=render(<SessionScreen />);
    act(() => { fireEvent.press(screen.getByTestId('composer-plus-button')); });
    await act(async () => { fireEvent.press(screen.getByTestId('composer-camera-button')); });
    mockFocused=false;
    view.rerender(<SessionScreen />);
    await act(async () => { finish({...libraryAsset(0),video,uri:video.uri,fileName:video.file.name,bytes:video.file.bytes,
      mimeType:'video/mp4',recording:{kept:false,raw:'file:///tmp/raw.mov'}}); });
    // Photos refused it. The raw file goes only now that the converted one is attached.
    expect(gone).toEqual(['file:///tmp/raw.mov']);
    mockFocused=true;
    view.rerender(<SessionScreen />);
    expect(screen.getByText('0:23 · 40 MB')).toBeTruthy();
    await act(async () => { fireEvent.press(screen.getByTestId('composer-send-button')); });
    expect(send).toHaveBeenCalledTimes(1);
    expect(gone).toEqual(['file:///tmp/raw.mov',video.uri]);
    expect(screen.queryByTestId('composer-attachment-remove-0')).toBeNull();
  } finally { mockFocused=true; send.mockRestore(); remove.mockRestore(); current.mockRestore(); available.mockRestore(); }
});

test.each(['same offline','other offline','other starting','other online'])('a video from the camera and the agent it was made for: %s', async mode => {
  const worker=require('../src/services/operatorVideoSend');
  const store=require('../src/services/outboxStore').outboxStore;
  const stream=require('../src/services/pentacleStream');
  const scope=jest.spyOn(store,'scopeHash').mockReturnValue('account');
  const offer={scope:'account',maxBytes:200000000,
    target:{kind:'agent' as const,id:'hostc:codex:one',host:'hostc',session:'one',generation:'one'}};
  const video={offer,uri:'file:///shot.mov',file:{name:'shot.mov',durationMs:23000,bytes:40000000}};
  const available=jest.spyOn(worker,'videoOffer').mockResolvedValue(offer);
  const current=jest.spyOn(worker,'recordingStays');
  const alert=jest.spyOn(require('react-native').Alert,'alert').mockImplementation(()=>{});
  let finish!:(asset:unknown)=>void;
  imageCapture.captureImageFromCamera.mockReturnValue(new Promise(resolve=>{finish=resolve;}));
  try {
    mockState.sessions=[session({session_generation:'one',online:true})];
    const view=render(<SessionScreen />);
    act(()=>{fireEvent.press(screen.getByTestId('composer-plus-button'));});
    await act(async()=>{fireEvent.press(screen.getByTestId('composer-camera-button'));});
    expect(imageCapture.captureImageFromCamera).toHaveBeenCalledWith(offer);
    const changed=mode.startsWith('other');
    const newer=session({session_generation:changed?'two':'one',online:!mode.endsWith('offline'),bootstrap_state:mode.endsWith('starting')?'starting':'ready'});
    mockState={...mockState,sessions:[newer]};
    view.rerender(<SessionScreen />);
    await act(async()=>{finish({...libraryAsset(0),video,uri:video.uri,fileName:video.file.name,bytes:video.file.bytes,mimeType:'video/quicktime'});});
    expect(current.mock.calls).toEqual([[offer]]);
    mockState={...mockState,sessions:[{...newer,online:true,bootstrap_state:'ready'}]};
    view.rerender(<SessionScreen />);
    const state={staged:!!screen.queryByText('0:23 · 40 MB'),canSend:screen.queryByTestId('composer-send-button')?.props.accessibilityState.disabled===false,alerts:alert.mock.calls};
    expect(state).toEqual({staged:!changed,canSend:!changed,alerts:changed?[['Pentacle','The thread’s agent changed.']]:[]});
  } finally {alert.mockRestore(); current.mockRestore(); available.mockRestore(); scope.mockRestore();}
});
