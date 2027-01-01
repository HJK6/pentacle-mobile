import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, View } from 'react-native';
import { useActiveTheme } from '../../../constants/themes';
import { threadManageMessage } from '../../services/threadManage';
import ChatActionSheet from '../ChatActionSheet';
import RenameChatModal from '../RenameChatModal';
import { Icon } from './ThreadList';

export type ThreadManage = { canDelete: boolean; rename: (title: string) => Promise<void>; archive: () => Promise<void> };

/** Says while something of the thread's header lies over its conversation. */
function useCover(covered: boolean, onCover: (covered: boolean) => void) {
  useEffect(() => {
    if (!covered) return;
    onCover(true);
    return () => onCover(false);
  }, [covered, onCover]);
}

export type ThreadMenuProps = { title: string; manage: ThreadManage; onCover: (covered: boolean) => void };

const DOTS = 'M12 5h.01M12 12h.01M12 19h.01';
/** The menu button as a picture, for the header above saved messages: the same mark in the same place, and nothing to press. */
export function ThreadMenuMark() {
  const { palette: p } = useActiveTheme();
  return <View testID="thread-menu-mark" style={styles.target}><Icon d={DOTS} size={22} color={p.dim} width={3} /></View>;
}

/** One cover spans the sheet and the dialog it opens. */
export function ThreadMenu({ title, manage, onCover, change }: ThreadMenuProps & {
  change?: { start: () => void; disabled: boolean; visible: boolean; modal: React.ReactNode };
}) {
  const { palette: p } = useActiveTheme();
  const [menu, setMenu] = useState(false);
  // The name as it was when the person began to edit. A refresh must not replace what they type.
  const [renaming, setRenaming] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  useCover(menu || renaming !== null || asking || !!change?.visible, onCover);
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  const run = async (action: 'rename' | 'archive', work: () => Promise<void>) => {
    setBusy(true);
    try { await work(); }
    catch (error) { Alert.alert(...threadManageMessage(error, action)); }
    finally { if (mounted.current) setBusy(false); }
  };
  const confirmDelete = () => {
    setMenu(false);
    setAsking(true);
    Alert.alert('Delete thread?', 'The thread moves to the archive and its history is kept. Its agent stops unless it has other work.', [
      { text: 'Cancel', style: 'cancel', onPress: () => setAsking(false) },
      { text: 'Delete', style: 'destructive', onPress: () => { setAsking(false); void run('archive', manage.archive); } },
    ]);
  };
  return <>
    <Pressable testID="thread-menu-button" accessibilityRole="button" accessibilityLabel="Thread options" disabled={busy}
      accessibilityState={{ disabled: busy, expanded: menu }} hitSlop={{ left: 4, right: 10 }} onPress={() => setMenu(true)}
      style={[styles.target, busy && styles.off]}>
      <Icon d={DOTS} size={22} color={p.dim} width={3} />
    </Pressable>
    <ChatActionSheet visible={menu} subject="thread" onClose={() => setMenu(false)}
      changeAgent={change && { disabled: change.disabled, onPress: () => { setMenu(false); change.start(); } }}
      onRename={() => { setMenu(false); setRenaming(title); }} onDelete={manage.canDelete ? confirmDelete : undefined} />
    {change?.modal}
    <RenameChatModal visible={renaming !== null} subject="thread" initialName={renaming ?? title} onClose={() => setRenaming(null)}
      onSubmit={name => { setRenaming(null); void run('rename', () => manage.rename(name)); }} />
  </>;
}

const styles = StyleSheet.create({
  target: { width: 30, minHeight: 44, marginRight: -8, alignItems: 'center', justifyContent: 'center' }, off: { opacity: 0.45 },
});
