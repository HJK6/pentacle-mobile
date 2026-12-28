import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react';
import { Keyboard, type ScrollView } from 'react-native';
import { parseMarkdown, QUESTION_SKIP_TEXT, type MdInline } from 'pentacle-chat-core';
import { outboxStore } from '../../../services/outboxStore';
import { usePentacleStreamSelector, voiceTransportSnapshot } from '../../../services/pentacleStream';
import { PLAN_CHANGED, PLAN_UNAVAILABLE, planRevisionOf, type PlanBinding } from '../../../services/questionPlan';
import { readQuestionPlan } from '../../../services/readQuestionPlan';
import type { MobileQuestionDraft } from '../../MobileQuestions';
import type { QuestionDeckEntry } from '../questionSelectors';
import { useQuestionCardField, type questionCardStore } from '../questionCardStore';

// `proved` is the grant to answer. Without it the words may still stand in an open reader while they are read again.
type Check = { key: string; binding: PlanBinding; proved: boolean; markdown?: string; error?: string };
type Position = { y: number };
const idle = () => () => {};

const plain = (nodes: MdInline[]): string => nodes.map(node =>
  node.type === 'break' ? ' ' : 'children' in node ? plain(node.children) : node.value).join('');
function planHeading(markdown: string) {
  const first = parseMarkdown(markdown)[0];
  return first?.type === 'heading' ? plain(first.children).trim() : '';
}

function refusedAnswer(binding?: PlanBinding) {
  if (!binding) return;
  const entries = outboxStore.snapshot().entries;
  for (let i = entries.length - 1; i >= 0; i--) {
    const row = entries[i];
    if (row.kind !== 'prompt_answer' && row.kind !== 'thread_prompt_answer') continue;
    if (row.notificationId === binding.notificationId && row.frame.question_id === binding.questionId
      && row.frame.plan_revision === binding.planRevision) return row.error ? row : undefined;
  }
}

