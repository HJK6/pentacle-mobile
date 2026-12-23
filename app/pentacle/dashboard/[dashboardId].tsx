import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { WebView, type WebViewProps } from 'react-native-webview';
import { Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import { createDesignEmbed, isDesignEmbedNavigationAllowed, isPinnedReviewAddress, readPinnedReviewRevision, type DesignWebViewRequest, type PinnedReviewTarget } from '../../../src/features/dashboards/designEmbed';
import { createSnowReportResolver, isSnowNavigationAllowed, snowReportUrl, SNOW_REPORT_ID, type SnowWebViewRequest } from '../../../src/features/dashboards/snowReport';
import { getHostedDashboardPolicy } from '../../../src/services/pentacleStream';
import { BOARD_DATE_TIMEOUT_MS, markDesignOpened } from '../../../src/features/dashboards/designGlance';
import DesignAnswerBar from '../../../src/features/dashboards/DesignAnswerBar';

type RouteParams = {
  dashboardId?: string | string[];
  projectId?: string | string[];
  designId?: string | string[];
  viewId?: string | string[];
  revisionId?: string | string[];
  viewIds?: string | string[];
  // The deck key of the design review these screens are; read only together with a set.
  reviewKey?: string | string[];
};

export default function DashboardScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { dashboardId, projectId, designId, viewId, viewIds, revisionId, reviewKey } = useLocalSearchParams<RouteParams>();
  const goBack = () => router.canGoBack() ? router.back() : router.replace('/dashboards');
  // Back tapped is a departure for an answer under way in the bar: it then never navigates itself.
  const answerBack = useRef<(() => void) | null>(null);

  const showDesign = Platform.OS === 'ios' && dashboardId === 'design';
  const showSnow = Platform.OS === 'ios' && dashboardId === SNOW_REPORT_ID;
  // The bar shows only when the key's open review is the board and set on screen (DesignAnswerBar checks it).
  const answer = showDesign && typeof projectId === 'string' && typeof designId === 'string' && typeof viewIds === 'string' && viewIds
    && typeof reviewKey === 'string' && (viewId === undefined || typeof viewId === 'string')
    && (revisionId === undefined || typeof revisionId === 'string' && /^[0-9a-f]{64}$/.test(revisionId))
    ? { key: reviewKey, target: { projectId, designId, viewIds, viewId, revisionId } } : undefined;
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
        {!showDesign ? <Text accessibilityRole="header" style={styles.title}>{showSnow ? 'Snow Report' : 'Dashboard'}</Text> : null}
      </View>
      {showDesign ? (
        // With a review's key the answer bar sits under the web view, which ends above it, and rises with the keyboard.
        <KeyboardAvoidingView style={styles.fill} behavior="padding" enabled={!!answer}>
          <DesignEmbed
            key={JSON.stringify([projectId, designId, viewId, viewIds, revisionId, reviewKey])}
            projectId={projectId}
            designId={designId}
            viewId={viewId}
            viewIds={viewIds}
            revisionId={revisionId}
            answer={answer}
            goBack={goBack}
            answerBack={answerBack}
          />
        </KeyboardAvoidingView>
      ) : showSnow ? (
        <SnowReportEmbed />
      ) : (
        <View style={styles.status}><Text style={styles.message}>Dashboard unavailable</Text></View>
      )}
    </View>
  );
}

type DesignSource = NonNullable<ReturnType<typeof createDesignEmbed>>;

function DesignEmbed({ answer, goBack, answerBack, ...target }: Omit<RouteParams, 'dashboardId'> & {
  answer?: { key: string; target: PinnedReviewTarget };
  goBack: () => void;
  answerBack: React.MutableRefObject<(() => void) | null>;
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
  const reason = !answer ? undefined : !source ? 'Design did not load. Review actions unavailable.'
    : !review?.revisionId ? 'The review has no recorded revision.'
    : currentPage && !isPinnedReviewAddress(source.origin, currentPage.url, review) ? 'The saved review revision and screens are no longer on screen.'
    : manifestState === 'missing' ? 'The saved review revision or screens are unavailable.'
    : manifestState === 'failed' ? 'Could not verify the saved review revision.'
    : !manifestState ? 'Checking the saved review revision…'
    : !currentPage?.loaded ? 'Waiting for the saved review to load…'
    : undefined;

  const answerBar = answer ? reason ? (
    <Text style={styles.reviewUnavailable} accessibilityLiveRegion="polite" testID="design-review-unavailable">{reason}</Text>
  ) : (
    <DesignAnswerBar reviewKey={answer.key} target={answer.target} goBack={goBack} backTapped={answerBack} />
  ) : null;

  if (!source) {
    return <>
      <View style={styles.status}>
        <Text accessibilityLiveRegion="polite" style={styles.message}>Design did not load</Text>
        <Pressable accessibilityRole="button" onPress={() => setSource(resolve())} style={styles.retry}>
          <Text style={styles.retryLabel}>Try again</Text>
        </Pressable>
      </View>
      {answerBar}
    </>;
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
  return <>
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
    {answerBar}
  </>;
}

type SnowState = { status: 'loading' } | { status: 'failed' } | { status: 'ready'; uri: string };

function SnowReportEmbed() {
  const [resolver] = useState(createSnowReportResolver);
  const generation = useRef(0);
  const [state, setState] = useState<SnowState>({ status: 'loading' });

  // Each mount and retry re-resolves catalog membership, then reads the live policy with no await before mounting.
  const load = useCallback(async () => {
    const token = ++generation.current;
    setState({ status: 'loading' });
    let board = null;
    try { board = await resolver.board(); } catch { /* Unresolved membership is a failure below. */ }
    if (token !== generation.current) return;
    const uri = snowReportUrl(board, getHostedDashboardPolicy());
    setState(uri ? { status: 'ready', uri } : { status: 'failed' });
  }, [resolver]);

  useEffect(() => {
    void load();
    return () => { ++generation.current; resolver.cancel(); };
  }, [load, resolver]);

  if (state.status === 'loading') {
    return <View style={styles.status}><ActivityIndicator accessibilityLabel="Loading Snow Report" color={Tokens.palette.green} /></View>;
  }
  if (state.status === 'failed') {
    return (
      <View style={styles.status}>
        <Text accessibilityLiveRegion="polite" style={styles.message}>Snow Report did not load</Text>
        <Pressable accessibilityRole="button" onPress={() => void load()} style={styles.retry}>
          <Text style={styles.retryLabel}>Try again</Text>
        </Pressable>
      </View>
    );
  }

  const { uri } = state;
  // Callbacks from a replaced WebView find a newer state and change nothing.
  const fail = () => setState(current => current === state ? { status: 'failed' } : current);
  return (
    <WebView
      testID="snow-report-webview"
      source={{ uri }}
      style={styles.webview}
      // Route every URL to our exact guard. Whitelist misses in the wrapper invoke the system opener.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={(request: SnowWebViewRequest) => {
        const allowed = isSnowNavigationAllowed(uri, request, getHostedDashboardPolicy());
        // Tapped links (resort sites) are discarded in place; any other refused page load fails visibly.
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
      startInLoadingState
      renderLoading={() => (
        <View style={styles.status}>
          <ActivityIndicator accessibilityLabel="Loading Snow Report" color={Tokens.palette.green} />
        </View>
      )}
      onHttpError={({ nativeEvent }) => {
        if (nativeEvent.statusCode >= 400 && nativeEvent.url === uri) fail();
      }}
      onError={fail}
      onContentProcessDidTerminate={fail}
    />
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
