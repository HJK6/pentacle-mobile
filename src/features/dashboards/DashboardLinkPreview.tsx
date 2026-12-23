import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text } from 'react-native';
import type { CatalogDashboardLink, DesignLink } from 'pentacle-chat-core';
import { Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';

type Props = {
  caption: string;
  imageUri?: string;
  onOpen: () => void;
  onImageError?: () => void;
} & ({ link: DesignLink; name?: undefined } | { link: CatalogDashboardLink; name: string });

/** One preview for every dashboard link: Design's exactly as before, any other catalog dashboard by its catalog name. */
export function DashboardLinkPreview({ link, name, caption, imageUri, onOpen, onImageError }: Props) {
  const [failedUri, setFailedUri] = useState<string>();
  const design = link.dashboard === 'design' && name === undefined;
  const target = link.target;
  // Design draws its preview for a target; any other dashboard for a recorded picture or a title.
  const preview = design ? !!target : !!(imageUri || link.title);
  const label = name ?? 'Design';
  const title = preview ? link.title || caption.trim() || label : label;
  const showImage = preview && imageUri && failedUri !== imageUri;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={preview ? `Open ${label}: ${title}` : design ? 'Open Design Home' : `Open ${label}`}
      onPress={onOpen}
      testID={`${design ? 'design' : 'dashboard'}-link-${preview ? 'preview' : 'chip'}`}
      style={[styles.card, preview ? styles.preview : styles.chip]}
    >
      {showImage ? <Image
        accessible={false}
        source={{ uri: imageUri }}
        resizeMode="cover"
        onError={() => {
          setFailedUri(imageUri);
          onImageError?.();
        }}
        style={styles.image}
        testID={`${design ? 'design' : 'dashboard'}-link-image`}
      /> : null}
      <Text style={styles.title} numberOfLines={2}>{title}</Text>
      {preview ? design ? <Text style={styles.subtitle} numberOfLines={1}>Design · {link.subtitle || (target as DesignLink['target'])?.design_id}</Text>
        : <Text style={styles.subtitle} numberOfLines={1}>{link.subtitle ? `${label} · ${link.subtitle}` : label}</Text> : null}
    </Pressable>
  );
}

const styles = themedStyles(() => ({
  card: {
    alignSelf: 'flex-start',
    backgroundColor: Tokens.palette.panel,
    borderColor: Tokens.palette.line,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
    gap: 4,
    marginBottom: 6,
    padding: 10,
  },
  preview: { width: '100%', maxWidth: 296 },
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 },
  image: { width: '100%', aspectRatio: 1.6, borderRadius: 8, backgroundColor: Tokens.palette.ink },
  title: { color: Tokens.palette.text, fontSize: 15, fontWeight: '600' },
  subtitle: { color: Tokens.palette.muted, fontSize: 12 },
}));