export function usePlanReview(entry: QuestionDeckEntry | undefined, visible: boolean, connected: boolean,
  scroll: RefObject<ScrollView | null>, embedded: boolean, store: typeof questionCardStore) {
  const revision = entry && planRevisionOf(entry.question);
  const notification = entry?.action.kind === 'durable' ? entry.action.model.notification : undefined;
  const id = entry?.questionId;
  const threadId = entry?.thread?.threadId;
  const scope = usePentacleStreamSelector(() => revision ? voiceTransportSnapshot?.()?.scopeGeneration : undefined);
  // A new connection stands a moment before it may read.
  const ready = usePentacleStreamSelector(() => revision ? voiceTransportSnapshot?.()?.ready : undefined);
  const readable = connected !== false && ready !== false;
  // Even a refresh of the same row needs a new grant. A stale promise cannot
  // open the reader, turn controls back on or move a newer card's scroll view.
  const binding = useMemo(() => visible && notification && id && revision
    ? { questionId: id, notificationId: notification.notification_id, planRevision: revision, threadId }
    : undefined, [visible, notification, id, revision, threadId, scope]);
  const [check, setCheck] = useState<Check>();
  // The reader belongs to the question it was opened on, never to the card's place. A thread takes its card
  // away while a connection is renewed, so this is kept with the draft.
  const [openKey, setOpenKey] = useQuestionCardField<string | undefined>('planOpen', undefined, embedded, store);
  const latest = useRef(binding);
  latest.current = binding;
  const attempt = useRef(0);
  const choicesY = useRef(0);
  const key = JSON.stringify([scope, notification?.notification_id, id, revision, threadId]);
  const [positions] = useQuestionCardField('planPositions', () => new Map<string, Position>(), embedded, store);
  const [drafts, setDrafts] = useQuestionCardField<Record<string, MobileQuestionDraft>>('planDrafts', {}, embedded, store);
  const failed = useSyncExternalStore(binding ? outboxStore.subscribe : idle, () => refusedAnswer(binding));
  const recovered = useMemo(() => {
    if (!failed || !entry) return;
    const { selections } = failed.frame;
    const { text } = failed.frame;
    if (text === QUESTION_SKIP_TEXT) return;
    const selectedIndices = entry.question.options.filter(option => Array.isArray(selections)
      && selections.includes((option as { value?: string }).value)).map(option => option.index);
    return { selectedIndices, note: typeof text === 'string' ? text : '', text: '', customText: '', customOpen: false };
  }, [failed, entry]);

  const refresh = useCallback(async ({ open = false, keep = true } = {}) => {
    if (!binding || latest.current !== binding) return;
    const token = ++attempt.current;
    const current = () => token === attempt.current && binding === latest.current;
    // The grant holds while the same card reads again. A new card or connection starts closed, with an open reader left standing.
    setCheck(old => keep && old?.binding === binding && old.proved ? old
      : { key, binding, proved: false, markdown: old?.key === key ? old.markdown : undefined });
    try {
      const markdown = await readQuestionPlan(binding);
      if (!current()) return;
      setCheck({ key, binding, markdown, proved: true });
      if (open) setOpenKey(key);
    } catch {
      if (!current()) return;
      if (voiceTransportSnapshot?.()?.ready === false) {
        // A read cut by a drop is not an answer. The next ready connection reads again.
        setCheck(old => old?.binding === binding && !old.proved ? { ...old, error: PLAN_UNAVAILABLE } : old);
        return;
      }
      setOpenKey(undefined);
      setCheck({ key, binding, proved: false, error: PLAN_UNAVAILABLE });
    }
  }, [binding, key]);

  useEffect(() => {
    setOpenKey(old => old === key ? old : undefined);
    if (!binding) { setCheck(undefined); return; }
    if (!readable) {
      // Only a lost connection keeps the grant. A new one ends it, also before it may read.
      setCheck(old => connected === false && old?.binding === binding && old.proved ? { ...old }
        : { key, binding, proved: false, markdown: old?.key === key ? old.markdown : undefined, error: PLAN_UNAVAILABLE });
    } else {
      void refresh({ keep: false });
    }
    return () => { attempt.current++; };
  }, [binding, key, connected, readable, refresh]);

  const current = check?.key === key ? check : undefined;
  const heading = useMemo(() => current?.markdown ? planHeading(current.markdown) : '', [current?.markdown]);
  if (!revision) return null;
  const token = attempt.current;
  const authorized = () => !!binding && latest.current === binding && token === attempt.current
    && current?.binding === binding && current.proved;
  const position = positions.get(key) ?? { y: 0 };
  const close = () => { setOpenKey(undefined); if (readable) void refresh(); };
  return {
    revision, ready: authorized(), authorized,
    error: current?.error,
    recoveredError: failed && (failed.error === 'plan_stale' ? PLAN_CHANGED : PLAN_UNAVAILABLE),
    draft: drafts[key] ?? recovered,
    onChange: (draft: MobileQuestionDraft) => {
      if (authorized()) setDrafts(old => ({ ...old, [key]: draft }));
    },
    refuse: (message: string) => {
      if (binding && latest.current === binding) {
        attempt.current++;
        setOpenKey(undefined);
        setCheck({ key, binding, proved: false, error: message });
      }
    },
    retry: () => { void refresh(); },
    open: () => { Keyboard.dismiss(); if (!readable) setOpenKey(key); else void refresh({ open: true }); },
    onChoices: (y: number) => { choicesY.current = y; },
    heading,
    reader: openKey === key && current?.markdown ? {
      markdown: current.markdown, offset: position.y,
      onOffset: (y: number) => { positions.set(key, { y }); },
      onBack: close,
      onAnswer: () => {
        close();
        requestAnimationFrame(() => scroll.current?.scrollTo({ y: choicesY.current, animated: false }));
      },
    } : null,
  };
}

export type PlanReview = NonNullable<ReturnType<typeof usePlanReview>>;
