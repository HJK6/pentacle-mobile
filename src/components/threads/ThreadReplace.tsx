import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { selectMachineStatusList } from 'pentacle-chat-core';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { isIdentityHost } from '../../config/local';
import { usePentacleStreamSelectorWhen } from '../../services/pentacleStream';
import { createSpawnIntentKeeper } from '../../services/spawnIntent';
import { replaceError, replaceMessage, type ReplaceChoice, type Replacement } from '../../services/threadReplace';
import { Spinner } from '../ArcaneAtoms';
import { useNewSessionFlow } from '../useNewSessionFlow';
import { Icon } from './ThreadList';
import { ThreadMenu, type ThreadMenuProps } from './ThreadMenu';

/** The requests belong to the caller, bound to the agent the thread showed. */
export type ThreadReplaceActions = {
  op: Replacement | null; canStart: boolean;
  start: (choice: ReplaceChoice, requestId: string) => Promise<void>; retry: () => Promise<void>; dismiss: () => Promise<void>;
};

// What was written stays with its thread while the picker is closed.
const prompts = new Map<string, string>();

export function ThreadAgentMenu({ threadId, from, replace, ...menu }: ThreadMenuProps & {
  threadId: string; from: string; replace: ThreadReplaceActions;
}) {
  const machines = usePentacleStreamSelectorWhen(true, selectMachineStatusList);
  const intent = useMemo(createSpawnIntentKeeper, []);
  const flow = useNewSessionFlow({
    machines: machines.filter(machine => !isIdentityHost(machine.host)), threadIntent: intent, onOpened: () => {},
    replace: { from, prompt: () => prompts.get(threadId) ?? '', onPrompt: text => { prompts.set(threadId, text); },
      async start({ idempotencyKey, host, provider, model, effort, catalogVersion, resolutionSource, account, prompt }) {
        try {
          await replace.start({ prompt, target: { host, provider, model, effort, catalog_version: catalogVersion, resolution_source: resolutionSource,
            ...(account && { account }) } }, idempotencyKey);
        } catch (error) { throw replaceError(error); }
        prompts.delete(threadId);
      } },
  });
  return <ThreadMenu {...menu} change={{ start: flow.start, disabled: !replace.canStart || !flow.canStart,
    visible: flow.visible, modal: flow.modal }} />;
}

const clock = (seconds: number) => {
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  if (seconds >= 3600) parts.unshift(Math.floor(seconds / 3600));
  return parts.map(part => String(part).padStart(2, '0')).join(':');
};

/** Takes the place of Working above the composer while an agent changes, and after it could not. */
export function ReplaceRow({ replace, current }: { replace: ThreadReplaceActions & { op: Replacement }; current: string }) {
  const { palette: p } = useActiveTheme();
  const { op } = replace;
  const running = op.state === 'running';
  const elapsed = () => Math.max(0, Math.floor((performance.now() - op.start) / 1000));
  const [seconds, setSeconds] = useState(elapsed);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    setNotice('');
    if (!running) return;
    setSeconds(elapsed());
    const timer = setInterval(() => setSeconds(elapsed()), 1000);
    return () => clearInterval(timer);
  }, [running, op.id, op.start]);
  const run = async (work: () => Promise<void>) => {
    setBusy(true); setNotice('');
    try { await work(); } catch (error) { setNotice(replaceMessage(error)); } finally { setBusy(false); }
  };
  if (running) return <View testID="thread-replace-row" accessible accessibilityRole="text" accessibilityLabel={`Starting ${op.name || 'a new agent'}`} style={styles.row}>
    <Spinner size={13} color={p.green} strokeWidth={3} durationMs={800} trackOpacity={0.15} segmentFraction={0.25} />
    <Text style={[styles.starting, { color: p.green }]}>{`Starting ${op.name || 'a new agent'} ${clock(seconds)}`}</Text>
  </View>;
  const words = notice || (op.state === 'desk' ? `The change to ${op.name || 'the new agent'} is not finished. The front desk is checking it.`
    : `${op.name || 'The new agent'} couldn’t start.${current ? ` ${current} is still here.` : ''}`);
  return <View testID="thread-replace-row" style={styles.row}>
    <Text accessibilityLiveRegion="polite" style={[styles.words, { color: p.dim }]}>{words}</Text>
    {op.state === 'failed' && <>
      {op.choice && <Pressable accessibilityRole="button" accessibilityLabel="Try again" disabled={busy} hitSlop={10} onPress={() => void run(replace.retry)}
        style={busy && styles.off}><Text style={[styles.again, { color: p.green }]}>Try again</Text></Pressable>}
      <Pressable accessibilityRole="button" accessibilityLabel="Cancel handoff" disabled={busy} hitSlop={10} onPress={() => void run(replace.dismiss)}
        style={busy && styles.off}><Icon d="M7 7l10 10M17 7L7 17" size={16} color={p.dim} /></Pressable>
    </>}
  </View>;
}

/** Chat draws this row in the place of its own Working row. */
export const ComposerStatusRow = React.createContext<React.ReactNode>(null);

/** Messages saved during a change wait for the agent that will answer them. */
export const WaitingForAgent = React.createContext<{ name: string; requests: ReadonlySet<string> } | null>(null);

const styles = StyleSheet.create({
  off: { opacity: 0.45 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 16, paddingHorizontal: 4 },
  starting: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 12, lineHeight: 16, letterSpacing: 1, fontVariant: ['tabular-nums'] },
  words: { flexShrink: 1, fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 17 }, again: { fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11.5 },
});
