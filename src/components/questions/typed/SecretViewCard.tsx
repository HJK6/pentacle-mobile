import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Animated, AppState, Easing, Pressable, ScrollView, Text, View } from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import type { InlineSecretView } from '../../../services/agentQuestionNotifications';
import {
  declineSecretView, isSecretViewConnectionCurrent, secretViewConnection, subscribePentacleStreamWhen,
  type ConsentConnection,
} from '../../../services/pentacleStream';
import { displayNow } from '../../../services/secretView/displayClock';
import { isSecretViewGuardVisible, releaseSecretViewGuard, revealSecretView } from '../../../services/secretView/reveal';

const SHOW_MS = 60_000;
const FRAME_MS = Math.ceil(1000 / 60);

// until is a displayNow() reading. receivedAt is epoch time for the receipt line.
type Phase = { kind: 'ready' | 'revealing' | 'expired' | 'declined' }
  | { kind: 'visible'; until: number; receivedAt: number }
  | { kind: 'shown'; receivedAt: number };

type Attempt = { controller: AbortController; connection: ConsentConnection };

export default function SecretViewCard({ card: record, active, accent, binding, claim, release, sourceMark, chatTitle }: {
  card: InlineSecretView;
  active: boolean;
  accent: string;
  chatTitle: string;
  sourceMark?: React.ReactNode;
  binding: string;
  claim: (binding: string) => boolean;
  release: (binding: string) => void;
}) {
  // A durable terminal record is final. An older open record cannot revive See.
  const settled = useRef<InlineSecretView | null>(null);
  if (record.status !== 'pending') settled.current = record;
  const card = settled.current ?? record;
  const [phase, setPhase] = useState<Phase>({ kind: 'ready' });
  const [closing, setClosing] = useState(false);
  // Local and transient. The same line for every refusal, cleared by the next tap.
  const [bounced, setBounced] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [now, setNow] = useState(displayNow);
  const attempt = useRef<Attempt | null>(null);
  const value = useRef<string | null>(null);
  const nativeGuard = useRef<string | null>(null);
  const localPhase = useRef(phase);
  const live = useRef({ active, status: card.status });
  const requestDeadline = card.expires_at * 1000;

  const update = useCallback((next: Phase) => {
    localPhase.current = next;
    setPhase(next);
  }, []);
  const clear = useCallback(() => {
    const current = attempt.current;
    attempt.current = null;
    value.current = null;
    if (current) {
      current.controller.abort();
      if (nativeGuard.current === null) release(binding);
    }
  }, [binding, release]);
  const releaseGuard = useCallback(() => {
    const guard = nativeGuard.current;
    if (guard === null) return;
    nativeGuard.current = null;
    releaseSecretViewGuard(guard);
    release(binding);
  }, [binding, release]);
  const end = useCallback((next: Phase) => {
    clear();
    update(next);
  }, [clear, update]);
  const leave = useCallback(() => {
    const previous = localPhase.current;
    if (previous.kind === 'visible') end({ kind: 'shown', receivedAt: previous.receivedAt });
    else if (previous.kind === 'revealing') end({ kind: 'ready' });
  }, [end]);

  useLayoutEffect(() => {
    live.current = { active, status: card.status };
    if (!active || card.status === 'expired' || card.status === 'failed' || card.status === 'declined') leave();
  }, [active, card.status, leave]);

  useLayoutEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      setForeground(state === 'active');
      // Face ID can make iOS inactive while a gesture is pending. A background
      // transition always ends the attempt. Shown values also clear on inactive.
      if (state !== 'active' && (state !== 'inactive' || localPhase.current.kind !== 'revealing')) leave();
    });
    setForeground(AppState.currentState === 'active');
    return () => { subscription.remove(); clear(); };
  }, [clear, leave]);

  const watching = phase.kind === 'revealing' || phase.kind === 'visible';
  useLayoutEffect(() => {
    if (!watching) return;
    const check = () => {
      if (attempt.current && !isSecretViewConnectionCurrent(attempt.current.connection)) leave();
    };
    const unsubscribe = subscribePentacleStreamWhen(true, check);
    check();
    return unsubscribe;
  }, [leave, watching]);

  useLayoutEffect(() => {
    if (phase.kind === 'visible') {
      const check = () => {
        const current = displayNow();
        if (!(current < phase.until)) leave();
        else setNow(current);
      };
      const timeout = setTimeout(leave, Math.max(0, phase.until - displayNow()));
      const tick = setInterval(check, 250);
      return () => { clearTimeout(timeout); clearInterval(tick); };
    }
    if (card.status !== 'pending' || (phase.kind !== 'ready' && phase.kind !== 'revealing')) return;
    const expire = () => end({ kind: 'expired' });
    if (Date.now() >= requestDeadline) {
      expire();
      return;
    }
    const timeout = setTimeout(expire, Math.min(2_147_483_647, requestDeadline - Date.now()));
    return () => clearTimeout(timeout);
  }, [card.status, end, leave, phase, requestDeadline]);

  async function see() {
    setBounced(false);
    if (closing || !live.current.active || live.current.status !== 'pending' || AppState.currentState !== 'active'
      || localPhase.current.kind !== 'ready' || attempt.current) return;
    if (Date.now() >= requestDeadline) { end({ kind: 'expired' }); return; }
    const connection = secretViewConnection();
    if (!connection || !claim(binding)) return;
    const current = { controller: new AbortController(), connection };
    attempt.current = current;
    update({ kind: 'revealing' });
    try {
      const { request_id, store, name, asker_stream_id, asker_generation, expires_at } = card;
      const result = await revealSecretView({ request_id, store, name, asker_stream_id, asker_generation, expires_at }, current.controller.signal);
      const currentGesture = attempt.current === current && !current.controller.signal.aborted;
      if (!currentGesture || !live.current.active || !isSecretViewConnectionCurrent(connection)) {
        if (result.kind === 'shown') releaseSecretViewGuard(result.guardId);
        if (currentGesture) leave();
        return;
      }
      if (result.kind === 'aborted') { end({ kind: 'ready' }); return; }
      if (result.kind === 'refused') {
        // A failed RPC cannot tell us whether a read was claimed. Only the
        // durable notification can make the card Failed.
        end({ kind: Date.now() >= requestDeadline ? 'expired' : 'ready' });
        setBounced(true);
        return;
      }
      const receivedAt = Date.now();
      const from = displayNow();
      const until = Math.min(result.expiresAt, from + SHOW_MS);
      if (AppState.currentState !== 'active' || !Number.isFinite(until) || until <= from + FRAME_MS
        || !isSecretViewGuardVisible(result.guardId)) {
        releaseSecretViewGuard(result.guardId);
        end({ kind: 'shown', receivedAt });
        return;
      }
      nativeGuard.current = result.guardId;
      value.current = result.value;
      setNow(from);
      update({ kind: 'visible', until, receivedAt });
    } catch {
      if (attempt.current === current) {
        end({ kind: 'ready' });
        setBounced(true);
      }
    }
  }

  const currentAttempt = attempt.current;
  const guard = nativeGuard.current;
  const visible = phase.kind === 'visible' && active && foreground && AppState.currentState === 'active'
    && !!currentAttempt && isSecretViewConnectionCurrent(currentAttempt.connection) && displayNow() < phase.until
    && guard !== null && isSecretViewGuardVisible(guard)
    && (card.status === 'pending' || card.status === 'shown');
  const renderValue = visible && value.current !== null;
  // A server receipt alone cannot confirm that this mounted card displayed anything.
  const displayedHere = useRef(false);
  useLayoutEffect(() => {
    if (renderValue) displayedHere.current = true;
  }, [renderValue]);
  useLayoutEffect(() => {
    if (phase.kind === 'visible' && !visible) leave();
  }, [leave, phase.kind, visible]);
  // Require a commit without the value as well as a cleared ref. An earlier
  // render's passive effect can run after an interruption but before removal.
  useEffect(() => { if (!renderValue && value.current === null) releaseGuard(); });
  useEffect(() => releaseGuard, [releaseGuard]);

  let status: Phase['kind'] | 'failed' = phase.kind;
  if (card.status === 'failed' || card.status === 'expired' || card.status === 'declined') status = card.status;
  else if (phase.kind === 'visible' && !renderValue) status = 'shown';
  else if (card.status === 'shown' && phase.kind !== 'revealing' && phase.kind !== 'visible') status = 'shown';
  const closedAt = card.resolvedAt ? Date.parse(card.resolvedAt)
    : phase.kind === 'shown' || phase.kind === 'visible' ? phase.receivedAt : NaN;
  const clock = Number.isFinite(closedAt) ? new Date(closedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : null;
  const receipt = displayedHere.current ? 'Shown on this phone' : 'Shown';
  const waiting = status === 'ready' || status === 'revealing';
  const canClose = !closing && active && foreground && !!secretViewConnection() && card.status === 'pending';
  const disabled = status !== 'ready' || !canClose;
  const seconds = phase.kind === 'visible' ? Math.max(0, Math.ceil((phase.until - now) / 1000)) : 0;
  async function close() {
    if (!canClose || !waiting) return;
    leave();
    setClosing(true);
    try {
      await declineSecretView(card.request_id);
      end({ kind: 'declined' });
    } catch {
      // The durable record still owns the state. A lost decline can be tried again.
    } finally {
      setClosing(false);
    }
  }

  return (
    <View testID="inline-secret-view-card" style={[styles.card, { borderColor: `${accent}8C` }]}>
      <View style={[styles.header, { borderBottomColor: `${accent}33` }]}>
        {sourceMark}
        <View style={styles.identity}>
          <View style={styles.row}><FontAwesome name="lock" size={14} color={accent} />
            <Text style={[styles.kind, { color: accent }]}>SECRET</Text></View>
          <Text style={styles.source}>{chatTitle}</Text>
        </View>
        {waiting ? <Pressable accessibilityRole="button" accessibilityLabel="Don't show"
          accessibilityState={{ disabled: !canClose }} disabled={!canClose}
          style={styles.close} onPress={close} hitSlop={5}>
          <FontAwesome name="times" size={14} color={Tokens.palette.dim} />
        </Pressable> : null}
      </View>
      <View style={styles.body}>
        {status === 'shown' ? <View style={styles.row}>
          <FontAwesome name="check" size={17} color={accent} /><Text style={[styles.done, { color: accent }]}>Shown</Text>
        </View> : <Text style={styles.title}>{status === 'visible' ? 'Secret' : status === 'declined' ? 'Not shown' : 'See a secret'}</Text>}
        <View style={styles.box}>
          <Text style={styles.store}>AWS PARAMETER</Text>
          <Text selectable={false} dataDetectorType="none" style={styles.name}>{card.name}</Text>
        </View>
        {renderValue && phase.kind === 'visible' && guard && currentAttempt && value.current !== null ? (
          <>
            <SecretValue text={value.current} until={phase.until} guard={guard} connection={currentAttempt.connection} onHide={leave} />
            <View style={styles.timer}>
              <View style={styles.track}><View style={{ height: 2, backgroundColor: accent, width: `${seconds / 60 * 100}%` }} /></View>
              <Text style={styles.left} accessibilityLiveRegion="none">{`Hides in ${seconds} s`}</Text>
            </View>
          </>
        ) : null}
        {waiting ? <Text style={styles.note}>Shown here after Face ID, for 60 seconds.</Text> : null}
        {status === 'shown' ? <Text style={styles.note}>{receipt}{clock ? ` at ${clock}.` : '.'} Ask again to see it once more.</Text> : null}
        {status === 'failed' ? <><Text style={styles.error}>Could not get this secret. Nothing was shown.</Text>
          <Text style={styles.note}>Ask again to see it.</Text></> : null}
        {status === 'expired' ? <Text style={styles.note}>Expired. Ask again to see it.</Text> : null}
      </View>
      {waiting || renderValue ? <View style={[styles.foot, { borderTopColor: `${accent}21` }]}>
        {waiting ? <Pressable accessibilityRole="button" accessibilityLabel={status === 'revealing' ? 'Waiting for Face ID' : 'See'}
          accessibilityState={{ disabled, busy: status === 'revealing' }}
          disabled={disabled} style={[styles.action, { backgroundColor: accent }, disabled && styles.disabled]} onPress={see}>
          <FontAwesome name="eye" size={16} color={Tokens.palette.onAccent} /><Text style={styles.actionLabel}>See</Text>
        </Pressable> : <Pressable accessibilityRole="button" accessibilityLabel="Hide" style={[styles.action, styles.hide]} onPress={leave}>
          <FontAwesome name="eye-slash" size={16} color={Tokens.palette.muted} />
          <Text style={[styles.actionLabel, { color: Tokens.palette.muted }]}>Hide</Text>
        </Pressable>}
        {bounced && status === 'ready' ? <Text style={[styles.note, styles.retry]} accessibilityLiveRegion="none">Could not start. Try again.</Text> : null}
      </View> : null}
    </View>
  );
}

