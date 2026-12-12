import React from 'react';
import { Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Fonts, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import MessageSelectableText from './MessageSelectableText';

type Props = {
  visible: boolean;
  /** The whole loaded conversation as one selectable block (chronological). */
  text: string;
  copied?: boolean;
  onCopyAll: () => void;
  onClose: () => void;
};

/**
 * Full-screen "Select text" surface for copying across messages
 * (spec spec_pentacle__mobile_copy_across_messages_2026_12). The conversation is
 * rendered as a single selectable Text, so iOS native drag-selection spans
 * several messages — unlike the per-bubble native text views in the transcript,
 * which confine selection to one message. Per-message copy is untouched.
 */
export default function ConversationSelectionOverlay({ visible, text, copied = false, onCopyAll, onClose }: Props) {
  const insets = useSafeAreaInsets();
  const hasText = text.trim().length > 0;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={[styles.backdrop, { paddingTop: Math.max(insets.top, 12) }]} testID="conversation-selection-overlay">
        <View style={styles.header}>
          <Text style={styles.title} {...{ selectable: false }}>Select text</Text>
          <View style={styles.actions}>
            <Pressable
              testID="conversation-selection-copy-all"
              style={styles.copyAllButton}
              onPress={onCopyAll}
              disabled={!hasText}
              accessibilityRole="button"
              accessibilityLabel="Copy all messages"
            >
              <Text style={[styles.copyAllText, !hasText && styles.disabledText]}>{copied ? 'Copied' : 'Copy all'}</Text>
            </Pressable>
            <Pressable
              testID="conversation-selection-close"
              style={styles.doneButton}
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close select text"
            >
              <Text style={styles.doneText}>Done</Text>
            </Pressable>
          </View>
        </View>
        <Text style={styles.hint} {...{ selectable: false }}>Drag to select across messages, then Copy.</Text>
        <ScrollView style={styles.scroll} contentContainerStyle={[styles.scrollContent, { paddingBottom: Math.max(insets.bottom, 24) }]}>
          {/*
            Render the conversation through the native UITextView (MessageSelectableText),
            not RN `<Text selectable>`. On iOS the system "Copy" over a `<Text selectable>`
            copies the whole text node, not the dragged selection, so a multi-message
            drag-select would still copy the entire conversation. The native UITextView
            (isSelectable) lets UIKit own selection + Copy, so Copy places exactly the
            selected span on the pasteboard — the same mechanism that makes per-bubble
            single-message copy correct — while the single block lets a drag span messages.
          */}
          <MessageSelectableText
            testID="conversation-selection-text"
            style={styles.body}
          >
            {hasText ? text : 'No messages to copy yet.'}
          </MessageSelectableText>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = themedStyles(() => ({
  backdrop: {
    flex: 1,
    backgroundColor: Tokens.palette.panel,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: Tokens.palette.line,
  },
  title: {
    fontFamily: Fonts.rajdhani.bold,
    fontSize: 20,
    color: Tokens.palette.text,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  copyAllButton: {
    borderWidth: 1,
    borderColor: `${Tokens.palette.green}66`,
    borderRadius: 8,
    paddingVertical: 8,
    paddingHorizontal: 14,
  },
  copyAllText: {
    fontFamily: Fonts.rajdhani.bold,
    fontSize: 15,
    color: Tokens.palette.green,
  },
  disabledText: {
    color: Tokens.palette.muted,
  },
  doneButton: {
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  doneText: {
    fontFamily: Fonts.jetBrainsMono.medium,
    fontSize: 14,
    color: Tokens.palette.muted,
  },
  hint: {
    fontFamily: Fonts.rajdhani.medium,
    fontSize: 13,
    color: Tokens.palette.muted,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 4,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: 18,
    paddingTop: 8,
  },
  body: {
    fontFamily: Fonts.jetBrainsMono.regular,
    fontSize: 15,
    lineHeight: 23,
    color: Tokens.palette.text,
  },
}));
