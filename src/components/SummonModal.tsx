import { useVoiceSurface } from '../services/voicePresentation';
import VoiceRecordingOverlay from './voice/VoiceRecordingOverlay';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, Text, View } from 'react-native';
import { Fonts, MACHINE_ORDER, MACHINES, Tokens } from '@/constants/Colors';
import { themedStyles } from '@/constants/themes';
import ArcaneRingFrame from './ArcaneRingFrame';
import ProviderTag from './ProviderTag';
import { ReplacePrompt } from './threads/ReplacePrompt';
import { agentName } from '../services/threadReplace';
import { providerDisplayName, providerModelDisplayName } from '../services/modelDisplay';
import type { SpawnCatalog, SpawnProvider } from '../services/pentacleStream';
import { getHostMachineName, getSpawnAccountSettings } from '../config/local';
import {
  accountChipLabel,
  accountForRequest,
  offeredAccounts,
  preselectAccount,
  supportsAccounts,
  type AccountStatus,
} from '../services/accountStatus';
import { spawnPickerModels, spawnPickerProviders } from '../services/spawnCatalog';
import { logTelemetry } from 'pentacle-chat-core';
import { MOBILE_TELEMETRY_EVENTS } from '../services/mobileTelemetryEvents';

export type SummonMachine = {
  host: string;
  title: string;
  online: boolean;
};

type Props = {
  // Another agent for an open thread. The sheet names the present one and takes an optional prompt.
  replace?: { from: string; prompt: () => string; onPrompt: (text: string) => void };
  visible: boolean;
  machines: SummonMachine[];
  catalog: SpawnCatalog | null;
  catalogLoading: boolean;
  catalogError: string | null;
  // The providers this sheet may offer; a thread's sheet passes THREAD_SPAWN_PROVIDERS.
  allowedProviders?: readonly SpawnProvider[];
  // Provider account inventory. `accountsError` is 'refused' when the daemon answered with an
  // error or an unusable reply, and 'unavailable' when no answer arrived (timeout, transport).
  accounts?: AccountStatus | null;
  accountsLoading?: boolean;
  accountsError?: 'refused' | 'unavailable' | null;
  submitting: boolean;
  submitError: string | null;
  onClose: () => void;
  onRetryCatalog: () => void;
  onRetryAccounts?: () => void;
  // Resolves when the parent's attempt has settled, which is what releases the sheet's own
  // pending state — inferring that from prop changes is unreliable when the parent batches
  // `submitting` true and false into one commit, and a missed release wedges the button.
  onPick: (host: string, selection: {
    provider: SpawnProvider;
    model: string;
    effort: string;
    resolutionSource: 'profile_default' | 'explicit_override';
    // Absent when the host's saved default applies.
    account?: string;
    prompt?: string;
  }) => void | Promise<void>;
};

const GRID_COLUMNS = 3;

