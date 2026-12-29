// Videos in chat: the film bubble and its one player.
import React from 'react';
import { render, fireEvent, waitFor, act } from '@testing-library/react-native';
import { AppState, Modal } from 'react-native';

// The iOS full-screen modal can report no local insets while the chat has a status bar.
jest.mock('react-native-safe-area-context', () => ({
  SafeAreaView: require('react-native').View,
  useSafeAreaInsets: () => ({ top: 62, bottom: 34, left: 0, right: 0 }),
}));

const mockInject = jest.fn();
jest.mock('react-native-webview', () => {
  const React = require('react');
  const { View } = require('react-native');
  return { WebView: React.forwardRef((props: object, ref: React.Ref<unknown>) => {
    React.useImperativeHandle(ref, () => ({ injectJavaScript: mockInject }));
    return React.createElement(View, props);
  }) };
});
let mockPolicy: unknown = { tailnetSuffix: 'example.ts.net', pentacleOrigin: 'https://chat.example.ts.net' };
jest.mock('../src/services/pentacleStream', () => ({
  getHostedDashboardPolicy: () => mockPolicy,
  fetchBlobBase64: jest.fn(),
}));
let mockRecording = false;
const mockRecorderListeners = new Set<(capture: unknown) => void>();
jest.mock('../src/services/voiceRecordingEngine', () => ({
  voiceRecorder: {
    isActive: () => mockRecording,
    subscribe: (listener: (capture: unknown) => void) => { mockRecorderListeners.add(listener); listener(null); return () => mockRecorderListeners.delete(listener); },
  },
}));
const mockSave = jest.fn();
jest.mock('../src/services/chatFilm', () => ({
  ...jest.requireActual('../src/services/chatFilm'),
  saveFilm: (...args: unknown[]) => mockSave(...args),
}));

import { AttachmentBubble } from '../src/components/AttachmentBubble';
import { clearFilmMemoryForTests, rememberFilm } from '../src/services/chatFilm';
import { resetFilmPlayerForTests } from '../src/services/chatFilmPlayback';

const fixture = require('../pentacle-chat-core/tests/fixtures/chat_video_attachment_v1.json');
const film = fixture.valid[0].attachment;
const other = { ...film, key: '3'.repeat(64), upload_id: 'vid-ffffffffffffffffffffffffffffffff', filename: 'second.mp4' };
const base = { kind: 'video' as const, uri: 'file:///cache/still.jpg', borderColor: '#444', onPress: jest.fn() };
const ORIGIN = 'https://chat.example.ts.net';
const page = (ui: ReturnType<typeof render>, id: string) => ui.getByTestId(`${id}-video-player`).props;
const send = (ui: ReturnType<typeof render>, id: string, state: string, t = 0) =>
  act(() => { page(ui, id).onMessage({ nativeEvent: { data: JSON.stringify({ state, t }), url: `${ORIGIN}/` } }); });

beforeEach(() => {
  // React Native's Jest stub supplies a function for currentState. Start the mounted chat in the foreground.
  AppState.currentState = 'active';
  jest.clearAllMocks();
  clearFilmMemoryForTests(); resetFilmPlayerForTests();
  mockRecording = false; mockRecorderListeners.clear();
  mockPolicy = { tailnetSuffix: 'example.ts.net', pentacleOrigin: ORIGIN };
  mockSave.mockResolvedValue(undefined);
  (global as { fetch?: unknown }).fetch = jest.fn().mockResolvedValue({ status: 200 });
});

test('a film shows its still, play button, name, length and size, and no film data before the tap', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  expect(ui.getByText('pentacle-wide.mp4')).toBeTruthy();
  expect(ui.getByText('1:00 · 33 MB')).toBeTruthy();
  expect(ui.getByTestId('a-video-still').props.source).toEqual({ uri: 'file:///cache/still.jpg' });
  expect(ui.getByLabelText('Play pentacle-wide.mp4')).toBeTruthy();
  expect(ui.getByLabelText('Save or share pentacle-wide.mp4')).toBeTruthy();
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  expect(ui.queryByText('Unsupported attachment')).toBeNull();
  expect(global.fetch).not.toHaveBeenCalled();
});

test('a film row the checker refuses stays the unsupported attachment', () => {
  const ui = render(<AttachmentBubble {...base} kind="file" attachment={{ ...film, upload_id: 'vid-short' }} testID="a" />);
  expect(ui.getByText('Unsupported attachment')).toBeTruthy();
  expect(ui.queryByTestId('a-video')).toBeNull();
});

