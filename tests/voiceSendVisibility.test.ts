// A sent voice message is on screen the whole time, in its true state, and reads Failed only when
// it failed (operator, 2026-11-16). Drives the real voice delivery and stream over the synthetic
// socket and reads the rows the chat screen assembles after every step.
import { connect, retain, flush, origin, originId } from './helpers/outboxTransport';
import React from 'react';
import { render } from '@testing-library/react-native';
import { ASSISTANT_STREAM_ID } from '../src/services/assistantIdentity';
import * as voice from '../src/services/voiceDelivery';
import { assembleChatRows, hostChrome, TranscriptRow } from '../app/pentacle/session/[streamId]';
import { voiceSendNeedsAttention } from '../src/services/voiceSendStatus';
import { selectSessionDetail } from 'pentacle-chat-core';

jest.mock('expo-constants', () => require('./helpers/stubs/expoConstants.cjs'));
jest.mock('expo-router', () => require('./helpers/mocks/expoRouter').makeMock());
jest.mock('@expo/vector-icons/FontAwesome', () => 'FontAwesome');
jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ bottom: 0, left: 0, right: 0, top: 0 }) }));
jest.mock('expo-clipboard', () => ({}));
jest.mock('expo-secure-store', () => ({
  deleteItemAsync: jest.fn(),
  getItemAsync: jest.fn().mockResolvedValue(null),
  setItemAsync: jest.fn(),
}));

type Journey = Awaited<ReturnType<typeof connect>>;
function screen(j: Journey) {
  const takes = j.voiceDelivery.snapshot().takes;
  const detail = selectSessionDetail(j.stream.getPentacleStreamState(), originId);
  const rows = assembleChatRows({events:detail?.transcriptItems ?? [], takes})
    .filter((row) => row.isUser);
  return {
    rows: rows.length,
    failed: takes.some((take) => voiceSendNeedsAttention(take, Date.now())),
    caption: rows.find((row) => !row.id.startsWith('voice:'))?.receiptCaption,
  };
}

describe('server-owned voice send', () => {
  test.each(['early', 'late'])('voice row continuity with %s server text and repeated status', async arrival => {
    jest.doMock('react', () => React);
    const j = await connect(undefined, true);
    const delivery = jest.spyOn(voice, 'useVoiceDelivery');
    try {
      const take = await retain(j);
      await j.voiceDelivery.send(take.recordingId);
      const seen = [];
      for (const phase of ['in_flight', 'committed', 'proved', 'proved', 'landed']) {
        j.socket.outboundState = phase === 'landed' ? 'proved' : phase;
        j.socket.receiptState = phase === 'landed' ? 'landed' : 'accepted';
        if (phase === (arrival === 'early' ? 'committed' : 'proved')) j.socket.outboundDisplayText = 'Voice note';
        await j.voiceDelivery.drain();
        await flush();
        const live = j.voiceDelivery.snapshot();
        delivery.mockReturnValue(live);
        const events = selectSessionDetail(j.stream.getPentacleStreamState(), originId)?.transcriptItems;
        const rows = assembleChatRows({events, takes:live.takes}).filter(row => row.isUser);
        expect(rows).toHaveLength(1);
        const view = render(React.createElement(TranscriptRow, {item:rows[0], streamId:originId, chrome:hostChrome('hosta')}));
        seen.push([phase, view.queryAllByTestId('voice-bubble').length, view.queryAllByText('Voice note').length]);
        view.unmount();
      }
      expect(j.voiceDelivery.snapshot().takes).toHaveLength(0);
      expect(j.socket.sends()).toHaveLength(0);
      expect(j.socket.frames('upload_blob_init')).toHaveLength(1);
      if (process.env.SHOW_VOICE_ROW_FRAMES === '1') console.info('Server phase, waves, words', JSON.stringify(seen));
      expect(seen).toEqual([['in_flight', 1, 0], arrival === 'early' ? ['committed', 0, 1] : ['committed', 1, 0],
        ['proved', 0, 1], ['proved', 0, 1], ['landed', 0, 1]]);
    } finally { delivery.mockRestore(); j.cleanup(); }
  });

  test('one row from Sending through landed, never Failed, Queued when the daemon queued it', async () => {
    const j = await connect(undefined, true);
    const take = await retain(j);
    const seen: Record<string, ReturnType<typeof screen>> = {};
    const step = async (label: string, change: () => void | Promise<void>) => {
      await change(); await j.voiceDelivery.drain(); await flush(); seen[label] = screen(j);
    };
    await step('sending', () => j.voiceDelivery.send(take.recordingId));
    await step('in flight', () => { j.socket.outboundState = 'in_flight'; });
    await step('committed', () => { j.socket.outboundState = 'committed'; });
    await step('proved, receipt pending', () => { j.socket.outboundState = 'proved'; j.socket.receiptState = 'accepted'; });
    await step('landed and queued', () => { j.socket.receiptState = 'landed'; j.socket.receiptReason = 'provider_queued'; });
    for (const [label, state] of Object.entries(seen)) expect({ label, rows: state.rows, failed: state.failed }).toEqual({ label, rows: 1, failed: false });
    expect(j.voiceDelivery.snapshot().takes).toEqual([]);
    expect(seen['landed and queued'].caption).toBe('queued');
    j.cleanup();
  });
});

