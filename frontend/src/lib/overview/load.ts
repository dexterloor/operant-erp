import type { ReorderSuggestion, ReorderSuggestionCollection, ReorderSuggestionItem, ReorderSummary } from '../api/overview';
import type { Read, ReadFailure } from '../bff/reads';
import { wireEnum } from '../bff/surface';

// Overview's reads (overview-design.md Revision 1 §3.1; overview-o2-build-brief.md §5), pure: the server's first render and the
// view's Retry both run them. The headline has one source (R20-2): the rows when they are read, the summary otherwise.

export type SummaryLoad = { readonly kind: 'ok'; readonly count: number } | { readonly kind: ReadFailure };

/** The number of items that need reordering. Anything but a whole number from 0 up is a failed read, never a count. */
export async function loadReorderSummary(read: Read, signal?: AbortSignal): Promise<SummaryLoad> {
  const a = await read('GetReorderSummary', { signal });
  if (a.kind !== 'ok') return a;
  const n = (a.body as Partial<ReorderSummary> | null)?.items_below_reorder_point;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? { kind: 'ok', count: n } : { kind: 'server-error' };
}

export type SuggestionsLoad =
  | { readonly kind: 'ok'; readonly rows: readonly ReorderSuggestion[]; readonly tenantHasRows: boolean }
  /** The API answered 200, but with part of the list or a malformed one. */
  | { readonly kind: 'unusable' }
  | { readonly kind: ReadFailure };

const isText = (v: unknown): v is string => typeof v === 'string';

/** Lead time, cost and currency: all three present, or all three null, and all null without a supplier. */
function hasUsableTerms(r: Partial<ReorderSuggestion>): boolean {
  const { lead_time_days: lead, unit_cost: cost, currency_code: currency } = r;
  if (lead === null && cost === null && currency === null) return true;
  return r.preferred_supplier !== null && typeof lead === 'number' && Number.isInteger(lead) && lead >= 0 && isText(cost) && isText(currency);
}

/** A row the page can show whole. A quantity without a known unit, or a cost without its currency, is not one. */
function isSuggestion(value: unknown, units: readonly string[]): value is ReorderSuggestion {
  const r = value as Partial<ReorderSuggestion> | null | undefined;
  const item = r?.inventory_item as Partial<ReorderSuggestionItem> | null | undefined;
  const supplier = r?.preferred_supplier;
  return (
    r !== null &&
    r !== undefined &&
    [r.id, item?.id, item?.sku, item?.name].every(isText) &&
    [r.qty_on_hand_total, r.qty_on_order, r.reorder_point, r.reorder_quantity, r.suggested_quantity].every(isText) &&
    isText(r.unit_of_measure_code) &&
    units.includes(r.unit_of_measure_code) &&
    (supplier === null || (isText(supplier?.id) && isText(supplier?.name))) &&
    hasUsableTerms(r)
  );
}

/**
 * Every reorder suggestion. The list is served whole, and its length is the number people read, so an answer that says there
 * is more is refused, never counted (R20-3). One bad row makes the whole list unusable for the same reason.
 */
export async function loadReorderSuggestions(read: Read, signal?: AbortSignal): Promise<SuggestionsLoad> {
  const a = await read('ListReorderSuggestions', { signal });
  if (a.kind !== 'ok') return a;
  const body = a.body as Partial<ReorderSuggestionCollection> | null | undefined;
  const units = wireEnum('ReorderSuggestion', 'unit_of_measure_code');
  const rows: unknown = body?.items;
  const tenantHasRows = body?.tenant_has_rows;
  if (!Array.isArray(rows) || typeof tenantHasRows !== 'boolean' || body?.next_cursor !== null) return { kind: 'unusable' };
  return rows.every((r): r is ReorderSuggestion => isSuggestion(r, units)) ? { kind: 'ok', rows, tenantHasRows } : { kind: 'unusable' };
}

export type OverviewLoad =
  | { readonly kind: 'list'; readonly rows: readonly ReorderSuggestion[]; readonly tenantHasRows: boolean }
  /** The number from the summary. `list` says why the rows aren't here: not asked for or refused (`none`), or a failed read. */
  | { readonly kind: 'count'; readonly count: number; readonly list: 'none' | 'failed' | 'unreachable' }
  | { readonly kind: ReadFailure };

/** A list read that failed after this long has used up the page's patience: no second read. The API's own limit is 15 s. */
export const SLOW_LIST_MS = 5_000;

/**
 * The page's answer: the list for a viewer who may have it, else (or when it fails soon enough) the number alone. A refused
 * list always falls back to the number, however long the refusal took.
 */
export async function loadOverview(
  read: Read,
  want: { readonly list: boolean; readonly giveUpAfterMs: number },
  signal?: AbortSignal,
  now: () => number = () => performance.now(),
): Promise<OverviewLoad> {
  let list: 'none' | 'failed' | 'unreachable' = 'none';
  if (want.list) {
    const started = now();
    const l = await loadReorderSuggestions(read, signal);
    if (l.kind === 'ok') return { kind: 'list', rows: l.rows, tenantHasRows: l.tenantHasRows };
    if (l.kind === 'session-ended') return { kind: l.kind };
    if (l.kind !== 'forbidden') {
      if (now() - started >= want.giveUpAfterMs) return { kind: l.kind === 'unusable' ? 'server-error' : l.kind };
      list = l.kind === 'unreachable' ? 'unreachable' : 'failed';
    }
  }
  const s = await loadReorderSummary(read, signal);
  return s.kind === 'ok' ? { kind: 'count', count: s.count, list } : s;
}
