// @vitest-environment node
import { describe, expect, it } from 'vitest';
import type { StockMovement } from '@/lib/api/stock';
import type { Read, ReadRequest } from '@/lib/bff/reads';
import { loadMovement, loadMovements } from '@/lib/stock/load';

// Stock Unit columns, commit 1 (stock-unit-columns-design.md Revision 1 item 1, T-2; D-4 strict): a movement is served
// with its item's unit (BK-41), and the real `loadMovements` / `loadMovement` refuse one served without it, as they refuse
// any other missing member. The unit is not checked against the five codes: a code outside them is rendered as sent.

const MOVEMENT: StockMovement = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  quantity: '12.000000',
  occurred_at: '2026-03-04T11:00:00Z',
  reason: 'receipt',
  source_type: 'goods_receipt',
  source_id: 'e1b2c3d4-0000-4000-8000-000000000003',
  inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'WID-001', name: 'Widget' },
  storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' },
  unit_of_measure_code: 'BOX',
};
const { unit_of_measure_code: _u, ...BARE } = MOVEMENT;
void _u;

/** A stub `Read` answering every operation with `body`, recording what was asked. */
const answering = (body: unknown) => {
  const calls: [string, ReadRequest][] = [];
  const read: Read = async (op, request = {}) => {
    calls.push([op, request]);
    return { kind: 'ok', body };
  };
  return { read, calls };
};
const listBody = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
const FIRST = { q: '', cursor: null } as const;

describe('loadMovements — a movement without its unit is a server error (T-2)', () => {
  it('a list reply whose movement carries its unit is accepted, the unit kept as served', async () => {
    const { read, calls } = answering(listBody([MOVEMENT]));
    const r = await loadMovements(read, FIRST);
    expect(calls.map(([op]) => op)).toEqual(['ListStockMovements']);
    expect(r).toMatchObject({ kind: 'ok', items: [{ unit_of_measure_code: 'BOX' }] });
  });

  it.each([
    ['without the field', BARE],
    ['with a null unit', { ...BARE, unit_of_measure_code: null }],
    ['with a number for a unit', { ...BARE, unit_of_measure_code: 3 }],
  ])('a list reply holding one movement %s is refused whole', async (_name, bad) => {
    expect(await loadMovements(answering(listBody([MOVEMENT, bad])).read, FIRST)).toEqual({ kind: 'server-error' });
  });

  it('a code outside the five is accepted (no code check; it renders as sent)', async () => {
    expect(await loadMovements(answering(listBody([{ ...MOVEMENT, unit_of_measure_code: 'PAIR' }])).read, FIRST)).toMatchObject({ kind: 'ok' });
  });
});

describe('loadMovement — GetStockMovement without the unit is a server error (T-2)', () => {
  it('accepts the movement with its unit; refuses it without', async () => {
    const ok = answering(MOVEMENT);
    expect(await loadMovement(ok.read, MOVEMENT.id)).toEqual({ kind: 'ok', movement: MOVEMENT });
    expect(ok.calls.map(([op, req]) => [op, req.params])).toEqual([['GetStockMovement', { id: MOVEMENT.id }]]);
    expect(await loadMovement(answering(BARE).read, MOVEMENT.id)).toEqual({ kind: 'server-error' });
  });
});
