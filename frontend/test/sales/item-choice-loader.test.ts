// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { Read } from '@/lib/bff/reads';
import { loadSalesItemChoices } from '@/lib/sales/orders';

// Sales S-4b1, Add line's item choice loader (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2; tests T-16, T-17; L-10 (a)).
// Over a recording `Read`: the query is built only by `pageQuery(false, page)` (the live view; never `archived`, `limit` or
// `sort`), `q` goes as typed (SKUs are matched as typed, never folded), and each row must carry the four members the dialog
// shows and the line sends, the answer both cursors and `tenant_has_rows`.

const recording = (body: unknown) => {
  const calls: { op: string; query: string | undefined }[] = [];
  const read: Read = async (op, req = {}) => {
    calls.push({ op, query: req.query?.toString() });
    return { kind: 'ok', body } as Awaited<ReturnType<Read>>;
  };
  return { read, calls };
};
const ROW = { id: 'i1', sku: 'ab-1', name: 'Crates', unit_of_measure_code: 'BOX', supplier: null, holds_stock: true, reorder_point: null, reorder_quantity: null, archived_at: null };
const answer = (over: Record<string, unknown> = {}) => ({ items: [ROW], next_cursor: null, previous_cursor: null, tenant_has_rows: true, ...over });

describe('S-4b1 item choice loader', () => {
  it('T-16 — the live view only: no archived, no limit, no sort; q "ab-1" sent as "ab-1"; one cursor (mut: add archived=false → red; fold q → red)', async () => {
    const { read, calls } = recording(answer());
    await loadSalesItemChoices(read, { q: '', cursor: null });
    await loadSalesItemChoices(read, { q: 'ab-1', cursor: null });
    await loadSalesItemChoices(read, { q: 'AB-1', cursor: { after: 'c9' } });
    expect(calls).toEqual([
      { op: 'ListItems', query: '' },
      { op: 'ListItems', query: 'q=ab-1' },
      { op: 'ListItems', query: 'q=AB-1&after=c9' },
    ]);
  });

  it('keeps the four members only, and the cursors and tenant_has_rows as served', async () => {
    const { read } = recording(answer({ next_cursor: 'n1', tenant_has_rows: true }));
    expect(await loadSalesItemChoices(read, { q: '', cursor: null })).toEqual({
      kind: 'ok',
      items: [{ id: 'i1', sku: 'ab-1', name: 'Crates', unit_of_measure_code: 'BOX' }],
      nextCursor: 'n1',
      previousCursor: null,
      tenantHasRows: true,
    });
  });

  it('T-17 — a row missing unit_of_measure_code, or an answer without tenant_has_rows → server-error (mut: drop the tenant_has_rows check → red)', async () => {
    const noUnit: Record<string, unknown> = { ...ROW };
    delete noUnit.unit_of_measure_code;
    expect(await loadSalesItemChoices(recording(answer({ items: [noUnit] })).read, { q: '', cursor: null })).toEqual({ kind: 'server-error' });
    const noFlag: Record<string, unknown> = answer();
    delete noFlag.tenant_has_rows;
    expect(await loadSalesItemChoices(recording(noFlag).read, { q: '', cursor: null })).toEqual({ kind: 'server-error' });
    expect(await loadSalesItemChoices(recording(answer({ next_cursor: 5 })).read, { q: '', cursor: null })).toEqual({ kind: 'server-error' });
  });

  it('a failed read passes through as its kind', async () => {
    const failing: Read = async () => ({ kind: 'forbidden' }) as Awaited<ReturnType<Read>>;
    expect(await loadSalesItemChoices(failing, { q: '', cursor: null })).toEqual({ kind: 'forbidden' });
  });
});