test('a tap makes one web view with our page at the Web host, which admits only its own load once', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  const props = page(ui, 'a');
  expect(props.source.baseUrl).toBe(`${ORIGIN}/`);
  expect(props.source.html).toContain(`${ORIGIN}/api/chat/video/${film.upload_id}`);
  expect(props.source.html.match(/<video/g)).toHaveLength(1);
  expect(props).toMatchObject({ allowsInlineMediaPlayback: true, incognito: true, allowFileAccess: false, sharedCookiesEnabled: false, allowsLinkPreview: false });
  const guard = props.onShouldStartLoadWithRequest;
  expect(guard({ url: `${ORIGIN}/designs/`, isTopFrame: true })).toBe(false);
  expect(guard({ url: `${ORIGIN}/`, isTopFrame: false })).toBe(false);
  expect(guard({ url: `${ORIGIN}/`, isTopFrame: true })).toBe(true);
  expect(guard({ url: `${ORIGIN}/`, isTopFrame: true })).toBe(false);
  expect(guard({ url: 'https://elsewhere.example/', isTopFrame: true })).toBe(false);
});

test('the full-screen player clears the status bar and the home indicator', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  let frame = ui.getByTestId('a-video-player').parent;
  while (frame && typeof frame.type !== 'string') frame = frame.parent;
  expect(frame).toHaveStyle({ paddingTop: 62, paddingBottom: 34 });
});

test.each([[1080, 1920], [1920, 1080], [720, 720]])(
  'one tap opens %i by %i full screen and closing preserves the row and exact seek time',
  (width, height) => {
    const attachment = { ...film, width, height, duration_ms: 288000 };
    const ui = render(<AttachmentBubble {...base} attachment={attachment} testID="a" />);
    const row = ui.getByTestId('a-video');
    fireEvent.press(ui.getByTestId('a-video-play'));
    const modal = ui.UNSAFE_getByType(Modal);
    expect(modal.props.presentationStyle).toBe('fullScreen');
    expect(modal.findByProps({ testID: 'a-video-player' })).toBeTruthy();
    send(ui, 'a', 'playing', 2);
    send(ui, 'a', 'closed', 137.25);
    expect(ui.queryByTestId('a-video-player')).toBeNull();
    expect(ui.getByTestId('a-video')).toBe(row);
    fireEvent.press(ui.getByTestId('a-video-play'));
    expect(page(ui, 'a').source.html).toContain('start=137.25');
    act(() => ui.UNSAFE_getByType(Modal).props.onRequestClose());
    expect(ui.queryByTestId('a-video-player')).toBeNull();
  },
);

test('closing while a film reloads keeps its previous position', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  const open = () => fireEvent.press(ui.getByTestId('a-video-play'));
  open();
  send(ui, 'a', 'closed', 14);
  open();
  send(ui, 'a', 'loading', 0);
  fireEvent.press(ui.getByText('Close'));
  open();
  expect(page(ui, 'a').source.html).toContain('start=14');
});

test.each(['playing', 'ended'] as const)('a seek from %s survives immediate Back and reopening', state => {
  const ui = render(<AttachmentBubble {...base} attachment={{ ...film, duration_ms: 288000 }} testID="a" />);
  const open = () => fireEvent.press(ui.getByTestId('a-video-play'));
  open();
  const player = page(ui, 'a');
  const events: Record<string, () => void> = {};
  const media = { duration: 288, currentTime: state === 'playing' ? 12 : 288, paused: state === 'ended',
    addEventListener: (kind: string, listener: () => void) => { events[kind] = listener; } };
  const slider = { value: '', onchange: () => {} };
  const doc = { getElementById: (id: string) => id === 'v' ? media : id === 's' ? slider : { setAttribute: jest.fn() } };
  const postMessage = (data: string) => player.onMessage({ nativeEvent: { data } });
  const script = player.source.html.split('<script>')[1].split('</script>')[0];
  act(() => {
    new Function('window', 'document', 'fetch', script)(
      { ReactNativeWebView: { postMessage } }, doc, () => new Promise(() => {}));
    events[state]();
  });
  act(() => {
    slider.value = '500';
    slider.onchange();
    events.timeupdate();
    ui.UNSAFE_getByType(Modal).props.onRequestClose();
  });
  open();
  expect(page(ui, 'a').source.html).toContain('start=144');
});

test('Back after an untouched end restarts at the beginning', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui, 'a', 'ended', 60);
  act(() => ui.UNSAFE_getByType(Modal).props.onRequestClose());
  fireEvent.press(ui.getByTestId('a-video-play'));
  expect(page(ui, 'a').source.html).toContain('start=0');
});

