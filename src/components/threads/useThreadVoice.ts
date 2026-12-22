import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { ThreadMediaDraft } from '../../services/threadSendProtocol';
import { dictationMessage, productionDictation, type Dictation } from '../../services/questionDictation';

// Use the shared capture and transcription path without creating a session send.
export function useThreadVoice(enabled: boolean, target: ThreadMediaDraft['target'], onError: (message: string) => void) {
  const owner = useRef<Dictation | null>(null);
  const [listening, setListening] = useState(false);
  const [samples, setSamples] = useState({ levels: [] as number[], seconds: 0, count: 0 });
  function cancel() {
    const take = owner.current;
    owner.current = null;
    setListening(false);
    void take?.cancel();
  }
  useLayoutEffect(() => {
    setListening(false);
    return () => {
      const take = owner.current;
      owner.current = null;
      void take?.cancel();
    };
  }, [enabled, target]);
  useEffect(() => {
    if (!listening) return;
    const timer = setInterval(() => {
      const take = owner.current;
      if (!take) return;
      try {
        const sample = take.poll();
        if (sample.interrupted || sample.capped) throw new Error();
        const seconds = Math.floor(take.elapsedMs() / 1000);
        setSamples(previous => ({levels: [...previous.levels.slice(-45), sample.level], seconds, count: previous.count + 1}));
      } catch {
        cancel();
        onError('Recording stopped. Try again.');
      }
    }, 80);
    return () => clearInterval(timer);
  }, [listening, onError]);
  async function press() {
    if (!enabled) return;
    const take = owner.current ?? productionDictation();
    if (!owner.current && take.listening) {
      onError('A recording is already active.');
      return;
    }
    owner.current = take;
    try {
      if (listening) {
        setListening(false);
        const result = await take.stopWithDuration();
        if (owner.current !== take) return;
        owner.current = null;
        return result;
      }
      await take.start();
      if (owner.current === take) {
        setSamples({levels: [], seconds: 0, count: 0});
        setListening(true);
      }
    } catch (error) {
      if (owner.current === take) {
        cancel();
        onError(dictationMessage(error));
      }
    }
  }
  return { listening, samples, cancel, press };
}
