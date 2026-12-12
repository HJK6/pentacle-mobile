import React from 'react';
import { View } from 'react-native';

import { MACHINES, Tokens, type MachineName, type MachineSigilKind } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import MachineSigil from '../MachineSigil';

// The question's source: the assistant's ring (its identity sigil in lamp green) or the session host's
// machine sigil in its accent ring. Swap for P3's MachineMark/LampRing if they become shared.
export default function SourceMark({ isAssistant, assistantSigil, machineName, accent, size = 32 }: {
  isAssistant: boolean;
  assistantSigil: MachineSigilKind;
  machineName: MachineName;
  accent: string;
  size?: number;
}) {
  const kind = isAssistant ? assistantSigil : MACHINES[machineName].kind;
  const color = isAssistant ? Tokens.palette.green : accent;
  return (
    <View
      testID="questions-source-mark"
      style={[styles.ring, { width: size, height: size, borderRadius: size / 2, borderColor: color }]}
    >
      <MachineSigil kind={kind} size={Math.round(size * 0.58)} color={color} />
    </View>
  );
}

const styles = themedStyles(() => ({
  ring: { borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
}));
