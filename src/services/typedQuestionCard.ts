import { isSecretViewName } from './secretView/name';
import type {
  PentacleAgentQuestionOption,
  PentacleQuestionBlob,
  PentacleQuestionCard,
  PentacleQuestionCardBlock,
  PentacleQuestionCardKind,
} from 'pentacle-chat-core';

// Strict reader of the optional `card` object of a question envelope. Anything this build
// cannot read (unknown version, kind, block type, a missing or mistyped value, a limit
// breach) yields null and the generic question card is shown, still answerable.
// A secret entry card (input, subkind `secret`) is read with the rules of
// pentacle-chat-core/src/services/questionCard.ts on HJK6/pentacle, so both clients read the same cards.

// What a secret entry card asks for: where the value is kept and its one or two fields. Names only,
// never a value. Same shape as the web's types (the phone's vendored chat-core does not carry them).
export interface PentacleQuestionCardSecretField {
  id: string;
  label: string;
  secret: boolean;
  placeholder?: string;
}

export interface PentacleQuestionCardSecret {
  name: string;
  used_by: string;
  fields: PentacleQuestionCardSecretField[];
}

export type PentacleQuestionCardSecretView = {
  store: 'ssm';
  name: string;
  asker_stream_id: string;
  asker_generation: string;
  asker_display_name: string;
  created_at: number;
  expires_at: number;
};

export type ReportReference = { asset_id: string; stream_id: string; revision: number; title: string };
export type ReadQuestionCard = PentacleQuestionCard & {
  secret?: PentacleQuestionCardSecret;
  secret_view?: PentacleQuestionCardSecretView;
  report?: ReportReference;
  plan?: { revision: string };
};

type Obj = Record<string, unknown>;

const KINDS: readonly PentacleQuestionCardKind[] = ['approval', 'decision', 'action', 'input', 'check', 'review'];
const APPROVAL_SUBKINDS = ['spend', 'send', 'limit', 'permission', 'routine'];
const DESIGN_ID = /^[a-z0-9][a-z0-9-]{0,79}$/;
const HEX64 = /^[0-9a-f]{64}$/;
const SECRET_NAME_PART = /^[a-z0-9][a-z0-9-]{0,39}$/;
const SECRET_FIELD_ID = /^[a-z0-9][a-z0-9-]{0,23}$/;
const ASKING_STREAM_ID = /^[^\s:]+:[^\s:]+(?![\s\S])/;
const SECRET_VIEW_LIFETIME_SECONDS = 600;
// Names every plain object already has; a field id among them is refused (same rule as the web reader and the daemon's checker).
export const SECRET_FIELD_ID_RESERVED: ReadonlySet<string> = new Set(['constructor', '__proto__', '__defineGetter__', '__defineSetter__',
  '__lookupGetter__', '__lookupSetter__', 'hasOwnProperty', 'isPrototypeOf', 'propertyIsEnumerable', 'toLocaleString', 'toString', 'valueOf']);
export const SECRET_DECLINE_VALUE = 'none';
export const SECRET_DECLINE_LABEL = 'I don\u2019t have it';
const OPTION_KEYS = new Set(['label', 'value', 'description', 'group', 'chip', 'entry', 'image']);

const isObj = (value: unknown): value is Obj => !!value && typeof value === 'object' && !Array.isArray(value);
const isNum = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const isPosInt = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value > 0;

// Reserve this subtype even if its payload fails validation, so it cannot fall back to an answer form.
export function isSecretViewCardEnvelope(raw: unknown): boolean {
  return isObj(raw) && (raw.subkind === 'secret_view' || Object.hasOwn(raw, 'secret_view'));
}

function keys(value: Obj, required: readonly string[], optional: readonly string[] = []) {
  const allowed = new Set([...required, ...optional]);
  return required.every((key) => Object.hasOwn(value, key)) && Object.keys(value).every((key) => allowed.has(key));
}

function line(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= max && !/[\r\n]/.test(value);
}

// A secret card's lengths count characters (code points), as the web reader and the daemon do.
function chars(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && [...value].length <= max && !/[\r\n]/.test(value);
}

// The characters a secret card's own strings may not begin or end with: one explicit set, the same in the web
// reader and the daemon's checker (JS trim and Python strip differ). ASCII and Unicode whitespace, U+001C to
// U+001F, U+0085, U+2028, U+2029 and U+FEFF.
const SECRET_EDGE = '\\t\\n\\v\\f\\r\\x1c-\\x20\\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000\\ufeff';
const SECRET_EDGES = new RegExp(`^[${SECRET_EDGE}]|[${SECRET_EDGE}]$`);
const secretText = (value: unknown, max: number): value is string => chars(value, max) && !SECRET_EDGES.test(value);

