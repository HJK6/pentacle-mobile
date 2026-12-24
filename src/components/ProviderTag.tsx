import React from 'react';
import { Text, View } from 'react-native';
import { Fonts, Tokens, type ProviderName } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { Brackets, Spark } from './ArcaneAtoms';
import { providerDisplayName } from '../services/modelDisplay';

type Props = {
  provider: ProviderName | string;
  color?: string;
};

export default function ProviderTag({ provider, color = Tokens.palette.green }: Props) {
  const normalized = String(provider).toLowerCase();
  const isClaude = normalized === 'claude';
  const isComposite = normalized === 'composite';

  return (
    <View style={styles.root}>
      {isClaude || isComposite ? <Spark size={12} color={color} /> : <Brackets size={12} color={color} />}
      <Text style={[styles.label, { color }]}>{providerDisplayName(normalized, 'Codex')}</Text>
    </View>
  );
}

const styles = themedStyles(() => ({
  root: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  label: {
    fontFamily: Fonts.jetBrainsMono.medium,
    fontSize: Tokens.type.meta,
    letterSpacing: 0.5,
  },
}));
