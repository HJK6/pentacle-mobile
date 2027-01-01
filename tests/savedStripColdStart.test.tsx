// A cold start in the order of the phone: the screen asks for the connection before the sign-in is read from the key store.
// The phone notes then that it is not signed in. That note must not hide the saved threads once the sign-in is there.
import { agent, entry, homeSession, mockDisk, mockKeychain, envelope, open, page, phone, row, said, saidAtHome, threadId, TOKEN } from './helpers/savedThreadsPhone';
import React from 'react';
// Without its own cleanup, which waits on timers that this suite replaces.
import { act, cleanup, render, screen, within } from '@testing-library/react-native/pure';
import { carriesText } from './helpers/carriesText';
import { flush } from './helpers/outboxTransport';

jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
// Its endless animation never ends here.
jest.mock('../src/components/ArcaneAtoms', () => ({ ...jest.requireActual('../src/components/ArcaneAtoms'), Spinner: () => null }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('../modules/pentacle-message-text', () => ({ __esModule: true, default: 'MessageTextNativeBoundary', selectionHostView: () => 'SelectionHostBoundary' }));
const mockNavigation = { getState: () => undefined, goBack: () => undefined };
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => mockNavigation }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());

const a = threadId('a'), b = threadId('b');
const original = global.WebSocket;
let app: Awaited<ReturnType<typeof open>>;

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.parse('2026-12-28T14:05:00Z'), doNotFake: ['setImmediate', 'clearImmediate'] });
  jest.doMock('react', () => React);
  mockDisk.clear(); mockKeychain.clear();
  mockKeychain.set(TOKEN, envelope());
  phone.state = 'active';
  // The earlier run: two threads listed and opened, then the app was closed.
  app = await open([homeSession(), agent()], [saidAtHome(1, 'Hello from Home'), said(2, 'Saved answer of the lead')]);
  await app.listed([row(a, { title: 'Agent thread' }), row(b, { title: 'Record thread' })]);
  app.saved.hold(a, { chat: { stream_id: 'hosta:lead', generation: 'one' } });
  app.saved.hold(b, { pages: [page(entry(b, 'Saved words of the record'))] });
  app.turn('background');
  app.end();
  phone.state = 'active';
  // Under jest the stream connects without a sign-in. A phone does not.
  const { NODE_ENV } = process.env;
  Object.assign(process.env, { NODE_ENV: 'development' });
  try { app = await open(); } finally { Object.assign(process.env, { NODE_ENV }); }
});
afterEach(() => { cleanup(); app.end(); jest.useRealTimers(); global.WebSocket = original; });

const show = async () => {
  const Screen = require('../app/(tabs)/assistant').default;
  render(<Screen />);
  await act(flush);
};
const saved = () => within(screen.getByTestId('saved-chat'));

test('the threads stand above the saved messages before the connection is open', async () => {
  await show();
  expect(carriesText(screen.toJSON(), 'Hello from Home')).toBe(true);
  // The socket has not answered: the sign-in is known, and the service has said nothing about it.
  expect(app.socket.readyState).toBe(0);
  expect(app.stream.voiceTransportSnapshot().credentialId).toBeTruthy();
  const strip = saved().getByTestId('latest-threads');
  expect(within(strip).getByText('Agent thread')).toBeTruthy();
});
