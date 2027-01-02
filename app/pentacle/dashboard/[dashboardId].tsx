import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewProps } from 'react-native-webview';
import { Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { createDesignEmbed, isDesignEmbedNavigationAllowed, isPinnedReviewAddress, readPinnedReviewRevision, type DesignWebViewRequest, type PinnedReviewTarget } from '../../../src/features/dashboards/designEmbed';
import { createCatalogDashboardResolver, DASHBOARD_FIRST_LOAD_LIMIT_MS, dashboardAddress, isDashboardNavigationAllowed, offeredInApp, opensInApp, routeTarget, type DashboardSource, type DashboardWebViewRequest } from '../../../src/features/dashboards/catalogDashboard';
import { hostedDashboardOrigin } from '../../../src/features/dashboards/catalogLoader';
import { useLiveDashboardPolicy } from '../../../src/features/dashboards/dashboardCatalogStore';
import { sameThreadQuestion, subscribeThreadReviewInvalidation, type ThreadQuestionBinding } from '../../../src/services/threadStatusContext';
import { getHostedDashboardPolicy, subscribeChatDenial, subscribeVoiceTransport, verifyThreadQuestion, voiceTransportSnapshot } from '../../../src/services/pentacleStream';
import { BOARD_DATE_TIMEOUT_MS, markDesignOpened } from '../../../src/features/dashboards/designGlance';
import { rememberReviewView } from '../../../src/components/questions/designAnswerReturn';
import DesignAnswerBar, { type DesignBarProps } from '../../../src/features/dashboards/DesignAnswerBar';
import { DesignModeSwitch, DesignReviewSurface, type DesignModeSwitchProps } from '../../../src/features/dashboards/DesignCommentMode';

type RouteParams = {
  dashboardId?: string | string[];
  // Catalog dashboards: up to three target segments joined by `/`.
  target?: string | string[];
  projectId?: string | string[];
  designId?: string | string[];
  viewId?: string | string[];
  revisionId?: string | string[];
  viewIds?: string | string[];
  // The deck key of the design review these screens are; read only together with a set.
  reviewKey?: string | string[];
  reviewThread?: string;
  reviewQuestion?: string;
  reviewNotification?: string;
};

function ThreadDesign({thread, children}: {thread: ThreadQuestionBinding; children: React.ReactNode}) {
  const transport = React.useSyncExternalStore(subscribeVoiceTransport, voiceTransportSnapshot);
  const original = useRef(transport.scopeGeneration).current;
  const [verified, setVerified] = useState<number>();
  const [failed, setFailed] = useState(false);
  const [retired, setRetired] = useState(false);
  React.useLayoutEffect(() => subscribeChatDenial(id => {
    if (id === thread.threadId) setRetired(true);
  }), [thread.threadId]);
  React.useLayoutEffect(() => subscribeThreadReviewInvalidation((link, denied) => {
    if (denied ? link.threadId === thread.threadId : sameThreadQuestion(link, thread)) setRetired(true);
  }), [thread]);
  useEffect(() => {
    if (retired || !transport.ready || transport.scopeGeneration !== original) return;
    let current = true;
    void verifyThreadQuestion(thread).catch(() => false).then(ok => {
      if (current) { setFailed(!ok); setVerified(ok ? transport.socketGeneration : undefined); }
    });
    return () => { current = false; };
  }, [retired, original, transport.scopeGeneration, transport.socketGeneration, transport.ready, thread.threadId, thread.questionId, thread.notificationId, thread.design]);
  if (retired || failed || original !== transport.scopeGeneration || !transport.ready) return <Text style={styles.message}>Review unavailable</Text>;
  return verified === transport.socketGeneration ? <>{children}</> : <ActivityIndicator accessibilityLabel="Checking review" />;
}

export default function DashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { dashboardId, target, projectId, designId, viewId, viewIds, revisionId, reviewKey, reviewThread, reviewQuestion, reviewNotification } = useLocalSearchParams<RouteParams>();
  const goBack = () => router.canGoBack() ? router.back() : router.replace('/dashboards');
  // Back tapped is a departure for an answer under way in the bar: it then never navigates itself.
  const answerBack = useRef<(() => void) | null>(null);
  // Design's Preview | Comment switch, set by the review's Comment mode while it is offered.
  const [modeSwitch, setModeSwitch] = useState<DesignModeSwitchProps | null>(null);

  const showDesign = Platform.OS === 'ios' && dashboardId === 'design';
  // Every other id is looked up in the catalog; the screen's header shows its catalog name once found.
  const catalogId = Platform.OS === 'ios' && !showDesign && typeof dashboardId === 'string' ? dashboardId : undefined;
  const [title, setTitle] = useState<string>();
  // The bar shows only when the key's open review is the board and set on screen (DesignAnswerBar checks it).
  const answer = showDesign && typeof projectId === 'string' && typeof designId === 'string' && typeof viewIds === 'string' && viewIds
    && typeof reviewKey === 'string' && (viewId === undefined || typeof viewId === 'string')
    && (revisionId === undefined || typeof revisionId === 'string' && /^[0-9a-f]{64}$/.test(revisionId))
    && ([reviewThread, reviewQuestion, reviewNotification].every(v => v === undefined)
      || !!revisionId && [reviewThread, reviewQuestion, reviewNotification].every(v => typeof v === 'string' && !!v))
    ? { key: reviewKey, target: { projectId, designId, viewIds, viewId, revisionId } } : undefined;
  const thread = answer && reviewThread && reviewQuestion && reviewNotification ? {
    threadId: reviewThread, questionId: reviewQuestion, notificationId: reviewNotification,
    design: JSON.stringify([projectId, designId, revisionId, answer.target.viewIds.split(',')]),
  } : undefined;
  const scoped = [reviewThread, reviewQuestion, reviewNotification].some(value => value !== undefined);
  const design = showDesign && (!scoped || thread) ? (
    <KeyboardAvoidingView style={styles.fill} behavior="padding" enabled={!!answer}>
      <DesignEmbed key={JSON.stringify([projectId, designId, viewId, viewIds, revisionId, reviewKey])}
        projectId={projectId} designId={designId} viewId={viewId} viewIds={viewIds} revisionId={revisionId}
        answer={answer} thread={thread} goBack={goBack} answerBack={answerBack} showSwitch={setModeSwitch} />
    </KeyboardAvoidingView>
  ) : null;
  return (
    <View style={[styles.screen, { paddingTop: insets.top, paddingBottom: insets.bottom }]}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          testID="dashboard-back"
          onPress={() => { answerBack.current?.(); goBack(); }}
          style={styles.back}
        >
          <Text style={styles.backLabel}>‹</Text>
        </Pressable>
        {/* The embedded viewer owns its title and the Design/Reload control. */}
        {!showDesign ? <Text accessibilityRole="header" style={styles.title}>{catalogId && title || 'Dashboard'}</Text>
          : modeSwitch ? <DesignModeSwitch {...modeSwitch} /> : null}
      </View>
      {thread ? <ThreadDesign key={JSON.stringify(thread)} thread={thread}>{design}</ThreadDesign> : design ? design : catalogId ? (
        <CatalogDashboardEmbed key={JSON.stringify([catalogId, target])} id={catalogId} target={target} onTitle={setTitle} />
      ) : (
        <View style={styles.status}><Text style={styles.message}>Dashboard unavailable</Text></View>
      )}
    </View>
  );
}

