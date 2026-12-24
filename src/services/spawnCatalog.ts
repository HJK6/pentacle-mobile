export type SpawnProvider = 'claude' | 'codex' | 'cursor';

export type ModelDefinition = { aliases?: string[]; efforts: string[] };

export type SpawnCatalog = {
  schema_version: 'CatalogV1';
  catalog_version: string;
  profiles: Record<string, Partial<Record<SpawnProvider, [string, string]>>>;
  models: Record<SpawnProvider, Record<string, ModelDefinition>>;
  // Installation policy (daemon spawn_defaults[.local].json `available_models`):
  // the per-provider subset of `models`, in config list order, that the picker
  // should OFFER. Absent ⇒ the full `models` catalog is offered (shipped public
  // default). Narrowing is display-only: `models` stays authoritative for
  // explicit/handoff/default resolution. The daemon already sends this field.
  available_models?: Partial<Record<SpawnProvider, Record<string, ModelDefinition>>>;
};

// Claude and Codex must be well formed or the catalog fails closed. Cursor is optional: an older
// service omits it, and an entry this build cannot use hides Cursor without failing the catalog.
const REQUIRED_PROVIDERS: SpawnProvider[] = ['claude', 'codex'];
const OPTIONAL_PROVIDERS: SpawnProvider[] = ['cursor'];
// What the catalog request names as showable (`accept_providers`); the service narrows the
// phone's offered providers to Claude, Codex and these.
export const SPAWN_PROVIDERS: SpawnProvider[] = [...REQUIRED_PROVIDERS, ...OPTIONAL_PROVIDERS];
// Threads need a final answer that only Claude and Codex transcripts give, so a thread's picker
// offers these alone (Cursor in threads is a non-goal).
export const THREAD_SPAWN_PROVIDERS: readonly SpawnProvider[] = REQUIRED_PROVIDERS;

// A present advertised map is exhaustive, including when it offers no
// supported providers. Full models are only the legacy, absent-map fallback.
export function spawnPickerModels(catalog: SpawnCatalog) {
  return catalog.available_models ?? catalog.models;
}

export function spawnPickerProviders(
  catalog: SpawnCatalog,
  allowed: readonly SpawnProvider[] = SPAWN_PROVIDERS,
): SpawnProvider[] {
  const offered = spawnPickerModels(catalog);
  return Object.keys(offered).filter((provider): provider is SpawnProvider =>
    allowed.includes(provider as SpawnProvider) &&
    (!OPTIONAL_PROVIDERS.includes(provider as SpawnProvider) || optionalProviderUsable(catalog, provider)) &&
    Object.keys(offered[provider as SpawnProvider] ?? {}).length > 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

// JSON can carry an own `__proto__` key; only own entries count as models.
function ownEntry(map: Record<string, unknown>, key: string): unknown {
  return Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined;
}

function malformedCatalog(): never {
  throw new Error('The spawn catalog response is incomplete.');
}

function validEfforts(definition: unknown): definition is ModelDefinition {
  return isRecord(definition) && Array.isArray(definition.efforts) && definition.efforts.length > 0 &&
    definition.efforts.every((effort) => typeof effort === 'string' && effort.length > 0);
}

function validDefinition(definition: unknown): definition is ModelDefinition {
  if (!validEfforts(definition)) return false;
  return definition.aliases === undefined || (
    Array.isArray(definition.aliases) &&
    definition.aliases.every((alias) => typeof alias === 'string' && alias.length > 0)
  );
}

// The provider's full models and its desktop_manual default are well formed.
function providerModelsValid(value: Record<string, unknown>, provider: SpawnProvider): boolean {
  const models = ownEntry(value.models as Record<string, unknown>, provider);
  const profileDefault = ownEntry((value.profiles as Record<string, unknown>).desktop_manual as Record<string, unknown>, provider);
  if (!isRecord(models) || !Array.isArray(profileDefault) || profileDefault.length !== 2) return false;
  const [defaultModel, defaultEffort] = profileDefault;
  if (typeof defaultModel !== 'string' || !defaultModel || typeof defaultEffort !== 'string' || !defaultEffort) return false;
  if (!Object.entries(models).every(([model, definition]) => model && validDefinition(definition))) return false;
  const defaultDefinition = ownEntry(models, defaultModel);
  return validDefinition(defaultDefinition) && defaultDefinition.efforts.includes(defaultEffort);
}

// `available_models[provider]`, when present, is a non-empty subset of `models[provider]`, with
// each offered effort belonging to the full model. An optional provider's offered entries must be
// complete definitions; Claude and Codex keep their existing efforts-only check on that side.
function providerOfferedValid(value: Record<string, unknown>, provider: SpawnProvider): boolean {
  const offeredDefinitionValid = OPTIONAL_PROVIDERS.includes(provider) ? validDefinition : validEfforts;
  if (value.available_models === undefined) return true;
  const offered = ownEntry(value.available_models as Record<string, unknown>, provider);
  if (offered === undefined) return true;
  // Keep known-provider definitions strict; empty top-level maps are valid.
  if (!isRecord(offered) || Object.keys(offered).length === 0) return false;
  const full = ownEntry(value.models as Record<string, unknown>, provider);
  return Object.entries(offered).every(([model, definition]) => {
    // Must be a subset of the authoritative `models` catalog, both sides well formed.
    const fullDefinition = isRecord(full) ? ownEntry(full, model) : undefined;
    if (!model || !validDefinition(fullDefinition) || !offeredDefinitionValid(definition)) return false;
    return definition.efforts.every((effort) => fullDefinition.efforts.includes(effort));
  });
}

function optionalProviderUsable(catalog: SpawnCatalog, provider: string): boolean {
  const value = catalog as unknown as Record<string, unknown>;
  return providerModelsValid(value, provider as SpawnProvider) && providerOfferedValid(value, provider as SpawnProvider);
}

export function validateSpawnCatalog(value: unknown): SpawnCatalog {
  if (!isRecord(value) || value.schema_version !== 'CatalogV1') malformedCatalog();
  if (typeof value.catalog_version !== 'string' || !value.catalog_version.trim()) malformedCatalog();
  if (!isRecord(value.profiles) || !isRecord(value.profiles.desktop_manual) || !isRecord(value.models)) malformedCatalog();
  for (const provider of REQUIRED_PROVIDERS) {
    if (!providerModelsValid(value, provider)) malformedCatalog();
  }

  // `available_models`, when present, is a per-provider subset of `models` with
  // the same shape. Validate it so a malformed narrowing fails closed rather
  // than silently showing an empty or bogus picker; preserve its key order
  // (the picker renders in that order — operator dispatch 7c2717e4).
  // An additive provider cannot make an older supported picker unusable: it is
  // never offered or used as a fallback by this client, and an optional
  // provider's entry is checked where the picker offers it.
  if (value.available_models !== undefined) {
    if (!isRecord(value.available_models)) malformedCatalog();
    for (const provider of REQUIRED_PROVIDERS) {
      if (!providerOfferedValid(value, provider)) malformedCatalog();
    }
  }

  return value as SpawnCatalog;
}
