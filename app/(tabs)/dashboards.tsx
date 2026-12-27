import { withTabScreen, useTabInsets } from '../../src/components/TabScreen';
import HeaderVoiceMic from '../../src/components/voice/HeaderVoiceMic';
import { useVoiceSurface } from '../../src/services/voicePresentation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useHomeProfile } from '../../src/services/pentacleStream';
import { useIsFocused } from '@react-navigation/native';
import { logTelemetry } from 'pentacle-chat-core';
import { MOBILE_TELEMETRY_EVENTS } from '../../src/services/mobileTelemetryEvents';
import { Fonts, Tokens } from '../../constants/Colors';
import { themedStyles } from '../../constants/themes';
import Starfield from '../../src/components/Starfield';
import { mutateForeclosureGate } from '../../src/features/dashboards/dashboardHubControl';
import { mergeCatalogBoards, type DashboardId } from '../../src/features/dashboards/dashboardRegistry';
import { useDashboardHub } from '../../src/features/dashboards/useDashboardHub';
import { logFocusedTab } from '../../src/services/mobileTabsTelemetry';
import { createCatalogLoader, getCatalogSpecId, validateHostedDashboardUrl, type CatalogBoard } from '../../src/features/dashboards/catalogLoader';
import { designDashboardHref } from '../../src/features/dashboards/designEmbed';
import { catalogDashboardHref, dashboardAddress, findInAppBoard, inAppBoards } from '../../src/features/dashboards/catalogDashboard';
import { useLiveDashboardPolicy } from '../../src/features/dashboards/dashboardCatalogStore';
import { getParam, useHarnessReady } from '../../src/utils/harnessRuntime';
import { useDashboardsStream } from '../../src/features/dashboards/useDashboardsStream';
import { hostedDashboardOrigin } from '../../src/features/dashboards/catalogLoader';
import { createDesignGlanceReader, designChangedSince, readDesignOpenedAt, type DesignGlance } from '../../src/features/dashboards/designGlance';
import { createSnowGlanceReader, SNOW_GLANCE_BOARD_ID, type SnowGlance } from '../../src/features/dashboards/snowGlance';
import { ageLabel, reviewDesignHref, reviewTilesFromDeck } from '../../src/features/dashboards/reviewTiles';
import {
  clockTime, DashboardCard, DESIGN_GLANCE_HEIGHT, DesignGlanceView, GlancePending, GroupLabel, InReviewRow,
  SNOW_GLANCE_HEIGHT, SnowGlanceView, type GlanceState,
} from '../../src/features/dashboards/DashboardsHome';

type CatalogResult = Awaited<ReturnType<ReturnType<typeof createCatalogLoader>['refresh']>>;
type BrowserBoard = Extract<CatalogBoard, { kind: 'hosted-view' | 'built-in' }>;

function browserBoard(board?: CatalogBoard): BrowserBoard | null {
  return board && (board.kind === 'hosted-view' || (board.kind === 'built-in' && board.id === 'ui-review')) ? board : null;
}

const hostedPolicy = () => (require('../../src/services/pentacleStream') as typeof import('../../src/services/pentacleStream')).getHostedDashboardPolicy();
const initialGlance = <T,>(last: T | null): GlanceState<T> => last ? { status: 'ready', glance: last } : { status: 'loading' };

function cacheAge(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
}

