import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { Alert, StyleSheet } from 'react-native';
import ThreadsScreen from '../app/(tabs)/threads';
import { agentName, readReplacement } from '../src/services/threadReplace';
import { threadChatDraftKey } from '../src/services/threadSendProtocol';
import { draftText, setDraft } from '../src/services/composerDrafts';
import { hasStagedAttachments, setStagedAttachments } from '../src/services/composerAttachments';

const mockData = require('../pentacle-chat-core/tests/fixtures/thread-wire-v1.json');
const mockSocket = { ready: true, socketGeneration: 1, scopeGeneration: 1, credentialId: 'first', serverIdentity: 'ws://fixture' };
const mockRead = jest.fn();
const mockManage = jest.fn();
let mockUuid = 0;
const mockState = { threadIntents: [], threadDrafts: {} as Record<string, string>, threadDraftRevisions: {} as Record<string, string> };
const mockBinding = { isCurrent: () => true, snapshot: () => mockState, retryRestores: async () => {}, clearDraftIfRevision: async () => false,
  coordinator: { pending: async () => ({ items: [], complete: true }) },
  setDraft: async (text: string, revision: string) => { mockState.threadDrafts[mockData.show.thread_id] = text; mockState.threadDraftRevisions[mockData.show.thread_id] = revision; } };
const mockCatalog = { catalog_version: 'v1', schema_version: 2, profiles: { desktop_manual: { codex: ['gpt-6.3-astra', 'high'], claude: ['claude-fable-5', 'high'] } },
  models: { codex: { 'gpt-6.3-astra': { efforts: ['high', 'max'] } }, claude: { 'claude-fable-5': { efforts: ['high'] } } } };
const mockActions = { getSpawnCatalog: async () => mockCatalog, getAccountStatus: async () => ({
  accounts: ['ours', 'spare'].map(alias => ({ host: 'host-a', provider: 'codex', alias, active: true, enabled: true, health: 'healthy' })),
  defaults: [{ host: 'host-a', provider: 'codex', alias: 'ours' }] }) };
jest.mock('pentacle-chat-core', () => ({ ...jest.requireActual('pentacle-chat-core'), selectMachineStatusList: () => mockMachines }));
const mockMachines = [{ host: 'host-a', title: 'First', online: true }];
jest.mock('../src/services/spawnCatalog', () => ({ ...jest.requireActual('../src/services/spawnCatalog'), validateSpawnCatalog: (value: unknown) => value }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 59, bottom: 34, left: 0, right: 0 }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true, useNavigation: () => ({}) }));
jest.mock('expo-modules-core', () => ({ ...jest.requireActual('expo-modules-core'), uuid: { v4: () => String(++mockUuid) } }));
jest.mock('../src/services/pentacleStream', () => ({
  returnUnsentMessages: () => () => undefined,
  voiceTransportSnapshot: () => mockSocket, subscribeVoiceTransport: () => () => {}, observePentacleStream: () => () => {},
  subscribeAssistantOriginsChanged: () => () => {},
  selectStreamEventsLoadState: () => ({ currentGenerationComplete: true }),
  usePentacleStreamSelectorWhen: (_enabled: boolean, select: (state: any) => unknown) => select({ sessions: [{ ...mockLead, session_generation: 'one', host: 'host-a', model: 'claude-fable-5', effort: 'high' }], notifications: [], workLanes: null }),
  useThreadLaneInventoryCurrent: () => false,
  readThreadLedger: (...args: unknown[]) => mockRead(...args),
  manageThread: (...args: unknown[]) => mockManage(...args),
  readLatestThreadTimeline: async (id: string, requestId: string) => ({ page: await mockRead({ type: 'thread_ledger.timeline', thread: id, full: true }, requestId), coveredConfirmed: new Set<string>() }),
  createThreadSendBinding: async () => mockBinding,
  usePentacleStreamActions: () => mockActions,
  spawnChatThread: jest.fn(),
  bindThreadOpening: async () => ({}),
}));
jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(), getItemAsync: jest.fn().mockResolvedValue(null), setItemAsync: jest.fn(),
}));

const lead = { stream_id: 'fixture:agent', generation: 'one' };
const mockLead = lead;
const id = mockData.show.thread_id;
let service: Record<string, any>;
const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
const refuse = (code: string) => Object.assign(new Error('Thread request unavailable'), { code });

