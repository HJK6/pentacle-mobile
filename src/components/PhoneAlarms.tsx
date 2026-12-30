import React, { useEffect, useRef, useState } from 'react';
import { AppState, KeyboardAvoidingView, Linking, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Fonts, Tokens } from '../../constants/Colors';
import { themedStyles } from '../../constants/themes';
import { StillPart } from './MessageSelectableText';
import { alarmModule, type AlarmList, type AlarmMode } from '../../modules/pentacle-alarms';

function parse(mode: AlarmMode, raw: string) {
  if (mode === 'nap') {
    return /^[1-9]\d{0,2}$/.test(raw) && Number(raw) <= 720 ? Number(raw) : null;
  }
  const time = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(raw);
  return time ? Number(time[1]) * 60 + Number(time[2]) : null;
}

export default function PhoneAlarms({ suggestion }: { suggestion?: string }) {
  const [open, setOpen] = useState(false);
  if (Platform.OS !== 'ios') return null;
  const match = suggestion === undefined ? null : /^(nap|once|daily) ([0-9:]+)$/.exec(suggestion);
  const mode = (match?.[1] ?? 'nap') as AlarmMode;
  if (suggestion !== undefined && (!match || parse(mode, match[2]) === null)) return null;
  return <>
    <StillPart>
      <Pressable accessibilityRole="button" onPress={() => setOpen(true)} style={s.button}>
        <Text style={s.action}>{match ? 'Review alarm' : 'Alarms'}</Text>
      </Pressable>
    </StillPart>
    {open && <AlarmPanel initial={mode} input={match?.[2]} close={() => setOpen(false)} />}
  </>;
}

