import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ApiCaller } from '@/lib/bff/apiCall';
import { pageQuery } from '@/lib/bff/reads';
import { exportResource, wireFields, type ExportList } from '@/lib/bff/surface';
import { requestExport } from '@/lib/exports/request';
import { stubFetch, testCaller } from '../wired/harness';
import { CSV_BYTES, csv } from './capture';

// One list as a file (csv-export-design.md §3; csv-export-red.md M-2, L-4; csv-export-sec.md S-3, L-2, L-3).

afterEach(() => vi.unstubAllGlobals());

const bodyOf = (body: string | null) => JSON.parse(body ?? 'null') as unknown;

describe('requestExport', () => {
  it('names the resource of the list and repeats its filters as text, and nothing else', async () => {
    const calls = stubFetch([csv('purchase_order-20261225.csv')]);
    const query = pageQuery(false, { q: 'PO-1', cursor: null }, 'ordered', { name: 'supplier_id', value: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2' });
    const r = await requestExport(testCaller(), 'ListPurchaseOrders', query);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('/bff/api/exports');
    expect(calls[0]!.method).toBe('POST');
    expect(bodyOf(calls[0]!.body)).toEqual({ resource: 'purchase_order', filters: { status: 'ordered', supplier_id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', q: 'PO-1' } });
    expect(r).toMatchObject({ kind: 'ok', fileName: 'purchase_order-20261225.csv' });
    expect(r.kind === 'ok' ? [...new Uint8Array(r.bytes)] : null).toEqual([...CSV_BYTES]);
  });

  it('the archived view is the text "true"; a view with no filter sends an empty object', async () => {
    const calls = stubFetch([csv(), csv()]);
    await requestExport(testCaller(), 'ListCustomers', pageQuery(true, { q: '', cursor: null }));
    await requestExport(testCaller(), 'ListCustomers', pageQuery(false, { q: '', cursor: null }));
    expect(calls.map((c) => bodyOf(c.body))).toEqual([{ resource: 'customer', filters: { archived: 'true' } }, { resource: 'customer', filters: {} }]);
  });

  it.each(['after', 'before', 'limit', 'sort'])('a query with `%s` is a programming error: it throws, and nothing is sent', async (name) => {
    const calls = stubFetch([csv()]);
    await expect(requestExport(testCaller(), 'ListItems', new URLSearchParams({ q: 'a', [name]: 'x' }))).rejects.toThrow(name);
    expect(calls).toEqual([]);
  });

  it.each([
    ['no header', undefined],
    ['a path', 'attachment; filename="../x.csv"'],
    ['another type', 'attachment; filename="x.html"'],
  ])('a file name that is not a plain CSV one (%s) falls back to the resource', async (_n, disposition) => {
    stubFetch([new Response('id\r\n', { status: 200, headers: { 'content-type': 'text/csv', 'x-file-bytes': '4', ...(disposition === undefined ? {} : { 'content-disposition': disposition }) } })]);
    expect(await requestExport(testCaller(), 'ListItems', new URLSearchParams())).toMatchObject({ kind: 'ok', fileName: 'inventory_item.csv' });
  });
});

describe('which lists can be asked for (S-3, L-2)', () => {
  it('a misspelt list, the stock list and the queue do not compile', () => {
    const lists: ExportList[] = [
      'ListItems',
      // @ts-expect-error — no such list.
      'ListItem',
      // @ts-expect-error — stock on hand has no file while G-47 is open.
      'ListStockLevels',
      // @ts-expect-error — the queue has no file: the server refuses it.
      'ListPickQueueEntries',
      // @ts-expect-error — the permission list has no page.
      'ListPermissions',
    ];
    expect(lists.map((l) => exportResource(l))).toEqual(['inventory_item', undefined, undefined, undefined, undefined]);
  });

  it('only an operation that answers with a file goes through `file`, by type and at run time', async () => {
    const calls = stubFetch([csv()]);
    const caller: ApiCaller = testCaller();
    // @ts-expect-error — a list answers JSON.
    await expect(caller.file('ListItems', {}, {})).rejects.toThrow(/doesn't answer with a file/);
    expect(calls).toEqual([]);
  });
});

describe('L-3: a location in a file is a code and an id, with no word on whether its stock can be sold', () => {
  it.each(['StockMovement.storage_location', 'GoodsReceipt.lines[].storage_location', 'Fulfilment.lines[].storage_location', 'SalesReturn.lines[].storage_location'])('%s', (schema) => {
    // The file's columns come from these served rows. A new member here enters the file, so it needs SEC's ruling first.
    expect(wireFields(schema)).toEqual(['code', 'id']);
  });

  it('and none of the four rows carries such a mark beside it', () => {
    const rows = ['StockMovement', 'GoodsReceipt', 'GoodsReceipt.lines[]', 'Fulfilment', 'Fulfilment.lines[]', 'SalesReturn', 'SalesReturn.lines[]'];
    const marks = (names: string[]) => names.filter((n) => /quarantine|archived|pickable|kind|on_hand|available|reserved/.test(n));
    for (const row of rows) expect(marks(wireFields(row)), row).toEqual([]);
    expect(marks(['is_quarantine', 'code'])).toEqual(['is_quarantine']);
  });
});