beforeEach(() => {
  service = { title: 'Existing', state: 'open', revision: 'r1', lead, lead_qualifies: true, append_protocol: 'composite_v2', append_target: null, replacement_protocol: 'thread_replace_v1' };
  alert.mockClear();
  mockManage.mockReset();
  mockRead.mockReset().mockImplementation(async (payload: { type: string }) => {
    if (payload.type === 'thread_ledger.thread.list') return { ...mockData.list,
      threads: mockData.list.threads.filter((row: any) => row.thread_id !== id || service.state === 'open').map((row: any) => row.thread_id === id ? { ...row, title: service.title } : row) };
    if (payload.type === 'thread_ledger.thread.show') return { ...mockData.show, ...service };
    if (payload.type === 'thread_ledger.timeline') return mockData.timeline;
    throw new Error('Unavailable');
  });
});

async function open() {
  render(<ThreadsScreen />);
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  return screen.findByTestId('thread-menu-button');
}
const requests = () => mockManage.mock.calls.map(([payload, requestId]) => ({ ...payload, requestId }));

const target = { host: 'host-a', provider: 'codex', model: 'gpt-6.3-astra', effort: 'high', catalog_version: 'v1', resolution_source: 'profile_default', account: 'ours' };
function run(state: string, extra: object = {}) {
  service.replacement = { operation_id: 'op', state, started_at: '2026-01-01T00:00:00Z', elapsed_ms: 8000, target, ...extra };
  if (['failed', 'complete'].includes(state)) service.replacement_protocol = 'thread_replace_v1'; else delete service.replacement_protocol;
}
const row = () => screen.queryByTestId('thread-replace-row');
async function choose() {
  fireEvent.press(await screen.findByLabelText('Thread options'));
  fireEvent.press(screen.getByRole('button', { name: 'Change agent' }));
  expect(screen.queryByTestId('chat-action-sheet')).toBeNull();
  fireEvent.press(await screen.findByTestId('summon-machine-host-a'));
  await screen.findByTestId('summon-model-gpt-6.3-astra');
}

test('an unknown state asks for the desk, and the clock of an operation never goes back', () => {
  const read = (state: string, elapsed_ms = 0, now = 0) => readReplacement({ replacement: { operation_id: `op-${state}`, state, target, elapsed_ms } } as any, now);
  expect(['pausing', 'starting', 'confirming', 'moving', 'closing', 'failed', 'complete', 'recovery', 'new'].map(state => read(state)!.state))
    .toEqual(['running', 'running', 'running', 'running', 'running', 'failed', 'complete', 'desk', 'desk']);
  expect(read('late', 5000, 10_000)!.start).toBe(5000);
  expect(read('late', 5500, 12_000)!.start).toBe(5000);
  expect(agentName('gpt-6.3-astra')).toBe('Astra'); expect(agentName('claude-fable-5')).toBe('Fable 5');
});

test('Change agent is first in Thread options, and the sheet asks for one complete change', async () => {
  await open();
  const labels = screen.getAllByRole('button').map(node => node.props.accessibilityLabel);
  expect(labels).not.toContain('Swap model');
  expect(labels.indexOf('Thread options')).toBe(labels.indexOf('Status') + 1);
  fireEvent.press(screen.getByLabelText('Thread options'));
  expect(screen.getAllByTestId(/^chat-action-(?!sheet)/).map(row => row.props.testID))
    .toEqual(['chat-action-change-agent', 'chat-action-rename', 'chat-action-cancel']);
  fireEvent.press(screen.getByText('Cancel'));
  await choose();
  expect(screen.getAllByText('Swap model').length).toBeGreaterThan(0);
  expect(screen.getByText('From Fable 5 · High')).toBeTruthy();
  fireEvent.changeText(screen.getByLabelText('Optional prompt'), 'Keep it short');
  fireEvent.press(await screen.findByTestId('summon-account-spare'));
  mockManage.mockImplementation(async () => { run('pausing'); });
  expect(screen.getByText('Swap to Astra')).toBeTruthy();
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(requests()).toEqual([{ type: 'thread_ledger.thread.replace.v1', thread_id: id, expected_lead: lead, requestId: expect.any(String),
    target: { ...target, account: 'spare' }, prompt: 'Keep it short' }]);
  await waitFor(() => expect(row()).toBeTruthy());
  expect(screen.getByText(/^Starting Astra 00:0[89]$/)).toBeTruthy();
  fireEvent.press(screen.getByLabelText('Thread options'));
  expect(screen.getByLabelText('Change agent')).toBeDisabled();
  expect(screen.queryByTestId('summon-submit')).toBeNull();
});

