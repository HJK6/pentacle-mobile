import React, { useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Svg, { Path } from 'react-native-svg';
import type { WebView as NativeWebView, WebViewMessageEvent, WebViewProps } from 'react-native-webview';
import { NavigationContext } from '@react-navigation/native';
import { chatVideoDurationLabel, chatVideoSizeLabel, type ChatVideo } from 'pentacle-chat-core';
import {
  checkFilm, filmAddress, filmOrigin, filmPosition, rememberFilm, rememberFilmPosition, rememberedFilm, saveFilm,
  FILM_AWAY_TEXT, FILM_GONE_TEXT, FILM_UNPLAYABLE_TEXT,
} from '../services/chatFilm';
import { filmPage, readFilmPageMessage, FILM_PAGE_PAUSE, type FilmPageState } from '../services/chatFilmPage';
import { FilmVisibility, leaveFilmPlayer, takeFilmPlayer } from '../services/chatFilmPlayback';
import { Fonts, Tokens } from '../../constants/Colors';
import { VideoColors } from '../../constants/themes/shared';
import { themedStyles } from '../../constants/themes';

const MAX_WIDTH = 420;
const MAX_HEIGHT = 320;

type Status = 'ready' | 'away' | 'gone' | 'unplayable';
type Page = { html: string; baseUrl: string };

// The full-screen modal can have zero local insets on iOS. Keep its controls
// inside the portrait window's safe area, including when the film turns.
function PlayerFrame({ children }: React.PropsWithChildren) {
  const { top, bottom, left, right } = useSafeAreaInsets();
  return <View style={[styles.player, {
    paddingTop: top, paddingBottom: bottom, paddingLeft: left, paddingRight: right,
  }]}>{children}</View>;
}

function box(video: ChatVideo, screenWidth: number) {
  const aspect = video.width / video.height;
  let width = Math.min(MAX_WIDTH, Math.max(160, screenWidth - 32));
  let height = Math.round(width / aspect);
  if (height > MAX_HEIGHT) { height = MAX_HEIGHT; width = Math.round(height * aspect); }
  return { width, height };
}

/**
 * A film in the chat: its still with a play button, then its name, length and size and
 * the save arrow. A tap opens the one player above the mounted chat. Anything else that
 * held it goes back to its still. Leaving the chat, the background and a recording stop it.
 */
export function VideoBubble({ video, stillUri, testID, borderColor, onStillError }: {
  video: ChatVideo; stillUri: string; testID: string; borderColor: string; onStillError?: () => void;
}) {
  const visible = useContext(FilmVisibility);
  const token = useRef({}).current;
  const currentPage = useRef<Page | null>(null);
  const web = useRef<NativeWebView>(null);
  const position = useRef(0);
  const mounted = useRef(true);
  const saving = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<Status>(() => rememberedFilm(video.upload_id) ?? 'ready');
  const [page, setPage] = useState<Page | null>(null);
  // Loading ordinary attachment rows must not initialize the native player.
  const WebView = page ? (require('react-native-webview') as typeof import('react-native-webview')).WebView : null;
  const [pageState, setPageState] = useState<FilmPageState>('loading');
  const [save, setSave] = useState<'idle' | 'busy' | 'failed'>('idle');
  const navigation = useContext(NavigationContext);
  const { width: screenWidth } = useWindowDimensions();
  const size = box(video, screenWidth);
  const name = video.filename;

  // Back to the still, keeping the place for the next tap.
  const release = useCallback(() => {
    if (!currentPage.current) return;
    currentPage.current = null;
    // Retire the page even if the native view takes another frame to disappear.
    try { web.current?.injectJavaScript(FILM_PAGE_PAUSE); } catch { /* Process already gone. */ }
    rememberFilmPosition(video.upload_id, position.current);
    leaveFilmPlayer(token);
    if (mounted.current) setPage(null);
  }, [token, video.upload_id]);
  const releaseRef = useRef(release);
  releaseRef.current = release;
  useLayoutEffect(() => { if (!visible) releaseRef.current(); }, [visible]);

  // Late messages and process notifications belong to the page that sent them.
  const isCurrent = () => !!page && currentPage.current === page;
  const releasePage = () => { if (isCurrent()) release(); };

  useEffect(() => {
    mounted.current = true;
    // A film that was away is asked about once more when a chat holding it opens.
    if (rememberedFilm(video.upload_id) === 'away') {
      void checkFilm(video.upload_id).then((next) => { if (mounted.current) setStatus(next); });
    }
    return () => {
      mounted.current = false;
      saving.current?.abort();
      releaseRef.current();
    };
  }, [video.upload_id]);
  useEffect(() => navigation?.addListener('blur', () => releaseRef.current()), [navigation]);

  function play() {
    if (!visible || currentPage.current || status === 'gone') return;
    const origin = filmOrigin();
    if (!origin) { rememberFilm(video.upload_id, 'away'); setStatus('away'); return; }
    if (!takeFilmPlayer(token, () => releaseRef.current())) return;
    position.current = filmPosition(video.upload_id);
    setStatus('ready');
    setPageState('loading');
    currentPage.current = {
      baseUrl: `${origin}/`,
      html: filmPage({ origin, src: filmAddress(origin, video.upload_id), start: position.current, length: chatVideoDurationLabel(video.duration_ms) }),
    };
    setPage(currentPage.current);
  }

  function onMessage(event: WebViewMessageEvent) {
    const message = readFilmPageMessage(event.nativeEvent.data);
    if (!message || !isCurrent()) return;
    if (message.state === 'away' || message.state === 'gone' || message.state === 'unplayable') {
      if (message.state !== 'unplayable') rememberFilm(video.upload_id, message.state);
      setStatus(message.state);
      release();
      return;
    }
    // Loading and failed requests carry no new media time.
    if (message.state !== 'loading') position.current = message.state === 'ended' ? 0 : message.t;
    if (message.state === 'closed') { release(); return; }
    setPageState(message.state);
  }

  async function share() {
    if (saving.current || status === 'gone') return;
    const controller = new AbortController(); saving.current = controller;
    setSave('busy');
    try {
      await saveFilm(video, controller.signal);
      if (mounted.current) setSave('idle');
    } catch (error) {
      if (!mounted.current) return;
      const code = (error as { code?: string })?.code;
      if (code === 'film_gone') { setStatus('gone'); setSave('idle'); }
      else if (code === 'film_away') { setStatus('away'); setSave('idle'); }
      else setSave(code === 'cancelled' ? 'idle' : 'failed');
    } finally { if (saving.current === controller) saving.current = null; }
  }

  const away = status === 'away';
  const gone = status === 'gone';
  const detail = gone ? FILM_GONE_TEXT : away ? FILM_AWAY_TEXT : status === 'unplayable' ? FILM_UNPLAYABLE_TEXT
    : save === 'failed' ? 'Save failed' : `${chatVideoDurationLabel(video.duration_ms)} · ${chatVideoSizeLabel(video.size)}`;
  // Only the film page is ever admitted: the first load of its base address, once.
  const admitted = useRef<Page | null>(null);
  const guard: WebViewProps['onShouldStartLoadWithRequest'] = (request) => {
    if (request.isTopFrame === false || !page || !isCurrent() || admitted.current === page || request.url !== page.baseUrl) return false;
    admitted.current = page;
    return true;
  };

  return <View style={styles.wrap} testID={`${testID}-video`}>
    <View style={[styles.frame, size, { borderColor }]}>
      {page && WebView ? <Modal presentationStyle="fullScreen" onRequestClose={releasePage}>
        <PlayerFrame>
          <WebView
            ref={web}
            testID={`${testID}-video-player`}
            source={page}
            style={styles.player}
            originWhitelist={['*']}
            onShouldStartLoadWithRequest={guard}
            onMessage={onMessage}
            onOpenWindow={() => { /* Discard popup requests inside the app. */ }}
            javaScriptCanOpenWindowsAutomatically={false}
            allowsInlineMediaPlayback
            mediaPlaybackRequiresUserAction={false}
            allowsFullscreenVideo
            allowsAirPlayForMediaPlayback={false}
            sharedCookiesEnabled={false}
            thirdPartyCookiesEnabled={false}
            incognito
            allowFileAccess={false}
            mixedContentMode="never"
            allowsBackForwardNavigationGestures={false}
            allowsLinkPreview={false}
            scrollEnabled={false}
            bounces={false}
            onError={() => { if (isCurrent()) { setStatus('away'); release(); } }}
            // iOS may end the web view's process; the film goes back to its still and play button.
            onContentProcessDidTerminate={releasePage}
            onRenderProcessGone={releasePage}
          />
          {pageState === 'loading' ? <View style={[styles.center, styles.loading]}>
            <ActivityIndicator testID={`${testID}-video-loading`} color={VideoColors.foreground} />
            <Pressable onPress={releasePage} accessibilityRole="button" hitSlop={10}>
              <Text style={styles.close}>Close</Text>
            </Pressable>
          </View> : null}
        </PlayerFrame>
      </Modal> : null}
      <Pressable
        style={StyleSheet.absoluteFill}
        accessibilityRole="button"
        accessibilityLabel={gone ? `${name}, ${FILM_GONE_TEXT}` : away ? `${name}, ${FILM_AWAY_TEXT}` : `Play ${name}`}
        accessibilityState={{ disabled: gone, busy: Boolean(page) }}
        disabled={gone || Boolean(page)}
        onPress={play}
        testID={`${testID}-video-play`}>
        {stillUri ? <Image source={{ uri: stillUri }} style={styles.still} resizeMode="cover" onError={onStillError}
          testID={`${testID}-video-still`} /> : null}
        {!gone && !away ? <View style={styles.center}><View style={styles.playButton}>
          <Svg width={20} height={20} viewBox="0 0 16 16"><Path d="M4 2l10 6-10 6z" fill={VideoColors.foreground} /></Svg>
        </View></View> : null}
      </Pressable>
    </View>
    <View style={[styles.caption, { width: size.width }]}>
      <Text style={styles.name} numberOfLines={1}>{name}</Text>
      <Text style={styles.detail} numberOfLines={1} accessibilityLiveRegion="polite" testID={`${testID}-video-status`}>{detail}</Text>
      <View style={styles.spacer} />
      {gone || away ? null : save === 'busy' ? <ActivityIndicator testID={`${testID}-video-saving`} /> : <Pressable
        accessibilityRole="button" accessibilityLabel={`Save or share ${name}`} hitSlop={10}
        onPress={() => { void share(); }} testID={`${testID}-video-save`}>
        <Svg width={16} height={16} viewBox="0 0 16 16">
          <Path d="M8 2v8M4.5 6.5L8 10l3.5-3.5M3 13.5h10" stroke={Tokens.palette.attachmentDim} strokeWidth={1.5} fill="none" />
        </Svg>
      </Pressable>}
    </View>
  </View>;
}

const styles = themedStyles(() => ({
  wrap: { marginBottom: 6 },
  frame: { borderRadius: 14, overflow: 'hidden', borderWidth: StyleSheet.hairlineWidth, backgroundColor: Tokens.palette.attachmentFill },
  player: { flex: 1, backgroundColor: VideoColors.backdrop },
  loading: { backgroundColor: VideoColors.backdrop },
  close: { padding: 14, fontSize: 16, color: VideoColors.foreground },
  still: { width: '100%', height: '100%' },
  center: { ...StyleSheet.absoluteFillObject, alignItems: 'center', justifyContent: 'center' },
  playButton: { width: 56, height: 56, borderRadius: 28, backgroundColor: VideoColors.playButton, alignItems: 'center', justifyContent: 'center', paddingLeft: 3 },
  caption: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6 },
  name: { color: Tokens.palette.attachmentText, fontSize: 12, fontFamily: Fonts.jetBrainsMono.bold, flexShrink: 1 },
  detail: { color: Tokens.palette.attachmentDim, fontSize: 12, fontFamily: Fonts.jetBrainsMono.regular, flexShrink: 0 },
  spacer: { flex: 1 },
}));
