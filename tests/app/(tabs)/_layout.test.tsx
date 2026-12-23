import React from 'react';
import { render } from '@testing-library/react-native';
import TabLayout from '../../../app/(tabs)/_layout';
import MachineSigil from '../../../src/components/MachineSigil';

let mockInsets = { top: 0, bottom: 0, left: 0, right: 0 };
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => mockInsets }));
let mockIdentityState = { sessions: [] as any[] };
jest.mock('../../../src/services/pentacleStream', () => ({
  usePentacleStreamSelectorWhen: (_enabled: boolean, selector: any) => selector(mockIdentityState),
  selectOptimisticQuestionAnswerIdentities: () => [],
}));
jest.mock('expo-constants', () => require('../../helpers/stubs/expoConstants.cjs'));
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
const mockTabs = jest.fn();
jest.mock('expo-router', () => {
  const mock = require('../../helpers/mocks/expoRouter').makeMock();
  return { ...mock, Tabs: Object.assign((props: any) => {
    mockTabs(props);
    return props.children;
  }, { Screen: mock.Tabs.Screen }) };
});
jest.mock('../../../src/services/mobileTabsTelemetry', () => ({ logTabPressed: jest.fn() }));
jest.mock('../../../src/hooks/useUnreadNotifications', () => ({
  markRead: jest.fn(), useHasUnreadNotification: jest.fn(() => true),
}));

const config = () => require('expo-router').__mock.tabScreens.mock.calls.map((call: any[]) => call[0]);
const visible = () => config().filter((screen: any) => screen.options.href !== null);

beforeEach(() => { mockIdentityState = { sessions: [{ stream_id: 'home:assistant', host: 'hostc' }] }; require('expo-router').__mock.tabScreens.mockClear(); });

test('The assistant is the initial tab and the five visible tabs have the contract order and labels', () => {
  render(<TabLayout />);
  const initialRouteName = mockTabs.mock.calls[0][0].initialRouteName;
  expect(mockTabs).toHaveBeenCalledWith(expect.objectContaining({ initialRouteName: 'assistant' }));
  expect(visible().map((screen: any) => [screen.name, screen.options.title, screen.options.tabBarLabel])).toEqual([
    [initialRouteName, 'Zephyr', 'ZEPHYR'], ['threads', 'Threads', 'THREADS'],
    ['atlas', 'Atlas', 'ATLAS'], ['dashboards', 'Dashboards', 'DASHBOARDS'], ['settings', 'Settings', 'SETTINGS'],
  ]);
});

test('old surfaces stay registered as hidden route destinations', () => {
  render(<TabLayout />);
  expect(config().filter((screen: any) => screen.options.href === null).map((screen: any) => screen.name).sort())
    .toEqual(['chats', 'personal', 'unified', 'updates']);
});

test('tab icons render the lamp, star map, four tiles, and settings glyph', () => {
  render(<TabLayout />);
  const [assistant, , atlas, dashboards, settings] = visible();
  const lamp = render(assistant.options.tabBarIcon({ color: '#3dff66' }));
  expect(lamp.UNSAFE_getByType(MachineSigil).props).toMatchObject({ kind: 'djinni', size: 22, color: '#3dff66' });
  expect(lamp.queryByTestId('updates-unread-dot')).toBeNull();
  expect(render(atlas.options.tabBarIcon({ color: '#7fa896' })).getByTestId('atlas-tab-stars')).toBeTruthy();
  expect(render(dashboards.options.tabBarIcon({ color: '#7fa896' })).getByTestId('assistant-tab-grid')).toBeTruthy();
  expect(render(settings.options.tabBarIcon({ color: '#7fa896' })).getByText('⊹')).toBeTruthy();
});

test('Threads has its own yarn icon independent of tab position', () => {
  render(<TabLayout />);
  const threads = visible().find((route: any) => route.name === 'threads');
  const icon = render(threads.options.tabBarIcon({ color: '#7fa896' }));
  expect(icon.getByTestId('threads-tab-yarn')).toBeTruthy();
  expect(icon.queryByText('∿')).toBeNull();
});

test('existing tab listeners log their routes while Threads has no listener and none mark notifications read', () => {
  render(<TabLayout />);
  expect(visible().find((screen: any) => screen.name === 'threads').listeners).toBeUndefined();
  visible().filter((screen: any) => screen.name !== 'threads').forEach((screen: any) => screen.listeners.tabPress());
  expect(require('../../../src/services/mobileTabsTelemetry').logTabPressed.mock.calls)
    .toEqual([['assistant'], ['atlas'], ['dashboards'], ['settings']]);
  expect(require('../../../src/hooks/useUnreadNotifications').markRead).not.toHaveBeenCalled();
});

test('a renamed assistant updates the home title and uppercase label without changing tab tint', () => {
  const view = render(<TabLayout />);
  expect(visible()[0].options.title).toBe('Zephyr');
  mockIdentityState = { sessions: [{ stream_id: 'home:assistant', display_name: 'Lews', title: 'Older name', host: 'hostc' }] };
  require('expo-router').__mock.tabScreens.mockClear();
  view.rerender(<TabLayout />);
  const home = visible()[0];
  expect(home.options).toMatchObject({ title: 'Lews', tabBarLabel: 'LEWS' });
  expect(render(home.options.tabBarIcon({ color: '#7fa896' })).UNSAFE_getByType(MachineSigil).props)
    .toMatchObject({ kind: 'djinni', color: '#7fa896', size: 22 });
});

test('the home tab shows no name until the assistant session loads', () => {
  mockIdentityState = { sessions: [] };
  render(<TabLayout />);
  expect(visible()[0].options).toMatchObject({ title: '', tabBarLabel: '', tabBarAccessibilityLabel: 'assistant tab' });
});

test('a loaded name keeps the default tab accessibility label', () => {
  render(<TabLayout />);
  expect(visible()[0].options.tabBarAccessibilityLabel).toBeUndefined();
});

test('a saved Personal tab redirects to the assistant', () => {
  const Personal = require('../../../app/(tabs)/personal').default;
  render(<Personal />);
  expect(require('expo-router').__mock.redirect).toHaveBeenCalledWith('/(tabs)/assistant');
});
