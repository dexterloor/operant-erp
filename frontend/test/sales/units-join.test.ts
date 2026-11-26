import { describe, expect, it } from 'vitest';
import type { Read, ReadAnswer } from '@/lib/bff/reads';
import { loadItemUnits, UNIT_READS_IN_FLIGHT } from '@/lib/sales/load';

// Sales S-1a T13 (R14-1 "The unit join"; SEC C-2a, C-2b): GetItem once per DISTINCT item, never once per line; at most
// UNIT_READS_IN_FLIGHT in flight; only the unit kept; the first failure is the answer and stops further reads.

const id = (n: number) => `6b2c3d4e-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = (i: string, unit = 'EA') => ({ id: i, sku: 'S', name: 'N', unit_of_measure_code: unit, supplier: { id: 's', name: 'Acme' }, holds_stock: true, reorder_point: '1.000000' });

function recording(answer: (op: string, itemId: string) => ReadAnswer | Promise<ReadAnswer>) {
  const asked: { op: string; id: string }[] = [];
  const read: Read = async (op, req = {}) => {
    asked.push({ op, id: req.params?.id ?? '' });
    return answer(op, req.params?.id ?? '');
  };
  return { read, asked };
}

describe('T13 — the unit join', () => {
  it('T13 two lines naming one item → one GetItem; the answer keeps the unit and nothing else', async () => {
    const r = recording((_op, i) => ({ kind: 'ok', body: item(i, 'BOX') }));
    const out = await loadItemUnits(r.read, [id(1), id(1)]);
    expect(r.asked).toEqual([{ op: 'GetItem', id: id(1) }]);
    expect(out).toEqual({ kind: 'ok', units: { [id(1)]: 'BOX' } });
  });

  it(`T13 twenty distinct items → twenty reads, never more than ${UNIT_READS_IN_FLIGHT} in flight at once`, async () => {
    let inFlight = 0;
    let most = 0;
    const r = recording(async (_op, i) => {
      inFlight += 1;
      most = Math.max(most, inFlight);
      await new Promise((t) => setTimeout(t, 5));
      inFlight -= 1;
      return { kind: 'ok', body: item(i) };
    });
    const ids = Array.from({ length: 20 }, (_, n) => id(n + 1));
    const out = await loadItemUnits(r.read, ids);
    expect(out.kind).toBe('ok');
    expect(r.asked).toHaveLength(20);
    expect(new Set(r.asked.map((a) => a.id))).toEqual(new Set(ids));
    expect(UNIT_READS_IN_FLIGHT).toBe(8);
    expect(most).toBeLessThanOrEqual(8);
    expect(most).toBeGreaterThan(1);
  });

  it('T13 a failed read is the answer: no other operation, and no further GetItem once it is known', async () => {
    const pending: (() => void)[] = [];
    const r = recording((_op, i) =>
      i === id(1)
        ? { kind: 'forbidden' }
        : new Promise((res) => {
            pending.push(() => res({ kind: 'ok', body: item(i) }));
          }),
    );
    const ids = Array.from({ length: 20 }, (_, n) => id(n + 1));
    const done = loadItemUnits(r.read, ids);
    await new Promise((t) => setTimeout(t, 0));
    pending.forEach((p) => p());
    const out = await done;
    expect(out).toEqual({ kind: 'forbidden' });
    expect(new Set(r.asked.map((a) => a.op))).toEqual(new Set(['GetItem']));
    expect(r.asked.length).toBeLessThanOrEqual(UNIT_READS_IN_FLIGHT);
  });

  it('T13 an answer naming another item, or without a unit, is a server error', async () => {
    expect(await loadItemUnits(recording(() => ({ kind: 'ok', body: item(id(9)) })).read, [id(1)])).toEqual({ kind: 'server-error' });
    expect(await loadItemUnits(recording((_o, i) => ({ kind: 'ok', body: { id: i } })).read, [id(1)])).toEqual({ kind: 'server-error' });
  });
});
