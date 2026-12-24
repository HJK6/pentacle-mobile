import React, { useCallback, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useIsFocused } from '@react-navigation/native';
import { useRouter } from 'expo-router';
import { Fonts } from '../../../constants/Colors';
import { useActiveTheme } from '../../../constants/themes';
import { openExistingThread } from '../../services/threadNavigation';
import { latestThreads } from '../../services/threadViewModels';
import StatusTag from '../StatusTag';
import { ThreadMark } from '../threads/ThreadMark';
import { useThreadListRead } from '../threads/useThreadListRead';

/** Every open thread, one tap from the assistant's chat. It shares the Threads tab's read and its saved list. */
export const LatestThreads = React.memo(function LatestThreads() {
  const focused = useIsFocused();
  const router = useRouter();
  const { palette: p, name, scheme } = useActiveTheme();
  const { transport, threads, overviews } = useThreadListRead({ focused, showing: true });
  // A second tap during the transition must not open a second screen. Coming back makes a new visit.
  const visit = useRef({ focused, opened: false });
  if (visit.current.focused !== focused) visit.current = { focused, opened: false };
  const open = useCallback((id: string) => {
    if (!visit.current.focused || visit.current.opened) return;
    visit.current.opened = true;
    openExistingThread(id, router.push);
  }, [router]);
  const rows = latestThreads(threads, overviews);
  if (!rows.length) return null;
  const corners = name === 'cosmic' ? styles.cut : styles.round;
  return <ScrollView horizontal testID="latest-threads" showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled"
    style={[styles.strip, { borderBottomColor: p.rowLine }]} contentContainerStyle={styles.content}>
    {rows.map(thread => <Pressable key={thread.id} testID={`latest-thread-${thread.id}`} accessibilityRole="button"
      accessibilityLabel={`Open ${thread.title}${thread.waiting ? ', needs you' : ''}${thread.working ? ', working' : ''}`} disabled={!transport.ready}
      accessibilityState={{ disabled: !transport.ready }} onPress={() => open(thread.id)} style={styles.target}>
      {({ pressed }) => <View style={[styles.chip, corners, { backgroundColor: p.inkGlass, borderColor: pressed ? p.green : thread.waiting ? `${p.amber}80` : p.line }]}>
        <View testID="thread-mark" style={[styles.mark, { backgroundColor: scheme === 'light' ? thread.lightColor : thread.color }]}>
          <ThreadMark path={thread.mark} color={p.onAccent} size={12} />
        </View>
        <Text numberOfLines={1} style={[styles.title, { color: p.text }]}>{thread.title}</Text>
        {thread.waiting === true && <View testID="latest-thread-attention" style={[styles.attention, { backgroundColor: p.amber }]} />}
        {thread.working && <StatusTag status="working" />}
      </View>}
    </Pressable>)}
  </ScrollView>;
});

const styles = StyleSheet.create({
  strip: { flexGrow: 0, flexShrink: 0, borderBottomWidth: 1 },
  content: { paddingHorizontal: 12, gap: 8 },
  // The chip is drawn 30 points high; its target takes the whole line.
  target: { paddingVertical: 8 },
  chip: { height: 30, borderWidth: 1, paddingLeft: 5, paddingRight: 10, flexDirection: 'row', alignItems: 'center', gap: 7 },
  cut: { borderTopLeftRadius: 6, borderBottomRightRadius: 6 }, round: { borderRadius: 12 },
  mark: { width: 20, height: 20, alignItems: 'center', justifyContent: 'center', borderTopLeftRadius: 4, borderBottomRightRadius: 4 },
  title: { maxWidth: 220, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14 },
  attention: { width: 6, height: 6, borderRadius: 3 },
});
