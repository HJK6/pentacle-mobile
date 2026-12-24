import {
  Fonts,
  SCREEN_PAD,
  Spacing,
  TOP_INSET,
  TypeScale,
  livePalette,
  liveLegacyColors,
  liveMachineAccents,
  liveSeverity,
  liveStatus,
  type MachineName,
} from './themes';

export type { MachineName };

// Every colour below reads the active theme (constants/themes) when accessed.
export const Colors = liveLegacyColors;

export { Fonts, SCREEN_PAD, Spacing, TOP_INSET, TypeScale };

export const FONT_FAMILIES = Fonts;

export type MachineSigilKind = 'djinni' | 'sun' | 'mage' | 'flower' | 'ibis' | 'rune';
export type ProviderName = 'claude' | 'codex' | 'cursor' | 'composite' | 'CLAUDE' | 'CODEX' | 'CURSOR' | 'COMPOSITE';
export type WorkStatus = 'unresponsive' | 'working' | 'sending' | 'idle' | 'UNRESPONSIVE' | 'WORKING' | 'SENDING' | 'IDLE';
export type Severity = 'info' | 'warning' | 'critical' | 'INFO' | 'WARNING' | 'CRITICAL';

type MachineSkin = { kind: MachineSigilKind; readonly accent: string; epithet: string };

function machineSkin(name: MachineName, kind: MachineSigilKind, epithet: string): MachineSkin {
  return {
    kind,
    get accent() {
      return liveMachineAccents[name];
    },
    epithet,
  };
}

export const MACHINES: Record<MachineName, MachineSkin> = {
  hosta: machineSkin('hosta', 'djinni', 'the djinni'),
  hostb: machineSkin('hostb', 'sun', 'the flame'),
  hostc: machineSkin('hostc', 'mage', 'the mage'),
  hostd: machineSkin('hostd', 'flower', 'the bloom'),
  hoste: machineSkin('hoste', 'ibis', 'the scribe'),
  // Neutral placeholder skin for a host that is not one of the known fleet
  // machines. getHostMachineName returns this instead of silently defaulting an
  // unknown host to the first machine (which is what let an unconfigured hoste
  // wear the hosta/djinni skin). Deliberately NOT in MACHINE_ORDER, so it
  // never becomes a positional fallback, a roster chip, or a summon-grid card.
  Unknown: machineSkin('Unknown', 'rune', 'unknown host'),
};

export const MACHINE_ORDER = ['hosta', 'hostb', 'hostc', 'hostd', 'hoste'] as const;

export const STATUS: Record<WorkStatus, string> = liveStatus;

export const SEV: Record<Severity, string> = liveSeverity;

export const Tokens = {
  palette: livePalette,
  fonts: Fonts,
  type: TypeScale,
  spacing: Spacing,
  machines: MACHINES,
  status: STATUS,
  severity: SEV,
} as const;

export type Tokens = typeof Tokens;
export type Theme = typeof Tokens;

export default {
  light: {
    text: '#000',
    background: '#fff',
    tint: Colors.primary,
    tabIconDefault: '#ccc',
    tabIconSelected: Colors.primary,
  },
  dark: {
    text: Colors.text,
    background: Colors.background,
    tint: Colors.primary,
    tabIconDefault: Colors.textMuted,
    tabIconSelected: Colors.primary,
  },
};
