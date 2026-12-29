import { OutboxStore } from '../src/services/outboxStore';
import { disk } from './helpers/threadDisk';

const scope = { serverIdentity: 'wss://synthetic.invalid/ws', credentialId: 'sample' };
const streamId = 'hosta:chat';
const text = 'A short note';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

describe.each(['text', 'photo reply'])('%s submission', kind => {
  test.each(['delayed', 'rejected', 'saved first', 'new edit'])('restart with draft write %s', async order => {
    const { io, files, dirs } = disk();
    const store = new OutboxStore(io);
    await store.setScope(scope);
    await store.setDraft(streamId, text);

    // Restart on a copy so recovery cannot help the interrupted writer.
    async function restart() {
      const copy = disk();
      files.forEach((value, path) => copy.files.set(path, value));
      dirs.forEach(path => copy.dirs.add(path));
      const fresh = new OutboxStore(copy.io);
      await fresh.setScope(scope);
      return fresh.snapshot();
    }

    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const write = io.write;
    io.write = async (path, value) => {
      if (JSON.parse(value).kind === 'draft') {
        if (order === 'rejected') throw Error('disk unavailable');
        await gate;
      }
      await write(path, value);
    };
    const draftRevision = store.submitDraft(streamId, text)!;
    if (order === 'saved first') {
      release();
      await store.saveDrafts();
    }
    const frame = { type: 'send', request_id: 'send-1', optimistic_id: 'opt-1', text };
    const entry = { id: 'send-1', createdAt: 1000, streamId, draftRevision, frame };
    const uri = 'file:///picker/image.jpg';
    files.set(uri, 'image');
    const sending = kind === 'text' ? store.put({ ...entry, kind: 'text' }) : store.putPhoto({
      ...entry, kind: 'photo', frame: { ...frame, reply_to: 'question-1' }, operationId: io.uuid(),
      originGeneration: 'g1', committed: false, uploaded: [], attachments: [],
    }, [{ uri, bytes: 5, mimeType: 'image/jpeg', fileName: 'image.jpg', width: 2, height: 2 }]);
    const result = sending.then(() => 'saved', () => 'failed');
    await tick();
    const editing = order === 'new edit' ? store.setDraft(streamId, 'New words') : undefined;
    if (order !== 'saved first') {
      const interrupted = await restart();
      expect(interrupted.drafts[streamId]).toBe(text);
      expect(interrupted.entries).toHaveLength(0);
    }
    release();
    await editing;
    expect(await result).toBe(order === 'rejected' ? 'failed' : 'saved');
    await tick();
    const after = await restart();
    expect(after.entries).toHaveLength(order === 'rejected' ? 0 : 1);
    expect(after.drafts[streamId]).toBe(order === 'new edit' ? 'New words' : order === 'rejected' ? text : '');
  });
});
