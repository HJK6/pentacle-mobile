import React, { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ComposerBar } from '../../../app/pentacle/session/[streamId]';
import type { ThreadMedia, ThreadOpening, ThreadOverview } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { bindThreadOpening } from '../../services/pentacleStream';
import { consumeStagedAttachments, useStagedAttachments } from '../../services/composerAttachments';

type Binding = Awaited<ReturnType<typeof bindThreadOpening>>;
export function ThreadOpeningComposer({ enabled, mediaEnabled = false, accountScope, onSaved, threads }: { enabled: boolean; mediaEnabled?: boolean; accountScope?: string; onSaved: () => void; threads: readonly ThreadOverview[] }) {
  const { palette } = useActiveTheme();
  const binding = useRef<Binding | null>(null);
  const revision = useRef(0);
  const [ready, setReady] = useState(false);
  const [expanded, expand] = useState(false);
  const [media, setMedia] = useState<ThreadMedia>();
  const [text, setText] = useState('');
  const [source, setSource] = useState<string>();
  const staging = useStagedAttachments(accountScope
    ? JSON.stringify(['thread-opening', accountScope, source ?? null]) : undefined);
  const [pending, setPending] = useState<ThreadOpening['pending']>();
  const [refused, setRefused] = useState<NonNullable<ThreadOpening['refused']>>([]);
  const [resuming, setResuming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const draftError = 'Could not access the saved draft.';
  useEffect(() => {
    let active = true;
    setReady(false);
    if (typeof bindThreadOpening !== 'function') return;
    void bindThreadOpening(enabled, mediaEnabled).then(async service => {
      const saved = await service.load();
      if (!active) return;
      binding.current = service;
      setReady(true);
      setText(saved.draft);
      setSource(saved.linked_from);
      setMedia(saved.resumedMedia);
      expand(!!saved.draft || !!saved.linked_from || !!saved.resumedMedia);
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
    }).catch(() => { if (active) { setBusy(false); setError(draftError); } });
    return () => { active = false; binding.current = null; };
  }, [enabled, mediaEnabled, onSaved]);

  async function submit(onConsumed?: () => void, input = text, payload?: ThreadMedia) {
    const service = binding.current;
    if (!service || busy) return;
    setBusy(true);
    setError('');
    const submittedRevision = revision.current;
    const isDraftCurrent = () => binding.current === service && revision.current === submittedRevision;
    // A resumed voice draft already owns the take. Let the core consume that draft
    // instead of treating the transcript as a new recording over existing text.
    const fresh = media?.voice && payload?.voice ? undefined : payload;
    const photoDraft = fresh?.attachments ? { isCurrent: isDraftCurrent, onPersisted: () => consumeStagedAttachments(staging) } : undefined;
    try {
      const result = pending?.state === 'sending' ? await service.check(pending.request_id)
        : await service.submit(pending?.input ?? input, pending?.request_id, saved => {
          if (!isDraftCurrent()) return;
          setSource(saved.linked_from);
          setText(saved.draft); setMedia(saved.resumedMedia);
          setPending(saved.pending);
          onConsumed?.();
        }, source, fresh, photoDraft);
      if (binding.current !== service) return;
      setSource(result.saved.linked_from);
      setPending(result.saved.pending);
      setRefused(result.saved.refused ?? []);
      if (result.threadId) onSaved();
    } catch { if (binding.current === service) setError(draftError); }
    finally { if (binding.current === service) setBusy(false); }
  }
  useEffect(() => {
    if (!enabled || !ready || busy || pending?.state !== 'sending') return;
    const timer = setTimeout(() => { void submit(); }, 5000);
    return () => clearTimeout(timer);
  }, [enabled, ready, busy, pending]);

  if (!ready && error) return <Text accessibilityRole="alert" style={{ color: palette.text }}>{error}</Text>;
  // Older clients may have an unfinished first message. Only recover existing work here.
  const hasDraft = expanded || staging[0].length > 0;
  if (!ready || (!(enabled && hasDraft) && !pending && !refused.length && !error)) return null;
  async function resume(id: string) {
    const service = binding.current;
    if (!service || resuming) return;
    setResuming(true);
    try {
      const saved = await service.resume(id);
      if (binding.current !== service) return;
      setSource(saved.linked_from); setRefused(saved.refused ?? []); setText(saved.draft); setMedia(saved.resumedMedia); expand(true);
    } catch { setError(draftError); }
    finally { setResuming(false); }
  }
  async function unlink() {
    const service = binding.current;
    if (!service || busy) return;
    setBusy(true);
    try {
      await service.setSource();
      if (binding.current === service) setSource(undefined);
    } catch { setError(draftError); }
    finally { if (binding.current === service) setBusy(false); }
  }
  function edit(value: string, images = media?.attachments) {
    revision.current += 1;
    setText(value);
    setMedia(images?.length ? {attachments:images} : undefined);
    void binding.current?.edit(value, images).catch(() => setError(draftError));
  }
  const button = (label: string, action: () => void, disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled}
      accessibilityState={{ disabled }} onPress={action} style={{ minHeight: 44, justifyContent: 'center', opacity: disabled ? 0.5 : 1 }}>
      <Text style={{ color: palette.green, fontWeight: '600' }}>{label}</Text>
    </Pressable>;
  return <View style={{ paddingHorizontal: 16, borderBottomWidth: 1, borderColor: palette.line }}>
    {error ? <Text accessibilityRole="alert" style={{ color: palette.text }}>{error}</Text> : null}
    {source ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text style={{ color: palette.text, flex: 1 }}>Linked to {threads.find(row => row.thread_id === source)?.title ?? 'unavailable thread'}</Text>
      {button('Remove link', unlink, busy || resuming)}
    </View> : null}
    {enabled && hasDraft ? <ComposerBar host="New thread" chrome={{header: palette.ink, accent: palette.green, surface: palette.panel, border: palette.line, title: 'New thread'}}
      draft={{ value: text, onChange: value => edit(value) }}
      mediaDraft={{target: source, staging, revision: revision.current, currentRevision: () => revision.current, enabled: mediaEnabled, saved: media, remove: index => edit(text, media?.attachments?.filter((_,i) => i !== index))}} disabled={resuming} submissionDisabled={busy || !!pending} dismissToken={0} refocusToken={0}
      onFocus={() => {}} onSend={async (input, _attachments, _thumbs, _upload, admitted, payload) => { await submit(admitted, input, payload); }}
      onError={setError} /> : null}
    {pending || busy ? <Text style={{ color: palette.dim }}>{pending?.state === 'failed' ? 'Failed' : 'Sending'}</Text> : null}
    {pending ? button(pending.state === 'failed' ? 'Retry' : 'Check status',
      () => { void submit(); }, busy || resuming || (pending.state === 'failed' && !enabled)) : null}
    {refused.map(item => <View key={item.request_id}>
      <Text selectable style={{ color: palette.text }}>{'Draft · ' + (item.input || 'Photo')}</Text>
      {button('Resume', () => resume(item.request_id), busy || resuming || !enabled || !!pending || !!text || !!source || !!media)}
    </View>)}
  </View>;
}
