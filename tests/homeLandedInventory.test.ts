import {connect, flush, origin} from './helpers/outboxTransport';

test.each([
  {generation: origin.session_generation, failRemoval: false},
  {generation: undefined, failRemoval: false},
  {generation: origin.session_generation, failRemoval: true},
])('Home inventory during removal never resends a landed text ($generation, failure $failRemoval)', async ({generation, failRemoval}) => {
  const streamId = 'home:assistant';
  const home = {...origin, stream_id: streamId, session_generation: generation};
  const j = await connect([home]);
  const fs = require('expo-file-system/legacy');
  const write = fs.writeAsStringAsync.getMockImplementation();
  let release!: () => void;
  const writing = new Promise<void>(resolve => { release = resolve; });
  let closed = false;
  try {
    const text = 'Check the map';
    const id = j.stream.sendTurn(streamId, text);
    const sending = j.stream.sendPentacleMessage({streamId, text, optimisticId: id});
    await flush();
    const [frame] = j.socket.sends();
    expect(frame.msg_id).toBe(id);
    let retiring = false;
    fs.writeAsStringAsync.mockImplementation(async (uri: string, data: string) => {
      if (uri.endsWith('manifest.tmp.json') && JSON.parse(data).removed) {
        retiring = true;
        await writing;
        if (failRemoval) throw new Error('Disk unavailable');
      }
      return write(uri, data);
    });
    j.socket.message({type: 'chat.event', event: {
      ...home, session_id: streamId, kind: 'USER', text, optimistic_id: id,
      timestamp: new Date().toISOString(), daemon_seq: 90,
    }});
    j.socket.message({type: 'send.result', request_id: frame.request_id, delivery: 'landed', to_stream_id: streamId});
    await sending;
    jest.advanceTimersByTime(200);
    await flush();
    expect(retiring).toBe(true);
    j.socket.message({type: 'session.inventory', sessions: [home]});
    await flush();
    release();
    await flush();
    jest.advanceTimersByTime(1000);
    await flush();
    expect(j.socket.sends()).toHaveLength(1);
    const entry = require('../src/services/outboxStore').outboxStore.get(id);
    if (!failRemoval) {
      expect(entry).toBeUndefined();
      return;
    }
    expect(entry.frame).toEqual(frame);
    j.socket.message({type: 'session.inventory', sessions: [home]});
    await flush();
    expect(j.socket.sends()).toHaveLength(1);
    // A restart can recover only the last durable record. It must keep its identity.
    j.cleanup();
    closed = true;
    const fresh = await connect([home]);
    try {
      await flush();
      expect(fresh.socket.sends()).toEqual([frame]);
    } finally {
      fresh.cleanup();
    }
  } finally {
    release();
    fs.writeAsStringAsync.mockImplementation(write);
    if (!closed) j.cleanup();
  }
});
