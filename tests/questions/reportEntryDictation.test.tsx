import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import ReportEntry from '../../src/components/questions/typed/ReportEntry';
import { Dictation } from '../../src/services/questionDictation';

// The comment box with the real dictation class: only the recorder, upload and transcription are stand-ins.
let mockDictation: Dictation;
jest.mock('../../src/services/questionDictation', () => ({
  ...jest.requireActual('../../src/services/questionDictation'),
  productionDictation: () => mockDictation,
}));

let transcribe: () => Promise<{ text: string }>;
beforeEach(() => {
  transcribe = async () => ({ text: 'spoken words' });
  mockDictation = new Dictation({
    engine: () => ({
      mime: 'audio/mp4',
      requestPermission: async () => 'granted',
      start: async () => undefined,
      stop: async () => ({ uri: 'file:///take.m4a', durationMs: 2000 }),
      discard: async () => undefined,
      poll: () => ({ level: 0.2, durationMs: 0 }),
    }),
    context: () => ({ serverIdentity: 'srv', credentialId: 'cred', origin: { streamId: 'home:assistant', generation: 'g1', label: 'Assistant' } }),
    recorderBusy: () => false,
    inspect: async () => ({ bytes: 100, sha256: 'b'.repeat(64) }),
    upload: async ({ take, store }: any) => {
      await store.checkpointUpload(take.recordingId, { nextOffset: 100, complete: true, blobSha: 'b'.repeat(64) });
      return { blob_sha: 'b'.repeat(64) };
    },
    transcribe: () => transcribe(),
    now: () => 1000,
    uuid: () => '11111111-1111-4111-8111-111111111111',
  } as any);
});

const flush = async () => { for (let i = 0; i < 6; i += 1) await Promise.resolve(); };
const press = async (id: string) => { await act(async () => { fireEvent.press(screen.getByTestId(id)); await flush(); }); };
const field = () => screen.getByTestId('report-review-field');

function mount(onSend: jest.Mock, initial?: string) {
  render(<ReportEntry disabled={false} onCancel={jest.fn()} onSend={onSend}
    inline={initial === undefined ? undefined : { initial, onDraft: jest.fn() }} />);
}
async function typeThenSpeak(text: string) {
  if (text) fireEvent.changeText(field(), text);
  await press('report-review-mic');
  expect(screen.getByTestId('voice-recording-strip')).toBeTruthy();
  await press('report-review-send');
}

it('sends the typed words and the spoken words together', async () => {
  const onSend = jest.fn(async () => undefined);
  mount(onSend);
  await typeThenSpeak('Typed part ');
  expect(onSend.mock.calls).toEqual([['Typed part spoken words']]);
});

it('sends the typed words when the recording was silent', async () => {
  transcribe = async () => ({ text: '   ' });
  const onSend = jest.fn(async () => undefined);
  mount(onSend);
  await typeThenSpeak('Only typed');
  expect(onSend.mock.calls).toEqual([['Only typed']]);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('sends nothing for a silent recording into an empty box', async () => {
  transcribe = async () => ({ text: '' });
  const onSend = jest.fn(async () => undefined);
  mount(onSend);
  await typeThenSpeak('');
  expect(onSend).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('Nothing was recognized.');
});

it('keeps the typed words and sends nothing when transcription fails', async () => {
  transcribe = async () => { throw Object.assign(new Error('x'), { code: 'transcribe_failed' }); };
  const onSend = jest.fn(async () => undefined);
  mount(onSend);
  await typeThenSpeak('Keep me');
  expect(onSend).not.toHaveBeenCalled();
  expect(screen.getByRole('alert')).toHaveTextContent('Transcription failed. Try again.');
  expect(field().props.value).toBe('Keep me');
});

it('keeps the typed and spoken words in the box when the send fails', async () => {
  const onSend = jest.fn(async () => { throw new Error('Could not save. Try again.'); });
  mount(onSend);
  await typeThenSpeak('Typed part');
  expect(onSend.mock.calls).toEqual([['Typed part spoken words']]);
  expect(screen.getByRole('alert')).toHaveTextContent('Could not save. Try again.');
  expect(field().props.value).toBe('Typed part spoken words');
});

it('adds the spoken words to the comment being edited', async () => {
  const onSend = jest.fn(async () => undefined);
  mount(onSend, 'Existing comment');
  await typeThenSpeak('');
  expect(onSend.mock.calls).toEqual([['Existing comment spoken words']]);
});
