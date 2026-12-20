import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import type { ThreadOpening } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { bindThreadOpening } from '../../services/pentacleStream';

type Binding = Awaited<ReturnType<typeof bindThreadOpening>>;
export function ThreadOpeningComposer({ enabled, onSaved }: { enabled: boolean; onSaved: () => void }) {
  const { palette } = useActiveTheme();
  const binding = useRef<Binding | null>(null);
  const [ready, setReady] = useState(false);
  const [expanded, expand] = useState(false);
  const [text, setText] = useState('');
  const [pending, setPending] = useState<ThreadOpening['pending']>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  useEffect(() => {
    let active = true;
    setReady(false);
    if (typeof bindThreadOpening !== 'function') return;
    void bindThreadOpening(enabled).then(async service => {
      const saved = await service.load();
      if (!active) return;
      binding.current = service;
      setReady(true);
      setText(saved.draft);
      expand(!!saved.draft);
      setPending(saved.pending);
      if (saved.pending?.state === 'sending') {
        setBusy(true);
        const result = await service.check(saved.pending.request_id);
        if (active) {
          setPending(result.saved.pending);
          setBusy(false);
          if (result.threadId) onSaved();
        }
      }
    }).catch(() => { if (active) { setBusy(false); setError(true); } });
    return () => { active = false; binding.current = null; };
  }, [enabled, onSaved]);

  async function submit() {
    const service = binding.current;
    if (!service || busy) return;
    setBusy(true);
    try {
      const result = pending?.state === 'sending' ? await service.check(pending.request_id)
        : await service.submit(pending?.input ?? text, pending?.request_id);
      if (binding.current !== service) return;
      setPending(result.saved.pending);
      if (!pending) setText(current => current === text ? result.saved.draft : current);
      if (result.threadId) onSaved();
    } catch { setError(true); }
    finally { setBusy(false); }
  }
  if (!ready && error) return <Text accessibilityRole="alert" style={{ color: palette.text }}>Could not access the saved draft.</Text>;
  if (!ready || (!enabled && !pending)) return null;
  const button = (label: string, action: () => void, disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      accessibilityState={{ disabled }} onPress={action} style={{ minHeight: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      <Text style={{ color: palette.green, fontWeight: '600' }}>{label}</Text>
    </Pressable>;
  return <View style={{ paddingHorizontal: 16, borderBottomWidth: 1, borderColor: palette.line }}>
    {error ? <Text accessibilityRole="alert" style={{ color: palette.text }}>Could not access the saved draft.</Text> : null}
    {enabled && !expanded && !pending ? button('New thread', () => expand(true)) : null}
    {enabled && expanded ? <TextInput multiline accessibilityLabel="First message" value={text}
      placeholder="First message in a public thread" placeholderTextColor={palette.dim}
      style={{ color: palette.text, minHeight: 46, maxHeight: 130 }}
      onChangeText={value => {
        setText(value);
        void binding.current?.edit(value).catch(() => setError(true));
      }} /> : null}
    {pending || busy ? <Text style={{ color: palette.dim }}>{pending?.state === 'failed' ? 'Failed' : 'Sending'}</Text> : null}
    {pending || expanded ? button(pending ? pending.state === 'failed' ? 'Retry' : 'Check status' : 'Send first message',
      submit, busy || (pending ? pending.state === 'failed' && !enabled : !enabled || !text.trim())) : null}
  </View>;
}
