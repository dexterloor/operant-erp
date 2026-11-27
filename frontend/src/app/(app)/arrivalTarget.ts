'use client';

// The back link's arrival target (b4-architecture.md Revision 14 R14-3): an in-memory carrier, keyed by the target page's
// href, with a 10 s lifetime counted from the leave — the `arrivalMessage.ts` precedent, in a separate slot. It holds a
// KIND from a closed set, never an href, a label, a search or a cursor; the page builds every href and label itself.
// Imported only by 'use client' files, so no server render ever writes the per-process slot. A full reload loses it,
// which is correct: a hard load then shows D-5's fallback on the server and on the client alike.

/** A target not taken within this long is dropped: a much later visit to the page says nothing. */
const LIFETIME_MS = 10_000;

/** R14-3's closed set of kinds. */
export type ArrivalTarget = { readonly kind: 'queue'; readonly warehouseId?: string } | { readonly kind: 'order' } | { readonly kind: 'fulfilments' } | { readonly kind: 'shipment'; readonly id: string };

/** The kind guard: anything outside the closed set is not a target (ignored at the leave and at the peek). */
export function isArrivalTarget(x: unknown): x is ArrivalTarget {
  if (!x || typeof x !== 'object') return false;
  const t = x as Record<string, unknown>;
  const keys = Object.keys(t);
  if (t.kind === 'queue') return keys.every((k) => k === 'kind' || k === 'warehouseId') && (t.warehouseId === undefined || typeof t.warehouseId === 'string');
  if (t.kind === 'order' || t.kind === 'fulfilments') return keys.length === 1;
  if (t.kind === 'shipment') return keys.length === 2 && typeof t.id === 'string';
  return false;
}

let left: { href: string; target: ArrivalTarget; at: number } | null = null;

/** Leaves `target` for the page at `href`. A later leave replaces it; a value outside the set is ignored. */
export function leaveArrivalTarget(href: string, target: unknown): void {
  if (!isArrivalTarget(target)) return;
  left = { href, target, at: Date.now() };
}

/** The target left for `href` within the last 10 s, or null. Never clears (idempotent: StrictMode and a discarded render are harmless). */
export function peekArrivalTarget(href: string): ArrivalTarget | null {
  const m = left;
  return m !== null && m.href === href && Date.now() - m.at <= LIFETIME_MS && isArrivalTarget(m.target) ? m.target : null;
}

/** The target left for `href` within the last 10 s, or null. Clears whatever it returns. */
export function takeArrivalTarget(href: string): ArrivalTarget | null {
  const t = peekArrivalTarget(href);
  left = null;
  return t;
}

/** R14-3 "Leaving": only an unmodified primary click leaves a target (a ctrl-, cmd-, shift- or alt-click opens elsewhere). */
export function isPlainPrimaryClick(e: { button: number; ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean }): boolean {
  return e.button === 0 && !e.ctrlKey && !e.metaKey && !e.shiftKey && !e.altKey;
}