export default function SummonModal({
  replace,
  visible,
  machines,
  catalog,
  catalogLoading,
  catalogError,
  allowedProviders,
  accounts = null,
  accountsLoading = false,
  accountsError = null,
  submitting,
  submitError,
  onClose,
  onRetryCatalog,
  onRetryAccounts,
  onPick,
}: Props) {
  useVoiceSurface({ page_id: 'agents', title: 'Summon' }, visible, { priority: 2, bottom: 24 });
  const [selected, setSelected] = useState<SummonMachine | null>(null);
  const [prompt, setPrompt] = useState('');
  const [dictating, setDictating] = useState(false);
  const storedPrompt = replace?.prompt;
  const [preferredProvider, setProvider] = useState<SpawnProvider>('codex');
  const providers = catalog ? spawnPickerProviders(catalog, allowedProviders) : [];
  const provider = providers.includes(preferredProvider) ? preferredProvider
    : providers.includes('codex') ? 'codex' : providers[0] ?? 'codex';
  const [byProvider, setByProvider] = useState<Partial<Record<SpawnProvider, { model: string; effort: string }>>>({});
  // The operator's explicit account pick per provider. Cleared whenever the machine changes: the
  // grid comes first, so the choice is recomputed from the preferred account and saved default.
  const [accountPick, setAccountPick] = useState<Partial<Record<SpawnProvider, string>>>({});
  // The sheet owns its own pending state. Routing the pending paint through the parent's
  // `submitting` prop means it lands only after the chats screen commits, and that commit is slow
  // enough on a loaded list to read as a freeze — the dead window in which the operator's extra
  // taps each queued another chat. The ref blocks the queued taps in the same frame; the state
  // repaints this small subtree without waiting on the parent.
  // public_behavior_spec.
  const submittedRef = useRef(false);
  const [localSubmitting, setLocalSubmitting] = useState(false);
  const pending = submitting || localSubmitting;

  const releasePending = () => {
    submittedRef.current = false;
    setLocalSubmitting(false);
  };

  useEffect(() => {
    if (!visible) {
      setSelected(null);
      setProvider('codex');
      setByProvider({});
      setAccountPick({});
      releasePending();
    } else setPrompt(storedPrompt?.() ?? '');
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the stored words count when the sheet opens
  }, [visible]);

  // The parent finished the attempt (success closes the sheet; failure surfaces submitError and
  // must leave the button retryable).
  useEffect(() => {
    if (!submitting) releasePending();
  }, [submitting]);

  useEffect(() => {
    if (!visible || !catalog) return;
    logTelemetry(MOBILE_TELEMETRY_EVENTS.SPAWN_PICKER_VISIBILITY as Parameters<typeof logTelemetry>[0], {
      subsystem: 'new_chat', bug_ref: 'provider_visibility_followup_2026_10',
      offered_providers: spawnPickerProviders(catalog, allowedProviders),
    });
  }, [allowedProviders, catalog, visible]);

  const grid = useMemo(
    () =>
      machines.map((machine) => {
        const name = getHostMachineName(machine.host);
        return { name, machine, meta: MACHINES[name] };
      }),
    [machines],
  );
  // Machines sit side by side at one shared width: rows of GRID_COLUMNS, and a
  // short last row is padded with invisible spacers so no card stretches.
  const gridRows = useMemo(() => {
    const rows: (typeof grid)[] = [];
    for (let i = 0; i < grid.length; i += GRID_COLUMNS) rows.push(grid.slice(i, i + GRID_COLUMNS));
    return rows;
  }, [grid]);

  const selectedName = selected ? getHostMachineName(selected.host) : undefined;
  const selectedMeta = selectedName ? MACHINES[selectedName] : MACHINES[MACHINE_ORDER[0]];
  const profileDefault = catalog?.profiles.desktop_manual?.[provider];
  const pickerModels = catalog ? spawnPickerModels(catalog)[provider] ?? {} : {};
  const models = catalog ? Object.entries(pickerModels) : [];
  const seeded = byProvider[provider] || (profileDefault ? { model: profileDefault[0], effort: profileDefault[1] } : null);
  // Narrowing must never strand a valid tuple: if the seeded model (e.g. a hidden
  // profile default) is not in the visible set, fall back to the first visible
  // model so there is always a submittable selection. The full catalog.models
  // stays authoritative for explicit/handoff resolution elsewhere (Spec QA finding 1).
  const selectedModel = seeded && pickerModels[seeded.model] ? seeded.model : models[0]?.[0];
  const efforts = selectedModel ? pickerModels[selectedModel].efforts : [];
  const selection = selectedModel && efforts.length ? {
    model: selectedModel,
    effort: seeded && efforts.includes(seeded.effort) ? seeded.effort : efforts[0],
  } : null;
  const accountSettings = getSpawnAccountSettings();
  const accountHost = selected?.host ?? '';
  const offeredForProvider = offeredAccounts(accounts, accountHost, provider);
  const preselectedAccount = preselectAccount(accounts, accountHost, provider, accountSettings.preferredAccount);
  const picked = accountPick[provider];
  const chosenAccount = picked && offeredForProvider.some((row) => row.alias === picked) ? picked : preselectedAccount;
  // A refusal always blocks Start. A missing answer blocks it only when the build names a preferred
  // account, which cannot be honoured blind; otherwise the host default applies, as on web.
  const accountsBlocked = supportsAccounts(provider) && (
    accountsLoading ||
    accountsError === 'refused' ||
    (accountsError === 'unavailable' && Boolean(accountSettings.preferredAccount))
  );
  const accountNeedsPick = offeredForProvider.length > 0 && !chosenAccount;
  const canSubmit = Boolean(
    selected &&
    selection &&
    !pending &&
    !dictating &&
    !catalogLoading &&
    catalog &&
    !catalogError &&
    !accountsBlocked &&
    !accountNeedsPick &&
    providers.includes(provider) &&
    models.some(([model]) => model === selection.model) &&
    efforts.includes(selection.effort),
  );

  const chooseModel = (model: string) => {
    const allowed = pickerModels[model]?.efforts || [];
    const defaultEffort = catalog?.profiles.desktop_manual?.[provider]?.[1];
    const fallback = defaultEffort && allowed.includes(defaultEffort) ? defaultEffort : allowed[0] || '';
    setByProvider((current) => ({
      ...current,
      [provider]: { model, effort: allowed.includes(selection?.effort || '') ? selection!.effort : fallback },
    }));
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable accessible={false} style={styles.backdrop} onPress={onClose} onAccessibilityEscape={onClose}>
        <Pressable accessible={false} style={[styles.sheet, replace && styles.replaceSheet]} onPress={(event) => event?.stopPropagation?.()}>
          <View style={styles.handle} />
          <Text style={styles.title}>{replace ? 'Swap model' : selected ? 'Configure agent' : 'Summon'}</Text>

          {!selected ? (
            <View style={styles.grid}>
              {gridRows.map((row, rowIndex) => (
              <View key={rowIndex} testID={`summon-machine-row-${rowIndex}`} style={styles.gridRow}>
              {row.map(({ name, machine, meta }) => {
                const enabled = Boolean(machine?.online);
                return (
                  <Pressable
                    key={machine.host}
                    testID={`summon-machine-${machine.host}`}
                    accessibilityRole="button"
                    accessibilityLabel={machine.title}
                    accessibilityState={{ disabled: !enabled }}
                    disabled={!enabled}
                    onPress={() => {
                      if (!machine) return;
                      setAccountPick({});
                      setSelected(machine);
                    }}
                    style={[
                      styles.machineCard,
                      {
                        borderColor: `${meta.accent}${enabled ? '40' : '22'}`,
                        backgroundColor: `${meta.accent}${enabled ? '10' : '08'}`,
                        opacity: enabled ? 1 : 0.42,
                      },
                    ]}
                  >
                    <ArcaneRingFrame machine={name} size={58} sigilSize={36} />
                    <Text style={styles.machineName}>{machine.title}</Text>
                  </Pressable>
                );
              })}
              {Array.from({ length: GRID_COLUMNS - row.length }, (_, i) => (
                <View key={`spacer-${i}`} testID="summon-machine-spacer" style={styles.machineSpacer} />
              ))}
              </View>
              ))}
            </View>
          ) : (
            <ScrollView contentContainerStyle={styles.providerStack} keyboardShouldPersistTaps={replace && 'handled'} automaticallyAdjustKeyboardInsets={!!replace}>
              <Text style={styles.sectionLabel}>Provider</Text>
              <View style={styles.choiceRow}>
              {providers.map((candidate) => (
                <Pressable
                  key={candidate}
                  testID={`summon-provider-${candidate}`}
                  accessibilityRole="radio"
                  accessibilityLabel={providerDisplayName(candidate, candidate)}
                  accessibilityState={{ selected: provider === candidate, disabled: pending }}
                  disabled={pending}
                  style={[styles.providerRow, providers.length > 2 && styles.providerRowStacked, provider === candidate && styles.choiceSelected]}
                  onPress={() => setProvider(candidate)}
                >
                  <ProviderTag provider={candidate} color={Tokens.palette.green} />
                  <Text style={styles.providerName}>{providerDisplayName(candidate, candidate)}</Text>
                </Pressable>
              ))}
              </View>

              {catalog && !catalogLoading && !catalogError && providers.length === 0 ? (
                <Text testID="summon-no-providers" style={styles.errorText}>No supported providers are available.</Text>
              ) : null}

              {catalogLoading ? <ActivityIndicator testID="summon-catalog-loading" color={Tokens.palette.green} /> : null}
              {catalogError ? (
                <View style={styles.errorBox}>
                  <Text testID="summon-catalog-error" style={styles.errorText}>{catalogError}</Text>
                  <Pressable testID="summon-catalog-retry" onPress={onRetryCatalog}><Text style={styles.retryText}>Retry catalog</Text></Pressable>
                </View>
              ) : null}

              {catalog && selection ? (
                <>
                  <Text style={styles.sectionLabel}>Model</Text>
                  <View style={styles.choiceWrap}>
                    {models.map(([model]) => (
                      <Pressable
                        key={model}
                        testID={`summon-model-${model}`}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: selection.model === model, disabled: pending }}
                        disabled={pending}
                        onPress={() => chooseModel(model)}
                        style={[styles.choiceChip, selection.model === model && styles.choiceSelected]}
                      ><Text style={styles.choiceText}>{providerModelDisplayName(provider, model)}</Text></Pressable>
                    ))}
                  </View>
                  {supportsAccounts(provider) && (offeredForProvider.length > 0 || accountsBlocked) ? (
                    <>
                      <Text style={styles.sectionLabel}>Account</Text>
                      {accountsLoading ? <ActivityIndicator testID="summon-account-loading" color={Tokens.palette.green} /> : null}
                      {accountsError === 'refused' || (accountsError === 'unavailable' && accountsBlocked) ? (
                        <View style={styles.errorBox}>
                          <Text testID="summon-account-error" style={styles.errorText}>Accounts unavailable</Text>
                          <Pressable testID="summon-account-retry" onPress={() => onRetryAccounts?.()}><Text style={styles.retryText}>Retry</Text></Pressable>
                        </View>
                      ) : null}
                      {offeredForProvider.length > 0 ? (
                        <View style={styles.choiceWrap}>
                          {offeredForProvider.map((row) => (
                            <Pressable
                              key={row.alias}
                              testID={`summon-account-${row.alias}`}
                              accessibilityRole="radio"
                              accessibilityState={{ selected: chosenAccount === row.alias, disabled: pending }}
                              disabled={pending}
                              onPress={() => setAccountPick((current) => ({ ...current, [provider]: row.alias }))}
                              style={[styles.choiceChip, chosenAccount === row.alias && styles.choiceSelected]}
                            ><Text style={styles.choiceText}>{accountChipLabel(row, accountSettings.accountLabels)}</Text></Pressable>
                          ))}
                        </View>
                      ) : null}
                    </>
                  ) : null}
                  <Text style={styles.sectionLabel}>Effort</Text>
                  <View style={styles.choiceWrap}>
                    {efforts.map((effort) => (
                      <Pressable
                        key={effort}
                        testID={`summon-effort-${effort}`}
                        accessibilityRole="radio"
                        accessibilityState={{ selected: selection.effort === effort, disabled: pending }}
                        disabled={pending}
                        onPress={() => setByProvider((current) => ({
                          ...current,
                          [provider]: { ...(current[provider] || selection), effort },
                        }))}
                        style={[styles.choiceChip, selection.effort === effort && styles.choiceSelected]}
                      ><Text style={styles.choiceText}>{effort.toUpperCase()}</Text></Pressable>
                    ))}
                  </View>
                </>
              ) : null}

              {replace && catalog && selection ? <>
                <ReplacePrompt value={prompt} disabled={pending} setBusy={setDictating} change={text => { setPrompt(text); replace.onPrompt(text); }} />
                {replace.from ? <Text style={styles.from}>From {replace.from}</Text> : null}
              </> : null}
              {submitError ? <Text testID="summon-submit-error" style={styles.errorText}>{submitError}</Text> : null}
              <Pressable
                testID="summon-submit"
                accessibilityRole="button"
                accessibilityState={{ disabled: !canSubmit }}
                disabled={!canSubmit}
                style={[styles.submitButton, !canSubmit && styles.submitDisabled]}
                onPress={() => {
                  if (submittedRef.current || !selection) return;
                  submittedRef.current = true;
                  setLocalSubmitting(true);
                  void Promise.resolve(onPick(selected.host, {
                    provider,
                    model: selection.model,
                    effort: selection.effort,
                    resolutionSource: profileDefault && profileDefault[0] === selection.model && profileDefault[1] === selection.effort
                      ? 'profile_default'
                      : 'explicit_override',
                    // The present agent can run on any account, so a replacement always names the chosen one.
                    account: replace ? chosenAccount ?? undefined : accountForRequest(accounts, selected.host, provider, chosenAccount),
                    ...(replace && prompt.trim() && { prompt }),
                  })).catch(() => undefined).then(releasePending);
                }}
              ><Text style={styles.submitText}>{pending ? 'Starting…' : replace ? `Swap to ${selection ? agentName(selection.model) : 'model'}` : 'Start agent'}</Text></Pressable>
              <Pressable style={styles.backButton} disabled={pending} onPress={() => { releasePending(); setAccountPick({}); setSelected(null); }}>
                <Text style={[styles.backText, { color: selectedMeta.accent }]}>‹ back</Text>
              </Pressable>
            </ScrollView>
          )}
        </Pressable>
      </Pressable>
    <VoiceRecordingOverlay visible={visible} priority={2} onReturn={onClose} hostName="summon" />
    </Modal>
  );
}