function AlarmPanel({ initial, input, close }: { initial: AlarmMode; input?: string; close: () => void }) {
  const insets = useSafeAreaInsets();
  const [native] = useState(alarmModule);
  const [mode, setMode] = useState(initial);
  const [nap, setNap] = useState(initial === 'nap' && input ? input : '20');
  const [time, setTime] = useState(initial !== 'nap' && input ? input : '07:00');
  const [list, setList] = useState<AlarmList | null>(null);
  const [error, setError] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const revision = useRef(0);
  const raw = mode === 'nap' ? nap : time;
  const value = parse(mode, raw);
  const label = mode === 'nap' ? 'Nap for ' + nap + ' min' : (mode === 'daily' ? 'Every day at ' : 'Next ') + time;

  async function refresh() {
    const version = ++revision.current;
    try {
      const next = native ? await native.list() : { status: 'unsupported' as const };
      if (revision.current === version) { setList(next); setError(false); }
    } catch {
      if (revision.current === version) { setList(null); setError(true); }
    }
  }
  useEffect(() => {
    void refresh();
    const sub = AppState.addEventListener('change', state => {
      if (state === 'active' && !saving.current) { setMessage(''); void refresh(); }
    });
    return () => sub.remove();
  }, []);

  async function change(id?: string) {
    if (!native || saving.current || (!id && value === null)) return;
    saving.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (id) {
        await native.cancel(id);
        setMessage('Alarm canceled');
      } else {
        const receipt = await native.setAlarm(mode, value!);
        setMessage(receipt ? 'Scheduled · ' + receipt : 'Permission denied. No alarm set.');
      }
    } catch {
      setMessage('Change unconfirmed. Check the alarms below before trying again.');
    } finally {
      await refresh();
      saving.current = false;
      setBusy(false);
    }
  }
  const dismiss = () => { if (!saving.current) close(); };
  return <Modal visible animationType="slide" onRequestClose={dismiss}>
    <KeyboardAvoidingView behavior="padding" style={s.background}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={[s.panel, { paddingTop: insets.top + 18, paddingBottom: insets.bottom + 20 }]}>
        <View style={s.row}>
          <Text style={s.title}>Alarms</Text>
          <Pressable accessibilityRole="button" disabled={busy} onPress={dismiss} style={s.button}><Text style={s.action}>Done</Text></Pressable>
        </View>
        {list?.status === 'unsupported' && <Text style={s.text}>Alarms require iOS 26 or later and an updated Pentacle app.</Text>}
        {list?.status === 'denied' && <>
          <Text style={s.text}>Alarm access is off.</Text>
          <Pressable accessibilityRole="button" style={s.button} onPress={() => void Linking.openSettings().catch(() => setMessage('Open Settings and choose Pentacle.'))}>
            <Text style={s.action}>Open Settings</Text>
          </Pressable>
        </>}
        {error && <Pressable accessibilityRole="button" onPress={refresh} style={s.button}><Text style={s.action}>Couldn’t read alarms · Retry</Text></Pressable>}
        {!list && !error && <Text style={s.text}>Checking alarms…</Text>}
        {(list?.status === 'ready' || list?.status === 'new') && <>
          <Text style={s.text}>Rings through Silent mode and Focus.</Text>
          <View style={s.row}>
            {(['nap', 'once', 'daily'] as const).map(key =>
              <Pressable key={key} accessibilityRole="button" accessibilityState={{ selected: mode === key }}
                disabled={busy} onPress={() => { setMode(key); setMessage(''); }} style={[s.button, mode === key && s.selected]}>
                <Text style={mode === key ? s.primaryText : s.action}>{{ nap: 'Nap', once: 'Once', daily: 'Daily' }[key]}</Text>
              </Pressable>)}
          </View>
          <Text style={s.text}>{mode === 'nap' ? 'Minutes from now · 1–720' : 'Local time · 24-hour format (HHMM)'}</Text>
          <TextInput accessibilityLabel={mode === 'nap' ? 'Nap minutes' : 'Local time'} keyboardType="number-pad"
            selectTextOnFocus editable={!busy} style={s.input} value={raw}
            onChangeText={text => {
              setMessage('');
              if (mode === 'nap') setNap(text);
              else {
                const digits = text.replace(':', '');
                setTime(digits.length > 2 ? digits.slice(0, 2) + ':' + digits.slice(2) : digits);
              }
            }} />
          <Pressable accessibilityRole="button" disabled={busy || value === null} onPress={() => void change()}
            style={[s.button, s.selected, (busy || value === null) && s.disabled]}>
            <Text style={s.primaryText}>{busy ? 'Updating…' : value === null ? 'Enter a valid time' : 'Set alarm · ' + label}</Text>
          </Pressable>
        </>}
        {!!message && <Text accessibilityRole="alert" style={s.text}>{message}</Text>}
        {list?.status === 'ready' && <>
          <Text style={s.heading}>PENTACLE ALARMS</Text>
          {!list.alarms.length && <Text style={s.text}>No alarms scheduled</Text>}
          {list.alarms.map(alarm => <View key={alarm.id} style={s.row}>
            <Text style={[s.text, s.grow]}>{alarm.label}</Text>
            <Pressable accessibilityRole="button" accessibilityLabel={'Cancel ' + alarm.label} disabled={busy}
              onPress={() => void change(alarm.id)} style={s.button}><Text style={s.action}>Cancel</Text></Pressable>
          </View>)}
        </>}
      </ScrollView>
    </KeyboardAvoidingView>
  </Modal>;
}

const P = Tokens.palette;
const s = themedStyles(() => ({
  background: { flex: 1, backgroundColor: P.ink },
  panel: { paddingHorizontal: 22, gap: 16 },
  title: { color: P.text, fontFamily: Fonts.rajdhani.bold, fontSize: 30 },
  heading: { color: P.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 12, marginTop: 14 },
  text: { color: P.text, fontFamily: Fonts.rajdhani.medium, fontSize: 18 },
  grow: { flex: 1 },
  input: { color: P.text, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 38, textAlign: 'center', padding: 12, borderBottomWidth: 1, borderColor: P.rowLine },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  action: { color: P.green, fontFamily: Fonts.rajdhani.bold, fontSize: 18 },
  button: { alignItems: 'center', justifyContent: 'center', minHeight: 44, paddingHorizontal: 12, borderRadius: 10 },
  selected: { backgroundColor: P.green },
  primaryText: { color: P.ink, fontFamily: Fonts.rajdhani.bold, fontSize: 18 },
  disabled: { opacity: 0.45 },
}));
