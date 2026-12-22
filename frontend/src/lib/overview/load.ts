import type { ReorderSummary } from '../api/overview';
import type { Read, ReadFailure } from '../bff/reads';

// Overview's one read (overview-design.md Revision 1 §3.1), pure: the server's first render and the view's Retry both run it.

export type SummaryLoad = { readonly kind: 'ok'; readonly count: number } | { readonly kind: ReadFailure };

/** The number of items that need reordering. Anything but a whole number from 0 up is a failed read, never a count. */
export async function loadReorderSummary(read: Read, signal?: AbortSignal): Promise<SummaryLoad> {
  const a = await read('GetReorderSummary', { signal });
  if (a.kind !== 'ok') return a;
  const n = (a.body as Partial<ReorderSummary> | null)?.items_below_reorder_point;
  return typeof n === 'number' && Number.isInteger(n) && n >= 0 ? { kind: 'ok', count: n } : { kind: 'server-error' };
}