const styles = themedStyles(() => ({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: Tokens.palette.backdrop,
  },
  sheet: {
    width: '100%',
    backgroundColor: Tokens.palette.panel,
    borderTopWidth: 1,
    borderTopColor: Tokens.palette.line,
    borderTopLeftRadius: 22,
    borderTopRightRadius: 22,
    paddingHorizontal: 18,
    paddingTop: 18,
    paddingBottom: 32,
  },
  replaceSheet: { maxHeight: '92%' },
  from: { color: Tokens.palette.muted, textAlign: 'center', fontFamily: Fonts.jetBrainsMono.medium, fontSize: 12 },
  handle: {
    width: 42,
    height: 4,
    borderRadius: 999,
    backgroundColor: Tokens.palette.line,
    alignSelf: 'center',
    marginBottom: 16,
  },
  title: {
    fontFamily: Fonts.cinzel.semiBold,
    fontSize: 19,
    color: Tokens.palette.text,
    textAlign: 'center',
    marginBottom: 18,
  },
  grid: {
    gap: 12,
  },
  gridRow: {
    flexDirection: 'row',
    gap: 12,
  },
  machineSpacer: { flex: 1 },
  machineCard: {
    flex: 1,
    minWidth: 0,
    alignItems: 'center',
    gap: 9,
    borderWidth: 1,
    borderRadius: 8,
    paddingVertical: 16,
    paddingHorizontal: 6,
  },
  machineName: {
    fontFamily: Fonts.rajdhani.bold,
    fontSize: 15,
    color: Tokens.palette.text,
  },
  providerStack: {
    gap: 12,
  },
  sectionLabel: { color: Tokens.palette.muted, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 10, letterSpacing: 1.2, textTransform: 'uppercase' },
  choiceRow: { flexDirection: 'row', gap: 10 },
  choiceWrap: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  providerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderWidth: 1,
    borderColor: Tokens.palette.providerChipBorder,
    borderRadius: 8,
    backgroundColor: Tokens.palette.providerChipFill,
    padding: 16,
    flex: 1,
  },
  // Three cells cannot hold the tag and the name on one line at 375 pt.
  providerRowStacked: { flexDirection: 'column', justifyContent: 'center', gap: 6, paddingHorizontal: 8 },
  providerName: {
    fontFamily: Fonts.rajdhani.bold,
    fontSize: 17,
    color: Tokens.palette.text,
  },
  choiceChip: { borderWidth: 1, borderColor: Tokens.palette.line, borderRadius: 8, paddingHorizontal: 12, paddingVertical: 10 },
  choiceSelected: { borderColor: Tokens.palette.green, backgroundColor: `${Tokens.palette.green}18` },
  choiceText: { color: Tokens.palette.text, fontFamily: Fonts.rajdhani.semiBold, fontSize: 14 },
  submitButton: { alignItems: 'center', borderRadius: 8, backgroundColor: Tokens.palette.green, paddingVertical: 13 },
  submitDisabled: { opacity: 0.42 },
  submitText: { color: Tokens.palette.ink, fontFamily: Fonts.rajdhani.bold, fontSize: 16 },
  errorBox: { gap: 8 },
  errorText: { color: Tokens.palette.amber, fontFamily: Fonts.rajdhani.medium, fontSize: 14 },
  retryText: { color: Tokens.palette.green, fontFamily: Fonts.jetBrainsMono.medium, fontSize: 11 },
  backButton: {
    alignItems: 'center',
    marginTop: 2,
    paddingVertical: 4,
  },
  backText: {
    fontFamily: Fonts.jetBrainsMono.medium,
    fontSize: 12,
  },
}));
