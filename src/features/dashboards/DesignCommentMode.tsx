import React, { useEffect, useRef, useState } from 'react';
import { usePreventRemove } from '@react-navigation/native';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';
import Svg, { Path } from 'react-native-svg';
import { Fonts, Tokens } from '../../../constants/Colors';
import { themedStyles } from '../../../constants/themes';
import QuestionPicture from '../../components/questions/typed/QuestionPicture';
import { forgetQuestionPicture } from '../../components/questions/typed/useQuestionPicture';
import { CheckIcon, ChevronLeftIcon, ChevronRightIcon } from '../../components/questions/typed/TypedIcons';
import { panelHeight, tapPoint, type DesignAnchor, type DesignGroup } from './designComments';
import { useDesignCommentMode, type DesignComments, type DesignMode } from './useDesignComments';
import { useLiveDesignReview, type DesignAnswerTarget, type DesignBarProps } from './DesignAnswerBar';
import type { ThreadQuestionBinding } from '../../services/threadStatusContext';

// Comment mode on the phone's Design screen (docs/dashboard-gallery.md § Comments on a design review), after the
// approved mock's phone layout: the current screen's recorded picture with pinch zoom, its pins and a pager above,
// and the lower panel between the picture and the answer bar.

const PIN = 25;
const BubbleIcon = ({ color, size = 15 }: { color: string; size?: number }) => (
  <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1.1-4.6A8 8 0 1 1 21 12z" />
  </Svg>
);
const UpIcon = ({ color }: { color: string }) => (
  <Svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
    <Path d="M12 19V5M6 11l6-6 6 6" />
  </Svg>
);

// The header row's Preview | Comment switch, shown while Comment mode is offered.
export type DesignModeSwitchProps = { mode: DesignMode; onChange: (mode: DesignMode) => void };
export function DesignModeSwitch({ mode, onChange }: DesignModeSwitchProps) {
  return (
    <View testID="design-mode-switch" style={styles.switch}>
      {(['preview', 'comment'] as const).map(item => (
        <Pressable key={item} testID={`design-mode-${item}`} accessibilityRole="button" accessibilityState={{ selected: mode === item }}
          onPress={() => onChange(item)} style={[styles.switchButton, mode === item && styles.switchOn]}>
          <Text style={[styles.switchText, mode === item && styles.switchTextOn]}>{item === 'preview' ? 'Preview' : 'Comment'}</Text>
        </Pressable>
      ))}
    </View>
  );
}

// A review's Design: the page in Preview, the native layer in Comment, and the answer bar told about comments.
// Comment covers the page without unloading it, so Preview returns to the same page.
export function DesignReviewSurface({ reviewKey, target, thread, enabled, pageView, reloadPage, showSwitch, page, answerBar }: {
  reviewKey: string;
  target: DesignAnswerTarget;
  thread?: ThreadQuestionBinding;
  // The answer bar shows: Comment is offered only then.
  enabled: boolean;
  // The screen of the set the verified page shows.
  pageView?: string;
  // Set while the page did not load: Try again beside a held draft loads it once more.
  reloadPage?: () => void;
  showSwitch: (props: DesignModeSwitchProps | null) => void;
  page: React.ReactNode;
  answerBar: (bar?: DesignBarProps) => React.ReactNode;
}) {
  const live = useLiveDesignReview(reviewKey, target, thread);
  const [legacyOpen, setLegacyOpen] = useState(false);
  const { comments, bar, held, hidden } = useDesignCommentMode(live, enabled, pageView, showSwitch, legacyOpen, reloadPage);
  // Back, the edge swipe and any other way off the screen go through the same draft guard as the panel.
  usePreventRemove(comments.commenting && comments.holds, () => comments.refocus());
  return <>
    {/* Out of sight, never display none: iOS then takes the page out and loads it again, and the answer bar with its way back is gone meanwhile. */}
    <View testID="design-page" style={comments.commenting ? styles.hidden : styles.fill} pointerEvents={comments.commenting ? 'none' : 'auto'}
      accessibilityElementsHidden={comments.commenting} importantForAccessibility={comments.commenting ? 'no-hide-descendants' : 'auto'}>{page}</View>
    {comments.commenting ? <DesignCommentLayer comments={comments} /> : null}
    {answerBar({ comments: bar, held, hidden, onWriting: setLegacyOpen })}
  </>;
}

const DRAG = 10;
// A finger that went further than a tap does. A press without a place (VoiceOver) went nowhere.
function dragged(from: { x: number; y: number } | null, { pageX, pageY }: { pageX: number; pageY: number }): boolean {
  return !!from && Math.hypot(pageX - from.x, pageY - from.y) > DRAG;
}

