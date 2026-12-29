// Documents from the Files app in the phone composer (wave 2 of
// spec_pentacle_mobile__chat_file_attachments_2026_12). Same harness as
// composerPhotoSend.test.tsx: the picker, the upload and the stream are mocked;
// the composer, the strip, the mic and the limits are real. Made-up files only.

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
import { moveDraft } from '../src/services/composerDrafts';
import { threadChatDraftKey } from '../src/services/threadSendProtocol';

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
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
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
}));
jest.mock('../src/services/pentacleStream', () => ({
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
let mockDocumentsOffered = true;
let mockDocumentsEpoch = 0;
jest.mock('../src/services/documentAttachments', () => ({
  ...jest.requireActual('../src/services/documentAttachments'),
  operatorDocumentsOffered: () => mockDocumentsOffered,
  operatorDocumentsEpoch: () => mockDocumentsEpoch,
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


afterEach(() => {
  jest.useRealTimers();
});

const MiB = 1024 * 1024;
const { Alert } = require('react-native');

function documentAsset(name: string, mimeType: string, bytes: number) {
  const uri = `file:///cache/composer-documents/${encodeURIComponent(name)}-folder/${encodeURIComponent(name)}`;
  return { asset: { uri, fileName: name, mimeType, width: null, height: null, bytes, document: true } as ProcessedAsset, release: jest.fn(async () => undefined) };
}
async function openFiles() {
  act(() => {
    fireEvent.press(screen.getByTestId('composer-plus-button'));
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-file-button'));
  });
}
async function openLibrary() {
  act(() => {
    fireEvent.press(screen.getByTestId('composer-plus-button'));
  });
  await act(async () => {
    fireEvent.press(screen.getByTestId('composer-photo-button'));
  });
}
const micDisabled = () => !!screen.getByTestId('composer-mic-button').props.accessibilityState?.disabled;

describe('documents from Files', () => {
  let alertSpy: jest.SpyInstance;
  beforeEach(() => {
    mockDocumentsOffered = true;
    alertSpy = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  });
  afterEach(() => alertSpy.mockRestore());

  test('a document picked while the ability went away is not staged and its copy is released', async () => {
    const release = jest.spyOn(require('../src/services/stagedDocuments'), 'releaseStagedDocument');
    const picked = documentAsset('Fixture plan.pdf', 'application/pdf', 2048);
    imageCapture.pickImageFromFiles.mockImplementationOnce(async () => { mockDocumentsOffered = false; return picked; });
    render(<SessionScreen />);
    await openFiles();
    expect(screen.queryByTestId('composer-attachment-file-0')).toBeNull();
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'Only images can be attached.');
    expect(release).toHaveBeenCalledWith(picked.asset);
    release.mockRestore();
  });

  test('a document picked across a reconnect is not staged, even with the ability back', async () => {
    const release = jest.spyOn(require('../src/services/stagedDocuments'), 'releaseStagedDocument');
    const picked = documentAsset('Fixture plan.pdf', 'application/pdf', 2048);
    // The connection the pick began on ended and a new one offers the ability again.
    imageCapture.pickImageFromFiles.mockImplementationOnce(async () => { mockDocumentsEpoch += 2; return picked; });
    render(<SessionScreen />);
    await openFiles();
    expect(screen.queryByTestId('composer-attachment-file-0')).toBeNull();
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'Only images can be attached.');
    expect(release).toHaveBeenCalledWith(picked.asset);
    release.mockRestore();
  });

  test('a picked PDF and CSV stage as file chips with name and size, never compressed, and X removes them', async () => {
    imageCapture.pickImageFromFiles
      .mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 2048))
      .mockResolvedValueOnce(documentAsset('parts list.csv', 'text/csv', 18));
    render(<SessionScreen />);
    await openFiles();
    await openFiles();
    expect(imageCapture.pickImageFromFiles).toHaveBeenNthCalledWith(1, 'offered', 20 * MiB);
    expect(imageCapture.compressForUpload).not.toHaveBeenCalled();
    expect(screen.getByTestId('composer-attachment-file-0').props.accessibilityLabel).toBe('Fixture plan.pdf, 2.0 KB');
    expect(screen.getByTestId('composer-attachment-file-1').props.accessibilityLabel).toBe('parts list.csv, 18 B');
    expect(screen.getByText('Fixture plan.pdf')).toBeTruthy();
    expect(screen.queryByTestId('composer-attachment-thumb-0')).toBeNull();
    expect(screen.getByTestId('composer-attachment-remove-0').props.accessibilityLabel).toBe('Remove file');
    act(() => {
      fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
    });
    expect(screen.queryByText('Fixture plan.pdf')).toBeNull();
    expect(screen.getByTestId('composer-attachment-file-0').props.accessibilityLabel).toBe('parts list.csv, 18 B');
    act(() => {
      fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
    });
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
  });

  test('without the ability on this connection the composer does not offer documents', async () => {
    mockDocumentsOffered = false;
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(null);
    render(<SessionScreen />);
    await openFiles();
    expect(imageCapture.pickImageFromFiles).toHaveBeenCalledWith(undefined);
  });

  test('the mic is off while a document is staged and works with photos', async () => {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 25));
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([0].map((i) => ({
      uri: `file:///tmp/lib-${i}.heic`, fileName: `lib-${i}.heic`, mimeType: 'image/heic', width: 100, height: 200, bytes: 0,
    })));
    render(<SessionScreen />);
    const before = micDisabled();
    await openLibrary();
    expect(micDisabled()).toBe(before);
    await openFiles();
    expect(micDisabled()).toBe(true);
    act(() => {
      fireEvent.press(screen.getByTestId('composer-attachment-remove-1'));
    });
    expect(micDisabled()).toBe(before);
  });

  test('photos then a document: exactly 20 MiB passes and one byte more is refused before staging', async () => {
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([{
      uri: 'file:///tmp/lib-0.heic', fileName: 'lib-0.heic', mimeType: 'image/heic', width: 100, height: 200, bytes: 0,
    }]);
    render(<SessionScreen />);
    await openLibrary(); // compressed to 1100 bytes by the harness
    const over = documentAsset('large.zip', 'application/zip', 20 * MiB - 1100 + 1);
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(over);
    await openFiles();
    // The picker is told what is left, so it refuses before copying anything.
    expect(imageCapture.pickImageFromFiles).toHaveBeenLastCalledWith('offered', 20 * MiB - 1100);
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'Files in one message must total 20 MiB or less.');
    expect(screen.queryByTestId('composer-attachment-file-1')).toBeNull();
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('exact.zip', 'application/zip', 20 * MiB - 1100));
    await openFiles();
    expect(screen.getByTestId('composer-attachment-file-1')).toBeTruthy();
  });

  test('a document then photos: exactly 20 MiB passes through the composer', async () => {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('plan.pdf', 'application/pdf', 20 * MiB - 1100));
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([{
      uri: 'file:///tmp/lib-0.heic', fileName: 'lib-0.heic', mimeType: 'image/heic', width: 100, height: 200, bytes: 0,
    }]);
    render(<SessionScreen />);
    await openFiles();
    await openLibrary(); // compressed to 1100 bytes by the harness
    expect(screen.getByTestId('composer-attachment-file-0')).toBeTruthy();
    expect(screen.getByTestId('composer-attachment-thumb-1')).toBeTruthy();
    expect(alertSpy).not.toHaveBeenCalledWith('Pentacle', 'Files in one message must total 20 MiB or less.');
  });

  test('five mixed files stage together; a sixth pick is refused before any picker opens', async () => {
    imageCapture.pickImageFromFiles
      .mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 2048))
      .mockResolvedValueOnce(documentAsset('parts list.csv', 'text/csv', 18))
      .mockResolvedValueOnce(documentAsset('bracket.stl', 'model/stl', 512));
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([0, 1].map((i) => ({
      uri: `file:///tmp/lib-${i}.heic`, fileName: `lib-${i}.heic`, mimeType: 'image/heic', width: 100, height: 200, bytes: 0,
    })));
    render(<SessionScreen />);
    await openFiles();
    await openFiles();
    await openFiles();
    await openLibrary();
    // The library is offered exactly the two slots the documents left.
    expect(imageCapture.pickImagesFromLibrary).toHaveBeenLastCalledWith(2);
    for (const i of [0, 1, 2]) expect(screen.getByTestId(`composer-attachment-file-${i}`)).toBeTruthy();
    for (const i of [3, 4]) expect(screen.getByTestId(`composer-attachment-thumb-${i}`)).toBeTruthy();
    await openFiles();
    await openLibrary();
    expect(imageCapture.pickImageFromFiles).toHaveBeenCalledTimes(3);
    expect(imageCapture.pickImagesFromLibrary).toHaveBeenCalledTimes(1);
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'You can attach up to 5 photos.');
    expect(screen.queryByTestId('composer-attachment-file-5')).toBeNull();
    expect(screen.queryByTestId('composer-attachment-thumb-5')).toBeNull();
  });

  test('a document then photos: one byte over is refused before staging, and nothing is staged', async () => {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('plan.pdf', 'application/pdf', 20 * MiB - 1100 + 1));
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([{
      uri: 'file:///tmp/lib-0.heic', fileName: 'lib-0.heic', mimeType: 'image/heic', width: 100, height: 200, bytes: 0,
    }]);
    render(<SessionScreen />);
    await openFiles();
    await openLibrary();
    expect(alertSpy).toHaveBeenCalledWith('Pentacle', 'Files in one message must total 20 MiB or less.');
    expect(screen.queryByTestId('composer-attachment-thumb-1')).toBeNull();
    expect(screen.getByTestId('composer-attachment-file-0')).toBeTruthy();
  });

  test('the type refusal and the empty-file refusal show their sentences and stage nothing', async () => {
    for (const message of ['This file type cannot be attached.', 'Empty files cannot be attached.']) {
      imageCapture.pickImageFromFiles.mockImplementationOnce(() => Promise.reject(new imageCapture.ImageFileRefusedError(message)));
    }
    render(<SessionScreen />);
    await openFiles();
    await openFiles();
    expect(alertSpy).toHaveBeenNthCalledWith(1, 'Pentacle', 'This file type cannot be attached.');
    expect(alertSpy).toHaveBeenNthCalledWith(2, 'Pentacle', 'Empty files cannot be attached.');
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
  });

  test('a sent document row shows its name while sending, with no local path on the wire or the row', async () => {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 25));
    render(<SessionScreen />);
    await openFiles();
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-send-button'));
    });
    const sent = mockActions.sendTurn.mock.calls.at(-1)?.[2] as ChatAttachment[] | undefined;
    expect(sent).toEqual([{ key: 'local:document:0', mime: 'application/pdf', filename: 'Fixture plan.pdf', size: 25 }]);
    expect(JSON.stringify(mockState.events)).not.toContain('composer-documents');
  });

  test('the operator\'s own document row offers Save only once the daemon\'s copy, with its upload id, is there', async () => {
    const doc = { key: 'c'.repeat(64), mime: 'application/pdf', filename: 'Fixture plan.pdf', size: 25 };
    // Delivered, but the row still holds the phone's own descriptor: name and size, no Save.
    mockState = { ...mockState, events: [event({ kind: 'USER', text: 'Please read', attachments: [doc], daemon_seq: 2 })] };
    const first = render(<SessionScreen />);
    expect(screen.getByTestId('message-image-0-file-pending')).toBeTruthy();
    expect(screen.queryByTestId('message-image-0-file-share')).toBeNull();
    first.unmount();
    mockState = { ...mockState, events: [event({ kind: 'USER', text: 'Please read', attachments: [{ ...doc, upload_id: 'up-made-up' }], daemon_seq: 2 })] };
    render(<SessionScreen />);
    expect(screen.getByTestId('message-image-0-file-share')).toBeTruthy();
    expect(screen.queryByTestId('message-image-0-file-pending')).toBeNull();
  });

  test('document and photo captions stay beside the draft until the outbox holds them', async () => {
    const submit = jest.spyOn(require('../src/services/composerDrafts'), 'submitDraft');
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 25));
    const first = render(<SessionScreen />);
    await openFiles();
    fireEvent.changeText(screen.getByTestId('composer-input'), 'Please read');
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-send-button'));
    });
    expect(submit).toHaveBeenCalledWith('hostc:codex:one', 'Please read');
    first.unmount();
    submit.mockClear();
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([{
      uri: 'file:///tmp/lib-0.heic', fileName: 'lib-0.heic', mimeType: 'image/heic', width: 100, height: 200, bytes: 0,
    }]);
    render(<SessionScreen />);
    await openLibrary();
    fireEvent.changeText(screen.getByTestId('composer-input'), 'Synthetic photo');
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-send-button'));
    });
    expect(submit).toHaveBeenCalledWith('hostc:codex:one', 'Synthetic photo');
    submit.mockRestore();
  });

  // Finding 1: a registration (ThreadChat, an addressed reply) is a thread context like a record.
  const threadChrome = { header: '#000000', accent: '#22aa66', surface: '#111111', border: '#222222', title: 'Synthetic thread' };
  function registeredComposer(registration: Record<string, unknown>, onSend = jest.fn(async () => undefined), onError = jest.fn()) {
    const { ComposerBar } = require('../src/components/chat/Chat');
    render(<ComposerBar streamId="hostc:codex:one" host="hostc" chrome={threadChrome} disabled={false} dismissToken={0} refocusToken={0}
      onFocus={() => undefined} onError={onError} onSend={onSend} registration={registration} />);
    return { onSend, onError };
  }
  test('a ThreadChat composer and an addressed reply ask Files for images only, with the ability on', async () => {
    for (const registration of [
      { threadId: 'thread-made-up', streamId: 'hostc:codex:one', generation: 'generation-1' },
      { threadId: 'thread-made-up', streamId: 'hostc:codex:one', generation: 'generation-1', addressed: true },
    ]) {
      imageCapture.pickImageFromFiles.mockClear();
      const view = registeredComposer(registration);
      await openFiles();
      expect([registration.addressed ?? false, imageCapture.pickImageFromFiles.mock.calls[0]?.[0]]).toEqual([registration.addressed ?? false, 'thread']);
      expect(view.onSend).not.toHaveBeenCalled();
      screen.unmount();
    }
  });

  test('a document staged in the direct chat is refused before admission when sent from a thread composer', async () => {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 25));
    const direct = render(<SessionScreen />);
    await openFiles();
    expect(screen.getByTestId('composer-attachment-file-0')).toBeTruthy();
    direct.unmount();
    // Opening the thread takes over what lies under its agent.
    moveDraft('hostc:codex:one', threadChatDraftKey('thread-made-up'));
    const view = registeredComposer({ threadId: 'thread-made-up', streamId: 'hostc:codex:one', generation: 'generation-1' });
    expect(screen.getByTestId('composer-attachment-file-0')).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-send-button'));
    });
    expect(view.onError).toHaveBeenCalledWith('Only images can be attached in a thread.');
    expect(view.onSend).not.toHaveBeenCalled();
  });

  // Finding 9: the All Chats composer does not offer documents.
  test('a composer that does not offer documents keeps Files to images and refuses a staged document before admission', async () => {
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 25));
    const direct = render(<SessionScreen />);
    await openFiles();
    direct.unmount();
    const { ComposerBar } = require('../src/components/chat/Chat');
    const onSend = jest.fn(async () => undefined), onError = jest.fn();
    render(<ComposerBar streamId="hostc:codex:one" host="hostc" chrome={threadChrome} disabled={false} dismissToken={0} refocusToken={0}
      onFocus={() => undefined} onError={onError} onSend={onSend} offerDocuments={false} />);
    await act(async () => {
      fireEvent.press(screen.getByTestId('composer-send-button'));
    });
    expect(onError).toHaveBeenCalledWith('Only images can be attached.');
    expect(onSend).not.toHaveBeenCalled();
    imageCapture.pickImageFromFiles.mockClear();
    await openFiles();
    expect(imageCapture.pickImageFromFiles).toHaveBeenCalledWith(undefined);
  });

  test('the All Chats composer is told not to offer documents', () => {
    const source = require('fs').readFileSync(require('path').join(__dirname, '../app/(tabs)/unified.tsx'), 'utf8') as string;
    const composer = source.slice(source.indexOf('<ComposerBar'), source.indexOf('/>', source.indexOf('<ComposerBar')));
    expect(composer).toContain('offerDocuments={false}');
  });

  // Finding 2: the header mic uses the same guard as the composer's.
  test('the header mic is off while a document is staged, alone or with photos, and on with photos alone', async () => {
    const vp = require('../src/services/voicePresentation');
    imageCapture.pickImagesFromLibrary.mockResolvedValueOnce([{
      uri: 'file:///tmp/lib-0.heic', fileName: 'lib-0.heic', mimeType: 'image/heic', width: 100, height: 200, bytes: 0,
    }]);
    imageCapture.pickImageFromFiles.mockResolvedValueOnce(documentAsset('Fixture plan.pdf', 'application/pdf', 25));
    render(<SessionScreen />);
    // An empty input shows the composer mic; earlier tests may have left words for this chat.
    fireEvent.changeText(screen.getByTestId('composer-input'), '');
    expect(vp.voiceHeaderStartReady()).toBe(true);
    await openLibrary();
    expect([vp.voiceHeaderStartReady(), micDisabled()]).toEqual([true, false]);
    await openFiles();
    expect([vp.voiceHeaderStartReady(), micDisabled()]).toEqual([false, true]);
    act(() => {
      fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
    });
    // The PDF alone.
    expect([vp.voiceHeaderStartReady(), micDisabled()]).toEqual([false, true]);
    act(() => {
      fireEvent.press(screen.getByTestId('composer-attachment-remove-0'));
    });
    expect([vp.voiceHeaderStartReady(), micDisabled()]).toEqual([true, false]);
  });

  test('in a thread chat the Files pick asks for images only', async () => {
    const { ComposerBar } = require('../src/components/chat/Chat');
    const chrome = { header: '#000000', accent: '#22aa66', surface: '#111111', border: '#222222', title: 'Synthetic thread' };
    imageCapture.pickImageFromFiles.mockImplementationOnce(() =>
      Promise.reject(new imageCapture.ImageFileRefusedError('Only images can be attached in a thread.')));
    const onError = jest.fn();
    render(<ComposerBar host="hostc" chrome={chrome} disabled={false} dismissToken={0} refocusToken={0}
      onFocus={() => undefined} onError={onError}
      record={{ value: '', edit: jest.fn(), send: jest.fn(), media: { stagingKey: 'thread:synthetic', revision: 1, currentRevision: () => 1, enabled: true, remove: jest.fn() } }} />);
    await openFiles();
    expect(imageCapture.pickImageFromFiles).toHaveBeenCalledWith('thread');
    expect(onError).toHaveBeenCalledWith('Only images can be attached in a thread.');
    expect(screen.queryByTestId('composer-attachment-strip')).toBeNull();
  });
});
