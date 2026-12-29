import { useVoiceSurface } from '../services/voicePresentation';
import VoiceRecordingOverlay from './voice/VoiceRecordingOverlay';
import React from 'react';
import { Modal, Pressable, Text, View } from 'react-native';
import { Fonts, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';

type Props = {
  visible: boolean;
  title?: string;
  subject?: 'chat' | 'thread';
  reportCount?: number;
  reportUnreadCount?: number;
  onSelectText?: () => void;
  onReports?: () => void;
  changeAgent?: { disabled: boolean; onPress: () => void };
  onRename?: () => void;
  onDelete?: () => void;
  onClose: () => void;
};

/**
 * Bottom action sheet for a single chat or thread.
 * Matches the SummonModal slide-up aesthetic. The caller owns what each
 * action does (rename modal, delete confirm) and is responsible for closing.
 */
export default function ChatActionSheet({ visible, subject = 'chat', reportCount = 0, reportUnreadCount = 0, onSelectText, onReports, changeAgent, onRename, onDelete, onClose }: Props) {
  useVoiceSurface({ page_id: 'other', title: subject === 'chat' ? 'Chat actions' : 'Thread actions' }, visible, { priority: 2, bottom: 24 });
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessible={false} style={styles.backdrop} onAccessibilityEscape={onClose} onPress={onClose} testID="chat-action-sheet">
        <Pressable accessible={false} style={styles.sheet} onPress={(event) => event?.stopPropagation?.()}>
          <View style={styles.handle} />
          {onSelectText ? (
            <Pressable
              testID="chat-action-select-text"
              style={[styles.row, { borderColor: `${Tokens.palette.green}55` }]}
              onPress={onSelectText}
              accessibilityRole="button"
              accessibilityLabel="Select text across messages"
            >
              <Text style={[styles.glyph, { color: Tokens.palette.green }]}>☰</Text>
              <View style={styles.reportLabelWrap}>
                <Text style={styles.rowLabel}>Select text</Text>
                <Text style={styles.reportMeta}>Copy across several messages</Text>
              </View>
            </Pressable>
          ) : null}
          {reportCount > 0 && onReports ? (
            <Pressable
              testID="chat-action-reports"
              style={[styles.row, { borderColor: `${Tokens.palette.green}55` }]}
              onPress={onReports}
              accessibilityRole="button"
              accessibilityLabel={`Reports, ${reportUnreadCount} unread`}
            >
              <View style={styles.reportGlyphWrap}>
                <Text style={[styles.glyph, { color: Tokens.palette.green }]}>▤</Text>
                {reportUnreadCount > 0 ? <View style={styles.unreadDot} /> : null}
              </View>
              <View style={styles.reportLabelWrap}>
                <Text style={styles.rowLabel}>Reports</Text>
                <Text style={styles.reportMeta}>{reportCount} from child agents · {reportUnreadCount} unread</Text>
              </View>
            </Pressable>
          ) : null}

          {subject === 'thread' && changeAgent && (
            <Pressable testID="chat-action-change-agent" accessibilityRole="button" accessibilityLabel="Change agent"
              disabled={changeAgent.disabled} accessibilityState={{ disabled: changeAgent.disabled }} onPress={changeAgent.onPress}
              style={[styles.row, { borderColor: `${Tokens.palette.green}55`, opacity: changeAgent.disabled ? 0.45 : 1 }]}>
              <Text style={[styles.glyph, { color: Tokens.palette.green }]}>⟳</Text>
              <Text style={styles.rowLabel}>Change agent</Text>
            </Pressable>
          )}
          {onRename ? (
          <Pressable
            testID="chat-action-rename"
            style={[styles.row, { borderColor: `${Tokens.palette.green}55` }]}
            onPress={onRename}
            accessibilityRole="button"
              accessibilityLabel={`Rename ${subject}`}
          >
            <Text style={[styles.glyph, { color: Tokens.palette.green }]}>✎</Text>
            <Text style={styles.rowLabel}>Rename</Text>
          </Pressable>

          ) : null}

          {onDelete ? (
            <Pressable
              testID="chat-action-delete"
              style={[styles.row, { borderColor: `${Tokens.palette.red}66` }]}
              onPress={onDelete}
              accessibilityRole="button"
                accessibilityLabel={`Delete ${subject}`}
            >
              <Text style={[styles.glyph, { color: Tokens.palette.red }]}>🗑</Text>
              <Text style={[styles.rowLabel, styles.destructiveLabel]}>Delete</Text>
            </Pressable>
          ) : null}

          <Pressable
            testID="chat-action-cancel"
            style={styles.cancelButton}
            onPress={onClose}
            accessibilityRole="button"
            accessibilityLabel="Cancel"
          >
            <Text style={styles.cancelText}>Cancel</Text>
          </Pressable>
        </Pressable>
      </Pressable>
    <VoiceRecordingOverlay visible={visible} priority={2} onReturn={onClose} hostName="chat-actions" />
    </Modal>
  );
}

const styles = themedStyles(() => ({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: Tokens.palette.backdrop,
  },
  sheet: {
    width: '100%',
    backgroundColor: Tokens.palette.panel,
    borderTopWidth: 1,
    borderTopColor: Tokens.palette.line,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 32,
    gap: 12,
  },
  handle: {
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: Tokens.palette.line,
    alignSelf: 'center',
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 16,
    paddingHorizontal: 18,
  },
  glyph: {
    fontFamily: Fonts.rajdhani.bold,
    fontSize: 18,
    width: 22,
    textAlign: 'center',
  },
  reportGlyphWrap: { position: 'relative' },
  unreadDot: { position: 'absolute', right: -2, top: -2, width: 7, height: 7, borderRadius: 4, backgroundColor: Tokens.palette.green },
  reportLabelWrap: { flex: 1 },
  reportMeta: { marginTop: 1, fontFamily: Fonts.rajdhani.medium, fontSize: 12, color: Tokens.palette.muted },
  rowLabel: {
    fontFamily: Fonts.rajdhani.bold,
    fontSize: 17,
    color: Tokens.palette.text,
  },
  destructiveLabel: {
    color: Tokens.palette.red,
  },
  cancelButton: {
    alignItems: 'center',
    paddingVertical: 12,
    marginTop: 2,
  },
  cancelText: {
    fontFamily: Fonts.jetBrainsMono.medium,
    fontSize: 13,
    color: Tokens.palette.muted,
  },
}));
