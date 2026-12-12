import React from 'react';
import { Image, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { PentacleQuestionBlob } from 'pentacle-chat-core';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import { useQuestionPicture } from './useQuestionPicture';

// A card picture with a neutral placeholder (carrying the picture's title) while it loads or
// after it failed. It never blocks answering.
export default function QuestionPicture({ blob, alt, title, aspect, style, testID }: {
  blob: PentacleQuestionBlob;
  alt: string;
  title?: string;
  aspect: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}) {
  const { uri, failed } = useQuestionPicture(blob);
  return (
    <View testID={testID} style={[styles.frame, { aspectRatio: aspect }, style]}>
      {uri ? (
        <Image testID={testID ? `${testID}-image` : undefined} source={{ uri }} accessibilityLabel={alt} resizeMode="cover" style={styles.image} />
      ) : (
        <View testID={testID ? `${testID}-placeholder` : undefined} accessibilityLabel={alt} style={styles.placeholder}>
          <Text numberOfLines={2} style={styles.placeholderText}>{title || alt}</Text>
          {failed ? <Text style={styles.placeholderNote}>Picture unavailable</Text> : null}
        </View>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  frame: { width: '100%', borderRadius: 3, overflow: 'hidden', backgroundColor: Tokens.palette.panel },
  image: { width: '100%', height: '100%' },
  placeholder: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 8, gap: 4, backgroundColor: Tokens.palette.panel },
  placeholderText: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13, textAlign: 'center' },
  placeholderNote: { color: Tokens.palette.faint, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 9.5 },
}));
