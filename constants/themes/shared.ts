// Font families, type scale and spacing are shared by every theme.
export const SCREEN_PAD = 16;
export const TOP_INSET = 52;

export const Fonts = {
  rajdhani: {
    medium: 'Rajdhani_500Medium',
    semiBold: 'Rajdhani_600SemiBold',
    bold: 'Rajdhani_700Bold',
  },
  jetBrainsMono: {
    regular: 'JetBrainsMono_400Regular',
    medium: 'JetBrainsMono_500Medium',
    bold: 'JetBrainsMono_700Bold',
  },
  cinzel: {
    medium: 'Cinzel_500Medium',
    semiBold: 'Cinzel_600SemiBold',
    bold: 'Cinzel_700Bold',
  },
  report: {
    displayMedium: 'SpaceGrotesk_500Medium',
    displaySemiBold: 'SpaceGrotesk_600SemiBold',
    displayBold: 'SpaceGrotesk_700Bold',
    bodyRegular: 'IBMPlexSans_400Regular',
    bodyMedium: 'IBMPlexSans_500Medium',
    bodyBold: 'IBMPlexSans_700Bold',
  },
} as const;

export const TypeScale = {
  title: 19,
  sectionTitle: 16,
  body: 14.5,
  compactBody: 13.5,
  preview: 12.5,
  meta: 10.5,
  label: 10,
  tiny: 9,
} as const;

export const Spacing = {
  screenPad: SCREEN_PAD,
  topInset: TOP_INSET,
  cardGap: 12,
  cardPadX: 14,
  cardPadY: 13,
  bevelCard: 12,
  bevelBubble: 10,
} as const;

// Video controls sit over the film, independent of the surrounding chat theme.
export const VideoColors = {
  backdrop: '#000',
  foreground: '#f2f2f2',
  playButton: 'rgba(0,0,0,0.72)',
  controlBar: 'rgba(10,12,14,.72)',
} as const;
