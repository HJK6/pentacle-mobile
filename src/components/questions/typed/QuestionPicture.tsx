import React, { useEffect, useState } from 'react';
import { Image, Keyboard, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import type { PentacleQuestionBlob } from 'pentacle-chat-core';
import { Fonts, Tokens } from '../../../../constants/Colors';
import { themedStyles } from '../../../../constants/themes';
import { createImageGallery, type ImageGallery } from '../../../services/imageGallery';
import { ImageViewerModal } from '../../ImageViewerModal';
import { forgetQuestionPicture, useQuestionPicture } from './useQuestionPicture';

// A card picture with a neutral placeholder (carrying the picture's title) while it loads or
// after it failed. It never blocks answering. Given `opensAmong`, a tap opens it large, with those
// pictures as its gallery; without it the picture leaves the tap to what it is drawn in.
export default function QuestionPicture({ blob, alt, title, aspect, style, testID, opensAmong, onState }: {
  blob: PentacleQuestionBlob;
  alt: string;
  title?: string;
  aspect: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  opensAmong?: readonly PentacleQuestionBlob[];
  // Told when the picture is drawn (decoded), still loading, or failed.
  onState?: (state: 'pending' | 'shown' | 'failed') => void;
}) {
  const { uri, failed } = useQuestionPicture(blob);
  // Bytes that arrived but do not decode as a picture: fall back to the placeholder and do not keep them.
  const [undecodable, setUndecodable] = useState<string | null>(null);
  const shown = uri && undecodable !== uri ? uri : null;
  const unavailable = failed || (uri != null && undecodable === uri);
  const [gallery, setGallery] = useState<ImageGallery | null>(null);
  const openLarge = (among: readonly PentacleQuestionBlob[]) => {
    Keyboard.dismiss();
    // By blob key, not by the data URI drawn here: the viewer shares a file.
    setGallery(createImageGallery([{ id: 'card', attachments: among.map(({ sha, mime }) => ({ key: sha, mime })) }], 'card', among.indexOf(blob)));
  };
  const [drawn, setDrawn] = useState<string | null>(null);
  const state = unavailable ? 'failed' : shown && drawn === shown ? 'shown' : 'pending';
  useEffect(() => { onState?.(state); }, [state]); // eslint-disable-line react-hooks/exhaustive-deps
  const image = shown ? (
    <Image testID={testID ? `${testID}-image` : undefined} source={{ uri: shown }} accessibilityLabel={alt} resizeMode="cover" style={styles.image}
      onLoad={() => setDrawn(shown)} onError={() => { forgetQuestionPicture(blob.sha); setUndecodable(shown); }} />
  ) : null;
  return (
    <View testID={testID} style={[styles.frame, { aspectRatio: aspect }, style]}>
      {image ? (opensAmong ? (
        <Pressable testID={testID ? `${testID}-open` : undefined} accessibilityRole="button" accessibilityLabel={`${alt}. Open large`}
          onPress={() => openLarge(opensAmong)} style={styles.image}>
          {image}
        </Pressable>
      ) : image) : (
        <View testID={testID ? `${testID}-placeholder` : undefined} accessibilityLabel={alt} style={styles.placeholder}>
          <Text numberOfLines={2} style={styles.placeholderText}>{title || alt}</Text>
          {unavailable ? <Text style={styles.placeholderNote}>Picture unavailable</Text> : null}
        </View>
      )}
      {gallery ? <ImageViewerModal gallery={gallery} onClose={() => setGallery(null)} /> : null}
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
