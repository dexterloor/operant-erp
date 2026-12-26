import { afterEach, describe, expect, it, vi } from 'vitest';
import { bulkFor, bulkMaxIds, bulkResourceOf, gateCode, viewerMay } from '@/lib/bff/surface';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import { bulkRun } from '@/lib/bulk/wired';
import { json, problem, refused, stubFetch, testCaller, type Reply } from '../wired/harness';

// One bulk run over the BFF: what it sends for each list, and what each answer becomes.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const IDS = ['a1b2c3d4-0000-4000-8000-000000000001', 'a1b2c3d4-0000-4000-8000-000000000002'];
const send = async (reply: Reply, ids = IDS) => {
  const calls = stubFetch([reply]);
  return { result: await bulkRun(testCaller(), 'delete', 'ListItems')(ids, 'key-1'), calls };
};

const LISTS = [
  ['ListItems', 'inventory_item', 'DeleteItem', 'RestoreItem'],
  ['ListSuppliers', 'supplier', 'DeleteSupplier', 'RestoreSupplier'],
  ['ListCustomers', 'customer', 'DeleteCustomer', 'RestoreCustomer'],
  ['ListWarehouses', 'warehouse', 'DeleteWarehouse', 'RestoreWarehouse'],
] as const;

describe('bulk run — the request', () => {
  for (const [list, resource] of LISTS) {
    it(`${list}: ${resource}, the ids in order and the key unchanged, to the archivals or the restorations`, async () => {
      const calls = stubFetch([json(200, { requested: 2, applied: 2 }), json(200, { requested: 2, applied: 1 })]);
      const caller = testCaller();
      expect(await bulkRun(caller, 'delete', list)(IDS, 'key-1')).toEqual({ kind: 'done', requested: 2, applied: 2 });
      expect(await bulkRun(caller, 'restore', list)(IDS, 'key-2')).toEqual({ kind: 'done', requested: 2, applied: 1 });
      expect(calls.map((c) => [c.method, c.url, c.headers.get('idempotency-key')])).toEqual([
        ['POST', '/bff/api/bulk/archivals', 'key-1'],
        ['POST', '/bff/api/bulk/restorations', 'key-2'],
      ]);
      for (const c of calls) expect(JSON.parse(c.body!)).toEqual({ resource, ids: IDS });
    });
  }

  it('a list whose rows have no bulk run throws', () => {
    expect(() => bulkResourceOf('ListInvoices')).toThrow('ListInvoices');
  });

  // The pages offer bulk on the list's own Delete: the bulk operations' served gate names no code of its own.
  it('for each list, Delete, Restore and the served bulk gate name one code, and that code alone offers it', () => {
    for (const [list, resource, del, restore] of LISTS) {
      const code = bulkFor(resource).permission;
      expect(bulkResourceOf(list), list).toBe(resource);
      expect([gateCode(del), gateCode(restore)], list).toEqual([code, code]);
      expect(viewerMay(del, [code]), list).toBe(true);
    }
    expect(viewerMay('CreateBulkArchival', LISTS.map(([, r]) => bulkFor(r).permission))).toBe(false);
    expect(bulkMaxIds()).toBeGreaterThan(0);
  });
});

describe('bulk run — the answers', () => {
  it('a 200 whose counts can’t be an answer to this request is a server error', async () => {
    for (const body of [null, {}, { requested: 2 }, { requested: '2', applied: '2' }, { requested: 3, applied: 2 }, { requested: 2, applied: 3 }, { requested: 2, applied: -1 }, { requested: 2, applied: 1.5 }]) {
      expect((await send(json(200, body))).result, JSON.stringify(body)).toEqual({ kind: 'server-error' });
    }
    expect((await send(json(200, { requested: 2, applied: 0 }))).result).toEqual({ kind: 'done', requested: 2, applied: 0 });
  });

  it('a refusal keeps the server’s sentence; a key past its day, a 404 and a 403 keep their kinds; a 429 and a 5xx are a server error', async () => {
    expect((await send(refused('bulk.contention', 'Try again.'))).result).toEqual({ kind: 'refused', rule: 'bulk.contention', message: 'Try again.' });
    expect((await send(problem(409, 'idempotency-key-conflict'))).result).toMatchObject({ kind: 'refused', message: '' });
    expect((await send(problem(422, 'validation-failed', { errors: [{ pointer: '#Idempotency-Key', code: 'key_expired', message: 'x' }] }))).result).toEqual({ kind: 'key-expired' });
    expect((await send(problem(404, 'not-found'))).result).toEqual({ kind: 'not-found' });
    expect((await send(problem(403, 'permission-denied'))).result).toEqual({ kind: 'forbidden' });
    expect((await send(problem(429, 'rate-limited'))).result).toEqual({ kind: 'server-error' });
    expect((await send(json(504, {}))).result).toEqual({ kind: 'server-error' });
  });

  it('an answer in time leaves no timer running', async () => {
    vi.useFakeTimers();
    expect((await send(json(200, { requested: 2, applied: 2 }))).result.kind).toBe('done');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('no answer within the deadline is unreachable, so the key is kept', async () => {
    vi.useFakeTimers();
    stubFetch(['hang']);
    const p = bulkRun(testCaller(), 'restore', 'ListCustomers')(IDS, 'key-1');
    await vi.advanceTimersByTimeAsync(ACTION_DEADLINES_MS.bulkRun);
    expect(await p).toEqual({ kind: 'unreachable' });
  });
});
