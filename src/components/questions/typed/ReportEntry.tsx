import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Fonts } from '../../../../constants/Colors';
import { cosmic, livePalette, themedStyles } from '../../../../constants/themes';
import { dictationMessage, productionDictation, type Dictation } from '../../../services/questionDictation';
import RecordingStrip from '../../voice/RecordingStrip';
import { MicIcon } from './TypedIcons';

type Props = {
  reject?: boolean;
  inline?: { initial?: string; onDraft: (text: string, busy: boolean) => void };
  disabled: boolean;
  onCancel: () => void;
  onSend: (text: string) => Promise<void>;
};

// A take belongs to this field. A transcript never enters the chat composer or a durable draft.
export default function ReportEntry({ reject, disabled, onCancel, onSend, inline }: Props) {
  const [draft, setDraft] = useState(inline?.initial ?? '');
  const [phase, setPhase] = useState<'idle' | 'starting' | 'recording' | 'sending'>('idle');
  const [error, setError] = useState('');
  const [samples, setSamples] = useState({ levels: [] as number[], count: 0, seconds: 0 });
  const take = useRef<Dictation | null>(null);
  const alive = useRef(true);
  const busy = useRef(false);
  const latest = useRef({ onSend, disabled });
  latest.current = { onSend, disabled };
  function discard() {
    const engine = take.current;
    take.current = null;
    if (engine) void engine.cancel();
    busy.current = false;
    if (alive.current) setPhase('idle');
  }
  useEffect(() => {
    alive.current = true;
    return () => { alive.current = false; discard(); };
  }, []);
  useEffect(() => {
    if (phase !== 'recording') return;
    const timer = setInterval(() => {
      const engine = take.current;
      if (!engine) return;
      try {
        const status = engine.poll();
        if (status.interrupted || status.capped) throw new Error('Recording stopped');
        const seconds = Math.floor(engine.elapsedMs() / 1000);
        setSamples(s => ({ levels: [...s.levels.slice(-45), status.level], count: s.count + 1, seconds }));
      } catch {
        discard();
        setError('Recording stopped. Try again.');
      }
    }, 80);
    return () => clearInterval(timer);
  }, [phase]);

  const start = async () => {
    if (busy.current || take.current || disabled) return;
    busy.current = true;
    setError('');
    setPhase('starting');
    try {
      const engine = productionDictation();
      take.current = engine;
      await engine.start();
      if (!alive.current || take.current !== engine) return;
      setSamples({ levels: [], count: 0, seconds: 0 });
      setPhase('recording');
    } catch (failure) {
      if (alive.current) { take.current = null; setError(dictationMessage(failure)); setPhase('idle'); }
    } finally { busy.current = false; }
  };
  const onDraft = inline?.onDraft;
  useEffect(() => {
    onDraft?.(draft, phase !== 'idle');
  }, [draft, phase, onDraft]);
  const recording = phase === 'recording';
  const canSend = !disabled && (recording || (phase === 'idle' && !!draft.trim()));
  const send = async () => {
    if (!canSend || busy.current) return;
    busy.current = true;
    setError('');
    setPhase('sending');
    const engine = take.current;
    const typed = draft.trim();
    try {
      let words = typed;
      if (engine) {
        // Speech joins what was typed. A silent take still sends the typed words; any other failure sends nothing.
        const spoken = await engine.stop().catch((failure: unknown) => {
          if (typed && (failure as { code?: string } | null)?.code === 'nothing_recognized') return '';
          throw failure;
        });
        if (!alive.current || take.current !== engine) return;
        words = [typed, spoken].filter(Boolean).join(' ');
        // In the box before sending, so a failed send keeps the spoken words too.
        setDraft(words);
      }
      take.current = null;
      if (latest.current.disabled) throw new Error('Report changed. Try again.');
      await latest.current.onSend(words);
    } catch (failure) {
      if (alive.current) {
        setError(take.current ? dictationMessage(failure) : failure instanceof Error ? failure.message : 'Please try again.');
        take.current = null;
      }
    } finally {
      busy.current = false;
      if (alive.current) setPhase('idle');
    }
  };
  if (inline) return (
    <View onTouchStart={e => e.stopPropagation()}>
      <View style={entry.row}>
        {recording ? <RecordingStrip displayLevels={samples.levels} sampleCount={samples.count}
          durationS={samples.seconds} onDiscard={discard} /> :
          <TextInput testID="report-review-field" multiline autoFocus style={entry.field} value={draft}
            placeholder="Comment" placeholderTextColor={livePalette.muted} editable={phase === 'idle'}
            onChangeText={setDraft} onKeyPress={e => {
              if (e.nativeEvent.key === 'Escape' && !draft.trim() && phase === 'idle') onCancel();
            }} />}
        {phase === 'idle' ? <Pressable testID="report-review-mic" accessibilityLabel="Record" accessibilityRole="button"
          disabled={disabled} onPress={start} style={entry.icon}><MicIcon size={17} color={livePalette.muted} /></Pressable> : null}
        <Pressable testID="report-review-send" accessibilityRole="button" accessibilityLabel="Send comment"
          disabled={!canSend} onPress={send} style={[entry.icon, entry.send, !canSend && s.off]}>
          <Text style={entry.arrow}>{phase === 'sending' ? '…' : '↑'}</Text>
        </Pressable>
      </View>
      {error ? <Text accessibilityRole="alert" style={entry.error}>{error}</Text> : null}
    </View>
  );
  return (
    <View style={s.stack}>
      {recording ? <View style={s.recording}>
        <RecordingStrip displayLevels={samples.levels} sampleCount={samples.count} durationS={samples.seconds} onDiscard={discard} />
      </View> : <TextInput testID="report-review-field" multiline style={s.input} value={draft}
        placeholder={reject ? 'Why you are rejecting it' : 'Add a comment'} placeholderTextColor={cosmic.palette.muted}
        editable={phase === 'idle'} onChangeText={setDraft} />}
      {error ? <Text accessibilityRole="alert" style={s.error}>{error}</Text> : null}
      <View style={s.row}>
        {reject ? <Pressable testID="report-review-cancel" onPress={onCancel} hitSlop={8}><Text style={s.cancel}>Cancel</Text></Pressable> : null}
        <View style={{ flex: 1 }} />
        {phase === 'idle' ? <Pressable testID="report-review-mic" accessibilityLabel="Record" accessibilityRole="button"
          disabled={disabled} onPress={start} style={s.mic}><MicIcon color={cosmic.palette.green} /></Pressable> : null}
        <Pressable testID="report-review-send" accessibilityRole="button" disabled={!canSend} onPress={send}
          style={[s.button, reject && s.reject, !canSend && s.off]}>
          <Text style={[s.label, reject && s.rejectText]}>{phase === 'sending' ? 'Sending…' : reject ? 'Reject' : 'Comment'}</Text>
        </Pressable>
      </View>
    </View>
  );
}
// The report viewer always uses Cosmic, even when its parent card uses the light theme.
const s = StyleSheet.create({
  stack: { gap: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  input: { color: cosmic.palette.text, fontFamily: Fonts.rajdhani.medium, fontSize: 16, paddingHorizontal: 12,
    paddingVertical: 10, minHeight: 46, maxHeight: 112, borderRadius: 10, borderColor: cosmic.palette.line, borderWidth: 1 },
  recording: { height: 46, flexDirection: 'row', borderWidth: 1, borderColor: cosmic.palette.green, paddingRight: 10 },
  mic: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, borderColor: cosmic.palette.green, justifyContent: 'center', alignItems: 'center' },
  button: { backgroundColor: cosmic.palette.green, borderRadius: 8, paddingHorizontal: 16, minHeight: 40, justifyContent: 'center' },
  reject: { backgroundColor: cosmic.palette.red },
  label: { fontFamily: Fonts.rajdhani.bold, fontSize: 16, color: cosmic.palette.onAccent },
  rejectText: { color: cosmic.palette.onMedia },
  cancel: { color: cosmic.palette.muted, fontFamily: Fonts.rajdhani.bold, fontSize: 16 },
  error: { color: cosmic.palette.red, fontSize: 14 },
  off: { opacity: 0.4 },
});

const entry = themedStyles(({ palette: p }) => ({
  row: { flexDirection: 'row', alignItems: 'center', borderRadius: 12, borderWidth: 1, borderColor: p.partner,
    backgroundColor: p.panelAlt, marginVertical: 6, padding: 4 },
  field: { flex: 1, fontSize: 15, color: p.text, minHeight: 40, maxHeight: 120, padding: 6 },
  icon: { width: 38, height: 38, alignItems: 'center', justifyContent: 'center' },
  send: { borderRadius: 20, backgroundColor: p.partner },
  arrow: { color: p.ink, fontSize: 21 },
  error: { color: p.errorText, fontSize: 14 },
}));