function DashboardsScreen() {
  const insets = useTabInsets();
  const isFocused = useIsFocused();
  const [activeId, setActiveId] = useState<DashboardId | null>(null);
  const [foreclosureBatch, setForeclosureBatch] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const [catalogBusy, setCatalogBusy] = useState(false);
  const [catalogReadyForFocus, setCatalogReadyForFocus] = useState(false);
  const [catalogResult, setCatalogResult] = useState<CatalogResult>({ status: 'unset', catalog: null, cached: false });
  const [hostedError, setHostedError] = useState<{ id: string; message: string } | null>(null);
  const handoffGeneration = useRef(0);
  const [refreshKey, setRefreshKey] = useState(0);
  const catalogLoader = useRef<ReturnType<typeof createCatalogLoader> | null>(null);
  const catalogGeneration = useRef(0);
  const refreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const harnessReady = useHarnessReady();
  const ready = process.env.EXPO_PUBLIC_HARNESS !== '1' || harnessReady;
  const designSelection = Platform.OS === 'ios';
  // iPhone home: open design reviews first (the question deck's list), then a card per dashboard with its glance.
  const { deck, connected } = useDashboardsStream();
  const profile = useHomeProfile();
  const hidden = designSelection ? profile?.hidden_boards : undefined;
  const reviewTiles = useMemo(() => designSelection ? reviewTilesFromDeck(deck) : [], [deck, designSelection]);
  const [designReader] = useState(() => createDesignGlanceReader());
  const [snowReader] = useState(() => createSnowGlanceReader());
  const [designGlance, setDesignGlance] = useState<GlanceState<DesignGlance>>(() => initialGlance(designReader.last()));
  const [snowGlance, setSnowGlance] = useState<GlanceState<SnowGlance>>(() => initialGlance(snowReader.last()));
  const [designOpenedAt, setDesignOpenedAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const designRead = useRef(0);
  const snowRead = useRef(0);
  const policy = useLiveDashboardPolicy();
  const { registry, order } = useMemo(() => {
    const catalog = catalogResult.catalog;
    if (!catalog) return { registry: {}, order: [] };
    // iPhone lists only boards that open inside the app, in catalog order after the fixed Design row.
    // Membership follows the live policy, so the list is redrawn as it arrives, changes or is lost.
    return mergeCatalogBoards(designSelection ? { ...catalog, boards: inAppBoards(catalog, policy) } : catalog);
  }, [catalogResult.catalog, designSelection, policy]);
  const hasBoards = order.length > 0;
  // The catalog is the membership authority; only resolved native built-ins use the hub.
  const hasHubBoards = order.some(id => !registry[id].catalogBoard);
  const { client, connectionState, refresh } = useDashboardHub(isFocused && hasHubBoards);
  const legacySelection = activeId && Object.prototype.hasOwnProperty.call(registry, activeId) ? activeId : order[0] ?? null;
  const selectedId = designSelection ? null : legacySelection;
  const definition = selectedId ? registry[selectedId] ?? null : null;
  const Renderer = definition?.render;
  useVoiceSurface({ page_id: 'dashboards', title: definition?.label || 'Dashboards', ...(selectedId ? { entity_id: selectedId } : {}) }, isFocused, { bottom: 47 + Math.max(insets.bottom, 22) + 17, top: insets.voiceTop });
  const snapshot = definition && !definition.catalogBoard
    ? definition.resolve(client.getEnvelope(definition.hubKey), connectionState === 'connected', { batch: foreclosureBatch })
    : null;

  useEffect(() => {
    if (isFocused) logFocusedTab('dashboards');
  }, [isFocused]);

  useEffect(() => {
    if (isFocused && definition && !definition.catalogBoard) refresh(definition.hubKey);
  }, [definition, isFocused, refresh]);

  const refreshCatalog = useCallback(async () => {
    const generation = ++catalogGeneration.current;
    try {
      const spec = getCatalogSpecId();
      if (!spec) {
        catalogLoader.current?.cancel();
        setCatalogResult((previous) => previous.status === 'unset' ? previous : { status: 'unset', catalog: null, cached: false });
        setCatalogBusy(false);
        return;
      }
      setCatalogBusy(true);
      setCatalogReadyForFocus(false);
      if (!catalogLoader.current) {
        const { listReportsBySpec, getReportByOwner } = require('../../src/services/pentacleAssets') as typeof import('../../src/services/pentacleAssets');
        catalogLoader.current = createCatalogLoader({
          listReportsBySpec: (specId, options) => {
            if (process.env.EXPO_PUBLIC_HARNESS === '1') {
              try {
                logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_UI_TRACE as Parameters<typeof logTelemetry>[0], {
                kind: 'dashboard_catalog_asset_list',
                  scenario_run_id: getParam('scenario_run_id') ?? null, spec_id: specId,
                });
              } catch { /* Evidence collection must not alter catalog behaviour. */ }
            }
            return listReportsBySpec(specId, options);
          },
          getReportByOwner: async (streamId, assetId, specId) => {
          const record = (status: 'ok' | 'error', error?: unknown) => {
            if (process.env.EXPO_PUBLIC_HARNESS !== '1') return;
            try {
              logTelemetry(MOBILE_TELEMETRY_EVENTS.HARNESS_UI_TRACE as Parameters<typeof logTelemetry>[0], {
                kind: 'dashboard_catalog_asset_get', scenario_run_id: getParam('scenario_run_id') ?? null,
                asset_id: assetId, spec_id: specId, listed_stream_id: streamId, request_stream_id: streamId, status,
                ...(status === 'error' ? { error_code: error instanceof Error ? error.message : String(error) } : {}),
              });
            } catch { /* Evidence collection must not alter catalog behaviour. */ }
          };
          try { const asset = await getReportByOwner(streamId, assetId, specId); record('ok'); return asset; }
          catch (error) { record('error', error); throw error; }
        },
        });
      }
      const result = await catalogLoader.current.refresh(spec);
      if (generation !== catalogGeneration.current || result.status === 'superseded') return;
      setCatalogResult(result);
      setRefreshKey((value) => value + 1);
      setCatalogReadyForFocus(true);
    } catch (error) {
      if (generation !== catalogGeneration.current) return;
      const message = error instanceof Error ? error.message : String(error);
      setCatalogResult({ status: 'unavailable', catalog: null, cached: false, message: `Dashboard catalog unavailable: ${message}` });
    } finally {
      if (generation === catalogGeneration.current) setCatalogBusy(false);
    }
  }, []);

  useEffect(() => {
    if (isFocused && ready) void refreshCatalog();
    return () => {
      ++catalogGeneration.current;
      ++handoffGeneration.current;
      catalogLoader.current?.cancel();
      setCatalogReadyForFocus(false);
      setCatalogBusy(false);
      setRefreshing(false);
      if (refreshTimer.current) { clearTimeout(refreshTimer.current); refreshTimer.current = null; }
    };
  }, [isFocused, ready, refreshCatalog]);

  useEffect(() => () => {
    if (refreshTimer.current) clearTimeout(refreshTimer.current);
  }, []);

  // The hosted policy is only there while connected; a disconnect keeps the glance shown (or pending)
  // rather than removing it, and the connected read replaces it.
  const connectedRef = useRef(connected);
  connectedRef.current = connected;

  const readDesignGlance = useCallback(async () => {
    if (!connectedRef.current) return;
    const generation = ++designRead.current;
    setNow(Date.now());
    void readDesignOpenedAt().then((at) => { if (generation === designRead.current) setDesignOpenedAt(at); });
    let origin: string;
    try { origin = hostedDashboardOrigin(hostedPolicy()).origin; } catch { setDesignGlance({ status: 'failed' }); return; }
    const glance = await designReader.read(origin);
    if (generation === designRead.current) setDesignGlance(glance ? { status: 'ready', glance } : { status: 'failed' });
  }, [designReader]);

  // The listing is read when the tab gains focus (and again once connected) and on pull to refresh.
  useEffect(() => {
    if (designSelection && isFocused && ready) void readDesignGlance();
  }, [connected, designSelection, isFocused, ready, readDesignGlance]);

  // Snow Report's data.json is read with each catalog read and each live policy once connected (the address needs it),
  // beside the page address the catalog admits today.
  useEffect(() => {
    if (!designSelection || !isFocused || !connected) return;
    const generation = ++snowRead.current;
    const board = findInAppBoard(catalogResult.catalog, SNOW_GLANCE_BOARD_ID, policy);
    const address = board?.kind === 'hosted-view' ? dashboardAddress(board, [], policy) : null;
    const page = address?.endsWith('/') ? address : null;
    if (!page) { if (catalogResult.catalog) setSnowGlance({ status: 'failed' }); return; }
    void snowReader.read(page).then((glance) => {
      if (generation === snowRead.current) setSnowGlance(glance ? { status: 'ready', glance } : { status: 'failed' });
    });
  }, [catalogResult, connected, designSelection, isFocused, policy, snowReader]);

  useEffect(() => {
    if (activeId !== selectedId) setActiveId(selectedId);
  }, [activeId, selectedId]);

  const selectBatch = useCallback((batch: string) => {
    setForeclosureBatch(batch);
    refresh('hosta.foreclosure', { batch });
  }, [refresh]);

  const handleRefresh = useCallback(() => {
    if (!ready) return;
    setRefreshing(true);
    if (definition && !definition.catalogBoard) refresh(definition.hubKey);
    if (designSelection) void readDesignGlance();
    if (getCatalogSpecId() && ready) {
      const generation = catalogGeneration.current + 1;
      void refreshCatalog().finally(() => {
        if (catalogGeneration.current === generation) setRefreshing(false);
      });
    } else {
      void refreshCatalog();
      if (refreshTimer.current) clearTimeout(refreshTimer.current);
      refreshTimer.current = setTimeout(() => setRefreshing(false), 350);
    }
  }, [definition, designSelection, ready, readDesignGlance, refresh, refreshCatalog]);

  const openHosted = useCallback(async (board: BrowserBoard) => {
    const generation = ++handoffGeneration.current;
    setHostedError(null);
    try {
      // No await between live-policy admission and the sole opening side effect.
      // Linking receives only the catalog URL: no app token, headers or session.
      const { getHostedDashboardPolicy } = require('../../src/services/pentacleStream') as typeof import('../../src/services/pentacleStream');
      const policy = getHostedDashboardPolicy();
      const origin = (policy as { pentacleOrigin?: unknown } | null)?.pentacleOrigin;
      const value = board.kind === 'hosted-view' ? board.hosted.url
        : typeof origin === 'string' ? `${origin.replace(/\/$/, '')}/designs/` : undefined;
      const url = validateHostedDashboardUrl(value, policy);
      await Linking.openURL(url);
    } catch (error) {
      if (generation === handoffGeneration.current) {
        setHostedError({ id: board.id, message: `Could not open dashboard: ${error instanceof Error ? error.message : 'browser handoff failed'}` });
      }
    }
  }, []);

  const selectBoard = useCallback((id: string) => {
    const board = registry[id]?.catalogBoard;
    if (designSelection) {
      // Every iPhone catalog row opens in the app. Its viewer re-resolves membership and policy; no browser handoff.
      if (board) router.push(catalogDashboardHref(id));
      return;
    }
    ++handoffGeneration.current;
    setHostedError(null);
    setActiveId(id);
    const target = browserBoard(board);
    if (target) void openHosted(target);
  }, [designSelection, registry, openHosted]);
  const hostedBoard = browserBoard(definition?.catalogBoard);

  const designCard = useMemo(() => {
    const glance = designGlance.status === 'ready' ? designGlance.glance : null;
    const changed = glance ? designChangedSince(glance, designOpenedAt) : 0;
    return (
      <DashboardCard
        id="design"
        name="Design"
        mark={changed > 0 ? `${changed} changed` : undefined}
        line={glance ? `${glance.boardCount} BOARDS · ${glance.projectCount} PROJECTS${glance.newest ? ` · ${ageLabel(glance.newest, now)}` : ''}` : undefined}
        glance={designGlance.status === 'loading' ? <GlancePending height={DESIGN_GLANCE_HEIGHT} testID="dashboard-card-design-pending" />
          : glance?.boards.length ? <DesignGlanceView glance={glance} /> : null}
        onOpen={() => router.push(designDashboardHref())}
      />
    );
  }, [designGlance, designOpenedAt, now]);

  const showDesign = !hidden?.includes('design');
  const cards = useMemo(() => order.filter(id => !hidden?.includes(id)).map((id) => {
    const item = registry[id];
    const snow = id === SNOW_GLANCE_BOARD_ID && registry[id]?.catalogBoard?.kind === 'hosted-view';
    const glance = snow && snowGlance.status === 'ready' ? snowGlance.glance : null;
    return (
      <DashboardCard
        key={id}
        id={id}
        name={item.label}
        line={glance ? `${glance.count} RESORTS · UPDATED ${clockTime(glance.generatedAt)}` : undefined}
        glance={!snow ? null : snowGlance.status === 'loading' ? <GlancePending height={SNOW_GLANCE_HEIGHT} testID={`dashboard-card-${id}-pending`} />
          : glance ? <SnowGlanceView glance={glance} /> : null}
        onOpen={() => selectBoard(id)}
      />
    );
  }), [catalogResult.catalog, hidden, order, registry, selectBoard, snowGlance]);

  const selector = useMemo(() => order.map((id) => {
    const item = registry[id];
    const selected = selectedId === id;
    return (
      <Pressable
        accessibilityRole={designSelection ? 'button' : 'tab'}
        accessibilityState={designSelection ? undefined : { selected }}
        key={id}
        onPress={() => selectBoard(id)}
        style={[styles.selectorButton, designSelection && styles.designButton, selected && styles.selectorButtonActive]}
        testID={`dashboard-selector-${id}`}
      >
        <Text style={[styles.selectorText, designSelection && styles.designText, selected && styles.selectorTextActive]}>{item.label}</Text>
      </Pressable>
    );
  }), [designSelection, order, registry, selectedId, selectBoard]);

  return (
    <View style={styles.container} testID="dashboards-tab-screen">
      <Starfield />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: Math.max(insets.bottom, 18) + 92 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={Tokens.palette.green} testID="dashboards-refresh-control" />}
        testID="dashboards-scroll"
      >
        <View style={[styles.topRow, designSelection && styles.homeTopRow]}>
          {!designSelection ? <Text numberOfLines={1} style={[styles.screenTitle, { flexShrink: 1 }]}>DASHBOARDS</Text>
            : <Text accessibilityRole="header" numberOfLines={1} style={styles.homeTitle} testID="dashboards-title">Dashboards</Text>}
          <HeaderVoiceMic /><View style={{ flex: 1 }} />
          {hasHubBoards ? <Text style={styles.connection}>{connectionState.toUpperCase()}</Text> : null}
        </View>
        {catalogResult.message ? <View style={styles.statusCard} testID={catalogResult.status === 'unavailable' ? 'dashboard-catalog-unavailable' : 'dashboard-catalog-error'}>
          <Text style={styles.statusText}>{catalogResult.message}</Text>
        </View> : null}
        {catalogResult.catalog && !designSelection ? <View accessible accessibilityLabel={catalogResult.catalog.catalog_version} testID="dashboard-catalog-version">
          <Text style={styles.catalogVersion}>{catalogResult.catalog.catalog_version}</Text>
        </View> : null}
        {catalogResult.cached && !designSelection ? <Text style={styles.catalogVersion} testID="dashboard-catalog-cached">catalog cached {cacheAge(catalogResult.age ?? 0)}</Text> : null}
        {catalogBusy && !designSelection ? <Text style={styles.catalogVersion}>Loading dashboard catalog…</Text> : null}
        {designSelection ? (
          <>
            <InReviewRow tiles={reviewTiles} now={now} onOpen={(tile) => router.push(reviewDesignHref(tile))} />
            <GroupLabel testID="dashboards-cards-label">{`DASHBOARDS · ${Number(showDesign) + cards.length}`}</GroupLabel>
            <View testID="dashboard-selector">
              {showDesign ? designCard : null}
              {cards}
            </View>
          </>
        ) : hasBoards ? (
          <ScrollView horizontal contentContainerStyle={styles.selector} showsHorizontalScrollIndicator={false} testID="dashboard-selector">
            {selector}
          </ScrollView>
        ) : (
          <View style={styles.empty} testID="dashboards-empty">
            <View accessible accessibilityLabel="No dashboards yet" testID="dashboards-empty-state">
              <Text style={styles.emptyTitle}>No dashboards yet</Text>
            </View>
            <Text style={styles.emptyBody}>New dashboards will appear here when they are ready.</Text>
          </View>
        )}
        {hostedBoard ? <View style={styles.statusCard} testID={`dashboard-board-${hostedBoard.id}`}>
          <Text style={styles.hostedTitle}>{hostedBoard.name}</Text>
          <Text style={styles.catalogVersion}>Opens in your system browser.</Text>
          {hostedError?.id === hostedBoard.id ? <Text style={styles.statusText} testID="dashboard-hosted-error">{hostedError.message}</Text> : null}
          <Pressable accessibilityRole="button" testID="dashboard-hosted-open" onPress={() => void openHosted(hostedBoard)} style={styles.selectorButton}>
            <Text style={styles.selectorText}>{hostedError?.id === hostedBoard.id ? 'Retry' : 'Open in browser'}</Text>
          </Pressable>
        </View> : Renderer ? <Renderer key={selectedId} snapshot={snapshot} onSelectBatch={selectBatch} onMutateGate={mutateForeclosureGate} active={isFocused && !catalogBusy && catalogReadyForFocus} refreshKey={refreshKey} /> : null}
      </ScrollView>
    </View>
  );
}

