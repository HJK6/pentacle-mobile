import React, { createContext, useContext, useLayoutEffect, useState } from 'react';
import { BackHandler, Modal, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useActiveTheme } from '../../../../constants/themes';

const Frame = createContext<React.Dispatch<React.SetStateAction<React.ReactNode>> | null>(null);

// Keep the tab, transcript, composer and list anchors mounted while the document
// occupies the chat frame. The embedded card itself lives in a recycled list cell.
function Host({ children }: { children: React.ReactNode }) {
  const [document, show] = useState<React.ReactNode>(null);
  return <Frame.Provider value={show}>
    <View style={styles.frame}>
      <View style={[styles.page, document != null && styles.covered]}>{children}</View>
      {document}
    </View>
  </Frame.Provider>;
}
export function withPlanFrame<P extends object>(Screen: React.ComponentType<P>) {
  return function ChatFrame(props: P) {
    return <Host><Screen {...props} /></Host>;
  };
}

export function PlanFrame({ children, back }: { children: React.ReactNode; back: () => void }) {
  const show = useContext(Frame);
  const insets = useSafeAreaInsets();
  const { palette } = useActiveTheme();
  useLayoutEffect(() => {
    if (!show) return;
    show(<View style={styles.document} accessibilityViewIsModal>{children}</View>);
    const listener = BackHandler.addEventListener('hardwareBackPress', () => { back(); return true; });
    return () => { listener.remove(); show(null); };
  }, [show, children, back]);
  // Questions opened from a notification are already outside the tabs.
  if (show) return null;
  return <Modal visible presentationStyle="fullScreen" onRequestClose={back}>
    <View style={[styles.frame, { paddingTop: insets.top, paddingBottom: insets.bottom, backgroundColor: palette.ink }]}>{children}</View>
  </Modal>;
}

const styles = StyleSheet.create({
  frame: { flex: 1 },
  // A level of its own keeps the levels inside the page (header, composer, card) below the document.
  page: { flex: 1, zIndex: 0 },
  // The header's badge reaches past the page's top edge.
  covered: { overflow: 'hidden' },
  document: { ...StyleSheet.absoluteFillObject, zIndex: 1 },
});