function list<T>(value: unknown, min: number, max: number, each: (item: unknown) => item is T): value is T[] {
  return Array.isArray(value) && value.length >= min && value.length <= max && value.every(each);
}

function blob(value: unknown): value is PentacleQuestionBlob {
  return isObj(value) && keys(value, ['sha', 'mime', 'bytes'])
    && typeof value.sha === 'string' && HEX64.test(value.sha)
    && (value.mime === 'image/png' || value.mime === 'image/jpeg') && isPosInt(value.bytes);
}

// `text` is the length rule: UTF-16 units (`line`), or characters on a secret card (`chars`).
function block(value: unknown, text: typeof line = line): value is PentacleQuestionCardBlock {
  if (!isObj(value) || typeof value.type !== 'string') return false;
  const { type } = value;
  const keysOf = (required: string[], optional: string[] = []) => keys(value, ['type', ...required], optional);
  switch (type) {
    case 'amount': return keysOf(['value', 'caption']) && text(value.value, 24) && text(value.caption, 60);
    case 'facts': return keysOf(['rows']) && list(value.rows, 1, 5, (row): row is Obj => isObj(row)
      && keys(row, ['label', 'value']) && text(row.label, 24) && text(row.value, 80));
    case 'text': return keysOf(['text'], ['label']) && text(value.text, 300) && (value.label === undefined || text(value.label, 24));
    case 'flag': return keysOf(['text']) && text(value.text, 160);
    case 'meter': return keysOf(['value', 'cap', 'caption'], ['proposed'])
      && [value.value, value.cap, ...(Object.hasOwn(value, 'proposed') ? [value.proposed] : [])].every((n) => isNum(n) && n >= 0 && n <= 100)
      && text(value.caption, 80);
    case 'steps': return keysOf(['items']) && list(value.items, 1, 5, (item): item is string => text(item, 80));
    case 'list': return keysOf(['style', 'label', 'items']) && (value.style === 'check' || value.style === 'bullet')
      && text(value.label, 40) && list(value.items, 1, 5, (item): item is string => text(item, 80));
    case 'link': return keysOf(['label', 'url']) && text(value.label, 40) && text(value.url, 500) && (value.url as string).startsWith('https://') && !/\s/.test(value.url as string);
    case 'image': return keysOf(['blob', 'alt'], ['title', 'lines']) && blob(value.blob) && text(value.alt, 80)
      && (value.title === undefined || text(value.title, 40))
      && (value.lines === undefined || list(value.lines, 0, 3, (item): item is string => text(item, 40)));
    case 'preview': return keysOf(['title', 'body'], ['meta', 'label']) && text(value.title, 60) && text(value.body, 160)
      && (value.meta === undefined || text(value.meta, 24)) && (value.label === undefined || text(value.label, 40));
    default: return false;
  }
}

function blocks(value: unknown, max: number, only?: string, text: typeof line = line): value is PentacleQuestionCardBlock[] {
  return list(value, 0, max, (item): item is PentacleQuestionCardBlock => block(item, text) && (!only || (item as Obj).type === only));
}

function input(value: unknown) {
  if (!isObj(value) || !keys(value, ['type'], ['units', 'placeholder'])) return false;
  if (value.type !== 'number' && value.type !== 'text' && value.type !== 'code') return false;
  if (value.placeholder !== undefined && !line(value.placeholder, 40)) return false;
  if (value.units === undefined) return true;
  return value.type === 'number' && list(value.units, 1, 3, (unit): unit is string => line(unit, 6));
}

function secret(value: unknown): value is PentacleQuestionCardSecret {
  if (!isObj(value) || !keys(value, ['name', 'used_by', 'fields'])) return false;
  const parts = typeof value.name === 'string' ? value.name.split('/') : [];
  if (parts.length < 1 || parts.length > 4 || !parts.every((part) => SECRET_NAME_PART.test(part))) return false;
  if (!secretText(value.used_by, 60)) return false;
  if (!list(value.fields, 1, 2, (field): field is Obj => isObj(field) && keys(field, ['id', 'label', 'secret'], ['placeholder'])
    && typeof field.id === 'string' && SECRET_FIELD_ID.test(field.id) && !SECRET_FIELD_ID_RESERVED.has(field.id) && secretText(field.label, 40)
    && typeof field.secret === 'boolean' && (field.placeholder === undefined || secretText(field.placeholder, 40)))) return false;
  const fields = value.fields as Obj[];
  return new Set(fields.map((field) => field.id)).size === fields.length && fields.some((field) => field.secret === true);
}

