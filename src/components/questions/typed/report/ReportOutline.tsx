import React, { useEffect, useRef, useState } from 'react';
import { Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Circle, Path } from 'react-native-svg';
import { livePalette as p, themedStyles, useActiveTheme } from '../../../../../constants/themes';
import type { Publication, ReviewWrite } from '../../../../services/reportV2';
import { reportAge } from '../../../ReportViewerModal';
import type { ReviewControls } from '../ReportReview';
import { ChevronLeftIcon } from '../TypedIcons';
import { Blocks, toneColor } from './ReportBlocks';
import { Box, Comments, Hold, PartsProvider, type Editor } from './ReportParts';

const intro = { section_id: 'intro' };
type Props = { publication: Publication; controls: ReviewControls; bar: (editing: boolean) => React.ReactNode };

function hasWords(text: string, editor?: Editor) {
  return !!text.trim() && text !== editor?.edit?.text;
}

function hasTarget({ section_id, block_id, part, reply, edit }: Editor, { body, review }: Publication) {
  const blocks = section_id === 'intro' ? body.intro ?? [] : body.sections.find(s => s.id === section_id)?.blocks;
  if (!blocks) return false;
  if (block_id !== undefined) {
    const block = blocks.find(b => b.id === block_id);
    if (!block) return false;
    if (part !== undefined) {
      const rows = block.type === 'list' ? block.items
        : block.type === 'facts' || block.type === 'table' ? block.rows : [];
      if (part >= rows.length) return false;
    }
  }
  if (!reply && !edit) return true;
  return review.comments.some(thread => thread.section_id === section_id
    && thread.block_id === (block_id ?? null) && thread.part === (part ?? null)
    && (reply ? thread.comment_id === reply : [thread, ...thread.replies].some(e => e.comment_id === edit?.comment_id)));
}

