import { ASK_DAY_LIMIT, type AskLink, type AskOutcome, type AskPurchaseRow, type AskReorderRow, type AskSalesRow, type AskStockRow, type AskTopic } from '../api/ask';
import type { ApiResult } from '../bff/apiCall';
import { wireEnum } from '../bff/surface';
import { renderQuantity } from '../format/quantity';

// What the server said about a question, checked before any of it is shown. An answer is shown whole or not at all: "4 lines are
// late" over an empty list would be worse than no answer.

/** The rows of one part, for a topic this build can show. */
export type AskRows =
  | { readonly topic: 'items_to_reorder'; readonly rows: readonly AskReorderRow[] }
  | { readonly topic: 'item_stock'; readonly rows: readonly AskStockRow[] }
  | { readonly topic: 'purchases_on_the_way'; readonly rows: readonly AskPurchaseRow[] }
  | { readonly topic: 'sales_to_ship'; readonly rows: readonly AskSalesRow[] };

export interface AskPart {
  readonly answer: string;
  readonly readAs: string | null;
  readonly note: string | null;
  /** Null: the part has none, or it is one this build doesn't know. */
  readonly link: AskLink | null;
  /** Null: nothing to list, or a topic this build can't show rows for. Never an empty list. */
  readonly rows: AskRows | null;
}

export type AskResult =
  | { readonly kind: 'answered'; readonly parts: readonly AskPart[] }
  /** The question itself was refused (422): the server's sentence for the field. */
  | { readonly kind: 'invalid'; readonly message: string }
  /** A limit (429). `resetsAt` only for a limit that ends at a set time. */
  | { readonly kind: 'limited'; readonly message: string; readonly resetsAt?: string }
  /** This installation's allowance is used up. */
  | { readonly kind: 'used-up'; readonly resetsAt?: string }
  | { readonly kind: 'unavailable' }
  /** Refused by a rule (409): the server's sentence. */
  | { readonly kind: 'refused'; readonly message: string }
  | { readonly kind: 'forbidden' }
  | { readonly kind: 'session-ended' }
  /** No answer, or one that can't be trusted. The question may have been counted. */
  | { readonly kind: 'lost' };

const LOST: AskResult = { kind: 'lost' };

const isText = (v: unknown): v is string => typeof v === 'string' && v.trim() !== '';
const isTextOrNull = (v: unknown): v is string | null => v === null || isText(v);
/** What a person wrote in a record, such as a name. One made only of spaces is odd, not a broken answer: the question was counted. */
const isWritten = (v: unknown): v is string => typeof v === 'string' && v !== '';
const isWrittenOrNull = (v: unknown): v is string | null => v === null || isWritten(v);
const isFigure = (v: unknown): v is string => typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v);
const isUnit = (row: string, v: unknown): boolean => isText(v) && wireEnum(row, 'unit_of_measure_code').includes(v);
/** A day that exists: 31 February is read as 3 March, so it must come back as it went in. */
function isDay(v: unknown): v is string {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\d$/.test(v)) return false;
  const noon = new Date(`${v}T12:00:00Z`);
  return !Number.isNaN(noon.getTime()) && noon.toISOString().startsWith(v);
}

/** What a row must hold to be shown: every value the panel prints, and nothing about the rest. */
function isReorderRow(value: unknown): value is AskReorderRow {
  const r = value as Partial<AskReorderRow> | null | undefined;
  return (
    r !== null &&
    r !== undefined &&
    isWritten(r.sku) &&
    isWritten(r.item_name) &&
    isUnit('Assistant.parts[].items_to_reorder[]', r.unit_of_measure_code) &&
    [r.qty_on_hand_total, r.qty_on_order, r.reorder_point, r.suggested_quantity].every(isFigure) &&
    isWrittenOrNull(r.preferred_supplier)
  );
}

/** A figure of 0 is an answer: none of the item is on hand, and only then is no warehouse named. */
function isStockRow(value: unknown): value is AskStockRow {
  const r = value as Partial<AskStockRow> | null | undefined;
  return (
    r !== null &&
    r !== undefined &&
    isWritten(r.sku) &&
    isWritten(r.item_name) &&
    isUnit('Assistant.parts[].item_stock[]', r.unit_of_measure_code) &&
    isWrittenOrNull(r.warehouse) &&
    isFigure(r.qty_on_hand) &&
    (r.warehouse !== null || renderQuantity(r.qty_on_hand) === '0')
  );
}

/** An unknown status is not a fault: it is shown as served. */
function isPurchaseRow(value: unknown): value is AskPurchaseRow {
  const r = value as Partial<AskPurchaseRow> | null | undefined;
  return (
    r !== null &&
    r !== undefined &&
    [r.order_number, r.sku, r.item_name, r.warehouse].every(isWritten) &&
    isText(r.status) &&
    isUnit('Assistant.parts[].purchases_on_the_way[]', r.unit_of_measure_code) &&
    isFigure(r.quantity_outstanding) &&
    isWrittenOrNull(r.supplier) &&
    (r.expected_day === null || isDay(r.expected_day)) &&
    (r.days_late === null || (typeof r.days_late === 'number' && Number.isInteger(r.days_late) && r.days_late >= 0))
  );
}