export function DesignCommentLayer({ comments: c }: { comments: DesignComments }) {
  const window = useWindowDimensions();
  const [area, setArea] = useState(0);
  const [width, setWidth] = useState(0);
  const screen = c.screen!;
  // Zoom belongs to the picture shown; a new screen starts at its own scale.
  const [zoomed, setZoomed] = useState({ view: screen.view_id, scale: 1 });
  if (zoomed.view !== screen.view_id) setZoomed({ view: screen.view_id, scale: 1 });
  const zoom = zoomed.view === screen.view_id ? zoomed.scale : 1;
  // The height the picture is centred in. It stays while zoomed: iOS drops the place and the pan of a zoomed picture when
  // its content changes size, and the keyboard and the panel change the room all the time.
  const [room, setRoom] = useState(0);
  const stage = useRef(0);
  if (zoom < 1.02) stage.current = room; // A pinch back can end a hair above 1.
  const finger = useRef<{ x: number; y: number } | null>(null);
  // A failed picture is fetched again on Retry; failures are not cached.
  const [attempt, setAttempt] = useState(0);
  const picture = c.pictures[screen.view_id];
  const pictureWidth = width > 0 ? Math.min(width - 32, 500) : 0;
  const pictureHeight = pictureWidth * screen.h / screen.w;
  const open = c.expanded || (!c.selection && c.total > 0);
  const size = open ? 'expanded' : (c.selected?.comments.length ?? 0) >= 2 ? 'tall' : 'collapsed';
  const pins: { key: string; number: number | null; anchor: DesignAnchor; selected: boolean; group?: DesignGroup }[] = [
    ...c.groups.filter(group => group.anchored && group.viewId === screen.view_id && group.anchor)
      .map(group => ({ key: group.key, number: group.number, anchor: group.anchor!, selected: c.selection?.key === group.key, group })),
    ...(c.pending && c.pending.view_id === screen.view_id ? [{ key: 'new', number: null, anchor: c.pending, selected: true }] : []),
  ];
  return (
    <View testID="design-comment-mode" style={styles.fill} onLayout={(event: LayoutChangeEvent) => setArea(event.nativeEvent.layout.height)}>
      <View style={styles.pager}>
        <Text testID="design-comment-screen" numberOfLines={1} style={styles.screenName}>{screen.title}</Text>
        <Pressable testID="design-comment-prev" accessibilityRole="button" accessibilityLabel="Previous screen" onPress={() => c.step(-1)} style={styles.arrow}>
          <ChevronLeftIcon color={Tokens.palette.dim} size={16} />
        </Pressable>
        <Text testID="design-comment-index" style={styles.index}>{`${c.screenIndex + 1} / ${c.screens.length}`}</Text>
        <Pressable testID="design-comment-next" accessibilityRole="button" accessibilityLabel="Next screen" onPress={() => c.step(1)} style={styles.arrow}>
          <ChevronRightIcon color={Tokens.palette.dim} size={16} />
        </Pressable>
      </View>
      {/* Pinch to zoom and pan. Both take the touch from the picture where there is something to move; a drag over a picture that shows whole is told by its way. */}
      <ScrollView key={screen.view_id} testID="design-comment-zoom" style={styles.fill} contentContainerStyle={[styles.stage, { minHeight: stage.current }]}
        maximumZoomScale={4} minimumZoomScale={1} bouncesZoom scrollEventThrottle={32}
        onLayout={(event: LayoutChangeEvent) => { setWidth(event.nativeEvent.layout.width); setRoom(event.nativeEvent.layout.height); }}
        onScroll={({ nativeEvent }) => { const next = nativeEvent.zoomScale ?? 1; if (Math.abs(next - zoom) > 0.01) setZoomed({ view: screen.view_id, scale: next }); }}>
        {pictureWidth > 0 ? (
          // The pins and Try again stand beside the picture's button: iOS hides whatever lies inside a button from VoiceOver.
          <View>
            <Pressable testID="design-comment-picture" accessibilityRole="button" accessibilityLabel={`${screen.title}. Tap to place a pin`}
              accessibilityState={{ disabled: !c.writable || picture !== 'shown' }}
              onPressIn={({ nativeEvent }) => { finger.current = { x: nativeEvent.pageX, y: nativeEvent.pageY }; }}
              // locationX and locationY are in the picture's own coordinates, whatever the zoom and pan.
              onPress={({ nativeEvent }) => { if (dragged(finger.current, nativeEvent)) return; const point = tapPoint(nativeEvent.locationX, nativeEvent.locationY, pictureWidth, pictureHeight); if (point) c.place(point); }}
              style={[styles.picture, { width: pictureWidth, height: pictureHeight }]}>
              <View pointerEvents="none" style={styles.fill}>
                <QuestionPicture key={attempt} blob={screen.blob!} alt={screen.title} title={screen.title} aspect={screen.w / screen.h} style={styles.pictureImage}
                  testID="design-comment-image" onState={state => c.setPicture(screen.view_id, state)} />
              </View>
            </Pressable>
            {picture === 'failed' ? (
              <Pressable testID="design-comment-picture-retry" accessibilityRole="button" style={styles.retry}
                onPress={() => { if (screen.blob) forgetQuestionPicture(screen.blob.sha); c.setPicture(screen.view_id, 'pending'); setAttempt(n => n + 1); }}>
                <Text style={styles.toolText}>Try again</Text>
              </Pressable>
            ) : null}
            {picture === 'shown' ? pins.map(pin => (
              <Pressable key={pin.key} testID={`design-comment-pin-${pin.key}`} accessibilityRole="button"
                accessibilityLabel={pin.number ? `Pin ${pin.number}` : 'New pin'} accessibilityState={{ selected: pin.selected }}
                onPress={() => { if (pin.group) c.select(pin.group); }}
                style={[styles.pin, pin.selected && styles.pinOn, {
                  left: pin.anchor.x * pictureWidth - PIN / 2, top: pin.anchor.y * pictureHeight - PIN / 2, transform: [{ scale: 1 / zoom }],
                }]}>
                <Text style={[styles.pinText, pin.selected && styles.pinTextOn]}>{pin.number ?? ''}</Text>
              </Pressable>
            )) : null}
          </View>
        ) : null}
      </ScrollView>
      <DesignCommentPanel comments={c} size={size} height={panelHeight(size, window.height, area)} />
    </View>
  );
}

