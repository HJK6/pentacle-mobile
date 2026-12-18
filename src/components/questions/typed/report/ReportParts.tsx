import React, { createContext, useContext, useEffect, useRef } from 'react';
import { Keyboard, Pressable, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { livePalette as p, themedStyles } from '../../../../../constants/themes';
import type { Anchor, Entry, Review, ReviewWrite, Thread } from '../../../../services/reportV2';
import ReportEntry from '../ReportEntry';

export type Editor = Anchor & { reply?: string; edit?: Entry };
type Parts = {
  review: Review;
  disabled: boolean;
  editor?: Editor;
  open: (editor?: Editor) => void;
  draft: string;
  onDraft: (text: string, busy: boolean) => void;
  finish: () => void;
  authorName: (id: string) => string;
  write: (changes: ReviewWrite[]) => Promise<void>;
  reveal: (field: View) => void;
  act: (change: ReviewWrite) => void;
};
const Context = createContext<Parts | null>(null);
export const PartsProvider = Context.Provider;

export function useTableExpanded(anchor: Anchor, first: Set<number>) {
  const { review, editor } = useContext(Context)!;
  const hidden = (target: { section_id: string; block_id?: string | null; part?: number | null }) =>
    target.section_id === anchor.section_id && target.block_id === anchor.block_id
      && target.part != null && !first.has(target.part);
  return !!(editor && hidden(editor)) || review.comments.some(hidden);
}

function matches(a: Anchor, b?: Editor) {
  return a.section_id === b?.section_id && a.block_id === b.block_id && a.part === b.part;
}

// Native Pressability cancels the timer on responder termination (scroll). Also
// disarm it on movement inside a large target, before a scroll takes ownership.
export function Hold({ anchor, children, testID, title, style, onPress }: React.PropsWithChildren<{
  anchor: Anchor; testID: string; title?: boolean; style?: StyleProp<ViewStyle>; onPress?: () => void;
}>) {
  const { disabled, editor, open } = useContext(Context)!;
  const start = useRef<{ x: number; y: number } | null>(null);
  const moved = useRef(false);
  const selected = matches(anchor, editor);
  return <Pressable testID={testID} accessibilityHint="Hold to comment" accessible={!!onPress || !!title}
    accessibilityRole={onPress || title ? 'button' : undefined}
    style={[style, title && { flex: 1 }, selected && s.selected]}
    onTouchStart={({ nativeEvent }) => {
      start.current = { x: nativeEvent.pageX, y: nativeEvent.pageY };
      moved.current = false;
    }}
    onTouchMove={({ nativeEvent }) => {
      const origin = start.current;
      if (origin && Math.hypot(nativeEvent.pageX - origin.x, nativeEvent.pageY - origin.y) > 10) moved.current = true;
    }}
    delayLongPress={500} onLongPress={() => { if (!disabled && !moved.current) open(anchor); }}
    onPress={onPress}>
    {children}
  </Pressable>;
}

export function Box({ editor }: { editor: Editor }) {
  const { disabled, finish, draft, onDraft, write, reveal } = useContext(Context)!;
  const field = useRef<View>(null);
  useEffect(() => {
    // The bottom of the scroll range changes again when the keyboard comes up.
    const shown = Keyboard.addListener('keyboardDidShow', () => { if (field.current) reveal(field.current); });
    return () => shown.remove();
  }, [reveal]);
  const { reply, edit, ...anchor } = editor;
  return <View ref={field} collapsable={false} onLayout={() => { if (field.current) reveal(field.current); }}>
    <ReportEntry inline={{ initial: draft, onDraft }} disabled={disabled}
      onCancel={finish} onSend={async body => {
        await write([edit ? { type: 'asset.comment.edit', comment_id: edit.comment_id, body }
          : reply ? { type: 'asset.comment.add', parent_comment_id: reply, body }
            : { type: 'asset.comment.add', ...anchor, body }]);
        finish();
      }} />
  </View>;
}

function Discussion({ thread, anchor }: { thread: Thread; anchor: Anchor }) {
  const { disabled, open, act, authorName } = useContext(Context)!;
  const waiting = thread.waits_on === 'operator';
  const id = thread.comment_id;
  const color = waiting ? p.amber : p.partner;
  return <View testID={'thread-' + id} style={[s.thread, { borderColor: color, backgroundColor: color + '18' }]}>
    {[thread, ...thread.replies].map((entry, index) => {
      const own = entry.author === 'operator';
      const editable = own && entry.sent_revision === null;
      return <View key={entry.comment_id} style={s.entry}>
        <View style={{ flex: 1 }}>
          {index > 0 ? <Text style={[s.name, { color: own ? p.partner : p.amber }]}>{own ? 'You' : authorName(entry.author)}</Text> : null}
          <Text style={[s.text, !own && { color: p.dim }]}>{entry.text}</Text>
        </View>
        {editable ? <>
          <Pressable disabled={disabled} accessibilityLabel="Edit comment" testID={'edit-' + entry.comment_id}
            style={s.icon} onPress={() => open({ ...anchor, edit: entry })}><Text style={s.action}>✎</Text></Pressable>
          <Pressable disabled={disabled} accessibilityLabel="Delete comment" testID={'delete-' + entry.comment_id}
            style={s.icon} onPress={() => act({ type: 'asset.comment.delete', comment_id: entry.comment_id })}>
            <Text style={s.action}>×</Text>
          </Pressable>
        </> : null}
      </View>;
    })}
    {waiting && thread.sent_revision !== null ? <View style={s.entry}>
      <Pressable testID={'resolve-' + id} disabled={disabled} style={[s.button, { backgroundColor: p.green }]}
        onPress={() => act({ type: 'asset.comment.resolve', comment_id: id, resolved: true })}>
        <Text style={[s.text, { color: p.onAccent }]}>✓ Resolve</Text>
      </Pressable>
      <Pressable testID={'reply-' + id} disabled={disabled} style={s.button}
        onPress={() => open({ ...anchor, reply: id })}><Text style={s.text}>Reply</Text></Pressable>
    </View> : null}
  </View>;
}

export function Comments({ anchor }: { anchor: Anchor }) {
  const { review, editor } = useContext(Context)!;
  const box = matches(anchor, editor) ? editor : undefined;
  const threads = review.comments.filter(c => c.section_id === anchor.section_id &&
    c.block_id === (anchor.block_id ?? null) && c.part === (anchor.part ?? null));
  if (!threads.length && !box) return null;
  return <>
    {threads.map(thread => <React.Fragment key={thread.comment_id}>
      <Discussion thread={thread} anchor={anchor} />
      {box?.reply === thread.comment_id ? <Box editor={box} /> : null}
    </React.Fragment>)}
    {box && !box.reply ? <Box key={box.edit?.comment_id ?? 'add'} editor={box} /> : null}
  </>;
}

const s = themedStyles(({ palette }) => ({
  selected: { backgroundColor: palette.partner + '22', borderRadius: 8 },
  thread: { marginVertical: 4, padding: 10, borderRadius: 10, borderLeftWidth: 2, gap: 8 },
  entry: { flexDirection: 'row', gap: 6 },
  text: { fontSize: 15, lineHeight: 21, color: palette.text },
  name: { fontSize: 12, fontWeight: '600', marginBottom: 3 },
  button: { minHeight: 36, paddingHorizontal: 12, justifyContent: 'center', borderRadius: 8, borderWidth: 1, borderColor: palette.lineStrong },
  icon: { width: 28, minHeight: 32, alignItems: 'center' },
  action: { fontSize: 18, color: palette.muted },
}));