/** A customer is a code and a name, or neither: half of one would be shown as a whole one. */
function isSalesRow(value: unknown): value is AskSalesRow {
  const r = value as Partial<AskSalesRow> | null | undefined;
  return (
    r !== null &&
    r !== undefined &&
    [r.order_number, r.sku, r.item_name, r.warehouse].every(isWritten) &&
    isText(r.status) &&
    isUnit('Assistant.parts[].sales_to_ship[]', r.unit_of_measure_code) &&
    isFigure(r.quantity_outstanding) &&
    ((r.customer_code === null && r.customer === null) || (isWritten(r.customer_code) && isWritten(r.customer)))
  );
}

/** Each topic's rows, checked: null when any of them is malformed. A new topic is one entry here. */
const READ_ROWS: Readonly<Record<AskTopic, (list: readonly unknown[]) => AskRows | null>> = {
  items_to_reorder: (list) => (list.every(isReorderRow) ? { topic: 'items_to_reorder', rows: list } : null),
  item_stock: (list) => (list.every(isStockRow) ? { topic: 'item_stock', rows: list } : null),
  purchases_on_the_way: (list) => (list.every(isPurchaseRow) ? { topic: 'purchases_on_the_way', rows: list } : null),
  sales_to_ship: (list) => (list.every(isSalesRow) ? { topic: 'sales_to_ship', rows: list } : null),
};
const TOPICS = Object.keys(READ_ROWS) as readonly AskTopic[];

/** Whether this build has words and rows for a topic. */
export const isKnownTopic = (topic: unknown): topic is AskTopic => TOPICS.includes(topic as AskTopic);

/** The two outcomes that come with a list. */
const LISTED: readonly string[] = ['answered', 'nothing_found'] satisfies readonly AskOutcome[];

/** The rows of one part, or `'broken'` when its lists don't agree with what it says. */
function rowsOf(part: Readonly<Record<string, unknown>>): AskRows | null | 'broken' {
  const { outcome, topic, total } = part;
  const othersNull = (own: AskTopic | null) => TOPICS.every((t) => t === own || part[t] === null);
  if (!isText(outcome)) return 'broken';
  if (topic !== null && !isText(topic)) return 'broken';
  const listed = LISTED.includes(outcome);
  // A refusal, or a topic or an outcome this build doesn't know: its sentences are shown, and no list we know may be filled.
  if (!listed || (topic !== null && !isKnownTopic(topic))) return othersNull(null) ? null : 'broken';
  if (topic === null) return 'broken';
  const own = part[topic];
  if (!Array.isArray(own) || !othersNull(topic)) return 'broken';
  if (outcome === 'nothing_found') return own.length === 0 && total === 0 ? null : 'broken';
  if (own.length === 0 || typeof total !== 'number' || !Number.isInteger(total) || total < own.length) return 'broken';
  return READ_ROWS[topic](own) ?? 'broken';
}

function readPart(value: unknown): AskPart | null {
  if (typeof value !== 'object' || value === null) return null;
  const part = value as Readonly<Record<string, unknown>>;
  const { answer, read_as: readAs, note, link } = part;
  if (!isText(answer) || !isTextOrNull(readAs) || !isTextOrNull(note) || !isTextOrNull(link)) return null;
  const rows = rowsOf(part);
  if (rows === 'broken') return null;
  return { answer, readAs, note, link: isKnownLink(link) ? link : null, rows };
}

const isKnownLink = (link: string | null): link is AskLink => link !== null && wireEnum('Assistant.parts[]', 'link').includes(link);

function readParts(body: unknown): readonly AskPart[] | null {
  const parts = (body as { parts?: unknown } | null | undefined)?.parts;
  if (!Array.isArray(parts) || parts.length < 1 || parts.length > 2) return null;
  const read = parts.map(readPart);
  return read.every((p): p is AskPart => p !== null) ? read : null;
}

/** A question's outcome. Whatever this can't place is a lost answer, never "try again" with nothing said about the count. */
export function askResult(r: ApiResult): AskResult {
  switch (r.kind) {
    case 'ok': {
      const parts = readParts(r.body);
      return parts === null ? LOST : { kind: 'answered', parts };
    }
    case 'rate-limited': {
      if (r.limit === undefined) return LOST;
      const { rule, message, resetsAt } = r.limit;
      const day = rule === ASK_DAY_LIMIT.person || rule === ASK_DAY_LIMIT.workspace;
      return { kind: 'limited', message, ...(day && resetsAt !== undefined ? { resetsAt } : {}) };
    }
    case 'server-error': {
      if (r.ask === undefined) return LOST;
      if (r.ask.problem === 'ai-unavailable') return { kind: 'unavailable' };
      return { kind: 'used-up', ...(r.ask.resetsAt !== undefined ? { resetsAt: r.ask.resetsAt } : {}) };
    }
    case 'refused': {
      const said = r.violations?.find((v) => isText(v.message))?.message;
      if (said !== undefined) return { kind: 'invalid', message: said };
      return isText(r.message) ? { kind: 'refused', message: r.message } : LOST;
    }
    case 'forbidden':
      return { kind: 'forbidden' };
    case 'session-ended':
      return { kind: 'session-ended' };
    default:
      return LOST;
  }
}

/** What this person can ask about, in the server's order. Empty for a failure too: Ask is then not offered. */
export function askTopics(r: ApiResult): readonly string[] {
  const topics = r.kind === 'ok' ? (r.body as { topics?: unknown } | null | undefined)?.topics : undefined;
  return Array.isArray(topics) && topics.every(isText) ? topics : [];
}
