import React, { useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { localizeUtcInText, QUESTION_SKIP_TEXT, type PentacleNotification } from 'pentacle-chat-core';
import { Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import { agentQuestionSurfaceStreamId, durableQuestionCardModel, snoozedAgentQuestionUntil } from '../../services/agentQuestionNotifications';
import { usePentacleStreamActions, usePentacleStreamSelector } from '../../services/pentacleStream';
import { submitQuestionSubmission } from '../../services/questionSubmit';
import { hasPlan } from '../../services/questionPlan';
import { mobileQuestionItems, QuestionCardSurface, useMobileQuestionFlow } from '../MobileQuestions';

type LaterProps = { onOpenPlan: (id: string) => void };
function LaterQuestion({ notification, until, onOpenPlan }: LaterProps & { notification: PentacleNotification; until: string }) {
  const actions = usePentacleStreamActions();
  const [answerOpen, setAnswerOpen] = useState(false);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const working = useRef(false);
  const model = durableQuestionCardModel(notification);
  const entries = model ? mobileQuestionItems(model.question).map((question, i) => ({
    key: model.items[i].questionId,
    question,
    source: model.items[i],
  })) : [];
  const flow = useMobileQuestionFlow(entries);
  if (!model || !notification.question?.question_id) return null;
  const id = notification.question.question_id;
  const plan = model.items.some(item => hasPlan(item.question));

  async function run(operation: () => Promise<unknown>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    try { await operation(); }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Try again.'); }
    finally { working.current = false; setBusy(false); }
  }

  return <View style={styles.row}>
    <Text style={styles.title}>{localizeUtcInText(notification.title, notification.created_at)}</Text>
    <Text accessibilityLabel={`Returns ${new Date(until).toLocaleString()}`} style={styles.time}>{new Date(until).toLocaleString()}</Text>
    <View style={styles.actions}>
      <Pressable accessibilityRole="button" disabled={busy} style={styles.button}
        onPress={() => { void run(() => actions.snoozePrompt(id, null)); }}>
        <Text style={styles.link}>Bring back now</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityState={{ expanded: answerOpen }} style={styles.button}
        onPress={() => plan ? onOpenPlan(notification.notification_id) : setAnswerOpen(value => !value)}>
        <Text style={styles.link}>{answerOpen ? 'Hide card' : 'Open card'}</Text>
      </Pressable>
    </View>
    {answerOpen && !plan ? <QuestionCardSurface entries={entries} activeIndex={index} flow={flow} accent={Tokens.palette.green}
      submitting={busy} onIndexChange={setIndex}
      onSkip={() => { void run(() => submitQuestionSubmission(actions, agentQuestionSurfaceStreamId(notification), {
        action: { kind: 'durable', id: notification.notification_id, model },
        items: [entries[index].source],
        answers: [{ text: QUESTION_SKIP_TEXT }],
      })); }}
      onSend={() => { void run(() => submitQuestionSubmission(actions, agentQuestionSurfaceStreamId(notification), {
        action: { kind: 'durable', id: notification.notification_id, model },
        items: entries.map(entry => entry.source),
        answers: entries.map(entry => flow.answerFor(entry)),
      })); }} /> : null}
    {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}
  </View>;
}

export default function LaterQuestionGroup({ onOpenPlan }: LaterProps) {
  const notifications = usePentacleStreamSelector(state => state.notifications);
  const [open, setOpen] = useState(false);
  const snoozed = notifications.flatMap(notification => {
    const until = snoozedAgentQuestionUntil(notification);
    return until ? [{ notification, until }] : [];
  });
  if (!snoozed.length) return null;
  return <View testID="questions-later-group" style={styles.group}>
    <Pressable accessibilityRole="button" accessibilityState={{ expanded: open }} style={styles.button}
      onPress={() => setOpen(value => !value)}>
      <Text style={styles.title}>Later · {snoozed.length}</Text>
    </Pressable>
    {open ? snoozed.map(({ notification, until }) => (
      <LaterQuestion key={notification.notification_id} notification={notification} until={until} onOpenPlan={onOpenPlan} />
    )) : null}
  </View>;
}

const styles = themedStyles(() => ({
  group: { marginHorizontal: 16, borderTopWidth: 1, borderTopColor: Tokens.palette.line },
  row: { paddingVertical: 12, borderTopWidth: 1, borderTopColor: Tokens.palette.line },
  title: { fontWeight: '600', color: Tokens.palette.text, fontSize: 16 },
  time: { color: Tokens.palette.muted, marginTop: 4 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 16 },
  button: { minHeight: 44, justifyContent: 'center' },
  link: { color: Tokens.palette.green },
  error: { color: Tokens.palette.yellow },
}));
