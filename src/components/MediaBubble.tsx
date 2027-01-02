import React, { useEffect, useRef, useState } from 'react';
import { logTelemetry, TELEMETRY_EVENTS } from 'pentacle-chat-core';
import {
  View,
  Image,
  TouchableOpacity,
  ActivityIndicator,
  StyleSheet,
  Platform,
} from 'react-native';
import { Tokens } from '../../constants/Colors';
import { themedStyles } from '../../constants/themes';

/**
 * Renders a single attached image inside a message bubble with reserved layout
 * (from the stored width/height so the thread doesn't jump), a loading spinner
 * while the source resolves, and a broken-image fallback. Tapping invokes
 * `onPress` (the full-screen viewer).
 *
 * Lifted from altum-phone `src/components/conversation/MediaBubble.tsx`, adapted
 * to the mobile-local `RenderAttachment` shape. The `uri` may be a local
 * `file://` (optimistic / just-sent rows) or a remote read URL (delivered rows,
 * A2) — React Native's <Image> handles both, so no per-scheme branch is needed
 * for display.
 */

const MAX_WIDTH = 220;
const MAX_HEIGHT = 320;
// Fallback aspect (w/h) when the stored dimensions are missing, so the bubble
// still reserves a sensible box.
const FALLBACK_ASPECT = 0.75;

function reservedSize(width?: number, height?: number): { width: number; height: number } {
  const w = width ?? 0;
  const h = height ?? 0;
  const aspect = w > 0 && h > 0 ? w / h : FALLBACK_ASPECT;
  let boxWidth = MAX_WIDTH;
  let boxHeight = Math.round(boxWidth / aspect);
  if (boxHeight > MAX_HEIGHT) {
    boxHeight = MAX_HEIGHT;
    boxWidth = Math.round(boxHeight * aspect);
  }
  return { width: boxWidth, height: boxHeight };
}

export interface MediaBubbleProps {
  uri: string;
  width?: number;
  height?: number;
  onPress: () => void;
  onError?: () => void;
  testID: string;
  borderColor: string;
  /** In the picture of a saved chat, which reports nothing. */
  still?: boolean;
}

export function MediaBubble({
  uri,
  width,
  height,
  onPress,
  onError,
  testID,
  borderColor,
  still = false,
}: MediaBubbleProps) {
  // Each source owns its state, so a late callback of an earlier one settles nothing.
  const [drawn, setDrawn] = useState('');
  const [failed, setFailed] = useState('');
  const broken = failed === uri;
  const loading = drawn !== uri;
  // The picture on the screen stays until its replacement is drawn. An accepted photo changes
  // from the phone's file to the service's copy.
  const before = loading && !broken && uri ? drawn : '';
  const current = useRef(uri);
  current.current = uri;
  const box = reservedSize(width, height);
  const loadState = broken || !uri ? 'failed' : loading ? 'loading' : 'loaded';
  const sourceKind = uri.startsWith('file:') ? 'local' : uri.startsWith('http') ? 'remote' : 'other';
  useEffect(() => {
    // Report state without attachment URLs, local paths or image content.
    if (!still) logTelemetry(TELEMETRY_EVENTS.CHAT_IMAGE_LOAD_STATE, { state: loadState, source: sourceKind });
  }, [loadState, sourceKind, still]);

  return (
    <TouchableOpacity
      // Expose the native Image instead of collapsing it into this touchable.
      accessible={Platform.OS !== 'ios' || broken || !uri}
      accessibilityRole={broken || !uri ? 'button' : undefined}
      accessibilityLabel={broken || !uri ? 'Attached image unavailable' : undefined}
      activeOpacity={0.85}
      onPress={onPress}
      testID={testID}
      style={[styles.frame, { width: box.width, height: box.height, borderColor }]}
    >
      {(broken || !uri ? [] : before ? [before, uri] : [uri]).map(source => (
        <Image
          key={source}
          accessible={Platform.OS === 'ios' && source === uri}
          accessibilityRole={Platform.OS === 'ios' ? 'button' : undefined}
          accessibilityLabel={Platform.OS === 'ios' && source === uri ? 'Open attached image' : undefined}
          onAccessibilityTap={Platform.OS === 'ios' ? onPress : undefined}
          source={{ uri: source }}
          style={before ? [styles.image, styles.stacked] : styles.image}
          resizeMode="cover"
          // Fabric may report a cached completion before its loadStart event.
          // Initial state already represents loading; completion stays terminal
          // for this source instead of a late start restoring the spinner.
          onLoad={() => {
            if (source !== current.current) return;
            setDrawn(source);
            setFailed('');
          }}
          onError={() => {
            if (source !== current.current) return;
            setFailed(source);
            onError?.();
          }}
          testID={source === uri ? `${testID}-img` : undefined}
        />
      ))}
      {loading && !before && !broken && uri ? (
        <View style={styles.overlay} testID={`${testID}-loading`}>
          <ActivityIndicator />
        </View>
      ) : null}
      {broken || !uri ? (
        <View style={styles.overlay} testID={`${testID}-broken`} />
      ) : null}
    </TouchableOpacity>
  );
}

const styles = themedStyles(() => ({
  frame: {
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: Tokens.palette.attachmentFill,
    borderWidth: StyleSheet.hairlineWidth,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 6,
  },
  image: {
    width: '100%',
    height: '100%',
  },
  stacked: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  overlay: {
    ...StyleSheet.absoluteFillObject,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));