export default function ReportOutline({ publication: { body, review }, controls, bar }: Props) {
  useActiveTheme();
  const { report, ref, close, ready, run, write, authorName } = controls.review;
  const disabled = !ready || controls.disabled;
  const act = (change: ReviewWrite) => void run(() => write([change]));
  const insets = useSafeAreaInsets();
  const [expanded, expand] = useState<string>();
  const [editor, setEditor] = useState<Editor>();
  // Keep the publication anchor and draft when its row folds and the field
  // remounts under the same header. Never move an active recording.
  const draft = useRef('');
  const [editing, setEditing] = useState(false);
  const recordingOrSending = useRef(false);
  const onDraft = (text: string, busy: boolean) => {
    draft.current = text;
    recordingOrSending.current = busy;
    setEditing(hasWords(text, editor) || busy);
  };
  const occupied = () => hasWords(draft.current, editor) || recordingOrSending.current;
  useEffect(() => {
    if (!editor || hasTarget(editor, { body, review })) return;
    // A same-revision refresh can remove a thread while we are replying.
    // Drop its address permanently, even if it reappears before Send.
    const keep = hasWords(draft.current, editor);
    if (!keep) draft.current = '';
    recordingOrSending.current = false;
    setEditing(keep);
    const section = body.sections.find(s => s.id === editor.section_id);
    setEditor(keep ? { section_id: section?.id ?? 'intro' } : undefined);
  }, [body, review, editor]);
  const requestClose = () => {
    if (!occupied()) return close();
    Alert.alert('Discard your unsaved comment?', undefined, [
      { text: 'Keep editing', style: 'cancel' },
      { text: 'Discard and close', style: 'destructive', onPress: close },
    ]);
  };
  const finish = () => {
    onDraft('', false);
    setEditor(undefined);
  };
  const scroll = useRef<ScrollView>(null);
  const inner = useRef<View>(null!);
  const reveal = (field: View) => {
    if (inner.current) field.measureLayout(inner.current, (_x, y) => {
      scroll.current?.scrollTo({ y: Math.max(0, y - 110) });
    });
  };
  const offsets = useRef(new Map<string, number>());
  const jump = useRef<string | undefined>(undefined);
  const open = (target?: Editor) => {
    if (occupied()) return;
    draft.current = target?.edit?.text ?? '';
    setEditor(target);
    if (target?.section_id === 'intro' && !target.block_id) scroll.current?.scrollTo({ y: 0 });
  };
  const go = (id: string) => {
    if (recordingOrSending.current) return;
    jump.current = id;
    expand(id);
    open();
    // Layout can change above the target as the previous row collapses.
    requestAnimationFrame(() => {
      if (jump.current === id) {
        scroll.current?.scrollTo({ y: offsets.current.get(id) ?? 0 });
        jump.current = undefined;
      }
    });
  };
  const { asked, left, comments } = review;
  const waiting = comments.some(c => c.waits_on === 'operator');
  const order = ['intro', ...body.sections.map(s => s.id)];
  const states = new Map(asked.map(a => [a.section_id, a.state]));
  const advance = () => {
    if (!waiting) {
      void run(() => write(asked.filter(a => a.state === 'open' && a.section_id !== 'intro'
        && !comments.some(c => c.section_id === a.section_id && c.waits_on === 'operator'))
        .map(a => ({ type: 'asset.section.accept', section_id: a.section_id, accepted: true }))));
      return;
    }
    const start = expanded ? order.indexOf(expanded) + 1 : 0;
    const next = [...order.slice(start), ...order.slice(0, start)].find(id => states.get(id) === 'open');
    if (next) go(next);
  };
  const progress = <View style={s.progress} testID="review-progress">
    <View style={[s.segments, { gap: asked.length > 40 ? 0 : 2 }]}>
      {asked.map(a => <View key={a.section_id} testID={'segment-' + a.section_id} accessibilityLabel={a.state}
        style={[s.segment, { backgroundColor: a.state === 'open' ? p.lineStrong : a.state === 'accepted' ? p.green : p.partner }]} />)}
    </View>
    <Text style={s.count}>{asked.length - left} of {asked.length}</Text>
    {left ? <Pressable testID="review-advance" disabled={disabled && !waiting} onPress={advance} style={s.advance}>
      <Text style={s.link}>{waiting ? 'Next ⌄' : 'Accept the rest'}</Text>
    </Pressable> : null}
  </View>;
  return <Modal visible onRequestClose={requestClose} presentationStyle="fullScreen">
    <PartsProvider value={{ review, editor, disabled, open, write, act, reveal, authorName, draft: draft.current, onDraft, finish }}>
      <KeyboardAvoidingView testID="report-outline" style={[s.screen, { paddingTop: insets.top }]}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        onTouchStart={() => { if (editor) open(); }}>
        <View style={s.heading}>
          <Pressable accessibilityLabel="Close report" testID="report-close" onPress={requestClose} style={s.mark}>
            <ChevronLeftIcon color={p.muted} size={20} />
          </Pressable>
          <Hold anchor={intro} title testID="report-title">
            <Text style={s.title} numberOfLines={2}>{body.title}</Text>
            <Text style={s.meta}>{authorName(ref.stream_id)} · revision {review.revision} · {reportAge(report?.updated_at || report?.created_at)}</Text>
          </Hold>
        </View>
        <ScrollView ref={scroll} innerViewRef={inner} stickyHeaderIndices={asked.length ? [1] : []} keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag" contentContainerStyle={{ paddingBottom: 24 }}>
          <View style={s.body}>
            <Comments anchor={intro} />
            <Blocks section="intro" blocks={body.intro ?? []} />
          </View>
          {/* ScrollView moves its sticky child's style to an outer wrapper. Keep the row layout one level inside. */}
          {asked.length ? <View>{progress}</View> : null}
          {body.sections.map((section, index) => {
            const { id, title, group, tag, detail, tone } = section;
            const start = group && group !== body.sections[index - 1]?.group;
            let end = index + 1;
            if (start) while (body.sections[end]?.group === group) end++;
            const accepted = review.accepts.find(a => a.section_id === id);
            const threads = comments.filter(c => c.section_id === id);
            const drafts = threads.flatMap(c => [c, ...c.replies]).filter(e => e.sent_revision === null).length;
            const attention = threads.some(c => c.waits_on === 'operator');
            const color = attention ? p.amber : drafts ? p.partner : p.muted;
            const count = drafts || threads.length;
            const shown = id === expanded;
            return <View key={id} style={s.section} onLayout={e => {
              const y = Math.max(0, e.nativeEvent.layout.y - 46);
              offsets.current.set(id, y);
              if (jump.current === id) scroll.current?.scrollTo({ y });
            }}>
              {start ? <Text style={s.group}>{group} · {end - index}</Text> : null}
              <View style={s.row}>
                {states.get(id) === 'open' ? <View testID={'dot-' + id} style={s.dot} /> : null}
                <Pressable style={s.toggle} accessibilityRole="button" accessibilityState={{ expanded: shown }}
                  testID={'row-' + id} onPress={() => { if (!recordingOrSending.current) { open(); expand(shown ? undefined : id); } }}>
                  <Text style={s.title}>{title}</Text>
                  {tag ? <Text style={s.meta}><Text style={{ color: toneColor(tone) }}>{tag}</Text>{detail ? '  ' + detail : ''}</Text> : null}
                </Pressable>
                <Pressable style={[s.mark, !!count && !drafts && !attention && s.dim]} testID={'comment-' + id}
                  accessibilityRole="button" accessibilityLabel={'Comment on ' + title + (count ? ', ' + count : '')}
                  disabled={disabled} onPress={() => { if (!occupied()) { expand(id); open({ section_id: id }); } }}>
                  <Svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8}>
                    <Path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />
                  </Svg>
                  {count ? <Text style={[s.count, { color }]}>{count}</Text> : null}
                </Pressable>
                <Pressable testID={'accept-' + id} accessibilityRole="checkbox" accessibilityLabel={'Accept ' + title}
                  accessibilityState={{ checked: !!accepted }} style={[s.mark, accepted?.sent && s.dim]}
                  disabled={disabled || accepted?.sent}
                  onPress={() => act({ type: 'asset.section.accept', section_id: id, accepted: !accepted })}>
                  <Svg width={23} height={23} viewBox="0 0 24 24" fill="none" strokeWidth={1.8}>
                    <Circle cx={12} cy={12} r={9} stroke={accepted ? p.green : p.muted} fill={accepted ? p.green : 'none'} />
                    <Path d="M8 12.4l2.8 2.8L16 9.6" stroke={accepted ? p.onAccent : p.muted} />
                  </Svg>
                </Pressable>
              </View>
              {shown ? <View style={s.body}>
                <Comments anchor={{ section_id: id }} />
                <Blocks section={id} blocks={section.blocks} />
              </View> : editor?.section_id === id ? <View style={s.body}><Box editor={editor} /></View> : null}
            </View>;
          })}
        </ScrollView>
        <View style={[s.bar, { paddingBottom: Math.max(10, insets.bottom) }]}>{bar(editing)}</View>
      </KeyboardAvoidingView>
    </PartsProvider>
  </Modal>;
}

