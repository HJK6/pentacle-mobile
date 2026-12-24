import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { QUESTION_SNOOZE_PRESETS, questionLaterDraft, questionLaterMessage } from 'pentacle-chat-core';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { ASSISTANT_STREAM_ID } from '../../services/assistantIdentity';
import { useRouter } from 'expo-router';
import { usePentacleStreamActions, usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import { releaseDraft, setDraft as setComposerDraft } from '../../services/composerDrafts';
import { secretSaves, useSecretSaving } from './typed/secretEntry';

export default function QuestionLaterAction({ questionId, title, accent, disabled, offerOwnTime = true }: {
  questionId: string;
  title: string;
  accent: string;
  disabled?: boolean;
  // "Something else" takes typed words; a secret card does not offer it.
  offerOwnTime?: boolean;
}) {
  const actions = usePentacleStreamActions();
  // A secret card's save in flight holds the question: no Later until it settles.
  const held = useSecretSaving(questionId);
  const [open, setOpen] = useState(false);
  const router = useRouter();
  const threadHome = usePentacleStreamSelectorWhen(open, (state) => state.sessions.some(
    item => item.stream_id === ASSISTANT_STREAM_ID && item.capabilities?.thread_home_v2 === true));
  const homeQuestion = usePentacleStreamSelectorWhen(open, (state) => state.sessions.some(
    item => item.stream_id === ASSISTANT_STREAM_ID && item.capabilities?.protected_home_v1 === true)
    && (state.notifications ?? []).some(item => item.question?.question_id === questionId && item.question.assistant_home === true));
  const [custom, setCustom] = useState(false);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');
  const sending = useRef(false);
  const optimisticId = useRef('');
  const close = () => {
    if (sending.current) return;
    if (sent) {
      optimisticId.current = '';
      setSent(false);
    }
    if (!optimisticId.current) setCustom(false);
    setOpen(false);
  };

  async function run(action: () => Promise<void>) {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setError('');
    try { await action(); }
    catch (failure) { setError(failure instanceof Error && failure.message ? failure.message : 'Could not complete the request.'); }
    finally { sending.current = false; setBusy(false); }
  }

  const choosePreset = (durationMs: number) => run(async () => {
    if (secretSaves.has(questionId)) return;
    await actions.snoozePrompt(questionId, new Date(Date.now() + durationMs).toISOString());
    setOpen(false);
  });

  const openThreads = () => { close(); router.push('/(tabs)/threads'); };
  const openHomeDiscussion = () => {
    if (optimisticId.current) return;
    if (!releaseDraft(ASSISTANT_STREAM_ID)) { setError('Finish or cancel the thread reply first.'); return; }
    const message = questionLaterDraft(questionId, draft);
    setComposerDraft(ASSISTANT_STREAM_ID, previous => [previous, message].filter(Boolean).join('\n\n'));
    setDraft('');
    close();
    router.push('/(tabs)/assistant');
  };

  const sendLater = () => run(async () => {
    if (threadHome) return;
    const message = questionLaterMessage(questionId, title, draft);
    if (optimisticId.current) {
      if (!await actions.retryOptimisticSend(optimisticId.current)) throw new Error('Message could not be sent.');
    } else {
      const id = actions.appendOptimisticUserMessage(ASSISTANT_STREAM_ID, message);
      if (!id) throw new Error('Message could not be queued.');
      optimisticId.current = id;
      try {
        const accepted = await actions.sendMessage({ streamId: ASSISTANT_STREAM_ID, text: message, optimisticId: id });
        if (!accepted) throw new Error('Message could not be sent.');
      } catch (failure) {
        actions.markOptimisticFailed(id, failure instanceof Error ? failure.message : undefined);
        throw failure;
      }
    }
    setSent(true);
    setDraft('');
  });

  return <>
    <Pressable testID="question-later" accessibilityRole="button" disabled={disabled || held} onPress={() => setOpen(true)}
      style={[styles.button, { borderColor: accent }]}>
      <Text style={[styles.buttonText, { color: accent }]}>Later</Text>
    </Pressable>
    <Modal transparent visible={open} animationType="fade" onRequestClose={close}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={styles.backdrop}>
        <View accessibilityViewIsModal style={styles.panel}>
          <Text style={styles.title}>Later</Text>
          <ScrollView keyboardShouldPersistTaps="handled">
            {sent ? <Text accessibilityLiveRegion="polite" style={styles.copy}>Message sent</Text>
              : custom ? <>
                <TextInput accessibilityLabel="When should this question return?" placeholder="When should this question return?"
                  multiline value={draft} onChangeText={setDraft} editable={!threadHome && !busy && !optimisticId.current}
                  placeholderTextColor={Tokens.palette.muted} style={styles.input} />
                <Pressable accessibilityRole="button" disabled={busy || (!homeQuestion && !threadHome && !draft.trim())}
                  onPress={homeQuestion ? openHomeDiscussion : threadHome ? openThreads : () => { void sendLater(); }} style={styles.option}>
                  <Text style={[styles.copy, { color: accent }]}>{homeQuestion ? 'Open Assistant' : threadHome ? 'Open Threads' : error ? 'Retry' : 'Send to front desk'}</Text>
                </Pressable>
              </> : <>
                {QUESTION_SNOOZE_PRESETS.map(({ label, durationMs }) => (
                  <Pressable key={label} accessibilityRole="button" disabled={busy} onPress={() => { void choosePreset(durationMs); }} style={styles.option}>
                    <Text style={styles.copy}>{label}</Text>
                  </Pressable>
                ))}
                {offerOwnTime ? <Pressable accessibilityRole="button" disabled={busy}
                  onPress={homeQuestion ? openHomeDiscussion : threadHome ? openThreads : () => { setCustom(true); setError(''); }} style={styles.option}>
                  <Text style={[styles.copy, { color: accent }]}>{homeQuestion ? 'Open Assistant' : threadHome ? 'Open Threads' : 'Something else'}</Text>
                </Pressable> : null}
              </>}
            {error ? <Text accessibilityLiveRegion="polite" style={[styles.copy, { color: Tokens.palette.yellow }]}>{error}</Text> : null}
          </ScrollView>
          <Pressable accessibilityRole="button" disabled={busy} onPress={close} style={styles.option}>
            <Text style={styles.copy}>Close</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  </>;
}

const styles = themedStyles(() => ({
  button: { borderWidth: 1, borderRadius: 8, minHeight: 44, paddingHorizontal: 12, justifyContent: 'center' },
  buttonText: { fontFamily: Fonts.rajdhani.bold, fontSize: 15 },
  backdrop: { flex: 1, justifyContent: 'center', padding: 20, backgroundColor: Tokens.palette.shadeModal },
  panel: { maxHeight: '85%', borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 12, padding: 16, backgroundColor: Tokens.palette.ink },
  title: { fontFamily: Fonts.rajdhani.bold, fontSize: 22, color: Tokens.palette.text, marginBottom: 8 },
  option: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 6 },
  copy: { color: Tokens.palette.text, fontSize: 16 },
  input: { minHeight: 78, padding: 10, borderWidth: 1, borderRadius: 8, borderColor: Tokens.palette.line, color: Tokens.palette.text },
}));