test('the open picker says that it covers the conversation, and closing takes that back', async () => {
  const { ThreadAgentMenu } = require('../src/components/threads/ThreadReplace');
  const cover = jest.fn(), actions = { op: null, canStart: true, start: jest.fn(), retry: jest.fn(), dismiss: jest.fn() };
  const view = render(<ThreadAgentMenu title="First" manage={{ canDelete: true, rename: jest.fn(), archive: jest.fn() }} threadId={id} from="Fable 5" replace={actions} onCover={cover} />);
  expect(cover).not.toHaveBeenCalled();
  await choose();
  expect(cover.mock.calls).toEqual([[true]]);
  view.unmount();
  expect(cover.mock.calls).toEqual([[true], [false]]);
});

test('closing the sheet keeps the words and asks nothing', async () => {
  await open(); await choose();
  fireEvent.changeText(screen.getByLabelText('Optional prompt'), 'For later');
  fireEvent.press(screen.getByText('‹ back'));
  fireEvent.press(await screen.findByTestId('summon-machine-host-a'));
  expect((await screen.findByLabelText('Optional prompt')).props.value).toBe('For later');
  expect(mockManage).not.toHaveBeenCalled();
});

test('a refused change says why in the sheet and a new try is a new request; a lost answer repeats the same one', async () => {
  await open(); await choose();
  mockManage.mockRejectedValueOnce(refuse('thread_replacement_unchanged')).mockRejectedValueOnce(new Error('Pentacle command timed out')).mockRejectedValueOnce(refuse('thread_replacement_pending'));
  const submit = async () => { await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); }); };
  await submit(); expect(screen.getByTestId('summon-submit-error')).toHaveTextContent(/already runs with that choice/);
  await submit(); expect(screen.getByTestId('summon-submit-error')).toHaveTextContent(/Could not confirm/);
  await submit(); expect(screen.getByTestId('summon-submit-error')).toHaveTextContent(/already changing its agent/);
  const [first, second, third] = requests().map(item => item.requestId);
  expect(second).not.toBe(first); expect(third).toBe(second);
});

test('a failed change says who is still here, tries again as a new request and can be put away', async () => {
  run('failed', { prompt: 'Keep it short' });
  await open();
  expect(row()).toHaveTextContent('Astra couldn’t start. Fable 5 is still here.Try again');
  mockManage.mockRejectedValueOnce(refuse('thread_revision_conflict'));
  await act(async () => { fireEvent.press(screen.getByLabelText('Try again')); });
  expect(row()).toHaveTextContent(/just changed/);
  mockManage.mockImplementationOnce(async () => { run('starting'); });
  await act(async () => { fireEvent.press(screen.getByLabelText('Try again')); });
  expect(requests()[1]).toEqual({ type: 'thread_ledger.thread.replace.v1', thread_id: id, expected_lead: lead, target, prompt: 'Keep it short', requestId: expect.any(String) });
  await waitFor(() => expect(screen.getByText(/^Starting Astra/)).toBeTruthy());
});

test('× puts a failed change away', async () => {
  run('failed');
  await open();
  mockManage.mockImplementation(async () => { delete service.replacement; });
  await act(async () => { fireEvent.press(screen.getByLabelText('Cancel handoff')); });
  expect(requests()).toEqual([{ type: 'thread_ledger.thread.replace.dismiss.v1', thread_id: id, operation_id: 'op', requestId: expect.any(String) }]);
  await waitFor(() => expect(row() === null).toBe(true));
});

test('an acknowledged dismissal stays hidden while an earlier poll finishes', async () => {
  jest.useFakeTimers();
  run('failed');
  await open();
  const read = mockRead.getMockImplementation()!;
  let resume: (() => void) | undefined;
  mockRead.mockImplementation(async payload => {
    const answer = read(payload);
    if (!resume && payload.type === 'thread_ledger.thread.show') {
      await new Promise<void>(resolve => { resume = resolve; });
    }
    return answer;
  });
  const tick = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  await tick(15_000);
  expect(resume).toBeDefined();
  mockManage.mockImplementationOnce(async () => { delete service.replacement; });
  await act(async () => { fireEvent.press(screen.getByLabelText('Cancel handoff')); });
  expect(mockManage).toHaveBeenCalledTimes(1);
  expect(!!row()).toBe(false);
  await act(async () => { resume!(); });
  expect(!!row()).toBe(false);
  await tick(10);
  run('failed', { operation_id: 'next' });
  await tick(15_000);
  expect(!!row()).toBe(true);
});