type DesignSource = NonNullable<ReturnType<typeof createDesignEmbed>>;

function DesignEmbed({ answer, thread, goBack, answerBack, showSwitch, ...target }: Omit<RouteParams, 'dashboardId'> & {
  answer?: { key: string; target: PinnedReviewTarget };
  thread?: ThreadQuestionBinding;
  goBack: () => void;
  answerBack: React.MutableRefObject<(() => void) | null>;
  showSwitch: (props: DesignModeSwitchProps | null) => void;
}) {
  const resolve = () => createDesignEmbed(getHostedDashboardPolicy(), target);
  const [source, setSource] = useState(resolve);
  const [manifest, setManifest] = useState<{ source: DesignSource; state: 'verified' | 'missing' | 'failed' } | null>(null);
  const [page, setPage] = useState<{ source: DesignSource; url: string; loaded: boolean } | null>(null);
  // Every open of Design moves the Dashboards tab's changed mark.
  useEffect(() => { void markDesignOpened(); }, []);
  const review = answer?.target;
  useEffect(() => {
    if (!source || !review?.revisionId) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
      setManifest({ source, state: 'failed' });
    }, BOARD_DATE_TIMEOUT_MS);
    void readPinnedReviewRevision(source.origin, review, controller.signal).then(state => {
      clearTimeout(timer);
      if (!controller.signal.aborted) setManifest({ source, state });
    });
    return () => { clearTimeout(timer); controller.abort(); };
  }, [source, review?.projectId, review?.designId, review?.revisionId, review?.viewIds, review?.viewId]);

  const manifestState = manifest?.source === source ? manifest?.state : undefined;
  const currentPage = page?.source === source ? page : null;
  const reason = !answer ? undefined : !source ? 'Review actions unavailable.'
    : !review?.revisionId ? 'No recorded revision.'
    : currentPage && !isPinnedReviewAddress(source.origin, currentPage.url, review) ? 'The saved review is no longer on screen.'
    : manifestState === 'missing' ? 'The saved review is unavailable.'
    : manifestState === 'failed' ? 'Could not verify the review.'
    : !manifestState ? 'Checking review…'
    : !currentPage?.loaded ? 'Loading review…'
    : undefined;

  // The screen of the set the verified page shows now; Comment opens on it.
  const pageView = (() => {
    if (reason || !review || !currentPage?.loaded) return undefined;
    const views = review.viewIds.split(',');
    const path = currentPage.url.split('?')[0];
    return views.find(id => path.endsWith('/' + id)) ?? review.viewId ?? views[0];
  })();
  useEffect(() => {
    if (thread?.design && pageView) rememberReviewView(thread.questionId, thread.design, pageView);
  }, [thread, pageView]);
  const answerBar = (bar?: DesignBarProps) => answer ? reason ? (
    <Text style={styles.reviewUnavailable} accessibilityLiveRegion="polite" testID="design-review-unavailable">{reason}</Text>
  ) : (
    <DesignAnswerBar thread={thread} reviewKey={answer.key} target={answer.target} goBack={goBack} backTapped={answerBack} {...bar} />
  ) : null;

  // A review's Design also offers Comment while its answer bar shows (docs/dashboard-gallery.md § Comments on a design review).
  // It stays when the page fails, also when iOS ends the page's process: a comment being written is not the page's.
  const reload = () => setSource(resolve());
  const surface = (shown: React.ReactNode) => answer ? (
    <DesignReviewSurface reviewKey={answer.key} target={answer.target} thread={thread} enabled={!reason} pageView={pageView}
      reloadPage={source ? undefined : reload} showSwitch={showSwitch} page={shown} answerBar={answerBar} />
  ) : <>{shown}</>;

  if (!source) {
    return surface(
      <View style={styles.status}>
        <Text accessibilityLiveRegion="polite" style={styles.message}>Design did not load</Text>
        <Pressable accessibilityRole="button" onPress={reload} style={styles.retry}>
          <Text style={styles.retryLabel}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  const { origin, uri } = source;
  const fail = () => setSource(current => current === source ? null : current);
  const updatePage = (url: string, loaded?: boolean) => {
    if (!isDesignEmbedNavigationAllowed(origin, { url })) { fail(); return; }
    setPage(current => ({
      source, url,
      loaded: loaded ?? (current?.source === source && current.url === url && current.loaded),
    }));
  };
  const pageEvents: Pick<WebViewProps, 'onLoadStart' | 'onLoad' | 'onNavigationStateChange'> = answer ? {
    onLoadStart: ({ nativeEvent }) => updatePage(nativeEvent.url, false),
    onLoad: ({ nativeEvent }) => updatePage(nativeEvent.url, nativeEvent.loading !== true),
    // iOS reports both document and History API completion through onLoad,
    // followed by navigationStateChange. The latter can invalidate a load but cannot certify one.
    onNavigationStateChange: navigation => updatePage(navigation.url, navigation.loading ? false : undefined),
  } : {};
  return surface(
    <WebView
      testID="design-webview"
      {...pageEvents}
      source={{ uri }}
      style={styles.webview}
      // Route every URL to our exact guard. Whitelist misses invoke the system opener.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={(request: DesignWebViewRequest) => {
        const allowed = isDesignEmbedNavigationAllowed(origin, request);
        if (request.isTopFrame !== false && request.hasTargetFrame !== false) {
          if (!allowed) fail();
          else if (answer) updatePage(request.url, false);
        }
        return allowed;
      }}
      onOpenWindow={() => { /* Discard popup requests inside the app. */ }}
      javaScriptCanOpenWindowsAutomatically={false}
      sharedCookiesEnabled={false}
      thirdPartyCookiesEnabled={false}
      incognito
      allowFileAccess={false}
      mixedContentMode="never"
      allowsBackForwardNavigationGestures={false}
      startInLoadingState
      renderLoading={() => (
        <View style={styles.status}>
          <ActivityIndicator accessibilityLabel="Loading Design" color={Tokens.palette.green} />
        </View>
      )}
      onHttpError={({ nativeEvent }) => {
        if (nativeEvent.statusCode >= 400 && isDesignEmbedNavigationAllowed(origin, nativeEvent)) fail();
      }}
      onError={fail}
      onContentProcessDidTerminate={fail}
    />
  );
}