function SecretValue({ text, until, guard, connection, onHide }: {
  text: string; until: number; guard: string; connection: ConsentConnection; onHide: () => void;
}) {
  const [opacity] = useState(() => new Animated.Value(0));
  useLayoutEffect(() => {
    const duration = Math.min(SHOW_MS, until - displayNow()) - FRAME_MS;
    if (!(duration > 0) || AppState.currentState !== 'active' || !isSecretViewConnectionCurrent(connection) || !isSecretViewGuardVisible(guard)) {
      onHide();
      return;
    }
    opacity.setValue(1);
    // The last native animation frame hides the value even if JS cannot run its timer.
    const animation = Animated.timing(opacity, { toValue: 0, duration, easing: Easing.step1, useNativeDriver: true });
    animation.start();
    return () => { animation.stop(); opacity.setValue(0); };
  }, [connection, guard, onHide, opacity, until]);
  return (
    <Animated.View testID="secret-view-display" collapsable={false} accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={[styles.box, styles.valueBox, { opacity }]}>
      <ScrollView style={styles.valueScroll} nestedScrollEnabled keyboardShouldPersistTaps="always">
        <Text selectable={false} accessible={false} dataDetectorType="none" style={[styles.name, styles.value]}>{text}</Text>
      </ScrollView>
    </Animated.View>
  );
}

