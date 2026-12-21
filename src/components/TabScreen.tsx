import React from 'react';
import { View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { TOP_INSET } from '../../constants/Colors';
import { useActiveTheme } from '../../constants/themes';

export function useTabInsets() {
  const insets = useSafeAreaInsets();
  const headerTop = Math.max(insets.top, TOP_INSET);
  return { bottom: insets.bottom, headerTop, voiceTop: headerTop + 72 };
}

/** Tab headers are drawn by the screen. Reserve the system area exactly once,
 * including loading and error states and routes reused outside the navigator. */
export function withTabScreen<P extends object>(Screen: React.ComponentType<P>) {
  return function TabScreen(props: P) {
    const { headerTop } = useTabInsets();
    const { palette } = useActiveTheme();
    return (
      <View testID="tab-screen" style={{ flex: 1, paddingTop: headerTop, backgroundColor: palette.ink }}>
        <Screen {...props} />
      </View>
    );
  };
}
