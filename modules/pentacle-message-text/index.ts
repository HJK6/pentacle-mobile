import type { ComponentType } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';

export type MessageTextRun = {
  text: string;
  fontFamily?: string;
  fontSize: number;
  lineHeight: number;
  color: string;
  backgroundColor?: string;
  italic: boolean;
  underline: boolean;
  href?: string;
  alignment: string;
  // Paragraph attributes in points; absent means 0 (and no tab stop).
  spacingBefore?: number;
  spacingAfter?: number;
  firstLineHeadIndent?: number;
  headIndent?: number;
  tabStop?: number;
};
export type MessageTextNativeProps = ViewProps & {
  runs: MessageTextRun[];
  contentIdentity: string;
  textIdentifier: string;
  // Order of a block inside the transcript selection host (spec rule 2); absent outside it.
  selectionRowId?: string;
  selectionRowPosition?: number;
  selectionBlockPosition?: number;
  onContentSize: (event: NativeSyntheticEvent<{ height: number; width: number; naturalWidth: number; contentIdentity: string }>) => void;
  onLinkPress: (event: NativeSyntheticEvent<{ href: string }>) => void;
  onSelectionChange: (event: NativeSyntheticEvent<{ start: number; end: number; length: number }>) => void;
  onFontError: (event: NativeSyntheticEvent<{ fontFamily: string }>) => void;
};
export default requireNativeViewManager('PentacleMessageText') as ComponentType<MessageTextNativeProps>;

// The native host around the transcript list. Resolved on first use, so loading this module
// never needs the view before the native side declares it.
export type SelectionHostNativeProps = ViewProps & {
  onExtendedSelection?: (event: NativeSyntheticEvent<Record<string, unknown>>) => void;
};
let selectionHost: ComponentType<SelectionHostNativeProps> | undefined;
export function selectionHostView(): ComponentType<SelectionHostNativeProps> {
  selectionHost ??= requireNativeViewManager('PentacleMessageText', 'SelectionHostView') as ComponentType<SelectionHostNativeProps>;
  return selectionHost;
}