const s = themedStyles(({ palette }) => ({
  screen: { flex: 1, backgroundColor: palette.ink },
  heading: { flexDirection: 'row', alignItems: 'center', minHeight: 52, paddingRight: 12, paddingVertical: 6 },
  bar: { backgroundColor: palette.panel, borderTopWidth: 1, borderColor: palette.line, paddingHorizontal: 16, paddingTop: 10 },
  progress: { flexDirection: 'row', alignItems: 'center', gap: 10, height: 46, paddingHorizontal: 16,
    backgroundColor: palette.ink, borderBottomWidth: 1, borderColor: palette.line },
  segments: { flexDirection: 'row', flexShrink: 1 },
  segment: { width: 7, height: 12, flexShrink: 1, borderRadius: 2 },
  advance: { marginLeft: 'auto', minHeight: 44, justifyContent: 'center' },
  count: { color: palette.text, fontWeight: '600', fontSize: 13 },
  link: { color: palette.green, fontWeight: '600', fontSize: 13 },
  section: { borderBottomWidth: 1, borderColor: palette.line },
  group: { fontWeight: '600', fontSize: 12, textTransform: 'uppercase', letterSpacing: 0.8, color: palette.muted,
    paddingHorizontal: 16, paddingTop: 16, paddingBottom: 5 },
  row: { flexDirection: 'row', alignItems: 'center', paddingLeft: 18, paddingRight: 6, minHeight: 60 },
  toggle: { flex: 1, minHeight: 48, justifyContent: 'center', paddingVertical: 10, gap: 3 },
  dot: { position: 'absolute', left: 7, width: 6, height: 6, borderRadius: 3, backgroundColor: palette.amber },
  mark: { flexDirection: 'row', gap: 3, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  dim: { opacity: 0.55 },
  title: { fontWeight: '600', fontSize: 15, lineHeight: 20, color: palette.text },
  meta: { fontSize: 12, lineHeight: 17, color: palette.muted },
  body: { paddingHorizontal: 16, paddingBottom: 10, gap: 8 },
}));