type CatalogState =
  | { status: 'loading' }
  | { status: 'unavailable' }
  | { status: 'unreadable' }
  | { status: 'failed'; name: string }
  | { status: 'ready'; name: string; source: DashboardSource };

function CatalogDashboardEmbed({ id, target, onTitle }: { id: string; target: RouteParams['target']; onTitle: (title?: string) => void }) {
  const [resolver] = useState(createCatalogDashboardResolver);
  const generation = useRef(0);
  const [state, setState] = useState<CatalogState>({ status: 'loading' });

  // Each mount and retry re-reads the catalog (or its valid cache), then reads the live policy with no await before mounting.
  const load = useCallback(async () => {
    const token = ++generation.current;
    setState({ status: 'loading' });
    let result = null;
    try { result = await resolver.catalog(); } catch { /* An unread catalog is the unreadable state below. */ }
    if (token !== generation.current) return;
    const path = routeTarget(target);
    if (result?.status === 'unset') { setState({ status: 'unavailable' }); return; }
    if (!result?.catalog) { setState({ status: 'unreadable' }); return; }
    const board = result.catalog.boards.find(item => item.id === id);
    if (!opensInApp(board) || !path || (board.kind === 'hosted-view' && path.length)) { setState({ status: 'unavailable' }); return; }
    const policy = getHostedDashboardPolicy();
    // An adapter waits for the live policy to admit its embed page; without one it is unavailable, not unreadable.
    if (board.kind === 'web-adapter' && !offeredInApp(board, policy)) { setState({ status: 'unavailable' }); return; }
    try { hostedDashboardOrigin(policy); } catch { setState({ status: 'unreadable' }); return; }
    const address = dashboardAddress(board, path, policy);
    setState(address ? { status: 'ready', name: board.name, source: { board, path, address } } : { status: 'failed', name: board.name });
  }, [id, resolver, target]);

  useEffect(() => {
    void load();
    return () => { ++generation.current; resolver.cancel(); };
  }, [load, resolver]);

  // A present policy that no longer builds the open address unmounts the page and resolves again, as does
  // any present policy while a state is shown; an unchanged address keeps the page. While the policy is
  // absent (the connection is down or reconnecting) the page stays as it is: the guard refuses every load.
  const policy = useLiveDashboardPolicy();
  const shownPolicy = useRef(policy);
  const shown = useRef(state);
  shown.current = state;
  useEffect(() => {
    if (shownPolicy.current === policy || policy == null) return;
    shownPolicy.current = policy;
    const current = shown.current;
    if (current.status === 'loading') return;
    if (current.status === 'ready' && dashboardAddress(current.source.board, current.source.path, policy) === current.source.address) return;
    void load();
  }, [load, policy]);

  const name = state.status === 'ready' || state.status === 'failed' ? state.name : undefined;
  useEffect(() => { onTitle(name); }, [name, onTitle]);

  if (state.status === 'loading') {
    return <View style={styles.status}><ActivityIndicator accessibilityLabel="Loading dashboard" color={Tokens.palette.green} /></View>;
  }
  if (state.status === 'unavailable') {
    return <View style={styles.status}><Text style={styles.message}>Dashboard unavailable</Text></View>;
  }
  if (state.status !== 'ready') {
    return (
      <View style={styles.status}>
        <Text accessibilityLiveRegion="polite" style={styles.message}>{state.status === 'failed' ? `${state.name} did not load` : 'Dashboard did not load'}</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.retry}>
          <Text style={styles.retryLabel}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  // Callbacks from a replaced WebView find a newer state and change nothing.
  const fail = () => setState(current => current === state ? { status: 'failed', name: state.name } : current);
  return <CatalogDashboardPage source={state.source} name={state.name} fail={fail} />;
}

function CatalogDashboardPage({ source, name, fail }: { source: DashboardSource; name: string; fail: () => void }) {
  const uri = source.address;
  // The first load ends at the first finished main-frame load after mount. The limit starts with the
  // mount and is cleared by that, by an error (which replaces this page) and by unmount, so a page that
  // has loaded is never failed by it.
  const [loaded, setLoaded] = useState(false);
  const latestFail = useRef(fail);
  latestFail.current = fail;
  useEffect(() => {
    if (loaded) return;
    const limit = setTimeout(() => latestFail.current(), DASHBOARD_FIRST_LOAD_LIMIT_MS);
    return () => clearTimeout(limit);
  }, [loaded]);
  // A hosted view is admitted by the catalog and opened only at its exact address, so its page may play sound and inline media.
  const media: Pick<WebViewProps, 'allowsInlineMediaPlayback' | 'mediaPlaybackRequiresUserAction'> = source.board.kind === 'hosted-view'
    ? { allowsInlineMediaPlayback: true, mediaPlaybackRequiresUserAction: false } : {};
  return (
    <View style={styles.fill}>
      <WebView
        testID="dashboard-webview"
        {...media}
        source={{ uri }}
        style={styles.webview}
        // Route every URL to our exact guard. Whitelist misses in the wrapper invoke the system opener.
        originWhitelist={['*']}
        onShouldStartLoadWithRequest={(request: DashboardWebViewRequest) => {
          const allowed = isDashboardNavigationAllowed(source, request, getHostedDashboardPolicy());
          // Tapped links are discarded in place; any other refused page load (a redirect, a sign-in page) fails visibly.
          if (!allowed && request.isTopFrame !== false && request.hasTargetFrame !== false && request.navigationType !== 'click') fail();
          return allowed;
        }}
        onOpenWindow={() => {
          // Discard popup and target=_blank requests inside the app.
        }}
        javaScriptCanOpenWindowsAutomatically={false}
        sharedCookiesEnabled={false}
        thirdPartyCookiesEnabled={false}
        incognito
        allowFileAccess={false}
        mixedContentMode="never"
        allowsBackForwardNavigationGestures={false}
        // A long press must not preview, and so load, a link outside the one address.
        allowsLinkPreview={false}
        onLoad={() => setLoaded(true)}
        onHttpError={({ nativeEvent }) => {
          if (nativeEvent.statusCode >= 400 && nativeEvent.url === uri) fail();
        }}
        onError={fail}
        onContentProcessDidTerminate={fail}
      />
      {/* Our own cover rather than the web view's startInLoadingState view, which the device walk never showed. */}
      {loaded ? null : (
        <View style={[StyleSheet.absoluteFill, styles.status]}>
          <ActivityIndicator accessibilityLabel={`Loading ${name}`} color={Tokens.palette.green} />
        </View>
      )}
    </View>
  );
}

const styles = themedStyles(() => ({
  screen: { flex: 1, backgroundColor: Tokens.palette.ink },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: Tokens.palette.line,
  },
  back: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  backLabel: { color: Tokens.palette.text, fontSize: 28 },
  title: { color: Tokens.palette.text, fontSize: 18, fontWeight: '600' },
  fill: { flex: 1 },
  webview: { flex: 1, backgroundColor: Tokens.palette.ink },
  status: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12, backgroundColor: Tokens.palette.ink },
  reviewUnavailable: { color: Tokens.palette.muted, padding: 12, textAlign: 'center' },
  message: { color: Tokens.palette.text, fontSize: 16 },
  retry: { justifyContent: 'center', minHeight: 44, paddingHorizontal: 16 },
  retryLabel: { color: Tokens.palette.green, fontSize: 15, fontWeight: '600' },
}));
