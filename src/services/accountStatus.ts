// Provider account choice for a new chat. Reads the daemon's `account status` inventory and
// derives what the New chat sheet offers, preselects and sends. Mirrors the web helpers in
// renderer/next/new_chat.js and renderer/spawn_catalog_loader.js.

export const ACCOUNT_PROVIDERS = ['claude', 'codex'] as const;

export type AccountRow = {
  host: string;
  provider: string;
  alias: string;
  active: boolean;
  enabled: boolean;
  health: string;
  pool_id?: string;
  // Present when the account's quota pool is not eligible for a new spawn; the value is a code.
  pool_ineligible?: string;
};

export type AccountDefault = { host: string; provider: string; alias: string };

export type AccountStatus = { accounts: AccountRow[]; defaults: AccountDefault[] };

export type AccountLabels = Record<string, Record<string, string>>;

// Carried on the rejection so the sheet can tell a daemon refusal from a transport failure.
export class AccountStatusError extends Error {
  errorCode: string;

  constructor(errorCode: string, message: string) {
    super(message);
    this.name = 'AccountStatusError';
    this.errorCode = errorCode;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

export function validateAccountStatus(reply: unknown): AccountStatus {
  if (!isRecord(reply) || !Array.isArray(reply.accounts) || !Array.isArray(reply.defaults)) {
    throw new AccountStatusError('account_status_malformed', 'The account status response is incomplete.');
  }
  const accounts = reply.accounts.flatMap((raw): AccountRow[] => {
    if (!isRecord(raw)) return [];
    const host = text(raw.host);
    const provider = text(raw.provider);
    const alias = text(raw.alias);
    if (!host || !provider || !alias) return [];
    return [{
      host,
      provider,
      alias,
      active: raw.active === true,
      enabled: raw.enabled === true,
      health: text(raw.health),
      ...(text(raw.pool_id) ? { pool_id: text(raw.pool_id) } : {}),
      ...(text(raw.pool_ineligible) ? { pool_ineligible: text(raw.pool_ineligible) } : {}),
    }];
  });
  const defaults = reply.defaults.flatMap((raw): AccountDefault[] => {
    if (!isRecord(raw)) return [];
    const host = text(raw.host);
    const provider = text(raw.provider);
    const alias = text(raw.alias);
    return host && provider && alias ? [{ host, provider, alias }] : [];
  });
  return { accounts, defaults };
}

export function supportsAccounts(provider: string): boolean {
  return (ACCOUNT_PROVIDERS as readonly string[]).includes(provider);
}

// Rows the operator may choose for this machine and provider, in alias order.
export function offeredAccounts(status: AccountStatus | null, host: string, provider: string): AccountRow[] {
  if (!status || !supportsAccounts(provider)) return [];
  return status.accounts
    .filter((row) => row.host === host && row.provider === provider
      && row.active && row.enabled && row.health === 'healthy')
    .sort((a, b) => (a.alias < b.alias ? -1 : a.alias > b.alias ? 1 : 0));
}

export function savedDefaultAlias(status: AccountStatus | null, host: string, provider: string): string | undefined {
  return status?.defaults.find((row) => row.host === host && row.provider === provider)?.alias;
}

export function accountDisplayName(provider: string, alias: string, labels: AccountLabels): string {
  const configured = labels[provider]?.[alias];
  const name = typeof configured === 'string' ? configured.trim().split('@')[0].trim() : '';
  return name || alias;
}

// The name only. Pool rules bind agents and orchestration, not the operator, so a restriction is
// never shown on a chip.
export function accountChipLabel(row: AccountRow, labels: AccountLabels): string {
  return accountDisplayName(row.provider, row.alias, labels);
}

function poolEligible(status: AccountStatus, host: string, provider: string, alias: string | undefined): boolean {
  if (!alias) return false;
  const row = offeredAccounts(status, host, provider).find((candidate) => candidate.alias === alias);
  return !!row && !row.pool_ineligible;
}

// First of the configured preferred alias, then the host's saved default, that is offered. Pool
// eligibility plays no part. Null when neither is offered, which leaves Start disabled until a pick.
export function preselectAccount(
  status: AccountStatus | null,
  host: string,
  provider: string,
  preferred: string | undefined,
): string | null {
  if (!status) return null;
  const offered = offeredAccounts(status, host, provider);
  const isOffered = (alias: string | undefined): alias is string =>
    !!alias && offered.some((row) => row.alias === alias);
  if (isOffered(preferred)) return preferred;
  const saved = savedDefaultAlias(status, host, provider);
  return isOffered(saved) ? saved : null;
}

// The `account` to put on the spawn request. Web's rule: omit it when it equals the host's saved
// default and that default's pool is eligible, because omitting means "the host default".
export function accountForRequest(
  status: AccountStatus | null,
  host: string,
  provider: string,
  selected: string | null,
): string | undefined {
  if (!status || !selected) return undefined;
  const saved = savedDefaultAlias(status, host, provider);
  return selected === saved && poolEligible(status, host, provider, saved) ? undefined : selected;
}
