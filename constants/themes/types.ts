import type { Fonts, Spacing, TypeScale } from './shared';

export type ThemeName = 'cosmic' | (string & {});
export type ThemeScheme = 'dark' | 'light';

export type MachineName = 'hosta' | 'hostb' | 'hostc' | 'hostd' | 'hoste' | 'Unknown';
export type StatusKey = 'unresponsive' | 'working' | 'sending' | 'idle';
export type SeverityKey = 'info' | 'warning' | 'critical';

export type LegacyColorKey =
  | 'primary' | 'primaryDark' | 'background' | 'surface' | 'surfaceLight' | 'text' | 'textSecondary'
  | 'textMuted' | 'success' | 'warning' | 'error' | 'border' | 'inboundBubble' | 'outboundBubble';

/**
 * Every colour the app renders. Tokens that call sites append an alpha byte to
 * (`${palette.green}14`) must be six-digit hex in every theme.
 */
export type ThemePalette = {
  ink: string;
  panel: string;
  /** Lifted conversation status sheet, distinct from the chat canvas. */
  statusSheet: string;
  panelAlt: string;
  codePanel: string;
  text: string;
  dim: string;
  muted: string;
  faint: string;
  line: string;
  lineStrong: string;
  green: string;
  amber: string;
  /** Blocked on lanes screens: always drawn with a pattern (operator is colour-blind). */
  yellow: string;
  red: string;
  onAccent: string;
  star: string;
  backdrop: string;
  // Surfaces and washes that were literals before themes.
  composer: string;
  scrim: string;
  shade: string;
  shadeDeep: string;
  shadeSheet: string;
  shadeModal: string;
  shadow: string;
  rowLine: string;
  divider: string;
  chipBorder: string;
  liftHair: string;
  liftFaint: string;
  liftRow: string;
  liftCard: string;
  liftPanel: string;
  inkVeil: string;
  inkGlass: string;
  inkSolid: string;
  panelGlass: string;
  codeGlass: string;
  greenHaze: string;
  greenWash: string;
  greenTint: string;
  greenGlow: string;
  greenBorder: string;
  greenTrack: string;
  greenDim: string;
  amberTint: string;
  amberWash: string;
  redWash: string;
  switchOff: string;
  onYellow: string;
  onMedia: string;
  roadSpark: string;
  laneNode: string;
  voiceBarFill: string;
  recordingPillFill: string;
  partner: string;
  stageRunning: string;
  attachmentFill: string;
  // The Snow Report glance: the mock's own palette, the same in every theme, like a picture.
  snowTop: string;
  snowBottom: string;
  snowLabel: string;
  snowDim: string;
  snowTotal: string;
  snowBar: string;
  snowBarZero: string;
  snowRule: string;
  attachmentText: string;
  attachmentDim: string;
  attachmentLink: string;
  errorText: string;
  credentialBorder: string;
  enrollText: string;
  enrollMuted: string;
  sessionChipBorder: string;
  sessionChipFill: string;
  activityFill: string;
  compactedBorder: string;
  onPrimary: string;
  messageRunFallback: string;
  /** Unselected provider row in the Summon sheet. */
  providerChipFill: string;
  providerChipBorder: string;
};

export type ThemeDefinition = {
  name: ThemeName;
  label: string;
  scheme: ThemeScheme;
  palette: ThemePalette;
  status: Record<StatusKey, string>;
  severity: Record<SeverityKey, string>;
  /** Accent per sigil skin; the only source of host accents. */
  machines: Record<MachineName, string>;
  /** Pre-theme `Colors` object, kept for its two remaining readers. */
  legacy: Record<LegacyColorKey, string>;
  /** Multiplier on ring, sigil and bracket stroke opacity. */
  ornamentOpacity: number;
  starfield: boolean;
  fonts: typeof Fonts;
  type: typeof TypeScale;
  spacing: typeof Spacing;
};