function secretView(raw: unknown): raw is PentacleQuestionCardSecretView {
  if (!isObj(raw) || !keys(raw, ['store', 'name', 'asker_stream_id', 'asker_generation', 'asker_display_name', 'created_at', 'expires_at'])) return false;
  return raw.store === 'ssm' && isSecretViewName(raw.name)
    && typeof raw.asker_stream_id === 'string' && ASKING_STREAM_ID.test(raw.asker_stream_id)
    && typeof raw.asker_generation === 'string' && !!raw.asker_generation.trim()
    && typeof raw.asker_display_name === 'string' && !!raw.asker_display_name.trim()
    && isPosInt(raw.created_at) && isPosInt(raw.expires_at) && raw.expires_at <= 8_640_000_000_000
    && raw.expires_at - raw.created_at === SECRET_VIEW_LIFETIME_SECONDS;
}

function uniqueViews(screens: unknown) {
  if (!Array.isArray(screens)) return false;
  const ids = screens.map((screen) => (isObj(screen) ? screen.view_id : undefined));
  return new Set(ids).size === ids.length;
}

function design(value: unknown) {
  if (!isObj(value) || !keys(value, ['project_id', 'design_id', 'revision_id', 'label', 'screens'], ['current'])) return false;
  if (value.current !== undefined && value.current !== null && typeof value.current !== 'boolean') return false;
  return typeof value.project_id === 'string' && DESIGN_ID.test(value.project_id)
    && typeof value.design_id === 'string' && DESIGN_ID.test(value.design_id)
    && typeof value.revision_id === 'string' && HEX64.test(value.revision_id)
    && line(value.label, 24)
    && uniqueViews(value.screens)
    && list(value.screens, 1, 12, (screen): screen is Obj => isObj(screen)
      && keys(screen, ['view_id', 'title', 'blob', 'w', 'h']) && typeof screen.view_id === 'string' && DESIGN_ID.test(screen.view_id)
      && line(screen.title, 60) && blob(screen.blob) && isPosInt(screen.w) && isPosInt(screen.h));
}

function entry(value: unknown) {
  return isObj(value) && keys(value, ['type', 'unit', 'min', 'max', 'step', 'initial']) && value.type === 'number'
    && typeof value.unit === 'string' && value.unit.length <= 4
    && [value.min, value.max, value.step, value.initial].every(isNum)
    && (value.step as number) > 0 && (value.min as number) <= (value.initial as number) && (value.initial as number) <= (value.max as number);
}

function optionsValid(raw: readonly unknown[]): raw is PentacleAgentQuestionOption[] {
  const rows = raw as Obj[];
  if (!rows.every((option) => isObj(option) && typeof option.value === 'string' && Object.keys(option).every((key) => OPTION_KEYS.has(key)))) return false;
  if (new Set(rows.map((option) => option.value)).size !== rows.length) return false;
  const extras = (option: Obj) => ['group', 'entry', 'image'].filter((key) => option[key] !== undefined);
  if (rows.some((option) => extras(option).length > 1)) return false;
  if (rows.some((option) => (option.group === undefined) !== (option.chip === undefined))) return false;
  if (rows.some((option) => option.group !== undefined && !(line(option.group, 40) && line(option.chip, 28)))) return false;
  const entries = rows.filter((option) => option.entry !== undefined);
  if (entries.length > 1 || entries.some((option) => !entry(option.entry))) return false;
  let at = 0;
  while (at < rows.length) {
    const group = rows[at].group;
    if (group === undefined) { at += 1; continue; }
    let end = at;
    while (end < rows.length && rows[end].group === group) end += 1;
    if (end - at < 2 || end - at > 3) return false;
    if (rows.some((option, position) => option.group === group && (position < at || position >= end))) return false;
    at = end;
  }
  const pictured = rows.filter((option) => option.image !== undefined);
  if (pictured.length !== 0 && pictured.length !== rows.length) return false;
  return pictured.every((option) => isObj(option.image) && keys(option.image, ['blob', 'alt']) && blob(option.image.blob) && line(option.image.alt, 80));
}

