import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ComposerBar } from '../../../app/pentacle/session/[streamId]';
import type { ThreadOpening, ThreadOverview } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { bindThreadOpening } from '../../services/pentacleStream';

type Binding = Awaited<ReturnType<typeof bindThreadOpening>>;
export function ThreadOpeningComposer({ enabled, onSaved, threads }: { enabled: boolean; onSaved: () => void; threads: readonly ThreadOverview[] }) {
  const { palette } = useActiveTheme();
  const binding = useRef<Binding | null>(null);
  const revision = useRef(0);
  const [ready, setReady] = useState(false);
  const [expanded, expand] = useState(false);
  const [text, setText] = useState('');
  const [source, setSource] = useState<string>();
  const [pending, setPending] = useState<ThreadOpening['pending']>();
  const [refused, setRefused] = useState<NonNullable<ThreadOpening['refused']>>([]);
  const [resuming, setResuming] = useState(false);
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
      setSource(saved.linked_from);
      expand(!!saved.draft || !!saved.linked_from);
      setPending(saved.pending);
      setRefused(saved.refused ?? []);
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

  async function submit(onConsumed?: () => void) {
    const service = binding.current;
    if (!service || busy) return;
    setBusy(true);
    const submittedRevision = revision.current;
    try {
      const result = pending?.state === 'sending' ? await service.check(pending.request_id)
        : await service.submit(pending?.input ?? text, pending?.request_id, saved => {
          if (binding.current !== service || revision.current !== submittedRevision) return;
          setSource(saved.linked_from);
          setText(saved.draft);
          setPending(saved.pending);
          onConsumed?.();
        }, source);
      if (binding.current !== service) return;
      setSource(result.saved.linked_from);
      setPending(result.saved.pending);
      setRefused(result.saved.refused ?? []);
      if (result.threadId) onSaved();
    } catch { if (binding.current === service) setError(true); }
    finally { if (binding.current === service) setBusy(false); }
  }
  useEffect(() => {
    if (!enabled || !ready || busy || pending?.state !== 'sending') return;
    const timer = setTimeout(() => { void submit(); }, 5000);
    return () => clearTimeout(timer);
  }, [enabled, ready, busy, pending]);

  if (!ready && error) return <Text accessibilityRole="alert" style={{ color: palette.text }}>Could not access the saved draft.</Text>;
  if (!ready || (!enabled && !pending && !refused.length)) return null;
  async function resume(id: string) {
    const service = binding.current;
    if (!service || resuming) return;
    setResuming(true);
    try {
      const saved = await service.resume(id);
      if (binding.current !== service) return;
      setSource(saved.linked_from); setRefused(saved.refused ?? []); setText(saved.draft); expand(true);
    } catch { setError(true); }
    finally { setResuming(false); }
  }
  async function unlink() {
    const service = binding.current;
    if (!service || busy) return;
    setBusy(true);
    try {
      await service.setSource();
      if (binding.current === service) setSource(undefined);
    } catch { setError(true); }
    finally { if (binding.current === service) setBusy(false); }
  }
  const button = (label: string, action: () => void, disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      accessibilityState={{ disabled }} onPress={action} style={{ minHeight: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      <Text style={{ color: palette.green, fontWeight: '600' }}>{label}</Text>
    </Pressable>;
  return <View style={{ paddingHorizontal: 16, borderBottomWidth: 1, borderColor: palette.line }}>
    {error ? <Text accessibilityRole="alert" style={{ color: palette.text }}>Could not access the saved draft.</Text> : null}
    {enabled && !expanded && !pending ? button('New thread', () => expand(true)) : null}
    {source ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ color: palette.text, flex: 1 }}>Linked to {threads.find(row => row.thread_id === source)?.title ?? 'unavailable thread'}</Text>
      {button('Remove link', unlink, busy || resuming)}
    </View> : null}
    {enabled && expanded ? <ComposerBar host="New thread" chrome={{header: palette.ink, accent: palette.green, surface: palette.panel, border: palette.line, title: 'New thread'}}
      draft={{ value: text, onChange: value => {
        revision.current += 1; setText(value);
        void binding.current?.edit(value).catch(() => setError(true));
      } }} disabled={resuming} submissionDisabled={busy || !!pending} dismissToken={0} refocusToken={0}
      onFocus={() => {}} onSend={async (_text, _attachments, _thumbs, _upload, admitted) => { await submit(admitted); }}
      onError={() => setError(true)} /> : null}
    {pending || busy ? <Text style={{ color: palette.dim }}>{pending?.state === 'failed' ? 'Failed' : 'Sending'}</Text> : null}
    {pending ? button(pending.state === 'failed' ? 'Retry' : 'Check status',
      () => { void submit(); }, busy || resuming || (pending.state === 'failed' && !enabled)) : null}
    {refused.map(item => <View key={item.request_id}>
      <Text selectable style={{ color: palette.text }}>{'Draft · ' + item.input}</Text>
      {button('Resume', () => resume(item.request_id), busy || resuming || !enabled || !!pending || !!text || !!source)}
    </View>)}
  </View>;
}