test('a change that needs the desk offers no Try again, and without the offer there is no button', async () => {
  run('recovery');
  await open();
  expect(row()).toHaveTextContent(/front desk is checking/);
  expect(screen.queryByLabelText('Try again')).toBeNull();
  delete service.replacement; delete service.replacement_protocol;
  fireEvent.press(screen.getByLabelText('Back to threads'));
  fireEvent.press(await screen.findByLabelText('Open Existing'));
  await screen.findByTestId('thread-status-chip');
  fireEvent.press(screen.getByLabelText('Thread options'));
  expect(screen.queryByLabelText('Change agent')).toBeNull();
});

test('the thread takes the place of the agent’s chat during a change and gives it back after a failure', async () => {
  const { ThreadFixtureBrowser } = require('../src/components/threads/ThreadFixtureBrowser');
  const changes: unknown[] = [];
  service.chat = lead;
  const reader = { show: async () => ({ ...mockData.show, ...service }), timeline: async () => mockData.timeline, status: async () => { throw new Error('Unavailable'); },
    manage: { swapAgent: async () => { run('starting'); delete service.chat; } } };
  jest.useFakeTimers();
  const settle = (ms: number) => act(async () => { await jest.advanceTimersByTimeAsync(ms); });
  render(<ThreadFixtureBrowser threads={[{ id, title: 'Existing', lane: null, mark: 'M2 2', color: '#fff', lightColor: '#000', preview: '', activity: '', activityOrder: 0, messages: [] }]}
    overviews={[]} reader={reader} initialThreadId={id} onComposer={(_id: string, chat: boolean, agents: string[]) => changes.push([chat, agents])} />);
  await settle(100);
  fireEvent.press(screen.getByLabelText('Thread options'));
  expect(screen.getByLabelText('Change agent')).toBeEnabled();
  fireEvent.press(screen.getByLabelText('Cancel'));
  run('starting'); delete service.chat;
  await settle(15_000);
  const opened = [true, [lead.stream_id]], taken = [false, [lead.stream_id]];
  expect(changes).toEqual([opened, taken]);
  expect(row()).toHaveTextContent(/Starting Astra/);
  run('failed'); service.chat = lead;
  await settle(2_100);
  expect(changes).toEqual([opened, taken, opened]);
  jest.useRealTimers();
});

test('the draft and its photo follow the thread, and return to the agent that stayed', async () => {
  service.chat = lead;
  setDraft(lead.stream_id, 'Written before');
  setStagedAttachments(lead.stream_id, [{ uri: 'file:///photo.jpg' } as any]);
  await open();
  await choose();
  mockManage.mockImplementationOnce(async () => { run('starting'); delete service.chat; });
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  const input = await screen.findByDisplayValue('Written before');
  expect(draftText(lead.stream_id)).toBe('');
  const chat = threadChatDraftKey(id);
  expect(hasStagedAttachments(lead.stream_id) || hasStagedAttachments(chat)).toBe(false);
  fireEvent.changeText(input, 'Written before and after');
  run('failed'); service.chat = lead;
  await waitFor(() => expect(draftText(chat)).toBe('Written before and after'), { timeout: 4000 });
  expect(hasStagedAttachments(chat)).toBe(true);
  expect(mockState.threadDrafts[id]).toBe('');
  setDraft(chat, ''); setStagedAttachments(chat, []);
});

test('Change agent also offers a restart on the current model', async () => {
  await open();
  await choose();
  fireEvent.press(screen.getByTestId('summon-provider-claude'));
  fireEvent.press(await screen.findByTestId('summon-model-claude-fable-5'));
  mockManage.mockImplementation(async () => { run('starting'); });
  await act(async () => { fireEvent.press(screen.getByTestId('summon-submit')); });
  expect(requests()).toEqual([expect.objectContaining({
    expected_lead: lead, target: expect.objectContaining({ model: 'claude-fable-5', effort: 'high' }),
  })]);
});

test('Change agent remains visible but cannot start without a live machine', async () => {
  mockMachines[0].online = false;
  try {
    await open();
    fireEvent.press(screen.getByLabelText('Thread options'));
    const change = screen.getByLabelText('Change agent');
    expect(change).toBeDisabled();
    fireEvent.press(change);
    expect(screen.getByLabelText('Rename thread')).toBeEnabled();
    expect(requests()).toEqual([]);
  } finally { mockMachines[0].online = true; }
});
