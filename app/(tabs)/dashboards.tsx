import HeaderVoiceMic from '../../src/components/voice/HeaderVoiceMic';
import { useVoiceSurface } from '../../src/services/voicePresentation';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { router } from 'expo-router';
import { useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { logTelemetry } from 'pentacle-chat-core';
import { MOBILE_TELEMETRY_EVENTS } from '../../src/services/mobileTelemetryEvents';
import { Fonts, TOP_INSET, Tokens } from '../../constants/Colors';
import { themedStyles } from '../../constants/themes';
import Starfield from '../../src/components/Starfield';
import { mutateForeclosureGate } from '../../src/features/dashboards/dashboardHubControl';
import { mergeCatalogBoards, type DashboardId } from '../../src/features/dashboards/dashboardRegistry';
import { useDashboardHub } from '../../src/features/dashboards/useDashboardHub';
import { logFocusedTab } from '../../src/services/mobileTabsTelemetry';
import { createCatalogLoader, getCatalogSpecId, validateHostedDashboardUrl, type CatalogBoard } from '../../src/features/dashboards/catalogLoader';
import { designDashboardHref } from '../../src/features/dashboards/designEmbed';
import { getParam, useHarnessReady } from '../../src/utils/harnessRuntime';

type CatalogResult = Awaited<ReturnType<ReturnType<typeof createCatalogLoader>['refresh']>>;
type BrowserBoard = Extract<CatalogBoard, { kind: 'hosted-view' | 'built-in' }>;
function isHostedCatalogBoard(board: CatalogBoard) {
  return board.kind === 'hosted-view';
}

function browserBoard(board?: CatalogBoard): BrowserBoard | null {
  return board && (board.kind === 'hosted-view' || (board.kind === 'built-in' && board.id === 'ui-review')) ? board : null;
}

function cacheAge(milliseconds: number) {
  const seconds = Math.max(0, Math.floor(milliseconds / 1000));
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  return `${Math.floor(seconds / 3600)}h`;
}

export default function DashboardsScreen() {
  const insets = useSafeAreaInsets();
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
  const { registry, order } = useMemo(() => {
    const catalog = catalogResult.catalog;
    if (!catalog) return { registry: {}, order: [] };
    return mergeCatalogBoards(designSelection ? { ...catalog, boards: catalog.boards.filter(isHostedCatalogBoard) } : catalog);
  }, [catalogResult.catalog, designSelection]);
  const hasBoards = order.length > 0;
  // The catalog is the membership authority; only resolved native built-ins use the hub.
  const hasHubBoards = order.some(id => !registry[id].catalogBoard);
  const { client, connectionState, refresh } = useDashboardHub(isFocused && hasHubBoards);
  const legacySelection = activeId && Object.prototype.hasOwnProperty.call(registry, activeId) ? activeId : order[0] ?? null;
  const selectedId = designSelection ? null : legacySelection;
  const definition = selectedId ? registry[selectedId] ?? null : null;
  const Renderer = definition?.render;
  useVoiceSurface({ page_id: 'dashboards', title: definition?.label || 'Dashboards', ...(selectedId ? { entity_id: selectedId } : {}) }, isFocused, { bottom: 47 + Math.max(insets.bottom, 22) + 17, top: Math.max(insets.top, TOP_INSET) + 72 });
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
  }, [definition, ready, refresh, refreshCatalog]);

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
      // iPhone rows are hosted views only; each tap re-runs the policy check, so a failed row retries.
      if (board?.kind === 'hosted-view') void openHosted(board);
      return;
    }
    ++handoffGeneration.current;
    setHostedError(null);
    setActiveId(id);
    const target = browserBoard(board);
    if (target) void openHosted(target);
  }, [designSelection, registry, openHosted]);
  const hostedBoard = browserBoard(definition?.catalogBoard);

  const selector = useMemo(() => order.map((id) => {
    const item = registry[id];
    const selected = selectedId === id;
    const row = (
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
    return designSelection ? (
      <View key={id} testID={`dashboard-row-${id}`}>
        {row}
        {hostedError?.id === id ? <Text style={[styles.statusText, styles.rowError]} testID="dashboard-hosted-error">{hostedError.message}</Text> : null}
      </View>
    ) : row;
  }), [designSelection, hostedError, order, registry, selectedId, selectBoard]);

  return (
    <View style={styles.container} testID="dashboards-tab-screen">
      <Starfield />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: Math.max(insets.top, TOP_INSET), paddingBottom: Math.max(insets.bottom, 18) + 92 }]}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={handleRefresh} tintColor={Tokens.palette.green} testID="dashboards-refresh-control" />}
        testID="dashboards-scroll"
      >
        <View style={styles.topRow}>
          {!designSelection ? <Text numberOfLines={1} style={[styles.screenTitle, { flexShrink: 1 }]}>DASHBOARDS</Text> : null}
          <HeaderVoiceMic /><View style={{ flex: 1 }} />
          {hasHubBoards ? <Text style={styles.connection}>{connectionState.toUpperCase()}</Text> : null}
        </View>
        {catalogResult.message ? <View style={styles.statusCard} testID={catalogResult.status === 'unavailable' ? 'dashboard-catalog-unavailable' : 'dashboard-catalog-error'}>
          <Text style={styles.statusText}>{catalogResult.message}</Text>
        </View> : null}
        {catalogResult.catalog && !designSelection ? <View accessible accessibilityLabel={catalogResult.catalog.catalog_version} testID="dashboard-catalog-version">
          <Text style={styles.catalogVersion}>{catalogResult.catalog.catalog_version}</Text>
        </View> : null}
        {catalogResult.cached ? <Text style={styles.catalogVersion} testID="dashboard-catalog-cached">catalog cached {cacheAge(catalogResult.age ?? 0)}</Text> : null}
        {catalogBusy ? <Text style={styles.catalogVersion}>Loading dashboard catalog…</Text> : null}
        {designSelection ? (
          // Design is fixed on iPhone, whatever the catalog holds or whether it loaded.
          <View style={styles.selector} testID="dashboard-selector">
            <Pressable accessibilityRole="button" onPress={() => router.push(designDashboardHref())} style={[styles.selectorButton, styles.designButton]} testID="dashboard-selector-design">
              <Text style={[styles.selectorText, styles.designText]}>Design</Text>
            </Pressable>
            {selector}
          </View>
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
  screenTitle: { color: Tokens.palette.text, fontFamily: Fonts.jetBrainsMono.bold, fontSize: 12, letterSpacing: 1.7 },
  connection: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 9 },
  statusCard: { backgroundColor: Tokens.palette.panel, borderColor: Tokens.palette.line, borderRadius: 8, borderWidth: 1, padding: 12, marginBottom: 12 },
  hostedTitle: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 20, marginBottom: 10 },
  statusText: { color: Tokens.palette.errorText, fontFamily: Fonts.jetBrainsMono.regular, fontSize: 12 },
  rowError: { marginTop: 6 },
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