test('a failed reload preserves the saved time for a later retry', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  const open = () => fireEvent.press(ui.getByTestId('a-video-play'));
  open();
  send(ui, 'a', 'closed', 12);
  open();
  send(ui, 'a', 'away', 0);
  open();
  expect(page(ui, 'a').source.html).toContain('start=12');
});

test('a new message re-rendering the row does not reload a playing film', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui, 'a', 'playing', 4);
  const source = page(ui, 'a').source;
  ui.rerender(<AttachmentBubble {...base} attachment={{ ...film }} uri="" testID="a" />);
  expect(page(ui, 'a').source).toBe(source);
});

test('at most one web view: a second film turns the first back into its still and keeps its place', () => {
  const ui = render(<>
    <AttachmentBubble {...base} attachment={film} testID="a" />
    <AttachmentBubble {...base} attachment={other} testID="b" />
  </>);
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui, 'a', 'playing', 12);
  fireEvent.press(ui.getByTestId('b-video-play'));
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  expect(ui.getByTestId('b-video-player')).toBeTruthy();
  expect(ui.getByLabelText('Play pentacle-wide.mp4')).toBeTruthy();
  fireEvent.press(ui.getByTestId('a-video-play'));
  expect(ui.queryByTestId('b-video-player')).toBeNull();
  expect(page(ui, 'a').source.html).toContain('start=12');
});

test('410 says "No longer stored" with no play and no Save; 503, 404, 401 and no answer say "Not available right now"', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui, 'a', 'gone');
  expect(ui.getByText('No longer stored')).toBeTruthy();
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  expect(ui.queryByTestId('a-video-save')).toBeNull();
  fireEvent.press(ui.getByTestId('a-video-play'));
  expect(ui.queryByTestId('a-video-player')).toBeNull();

  const away = render(<AttachmentBubble {...base} attachment={other} testID="b" />);
  fireEvent.press(away.getByTestId('b-video-play'));
  send(away, 'b', 'away');
  expect(away.getByText('Not available right now')).toBeTruthy();
  // The next tap tries again.
  fireEvent.press(away.getByTestId('b-video-play'));
  expect(away.getByTestId('b-video-player')).toBeTruthy();
});

test('no connection to the Web host is "Not available right now" and makes no web view', () => {
  mockPolicy = null;
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  expect(ui.getByText('Not available right now')).toBeTruthy();
});

test('a film that cannot be played here keeps Save', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui, 'a', 'unplayable');
  expect(ui.getByText('Cannot be played here')).toBeTruthy();
  expect(ui.getByTestId('a-video-save')).toBeTruthy();
});

test('when iOS ends the web view process the bubble is its still with a play button again', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui, 'a', 'playing', 3);
  act(() => { page(ui, 'a').onContentProcessDidTerminate({ nativeEvent: {} }); });
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  expect(ui.getByLabelText('Play pentacle-wide.mp4')).toBeTruthy();
});

test('a recording wins: it pauses the film, and a tap during it starts nothing', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui, 'a', 'playing', 2);
  act(() => { mockRecording = true; mockRecorderListeners.forEach(listener => listener({ status: 'recording' })); });
  expect(mockInject).toHaveBeenCalledWith(expect.stringContaining('filmPause'));
  const second = render(<AttachmentBubble {...base} attachment={other} testID="b" />);
  fireEvent.press(second.getByTestId('b-video-play'));
  expect(second.queryByTestId('b-video-player')).toBeNull();
});

test('going to the background pauses the film; nothing starts by itself afterwards', () => {
  const listeners: ((state: string) => void)[] = [];
  const spy = jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    listeners.push(listener as (state: string) => void); return { remove: jest.fn() } as never;
  });
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  act(() => listeners.forEach(listener => listener('background')));
  expect(mockInject).toHaveBeenCalledTimes(1);
  act(() => listeners.forEach(listener => listener('active')));
  expect(mockInject).toHaveBeenCalledTimes(1);
  spy.mockRestore();
});

test('unmounting the chat removes the player', () => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  ui.unmount();
  const again = render(<AttachmentBubble {...base} attachment={other} testID="b" />);
  fireEvent.press(again.getByTestId('b-video-play'));
  expect(again.getByTestId('b-video-player')).toBeTruthy();
});

