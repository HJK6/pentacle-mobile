import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { localizeUtcInText } from 'pentacle-chat-core';
import { useActiveTheme } from '../../../constants/themes';
import { Fonts } from '../../../constants/Colors';
import { plainInlineMarkdown } from '../../utils/plainInlineMarkdown';
import type { ThreadRecap } from '../../services/threadRecap';
import type { RecapNote } from './useRecapNote';

/** The recap the open thread was given, while it is still quiet. */
export const QuietRecap = React.createContext<RecapNote | undefined>(undefined);

export function ThreadRecapNote({ recap }: { recap: ThreadRecap }) {
  const { palette: p } = useActiveTheme();
  return <View testID="thread-recap" style={[styles.note, { borderColor: p.lineStrong }]}>
    <Text accessibilityRole="header" style={[styles.label, { color: p.muted }]}>Recap</Text>
    <Text style={[styles.summary, { color: p.text }]}>{plainInlineMarkdown(localizeUtcInText(recap.summary, recap.at))}</Text>
    {!!recap.next.trim() && <Text style={[styles.detail, { color: p.dim }]}>Next · {plainInlineMarkdown(localizeUtcInText(recap.next, recap.at))}</Text>}
  </View>;
}

const styles = StyleSheet.create({
  note: { gap: 4, marginVertical: 8, paddingVertical: 10, borderTopWidth: 1, borderBottomWidth: 1 },
  label: { fontFamily: Fonts.rajdhani.medium, fontSize: 13, lineHeight: 16 },
  summary: { fontFamily: Fonts.rajdhani.bold, fontSize: 17, lineHeight: 22 },
  detail: { fontFamily: Fonts.rajdhani.medium, fontSize: 15, lineHeight: 20 },
});
