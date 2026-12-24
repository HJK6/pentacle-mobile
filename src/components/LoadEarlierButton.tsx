import React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text } from 'react-native';
import FontAwesome from '@expo/vector-icons/FontAwesome';

type Props = {
  chrome: { border: string; surface: string; accent: string };
  loading: boolean;
  onPress?: () => void;
  count?: number;
  /** Other words for the same element, as for newer messages. */
  label?: string;
};

export function LoadEarlierButton({ chrome, loading, onPress, count = 0, label: words }: Props) {
  const label = words ?? (loading ? 'Loading earlier messages'
    : count > 0 ? `Load ${count} earlier messages` : 'Load earlier messages');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ busy: loading, disabled: loading }}
      style={[historyStyles.loadEarlierButton, { borderColor: chrome.border, backgroundColor: chrome.surface }]}
      onPress={onPress}
      disabled={loading}
    >
      {loading ? <ActivityIndicator color={chrome.accent} size="small" /> : <FontAwesome name="chevron-up" size={11} color={chrome.accent} />}
      <Text selectable={false} style={[historyStyles.loadEarlierText, { color: chrome.accent }]}>{label}</Text>
    </Pressable>
  );
}

export const historyStyles = StyleSheet.create({
  loadEarlierButton: {
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    borderRadius: 999,
    borderWidth: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 4,
    marginBottom: 8,
  },
  loadEarlierText: {
    fontSize: 12,
    lineHeight: 15,
    fontWeight: '800',
  },
});