describe('client-owned voice send', () => {
  test('reads Sending, not Failed, between the send frame and its result', async () => {
    const j = await connect(undefined, false);
    const take = await retain(j);
    const sending = j.voiceDelivery.send(take.recordingId);
    await flush();
    expect(j.socket.sends()).toHaveLength(1);
    expect(screen(j).failed).toBe(false);
    const sent = j.socket.sends()[0];
    j.socket.message({ type: 'send.result', request_id: sent.request_id, to_stream_id: originId, delivery: 'landed' });
    await sending; await flush();
    expect(screen(j)).toMatchObject({ failed: false });
    j.cleanup();
  });

  test.each([originId, ASSISTANT_STREAM_ID, 'hostb:other'])('only retained voice owns delivery controls on %s', async streamId => {
    jest.doMock('react', () => React);
    const j = await connect(streamId === ASSISTANT_STREAM_ID ? [{...origin, stream_id:streamId}] : undefined, false);
    const withImage = streamId !== ASSISTANT_STREAM_ID;
    const take = await retain(j, {streamId, withImage});
    const delivery = jest.spyOn(voice, 'useVoiceDelivery');
    const controls = () => {
      const live = j.voiceDelivery.snapshot();
      delivery.mockReturnValue(live);
      const events = selectSessionDetail(j.stream.getPentacleStreamState(), streamId)?.transcriptItems;
      const rows = assembleChatRows({events, takes: live.takes.filter(t => t.streamId === streamId)}).filter(row => row.isUser);
      expect(rows).toHaveLength(1);
      expect(rows[0].text).toBe(withImage ? 'Photo note\nspoken detail' : 'spoken detail');
      expect(rows[0].attachments?.length ?? 0).toBe(withImage ? 1 : 0);
      const view = render(React.createElement(TranscriptRow, {item: rows[0], streamId, chrome:hostChrome('hosta'),
        onRetry: jest.fn(), onDiscard: jest.fn()}));
      const ids = view.queryAllByTestId(/^(voice|user)-send-(sending|failed|retry|discard)$/).map(node => node.props.testID).sort();
      view.unmount();
      return ids;
    };
    try {
      const sending = j.voiceDelivery.send(take.recordingId);
      await flush();
      expect(j.socket.sends()).toHaveLength(1);
      const pending = controls();
      const sent = j.socket.sends()[0];
      j.socket.message({type:'send.result', request_id:sent.request_id, to_stream_id:streamId, delivery:'not_landed', state:'not_landed'});
      await sending; await flush();
      expect(screen(j).failed).toBe(true);
      expect([pending, controls()]).toEqual([['voice-send-sending'], ['voice-send-discard', 'voice-send-failed', 'voice-send-retry']]);
    } finally { delivery.mockRestore(); j.cleanup(); }
  });
});
