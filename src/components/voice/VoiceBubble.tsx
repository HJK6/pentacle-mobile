import React from 'react';
import { Text, View } from 'react-native';
import Svg, { Path } from 'react-native-svg';

import Bevel from '../Bevel';
import { Fonts, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { downsampleLevels, formatDuration } from '../../services/voiceRecording';

// The pending "TRANSCRIBING" voice bubble from the design original: a play glyph,
// the recorded metering downsampled to 30 bars, and the duration. Decoration only
// in this scope (no playback). Green-tinted beveled bubble on the user side,
// right-aligned under its caption like the text bubble it becomes.
const BUBBLE_BARS = 30;
const BAR_AREA_H = 22;

export default function VoiceBubble({
  levels,
  durationS,
  failed = false,
  testID = 'voice-bubble',
}: {
  levels: number[];
  durationS: number;
  /** A failed send outlines the bubble in amber, like a failed text bubble. */
  failed?: boolean;
  testID?: string;
}) {
  const bars = downsampleLevels(levels ?? [], BUBBLE_BARS);
  return (
    <View testID={testID} style={[styles.wrap, failed && styles.failed]}>
      <Bevel cut={10} fill={`${Tokens.palette.green}16`} stroke={failed ? Tokens.palette.amber : `${Tokens.palette.green}55`} contentStyle={styles.row}>
        <Svg width={12} height={12} viewBox="0 0 24 24">
          <Path d="M7 4l13 8-13 8z" fill={Tokens.palette.green} />
        </Svg>
        <View style={styles.bars}>
          {bars.map((v, i) => (
            <View
              key={i}
              style={{
                width: 2.5,
                height: Math.max(2, Math.round(v * BAR_AREA_H)),
                backgroundColor: Tokens.palette.green,
                opacity: 0.4 + v * 0.6,
                borderRadius: 2,
              }}
            />
          ))}
        </View>
        <Text testID={`${testID}-duration`} style={styles.duration}>
          {formatDuration(durationS)}
        </Text>
      </Bevel>
    </View>
  );
}

const styles = themedStyles(() => ({
  wrap: { alignSelf: 'flex-end', maxWidth: '84%' },
  failed: { opacity: 0.72 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingVertical: 10,
    paddingHorizontal: 14,
  },
  bars: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    height: BAR_AREA_H,
  },
  duration: {
    fontFamily: Fonts.jetBrainsMono.medium,
    fontSize: 12,
    color: Tokens.palette.text,
    fontVariant: ['tabular-nums'],
  },
}));
