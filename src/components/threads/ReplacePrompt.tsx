import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Fonts, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { dictationMessage, productionDictation, type Dictation } from '../../services/questionDictation';
import { MicIcon } from '../questions/typed/TypedIcons';
import RecordingStrip from '../voice/RecordingStrip';

export function ReplacePrompt({ value, change, disabled, setBusy }: {
  value: string; change: (text: string) => void; disabled: boolean; setBusy: (busy: boolean) => void;
}) {
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'transcribing'>('idle');
  const [error, setError] = useState('');
  const [samples, setSamples] = useState({ levels: [] as number[], count: 0, seconds: 0 });
  // A new take may reuse the singleton engine. Only the owning take can append words.
  const current = useRef<{ engine: Dictation; stopping: boolean } | null>(null);
  function discard() {
    const take = current.current;
    current.current = null;
    if (take) void take.engine.cancel();
    setBusy(false);
    setPhase('idle');
  }
  useEffect(() => () => {
    const take = current.current;
    current.current = null;
    if (take) void take.engine.cancel();
    setBusy(false);
  }, [setBusy]);
  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => {
      const take = current.current;
      if (!take || take.stopping) return;
      try {
        const status = take.engine.poll();
        if (status.interrupted || status.capped) throw new Error();
        const seconds = Math.floor(take.engine.elapsedMs() / 1000);
        setSamples(s => ({ levels: [...s.levels.slice(-45), status.level], count: s.count + 1, seconds }));
      } catch {
        discard();
        setError('Recording stopped. Try again.');
      }
    }, 80);
    return () => clearInterval(timer);
  }, [phase]);
  async function record() {
    if (disabled || current.current) return;
    setError('');
    let engine: Dictation;
    try { engine = productionDictation(); } catch (error) { setError(dictationMessage(error)); return; }
    const take = { engine, stopping: false };
    current.current = take;
    setBusy(true);
    setPhase('starting');
    try {
      await engine.start();
      if (current.current !== take) return;
      setSamples({ levels: [], count: 0, seconds: 0 });
      setPhase('recording');
    } catch (error) {
      if (current.current !== take) return;
      current.current = null;
      setBusy(false);
      setPhase('idle');
      setError(dictationMessage(error));
    }
  }
  async function finish() {
    const take = current.current;
    if (!take || take.stopping) return;
    take.stopping = true;
    setPhase('transcribing');
    try {
      const words = await take.engine.stop();
      if (current.current === take) change([value, words].filter(Boolean).join(' '));
    } catch (error) {
      if (current.current === take) setError(dictationMessage(error));
    } finally {
      if (current.current === take) {
        current.current = null;
        setBusy(false);
        setPhase('idle');
      }
    }
  }
  return <>
    <View style={s.row}>
      {phase === 'recording'
        ? <RecordingStrip displayLevels={samples.levels} sampleCount={samples.count} durationS={samples.seconds} onDiscard={discard} />
        : <TextInput accessibilityLabel="Optional prompt" placeholder="Optional prompt" multiline
            value={value} onChangeText={change} editable={!disabled && phase === 'idle'}
            style={s.input} placeholderTextColor={Tokens.palette.muted} />}
      {phase === 'idle'
        ? <Pressable accessibilityRole="button" accessibilityLabel="Dictate prompt" disabled={disabled} onPress={record} style={s.button}>
            <MicIcon color={Tokens.palette.green} />
          </Pressable>
        : phase === 'recording'
          ? <Pressable accessibilityRole="button" accessibilityLabel="Finish dictation" onPress={finish} style={s.button}>
              <Text style={s.label}>Done</Text>
            </Pressable>
          : <Pressable accessibilityRole="button" accessibilityLabel="Cancel dictation" onPress={discard} style={s.button}>
              <Text style={s.label}>Cancel</Text>
            </Pressable>}
    </View>
    {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
  </>;
}

const s = themedStyles(() => ({
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: Tokens.palette.line, paddingLeft: 10 },
  input: { flex: 1, maxHeight: 120, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.medium, fontSize: 17 },
  button: { minWidth: 44, minHeight: 44, paddingHorizontal: 10, alignItems: 'center', justifyContent: 'center' },
  label: { color: Tokens.palette.green, fontFamily: Fonts.rajdhani.bold, fontSize: 16 },
  error: { color: Tokens.palette.text, fontSize: 14 },
}));
