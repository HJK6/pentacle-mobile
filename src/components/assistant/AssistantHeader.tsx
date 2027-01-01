import HeaderVoiceMic from '../voice/HeaderVoiceMic';
import { compactHeaderLayout } from '../headerLayout';
import React from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Fonts, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import ArcaneRingFrame from '../ArcaneRingFrame';
import { AssistantIcon, assistantAccent } from './assistantIdentity';
import { spokenAssistantName, type AssistantIdentity } from '../../services/assistantIdentity';
import StatusTag from '../StatusTag';

type Props = {
  identity: AssistantIdentity; pending: number; /** Not known before the service has told it. */ lanes: number | undefined; blocked?: number; working: boolean;
  onStatus(): void; onQuestions(): void;
};

function QuestionsButton({ count, onPress }: { count: number; onPress(): void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={styles.button}
    accessibilityLabel={`Questions, ${count} pending`}>
    <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={Tokens.palette.dim}
      strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round">
      <Path d="M9.2 9a2.9 2.9 0 1 1 4.3 2.5c-.9.55-1.5 1-1.5 2.1M12 17.4v.05" />
    </Svg>
    {count > 0 ? <Text testID="assistant-questions-badge" style={styles.badge}>{count}</Text> : null}
  </Pressable>;
}

export default function AssistantHeader({ identity, pending, lanes, blocked = 0, working, onStatus, onQuestions }: Props) {
  const counted = lanes === undefined ? 'open lanes' : `${lanes} open lanes${blocked > 0 ? `, ${blocked} blocked` : ''}`;
  return <View testID="assistant-header" style={styles.header}>
    <View style={styles.identity}>
      <Pressable accessibilityRole="button" accessibilityLabel={`${spokenAssistantName(identity.name)} status, ${counted}`}
      onPress={onStatus} style={styles.identityMark}>
      <ArcaneRingFrame size={38} color={assistantAccent(identity)} identity>
        <AssistantIcon identity={identity} size={38 * 0.64} />
      </ArcaneRingFrame>
      </Pressable>
      <View style={styles.nameBlock}>
        <Pressable onPress={onStatus} accessibilityRole="button" accessibilityLabel={`${spokenAssistantName(identity.name)} status`} style={{ flexShrink: 1 }}>
          <Text style={styles.name} numberOfLines={1}>{identity.name}</Text>
        </Pressable>
        <Pressable onPress={onStatus} accessibilityRole="button" accessibilityLabel={counted} style={styles.meta}>
          <StatusTag status={working ? 'working' : 'idle'} />
          {lanes === undefined ? null : <Text style={styles.lanes}>{lanes} LANES</Text>}
          {blocked > 0 ? <Text testID="assistant-lanes-blocked" style={styles.blocked}>{blocked} BLOCKED</Text> : null}
          {/* Extends the ~13pt row to a 44pt target; unlike hitSlop, the overflowing child is hit-tested outside the parent. */}
          <View testID="assistant-meta-hit-area" style={styles.metaHitArea} />
        </Pressable>
      </View>
      <HeaderVoiceMic />
    </View>
    <QuestionsButton count={pending} onPress={onQuestions} />
  </View>;
}

const styles = themedStyles(() => ({
  header: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingHorizontal: 12,
    paddingBottom: 12, borderBottomWidth: 1, borderBottomColor: `${Tokens.palette.green}33` },
  button: { width: 40, height: 40, borderRadius: 4, borderWidth: 1, borderColor: Tokens.palette.line,
    backgroundColor: Tokens.palette.inkGlass, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -6, right: -5, height: 17, minWidth: 17, paddingHorizontal: 4,
    borderRadius: 999, overflow: 'hidden', textAlign: 'center', lineHeight: 17,
    backgroundColor: Tokens.palette.amber, color: Tokens.palette.ink, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10 },
  identity: compactHeaderLayout.identity,
  identityMark: { flexShrink: 0 },
  nameBlock: compactHeaderLayout.copy,
  name: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 19 },
  meta: { flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 3 },
  metaHitArea: { position: 'absolute', left: 0, right: 0, top: -16, bottom: -16 },
  lanes: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 9.5, letterSpacing: 0.5 },
  blocked: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 9.5, letterSpacing: 0.5 },
}));