test('a film remembered as away is asked about once when a chat holding it opens', async () => {
  rememberFilm(film.upload_id, 'away');
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  expect(ui.getByText('Not available right now')).toBeTruthy();
  await waitFor(() => expect(ui.getByText('1:00 · 33 MB')).toBeTruthy());
  expect(global.fetch).toHaveBeenCalledTimes(1);
  expect(global.fetch).toHaveBeenCalledWith(`${ORIGIN}/api/chat/video/${film.upload_id}`, expect.objectContaining({ method: 'HEAD' }));
});

test('Save hands the film to the save path once and shows gone when the host says 410', async () => {
  mockSave.mockRejectedValueOnce(Object.assign(new Error('gone'), { code: 'film_gone' }));
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-save'));
  await waitFor(() => expect(ui.getByText('No longer stored')).toBeTruthy());
  expect(mockSave).toHaveBeenCalledTimes(1);
  expect(mockSave.mock.calls[0][0]).toMatchObject({ upload_id: film.upload_id, size: film.size });
});

test.each(['loading','playing'])('capture releases the mounted %s player until a new tap', state => {
  const ui = render(<AttachmentBubble {...base} attachment={film} testID="a" />);
  fireEvent.press(ui.getByTestId('a-video-play'));
  if (state==='playing') send(ui,'a','playing',9);
  const previous = page(ui,'a');
  act(() => { mockRecording=true; mockRecorderListeners.forEach(listener=>listener({status:'recording'})); });
  expect(ui.queryByTestId('a-video-player') === null).toBe(true);
  fireEvent.press(ui.getByTestId('a-video-play'));
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  act(() => { mockRecording=false; mockRecorderListeners.forEach(listener=>listener(null)); });
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  fireEvent.press(ui.getByTestId('a-video-play'));
  const next = page(ui,'a').source;
  expect(next).not.toBe(previous.source);
  if (state==='playing') expect(next.html).toContain('start=9');
  act(()=>previous.onContentProcessDidTerminate({nativeEvent:{}}));
  expect(page(ui,'a').source).toBe(next);
});

test('background releases the mounted player and foreground waits for a tap', () => {
  const listeners: ((state: string) => void)[] = [];
  const spy = jest.spyOn(AppState,'addEventListener').mockImplementation((_type,listener)=>{
    listeners.push(listener as (state:string)=>void); return {remove:jest.fn()} as never;
  });
  try {
    const ui=render(<AttachmentBubble {...base} attachment={film} testID="a" />);
    fireEvent.press(ui.getByTestId('a-video-play'));
    send(ui,'a','playing',5);
    act(()=>listeners.forEach(listener=>listener('background')));
    expect(ui.queryByTestId('a-video-player') === null).toBe(true);
    fireEvent.press(ui.getByTestId('a-video-play'));
    act(()=>listeners.forEach(listener=>listener('active')));
    expect(ui.queryByTestId('a-video-player')).toBeNull();
    fireEvent.press(ui.getByTestId('a-video-play'));
    expect(page(ui,'a').source.html).toContain('start=5');
  } finally { spy.mockRestore(); }
});

jest.mock('@react-navigation/native',()=>({
  NavigationContext:require('react').createContext(undefined), useIsFocused:()=>true,
}));
jest.mock('../src/components/threads/ThreadStatusViews',()=>({ThreadStatusView:()=>null}));

test('opening Status releases playback without unmounting the retained conversation', () => {
  const {ThreadStatusDetail} = require('../src/components/threads/ThreadStatusDetail') as typeof import('../src/components/threads/ThreadStatusDetail');
  const status = {scope:{threadId:'thread-a',reader:undefined,boundary:'fixture',binding:'ledger'},read:jest.fn(async()=>{})};
  const unmount = jest.fn();
  function Conversation() {
    React.useEffect(()=>()=>{unmount();},[]);
    return <AttachmentBubble {...base} attachment={film} testID="a" />;
  }
  const view=(visible:boolean)=><ThreadStatusDetail status={status} statusVisible={visible} laneColor="#444"
    titleHeader={null} sourceHeader={null} onStatusVisibleChange={jest.fn()} conversation={()=><Conversation />} />;
  const ui=render(view(false));
  fireEvent.press(ui.getByTestId('a-video-play'));
  send(ui,'a','playing',7);
  ui.rerender(view(true));
  expect(unmount).not.toHaveBeenCalled();
  expect(ui.queryByTestId('a-video-player',{includeHiddenElements:true}) === null).toBe(true);
  ui.rerender(view(false));
  expect(ui.queryByTestId('a-video-player')).toBeNull();
  fireEvent.press(ui.getByTestId('a-video-play'));
  expect(page(ui,'a').source.html).toContain('start=7');
});