function DesignCommentPanel({ comments: c, size, height }: { comments: DesignComments; size: 'collapsed' | 'tall' | 'expanded'; height: number }) {
  const field = useRef<TextInput>(null);
  useEffect(() => { if (c.focus) field.current?.focus(); }, [c.focus]);
  const expanded = size === 'expanded';
  const pendingGroup = c.pending ? { key: 'new', kind: 'pin' as const, number: null, viewId: c.pending.view_id, anchored: true, anchor: c.pending, comments: [],
    title: c.screens.find(item => item.view_id === c.pending!.view_id)?.title ?? '' } : null;
  const wholeEmpty = c.selection?.key === 'whole' && !c.groups.some(group => group.kind === 'whole')
    ? { key: 'whole', kind: 'whole' as const, number: null, viewId: null, anchored: true, anchor: null, comments: [], title: 'Whole design' } : null;
  const shown: DesignGroup[] = [...c.groups, ...(pendingGroup ? [pendingGroup] : []), ...(wholeEmpty ? [wholeEmpty] : []), ...(c.orphan ? [c.orphan] : [])]
    .filter(group => expanded || group.key === c.selection?.key);

  const said = (testID: string, text: string) => (
    <View style={styles.said}>
      <Text testID={testID} accessibilityLiveRegion="polite" style={styles.line}>{text}</Text>
      {c.retry ? (
        <Pressable testID="design-comment-retry" accessibilityRole="button" onPress={c.retry} style={styles.textButton}>
          <Text style={styles.toolText}>Try again</Text>
        </Pressable>
      ) : null}
    </View>
  );

  const composer = (group: DesignGroup) => {
    const placeholder = c.editing ? 'Edit comment' : group.comments.length ? 'Add another comment' : 'Add a comment';
    // Saving needs the store; a stranded or orphaned draft stays editable so its text can be copied.
    const off = !c.writable || c.saving;
    const locked = c.saving || (!c.writable && !c.gone);
    return (
      <View testID="design-comment-composer">
        {c.gone ? said('design-comment-gone', c.gone) : null}
        <View style={styles.box}>
          <TextInput ref={field} testID="design-comment-field" accessibilityLabel={placeholder} placeholder={placeholder}
            placeholderTextColor={Tokens.palette.muted} value={c.draft} onChangeText={c.setDraft} editable={!locked}
            multiline submitBehavior="submit" returnKeyType="send" onSubmitEditing={() => { void c.save(); }} style={styles.input} />
          {c.draft.trim() ? (
            <Pressable testID="design-comment-save" accessibilityRole="button" accessibilityLabel={c.editing ? 'Save comment' : 'Add comment'}
              accessibilityState={{ disabled: off || !!c.gone }} disabled={off || !!c.gone} onPress={() => { void c.save(); }} style={[styles.send, (off || !!c.gone) && styles.off]}>
              {c.editing ? <CheckIcon color={Tokens.palette.onAccent} /> : <UpIcon color={Tokens.palette.onAccent} />}
            </Pressable>
          ) : null}
        </View>
        {c.editing || c.draft || !group.comments.length ? (
          <Pressable testID="design-comment-cancel" accessibilityRole="button" accessibilityState={{ disabled: c.saving }} disabled={c.saving}
            onPress={c.cancel} style={styles.textButton}>
            <Text style={styles.actionText}>Cancel</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };

  return (
    <View testID="design-comment-panel" accessibilityLabel="Comments" style={[styles.panel, { height }]}>
      <View style={styles.tools}>
        <View style={styles.row}>
          <Text style={styles.panelTitle}>Comments</Text>
          <Text testID="design-comment-count" style={styles.count}>{c.total}</Text>
        </View>
        {c.total > 0 && c.selection ? (
          <Pressable testID="design-comment-all" accessibilityRole="button" onPress={c.toggleAll} style={styles.textButton}>
            <Text style={styles.toolText}>{c.expanded ? 'Back' : 'View all'}</Text>
          </Pressable>
        ) : null}
        <Pressable testID="design-comment-whole" accessibilityRole="button" onPress={c.wholeDesign} style={[styles.textButton, styles.row]}>
          <BubbleIcon color={Tokens.palette.green} />
          <Text style={styles.toolText}>Whole design</Text>
        </Pressable>
      </View>
      {/* Waiting for the connection has no words. */}
      {!c.connected ? <ActivityIndicator testID="design-comment-waiting" accessibilityLabel="Connecting" color={Tokens.palette.dim} style={styles.waiting} /> : null}
      {c.error && !c.gone ? said('design-comment-error', c.error) : null}
      <ScrollView style={styles.fill} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled">
        {!shown.length ? <Text testID="design-comment-empty" style={styles.empty}>Tap the screen to place a pin.</Text> : null}
        {shown.map(group => {
          const selected = group.key === c.selection?.key;
          return (
            <View key={group.key} testID={`design-comment-group-${group.key}`} style={[styles.group, selected && styles.groupOn]}>
              <Pressable testID={`design-comment-head-${group.key}`} accessibilityRole="button" accessibilityState={{ selected }}
                onPress={() => { if (group.key !== 'new') c.select(group); }} style={styles.head}>
                {group.kind === 'whole' ? <BubbleIcon color={selected ? Tokens.palette.green : Tokens.palette.dim} />
                  : <View style={[styles.number, selected && styles.pinOn]}><Text style={[styles.pinText, selected && styles.pinTextOn]}>{group.number ?? ''}</Text></View>}
                <Text numberOfLines={1} style={[styles.headText, selected && styles.headOn]}>
                  {group.kind === 'whole' ? 'Whole design' : group.number ? `Pin ${group.number}` : 'New pin'}
                </Text>
                <Text numberOfLines={1} style={styles.where}>{group.kind === 'whole' ? '' : group.anchored ? group.title : `Unanchored · ${group.title}`}</Text>
              </Pressable>
              {group.comments.map(comment => (
                // Not one element for VoiceOver, so that Edit and Delete inside it can be reached.
                <Pressable key={comment.comment_id} testID={`design-comment-note-${comment.comment_id}`} accessible={false} onPress={() => { if (!selected) c.select(group); }} style={styles.note}>
                  <Text style={styles.noteText}>{comment.body}</Text>
                  {selected ? (
                    <View style={styles.actions}>
                      <Pressable testID={`design-comment-edit-${comment.comment_id}`} accessibilityRole="button" disabled={!c.writable || c.saving}
                        onPress={() => c.startEdit(comment)} style={styles.textButton}>
                        <Text style={styles.actionText}>Edit</Text>
                      </Pressable>
                      <Pressable testID={`design-comment-delete-${comment.comment_id}`} accessibilityRole="button" disabled={!c.writable || c.saving}
                        onPress={() => { void c.remove(comment); }} style={styles.textButton}>
                        <Text style={styles.actionText}>Delete</Text>
                      </Pressable>
                    </View>
                  ) : null}
                </Pressable>
              ))}
              {/* An unanchored pin takes edits but no new comments. */}
              {selected && (group.anchored || c.editing) ? composer(group) : null}
            </View>
          );
        })}
      </ScrollView>
    </View>
  );
}

// The mock's phone layout (screen.html, @media(max-width:800px)), through the theme's tokens.
const styles = themedStyles(() => ({
  fill: { flex: 1 },
  hidden: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, opacity: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 7 },
  switch: { flexDirection: 'row', marginLeft: 'auto', marginRight: 12, padding: 3, gap: 2, borderRadius: 12, backgroundColor: Tokens.palette.ink },
  switchButton: { height: 34, paddingHorizontal: 11, borderRadius: 9, justifyContent: 'center' },
  switchOn: { backgroundColor: Tokens.palette.panelAlt },
  switchText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13 },
  switchTextOn: { color: Tokens.palette.green },
  pager: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 },
  screenName: { flex: 1, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13 },
  arrow: { width: 32, height: 32, alignItems: 'center', justifyContent: 'center' },
  index: { color: Tokens.palette.dim, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 12 },
  stage: { alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16, paddingBottom: 18 },
  picture: { borderRadius: 12, overflow: 'visible', backgroundColor: Tokens.palette.panel },
  pictureImage: { borderRadius: 12 },
  pin: { position: 'absolute', width: PIN, height: PIN, borderRadius: PIN / 2, borderWidth: 1.5, borderColor: Tokens.palette.green,
    backgroundColor: Tokens.palette.panel, alignItems: 'center', justifyContent: 'center' },
  pinOn: { backgroundColor: Tokens.palette.green },
  pinText: { color: Tokens.palette.green, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 12 },
  pinTextOn: { color: Tokens.palette.onAccent },
  panel: { borderTopWidth: 1, borderTopColor: Tokens.palette.lineStrong, backgroundColor: Tokens.palette.panel },
  tools: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 8, paddingHorizontal: 14, paddingBottom: 4 },
  panelTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 15 },
  count: { color: Tokens.palette.dim, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 12, backgroundColor: Tokens.palette.panelAlt,
    paddingHorizontal: 7, paddingVertical: 3, borderRadius: 8, overflow: 'hidden' },
  textButton: { minHeight: 32, paddingHorizontal: 6, justifyContent: 'center' },
  toolText: { color: Tokens.palette.green, fontFamily: Fonts.rajdhani.semiBold, fontSize: 13 },
  actionText: { color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.semiBold, fontSize: 12.5 },
  line: { color: Tokens.palette.amber, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11, lineHeight: 15 },
  said: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 14, paddingBottom: 4 },
  waiting: { alignSelf: 'flex-start', marginLeft: 14, marginBottom: 4 },
  list: { paddingHorizontal: 10, paddingTop: 4, paddingBottom: 10 },
  empty: { color: Tokens.palette.dim, textAlign: 'center', marginVertical: 16, fontFamily: Fonts.rajdhani.medium, fontSize: 14 },
  group: { borderRadius: 12, paddingVertical: 9, paddingHorizontal: 10, marginBottom: 4, borderWidth: 1, borderColor: 'transparent' },
  groupOn: { borderColor: `${Tokens.palette.green}7a`, backgroundColor: `${Tokens.palette.green}12` },
  head: { flexDirection: 'row', alignItems: 'center', gap: 9, minHeight: 28 },
  number: { width: PIN, height: PIN, borderRadius: PIN / 2, borderWidth: 1.5, borderColor: Tokens.palette.green, alignItems: 'center', justifyContent: 'center',
    backgroundColor: Tokens.palette.panel },
  headText: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14 },
  headOn: { color: Tokens.palette.green },
  where: { flex: 1, textAlign: 'right', color: Tokens.palette.dim, fontFamily: Fonts.rajdhani.medium, fontSize: 12 },
  note: { marginLeft: 34, marginTop: 5 },
  noteText: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.medium, fontSize: 14, lineHeight: 20 },
  actions: { flexDirection: 'row', gap: 2, marginLeft: -6 },
  box: { flexDirection: 'row', alignItems: 'center', gap: 6, marginLeft: 34, marginTop: 7, borderWidth: 1, borderColor: Tokens.palette.green,
    borderRadius: 12, paddingLeft: 10, paddingRight: 4, minHeight: 40, backgroundColor: Tokens.palette.ink },
  input: { flex: 1, maxHeight: 110, color: Tokens.palette.text, fontFamily: Fonts.rajdhani.medium, fontSize: 14, paddingVertical: 8 },
  retry: { position: 'absolute', alignSelf: 'center', bottom: 12, minHeight: 36, paddingHorizontal: 14, justifyContent: 'center',
    borderRadius: 10, backgroundColor: Tokens.palette.panelAlt },
  send: { width: 32, height: 32, borderRadius: 16, backgroundColor: Tokens.palette.green, alignItems: 'center', justifyContent: 'center' },
  off: { opacity: 0.4 },
}));