const styles = themedStyles(() => ({
  card: { marginHorizontal: 16, marginVertical: 6, borderWidth: 1, borderRadius: 4, overflow: 'hidden', backgroundColor: Tokens.palette.ink },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 16, paddingVertical: 13, borderBottomWidth: 1 },
  identity: { flex: 1, minWidth: 0, gap: 1 },
  row: { flexDirection: 'row', gap: 7, alignItems: 'center' },
  kind: { fontFamily: Fonts.jetBrainsMono.bold, fontSize: 11, lineHeight: 15, letterSpacing: 1.5 },
  source: { fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 16, color: Tokens.palette.muted },
  close: { width: 34, height: 34, borderRadius: 17, borderColor: Tokens.palette.line, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: 16, paddingVertical: 20, gap: 14 },
  title: { fontFamily: Fonts.rajdhani.semiBold, fontSize: 19, lineHeight: 24, color: Tokens.palette.text },
  done: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 22 },
  box: { paddingVertical: 10, paddingHorizontal: 14, minHeight: 49, gap: 3, borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 4 },
  store: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9.5, lineHeight: 12, letterSpacing: 1.4, color: Tokens.palette.muted },
  name: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 13.5, lineHeight: 19, color: Tokens.palette.text },
  valueBox: { backgroundColor: Tokens.palette.codePanel, borderColor: `${Tokens.palette.green}66` },
  value: { fontSize: 15, lineHeight: 21, letterSpacing: 0.4 },
  valueScroll: { maxHeight: 180 },
  timer: { marginTop: -4, gap: 6 },
  track: { height: 2, backgroundColor: Tokens.palette.line, borderRadius: 2, overflow: 'hidden' },
  left: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10.5, lineHeight: 14, letterSpacing: 0.5, color: Tokens.palette.muted },
  note: { fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 19, color: Tokens.palette.muted },
  retry: { marginTop: 10 },
  error: { fontFamily: Fonts.rajdhani.semiBold, fontSize: 14, lineHeight: 19, color: Tokens.palette.amber },
  foot: { borderTopWidth: 1, paddingTop: 12, paddingHorizontal: 16, paddingBottom: 14 },
  action: { flexDirection: 'row', gap: 8, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 4 },
  disabled: { opacity: 0.58 },
  hide: { borderWidth: 1, borderColor: Tokens.palette.line },
  actionLabel: { fontFamily: Fonts.rajdhani.bold, fontSize: 15.5, color: Tokens.palette.onAccent },
}));