const styles = themedStyles(() => ({
  container: { backgroundColor: Tokens.palette.ink, flex: 1 },
  content: { paddingHorizontal: 14 },
  topRow: { alignItems: 'center', flexDirection: 'row', gap: 8, justifyContent: 'space-between', marginBottom: 12 },
  homeTopRow: { gap: 10, justifyContent: 'flex-start', marginBottom: 4 },
  homeTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.bold, fontSize: 26, flexShrink: 1 },
  screenTitle: { color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 12, letterSpacing: 1.7 },
  connection: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 9 },
  statusCard: { backgroundColor: Tokens.palette.panel, borderColor: Tokens.palette.line, borderRadius: 8, borderWidth: 1, padding: 12, marginBottom: 12 },
  hostedTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 20, marginBottom: 10 },
  statusText: { color: Tokens.palette.errorText, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 12 },
  catalogVersion: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 10, marginBottom: 12 },
  selector: { gap: 8, paddingBottom: 14 },
  selectorButton: { backgroundColor: Tokens.palette.panel, borderColor: Tokens.palette.line, borderRadius: 8, borderWidth: 1, paddingHorizontal: 14, paddingVertical: 9 },
  selectorButtonActive: { borderColor: Tokens.palette.green },
  designButton: { minHeight: 44, justifyContent: 'center' },
  designText: { color: Tokens.palette.text, fontSize: 14, textTransform: 'none' },
  selectorText: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 10, letterSpacing: 0.4, textTransform: 'uppercase' },
  selectorTextActive: { color: Tokens.palette.text },
  empty: { alignItems: 'center', borderColor: Tokens.palette.line, borderRadius: 8, borderStyle: 'dashed', borderWidth: 1, gap: 6, marginTop: 24, paddingHorizontal: 16, paddingVertical: 28 },
  emptyTitle: { color: Tokens.palette.muted, fontFamily: Fonts.rajdhani.medium, fontSize: 17 },
  emptyBody: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 10, letterSpacing: 0.4, textAlign: 'center' },
}));

export default withTabScreen(DashboardsScreen);