export function parseQuestionCard(
  raw: unknown,
  question: { responseMode: string; options: readonly unknown[] },
): ReadQuestionCard | null {
  if (!isObj(raw)) return null;
  if (isSecretViewCardEnvelope(raw)) {
    if (!keys(raw, ['v', 'kind', 'subkind', 'secret_view']) || raw.v !== 1 || raw.kind !== 'input' || raw.subkind !== 'secret_view'
      || question.responseMode !== 'single_choice' || !Array.isArray(question.options) || question.options.length !== 1 || !secretView(raw.secret_view)) return null;
    const decline = question.options[0];
    if (!isObj(decline) || !keys(decline, ['label', 'value']) || decline.value !== 'not_shown' || decline.label !== 'Don’t show') return null;
    return { v: 1, kind: 'input', subkind: 'secret_view', secret_view: raw.secret_view };
  }
  if (!keys(raw, ['v', 'kind'], ['subkind', 'recommended', 'deadline', 'blocks', 'blocks_after', 'input', 'design', 'secret', 'report', 'plan'])) return null;
  // Notifications carry a reference only. Never source the reader from this projection.
  if (Object.hasOwn(raw, 'plan') && (raw.kind !== 'decision' || !isObj(raw.plan)
    || !keys(raw.plan, ['revision']) || typeof raw.plan.revision !== 'string' || !HEX64.test(raw.plan.revision))) return null;
  if (raw.v !== 1 || typeof raw.kind !== 'string' || !KINDS.includes(raw.kind as PentacleQuestionCardKind)) return null;
  const kind = raw.kind as PentacleQuestionCardKind;
  const options = question.options;
  if (!optionsValid(options)) return null;
  const values = options.map((option) => option.value);
  if (raw.subkind !== undefined) {
    const ok = (kind === 'approval' && APPROVAL_SUBKINDS.includes(raw.subkind as string))
      || (kind === 'action' && raw.subkind === 'code')
      || (kind === 'review' && raw.subkind === 'report')
      || (kind === 'input' && raw.subkind === 'secret');
    if (!ok) return null;
  }
  const isReport = kind === 'review' && raw.subkind === 'report';
  if (isReport !== (raw.report !== undefined)) return null;
  if (isReport) {
    const ref = raw.report;
    if (!isObj(ref) || !keys(ref, ['asset_id', 'stream_id', 'revision', 'title'])
      || !chars(ref.asset_id, 512) || !chars(ref.title, 80) || !isPosInt(ref.revision)
      || typeof ref.stream_id !== 'string' || !/^[^\s:]+:[^\s:]+$/.test(ref.stream_id)) return null;
    if (values.length !== 3 || values[0] !== 'accept' || values[1] !== 'reject' || values[2] !== 'feedback') return null;
  }
  const text = isReport || raw.subkind === 'secret' ? chars : line;
  if (raw.deadline !== undefined && !text(raw.deadline, 60)) return null;
  if (raw.blocks !== undefined && !blocks(raw.blocks, 6, undefined, text)) return null;
  if (raw.blocks_after !== undefined && !blocks(raw.blocks_after, 2, 'text', text)) return null;
  if (raw.recommended !== undefined) {
    if (question.responseMode !== 'single_choice' || kind === 'check' || kind === 'review' || raw.subkind === 'routine') return null;
    if (typeof raw.recommended !== 'string' || !values.includes(raw.recommended)) return null;
  }
  // A secret entry card is never a text box: its own fields, a single choice of the one decline, no input.
  const isSecret = kind === 'input' && raw.subkind === 'secret';
  if (isSecret !== (raw.secret !== undefined)) return null;
  if (isSecret) {
    if (!secret(raw.secret) || raw.input !== undefined || raw.recommended !== undefined || raw.design !== undefined) return null;
    if (question.responseMode !== 'single_choice' || options.length !== 1) return null;
    const decline = options[0] as unknown as Obj;
    if (!keys(decline, ['label', 'value']) || decline.value !== SECRET_DECLINE_VALUE || decline.label !== SECRET_DECLINE_LABEL) return null;
    return raw as unknown as ReadQuestionCard;
  }
  if (raw.input !== undefined) {
    if (!(kind === 'input' || (kind === 'action' && raw.subkind === 'code')) || !input(raw.input)) return null;
  } else if (kind === 'input') return null;
  if ((kind === 'review' && !isReport) !== (raw.design !== undefined)) return null;
  if (raw.design !== undefined && !design(raw.design)) return null;
  if (kind === 'input' && (question.responseMode !== 'free_text' || options.length > 0)) return null;
  if (kind !== 'input' && question.responseMode !== 'single_choice' && !(kind === 'decision' && question.responseMode === 'multi_choice')) return null;
  if (kind === 'review' && !isReport && options.length !== 1) return null;
  if (raw.subkind === 'routine' && options.length !== 2) return null;
  return raw as unknown as ReadQuestionCard;
}
