import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';
import { renderWired, shownText } from '../wired/harness';

// Credit family F-3c, the server halves of `/credit-notes`, `/credit-notes/[id]`, and the Credit notes sections' reads on the
// return page and the invoice page (f3-fe-lead-design.md D-11, D-12, D-13, R-7; §9 tests 6, 32, 33, 35′, 36). `serverRead()` is
// mocked to return a RECORDING `Read`; the pages' `lib/sales` loaders are NOT mocked. The returned elements are inspected by
// type and props (what reaches the client: booleans, never role names). Every fixture is a shape the server can serve (R-9).
// Each test names its plant.

const CN = 'c9b2c3d4-0000-4000-8000-000000000001';
const RETURN = 'b7b2c3d4-0000-4000-8000-000000000001';
const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const ITEM_A = 'c1b2c3d4-0000-4000-8000-000000000001';
const ITEM_B = 'c1b2c3d4-0000-4000-8000-000000000002';

type Answer = { kind: 'ok'; body: unknown } | { kind: 'session-ended' | 'forbidden' | 'not-found' | 'server-error' | 'unreachable' };
const v = vi.hoisted(() => ({
  codes: [] as string[],
  recorded: [] as { op: string; params?: Readonly<Record<string, string>>; query?: string }[],
  answer: null as null | ((op: string, params?: Readonly<Record<string, string>>) => Answer),
}));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'viewer', displayName: '', email: '', permissionCodes: v.codes } }),
}));
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirect ${to}`);
  }
}
class NotFoundThrown extends Error {}
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
  notFound: () => {
    throw new NotFoundThrown('not found');
  },
  useRouter: () => ({ replace: () => {}, refresh: () => {} }),
  usePathname: () => '/credit-notes',
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op, req.params);
  },
}));

const { default: RegisterRoute } = await import('@/app/(app)/credit-notes/page');
const { default: CreditNoteRoute, generateMetadata } = await import('@/app/(app)/credit-notes/[id]/page');
const { default: ReturnRoute } = await import('@/app/(app)/sales-returns/[id]/page');
const { default: InvoiceRoute } = await import('@/app/(app)/invoices/[id]/page');
const { CreditNotesList } = await import('@/app/(app)/credit-notes/CreditNotesList');
const { FilteredView } = await import('@/app/(app)/FilteredView');
const { CreditNotePage } = await import('@/app/(app)/credit-notes/[id]/CreditNotePage');
const { CreditNotesDenied } = await import('@/app/(app)/credit-notes/CreditNoteStates');
const { ReturnPage } = await import('@/app/(app)/sales-returns/[id]/ReturnPage');
const { InvoicePage } = await import('@/app/(app)/invoices/[id]/InvoicePage');

const cnLine = (id: string, item: string, n: number) => ({
  id,
  fulfilment_line: { id: `f-${id}`, sales_order_line: { id: `s-${id}`, line_number: n }, inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' }, quantity: '5.000000' },
  inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' },
  quantity: '2.000000',
  amount: '20.0000',
  unit_of_measure_code: item === ITEM_B ? 'KG' : 'EA',
});
const creditNote = (over: Record<string, unknown> = {}) => ({
  id: CN,
  credit_note_number: 'CN-000001',
  reason: 'goods_returned',
  invoice: { id: INVOICE, invoice_number: 'INV-000001' },
  sales_return: { id: RETURN, sales_return_number: 'RET-000001' },
  currency_code: 'GBP',
  total_amount: '987.6500',
  issued_at: '2026-03-06T09:00:00Z',
  issued_by: { id: 'u1', display_name: 'Fiona' },
  lines: [cnLine('d1b2c3d4-0000-4000-8000-000000000001', ITEM_A, 1), cnLine('d1b2c3d4-0000-4000-8000-000000000002', ITEM_A, 2), cnLine('d1b2c3d4-0000-4000-8000-000000000003', ITEM_B, 3)],
  ...over,
});
const retLine = (id: string, item: string, n: number) => ({
  id,
  fulfilment_line: { id: `f-${id}`, sales_order_line: { id: `s-${id}`, line_number: n }, inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' }, storage_location: { id: 'b1', code: 'A-01' } },
  inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' },
  quantity: '2.000000',
  storage_location: { id: 'b1', code: 'A-01' },
  quantity_credited: '2.000000',
  unit_of_measure_code: 'EA',
});
const salesReturn = () => ({
  id: RETURN,
  sales_return_number: 'RET-000001',
  reason: 'defective',
  returned_at: '2026-03-05T11:00:00Z',
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  invoice: { id: INVOICE, invoice_number: 'INV-000001' },
  credit_target: null,
  deducts: false,
  recorded_by: { id: 'u1', display_name: 'Wanda' },
  created_at: '2026-03-05T11:00:00Z',
  lines: [retLine('a1b2c3d4-0000-4000-8000-000000000001', ITEM_A, 1)],
});
const invoice = () => ({
  id: INVOICE,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '987.6500',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  customer: { id: 'f1b2c3d4-0000-4000-8000-000000000001', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '987.6500',
  amount_due: '0.0000',
  credited_in_full: true,
});
const item = (id: string) => ({ id, sku: 'SKU', name: 'Thing', unit_of_measure_code: id === ITEM_B ? 'KG' : 'EA', supplier: { id: 's', name: 'Acme' }, holds_stock: true, reorder_point: '3.000000', reorder_quantity: '10.000000', archived_at: null });
const page = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
const defaultAnswer = (op: string, params?: Readonly<Record<string, string>>): Answer => {
  if (op === 'ListCreditNotes') return { kind: 'ok', body: page([creditNote()]) };
  if (op === 'GetCreditNote') return { kind: 'ok', body: creditNote() };
  if (op === 'GetItem') return { kind: 'ok', body: item(params!.id!) };
  if (op === 'GetSalesReturn') return { kind: 'ok', body: salesReturn() };
  if (op === 'GetInvoice') return { kind: 'ok', body: invoice() };
  if (op === 'ListInvoiceLines') return { kind: 'ok', body: { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
  return { kind: 'server-error' };
};

const roleCodes = (name: string) => [...ROLES.find((r) => r.name === name && r.is_system)!.permission_codes];

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
  v.codes = roleCodes('viewer');
});
afterEach(() => {
  v.answer = defaultAnswer;
});

const ops = () => v.recorded.map((r) => r.op);
const caught = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: unknown) => e,
  );
const element = (el: unknown): ReactElement => {
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
};
const register = async (codes: string[]) => {
  v.codes = codes;
  const el = element(await RegisterRoute({ searchParams: Promise.resolve({}) }));
  // What the page shows inside `FilteredView`; ST-4b is not wrapped.
  return el.type === FilteredView ? (el.props as { children: ReactElement }).children : el;
};
const creditNotePage = async (codes: string[], id = CN) => {
  v.codes = codes;
  return element(await CreditNoteRoute({ params: Promise.resolve({ id }) }));
};
const returnPage = async (codes: string[]) => {
  v.codes = codes;
  return element(await ReturnRoute({ params: Promise.resolve({ id: RETURN }) }));
};
const invoicePage = async (codes: string[]) => {
  v.codes = codes;
  return element(await InvoiceRoute({ params: Promise.resolve({ id: INVOICE }) }));
};
const props = (el: ReactElement) => el.props as Record<string, unknown>;

describe('/credit-notes — the register’s server half (test 32)', () => {
  it('32 page 1: exactly one ListCreditNotes with no filter, no sort, no limit, no cursor, no q (plant: send sort → red)', async () => {
    const el = await register(roleCodes('finance'));
    expect(el.type).toBe(CreditNotesList);
    expect(ops()).toEqual(['ListCreditNotes']);
    expect(v.recorded[0]!.query).toBe('');
  });
  it('the gate is ListCreditNotes (invoice.view): the warehouse operator gets ST-4b and no read (plant: read first → red)', async () => {
    const el = await register(roleCodes('warehouse_operator'));
    expect(el.type).toBe(CreditNotesDenied);
    expect(ops()).toEqual([]);
  });
  it('401 → the session-ended notice with the register’s address; 403 → ST-4b; any other failure renders the list (its region error)', async () => {
    v.answer = () => ({ kind: 'session-ended' });
    const e = await caught(register(roleCodes('finance')));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent('/credit-notes'));
    v.answer = () => ({ kind: 'forbidden' });
    expect((await register(roleCodes('finance'))).type).toBe(CreditNotesDenied);
    v.answer = () => ({ kind: 'server-error' });
    const el = await register(roleCodes('finance'));
    expect(el.type).toBe(CreditNotesList);
    expect(props(el).initial).toEqual({ kind: 'server-error' });
  });
});

describe('/credit-notes/[id] — the credit-note page’s server half (test 33)', () => {
  it('the gate comes before isRecordId and before any read: warehouse_operator gets ST-4b naming GetCreditNote, no read', async () => {
    const el = await creditNotePage(roleCodes('warehouse_operator'), 'not-an-id');
    expect(el.type).toBe(CreditNotesDenied);
    expect(props(el).operation).toBe('GetCreditNote');
    expect(ops()).toEqual([]);
  });
  it('a non-record id is ST-5 with no read; a 404 is ST-5; 403 is ST-4b; 401 redirects; another failure throws', async () => {
    expect(await caught(creditNotePage(roleCodes('finance'), 'x'))).toBeInstanceOf(NotFoundThrown);
    expect(ops()).toEqual([]);
    v.answer = (op) => (op === 'GetCreditNote' ? { kind: 'not-found' } : defaultAnswer(op));
    expect(await caught(creditNotePage(roleCodes('finance')))).toBeInstanceOf(NotFoundThrown);
    v.answer = (op) => (op === 'GetCreditNote' ? { kind: 'forbidden' } : defaultAnswer(op));
    expect((await creditNotePage(roleCodes('finance'))).type).toBe(CreditNotesDenied);
    v.answer = (op) => (op === 'GetCreditNote' ? { kind: 'session-ended' } : defaultAnswer(op));
    const e = await caught(creditNotePage(roleCodes('finance')));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent(`/credit-notes/${CN}`));
    v.answer = (op) => (op === 'GetCreditNote' ? { kind: 'server-error' } : defaultAnswer(op));
    expect(await caught(creditNotePage(roleCodes('finance')))).toBeInstanceOf(Error);
  });
  // BK-68. Plants (either page.tsx): pass true, or another operation → red.
  it('the customer is a link only for a customer.view holder, on the register and on the page', async () => {
    const without = roleCodes('viewer').filter((c) => c !== 'customer.view');
    expect(props(await register(without)).canOpenCustomer).toBe(false);
    expect(props(await register([...without, 'customer.view'])).canOpenCustomer).toBe(true);
    expect(props(await creditNotePage(without)).canOpenCustomer).toBe(false);
    expect(props(await creditNotePage([...without, 'customer.view'])).canOpenCustomer).toBe(true);
  });

  // R27-1. Plants (page.tsx): read the item again, for a GetItem holder or for anyone → red; pass a unit map → red.
  it.each([
    ['viewer', true],
    ['finance', false],
  ])('%s: GetCreditNote alone, no item read: the unit is on the line; GetItem decides only the item link (%s)', async (seat, canOpenItem) => {
    const el = await creditNotePage(roleCodes(seat));
    expect(el.type).toBe(CreditNotePage);
    expect(ops()).toEqual(['GetCreditNote']);
    expect(Object.keys(props(el)).sort()).toEqual(['canOpenCustomer', 'canOpenInvoice', 'canOpenItem', 'canOpenReturn', 'creditNote', 'history']);
    expect(props(el).canOpenItem).toBe(canOpenItem);
  });
  // The server cannot send such a line. Plant (lib/sales/creditNotes.ts): drop the unit check → red.
  it('one line without its unit: the page throws to the error page, not a redirect and not "not found"', async () => {
    const bare: Record<string, unknown> = { ...cnLine('d1b2c3d4-0000-4000-8000-000000000001', ITEM_A, 1) };
    delete bare.unit_of_measure_code;
    v.answer = (op, params) => (op === 'GetCreditNote' ? { kind: 'ok', body: creditNote({ lines: [bare, cnLine('d1b2c3d4-0000-4000-8000-000000000003', ITEM_B, 3)] }) } : defaultAnswer(op, params));
    const err = await caught(creditNotePage(roleCodes('viewer')));
    expect(err).toBeInstanceOf(Error);
    expect(err).not.toBeInstanceOf(Redirected);
    expect(err).not.toBeInstanceOf(NotFoundThrown);
    expect((err as Error).message).toBe('The credit note could not be read.');
  });
  it('the title is the credit note number; without the gate it is the register’s heading and nothing is read', async () => {
    v.codes = roleCodes('finance');
    expect(await generateMetadata({ params: Promise.resolve({ id: CN }) })).toEqual({ title: 'CN-000001' });
    v.recorded = [];
    v.codes = roleCodes('warehouse_operator');
    expect(await generateMetadata({ params: Promise.resolve({ id: CN }) })).toEqual({ title: 'Credit notes' });
    expect(ops()).toEqual([]);
  });
});

/** Whether the page draws the first line's credited quantity with its unit, and any item as a link: read from the rendered page. */
function linesShown(page: ReactElement): { quantities: boolean; itemLink: boolean } {
  const { container, unmount } = renderWired(page);
  const table = container.querySelector('table')!;
  const at = [...table.querySelectorAll('th')].findIndex((h) => h.textContent === 'Credited');
  const cell = at < 0 ? undefined : table.querySelector('tbody tr')?.querySelectorAll('td')[at];
  const shown = { quantities: cell !== undefined && shownText(cell) === '2 EA', itemLink: container.querySelector('a[href^="/items/"]') !== null };
  unmount();
  return shown;
}

describe('/credit-notes/[id] — its History (history-slice3-design.md section 8)', () => {
  const made = (over: Record<string, unknown>, history: Answer = { kind: 'ok', body: page([]) }) => {
    v.answer = (op, params) => (op === 'GetCreditNote' ? { kind: 'ok', body: creditNote(over) } : op === 'ListAuditRecords' ? history : defaultAnswer(op, params));
  };
  const route = () => CreditNoteRoute({ params: Promise.resolve({ id: CN }) });
  const withoutReturn = { reason: 'short_shipped', sales_return: null };

  // Plants: drop the test for a return → red, the second; ask whatever the viewer holds → red, the third.
  it('made without a return: read last, for this credit note', async () => {
    made(withoutReturn);
    const el = await route();
    expect(ops()).toEqual(['GetCreditNote', 'ListAuditRecords']);
    const asked = new URLSearchParams(v.recorded[1]!.query);
    expect([asked.get('subject_type'), asked.get('subject_id')]).toEqual(['credit_note', CN]);
    expect(props(el).history).toMatchObject({ subject: { type: 'credit_note', id: CN }, load: { kind: 'ok', items: [] } });
  });

  it('made for a return: none is asked for', async () => {
    made({});
    expect(props(await route()).history).toBeNull();
    expect(ops()).toEqual(['GetCreditNote']);
  });

  it('a viewer who may not read a record’s History: none is asked for', async () => {
    v.codes = v.codes.filter((code) => code !== 'audit_log.view_record');
    made(withoutReturn);
    expect(props(await route()).history).toBeNull();
    expect(ops()).toEqual(['GetCreditNote']);
  });

  // Plants: drop the redirect → red; redirect on any failure → red.
  it('signed out while it is read: the session-ended notice; any other failure is the section’s own', async () => {
    made(withoutReturn, { kind: 'session-ended' });
    expect(await caught(route())).toBeInstanceOf(Redirected);
    for (const kind of ['forbidden', 'server-error', 'unreachable'] as const) {
      made(withoutReturn, { kind });
      expect(props(await route()).history).toMatchObject({ load: { kind } });
    }
  });
});

// Test 6's F-3c columns (D-15): per default seat, from the real code sets, written out, never derived. Everyone who can open the
// page sees the quantities (R27-1); finance gets no item link. Plants: show Credited only when canOpenItem → red; always draw the
// item link → red; open the return link to the warehouse operator → red (it never reaches the page anyway).
describe('test 6 — the per-seat matrix (F-3c columns)', () => {
  const SEATS: Readonly<Record<string, { register: boolean; page: boolean; quantities: boolean; itemLink: boolean; returnLink: boolean; invoiceLink: boolean }>> = {
    owner: { register: true, page: true, quantities: true, itemLink: true, returnLink: true, invoiceLink: true },
    admin: { register: true, page: true, quantities: true, itemLink: true, returnLink: true, invoiceLink: true },
    sales_rep: { register: true, page: true, quantities: true, itemLink: true, returnLink: true, invoiceLink: true },
    viewer: { register: true, page: true, quantities: true, itemLink: true, returnLink: true, invoiceLink: true },
    finance: { register: true, page: true, quantities: true, itemLink: false, returnLink: true, invoiceLink: true },
    warehouse_operator: { register: false, page: false, quantities: false, itemLink: false, returnLink: false, invoiceLink: false },
    buyer: { register: false, page: false, quantities: false, itemLink: false, returnLink: false, invoiceLink: false },
    purchasing_manager: { register: false, page: false, quantities: false, itemLink: false, returnLink: false, invoiceLink: false },
  };
  it('the eight default seats are the ones written here', () => {
    expect(ROLES.filter((r) => r.is_system).map((r) => r.name).sort()).toEqual(Object.keys(SEATS).sort());
  });
  it.each(Object.keys(SEATS))('%s', async (name) => {
    const want = SEATS[name]!;
    const reg = await register(roleCodes(name));
    const cn = await creditNotePage(roleCodes(name));
    const got = {
      register: reg.type === CreditNotesList,
      page: cn.type === CreditNotePage,
      ...(cn.type === CreditNotePage ? linesShown(cn) : { quantities: false, itemLink: false }),
      returnLink: cn.type === CreditNotePage && props(cn).canOpenReturn === true,
      invoiceLink: cn.type === CreditNotePage && props(cn).canOpenInvoice === true,
    };
    expect(got).toEqual(want);
    if (reg.type === CreditNotesList) {
      expect(props(reg).canOpenCreditNote).toBe(want.page);
      // Commit RED M-1 moved this pin: `canListReturns` went with the interim empty state; F-3d (BN-6) brings it back.
      expect(Object.keys(props(reg)).sort()).toEqual(['canListReturns', 'canOpenCreditNote', 'canOpenCustomer', 'canOpenInvoice', 'canOpenReturn', 'initial', 'party']);
      expect(props(reg).party).toBeUndefined();
      expect(props(reg).canListReturns).toBe(want.returnLink);
    }
    if (cn.type === CreditNotePage) expect(Object.keys(props(cn)).sort()).toEqual(['canOpenCustomer', 'canOpenInvoice', 'canOpenItem', 'canOpenReturn', 'creditNote', 'history']);
  });
});

describe('test 35′ — the return page’s Credit notes section (R-7; R17-3 (c): no money crosses)', () => {
  it('a ListCreditNotes holder: one ListCreditNotes with sales_return_id; rows cross as {id, number, reason, issuedAt} (plant: pass the document → red)', async () => {
    const el = await returnPage(roleCodes('finance'));
    expect(el.type).toBe(ReturnPage);
    expect(v.recorded.filter((r) => r.op === 'ListCreditNotes').map((r) => r.query)).toEqual([`sales_return_id=${RETURN}`]);
    expect(props(el).creditNotes).toEqual({ kind: 'ok', items: [{ id: CN, number: 'CN-000001', reason: 'goods_returned', issuedAt: '2026-03-06T09:00:00Z' }], nextCursor: null, previousCursor: null, tenantHasRows: true });
    expect(props(el).canOpenCreditNote).toBe(true);
    // The props scan: no amount, no currency, under any name, reaches the return page.
    const crossed = JSON.stringify(props(el));
    expect(crossed).not.toMatch(/987\.65|"GBP"|total_amount|currency_code|20\.0000/);
  });
  it('the warehouse operator (no ListCreditNotes): no read, no section (creditNotes null), no credit-note link', async () => {
    const el = await returnPage(roleCodes('warehouse_operator'));
    expect(ops()).not.toContain('ListCreditNotes');
    expect(props(el)).toMatchObject({ creditNotes: null, canOpenCreditNote: false });
  });
  it('a section read failure crosses as the section’s own state; a 401 on it redirects', async () => {
    v.answer = (op, params) => (op === 'ListCreditNotes' ? { kind: 'unreachable' } : defaultAnswer(op, params));
    expect(props(await returnPage(roleCodes('finance'))).creditNotes).toEqual({ kind: 'unreachable' });
    v.answer = (op, params) => (op === 'ListCreditNotes' ? { kind: 'session-ended' } : defaultAnswer(op, params));
    expect(await caught(returnPage(roleCodes('finance')))).toBeInstanceOf(Redirected);
  });
});

describe('test 36 — the invoice page’s Credit notes section (D-13)', () => {
  it('one ListCreditNotes with invoice_id, read with the lines; rows keep the served total and currency, never the lines', async () => {
    const el = await invoicePage(roleCodes('finance'));
    expect(el.type).toBe(InvoicePage);
    expect(v.recorded.filter((r) => r.op === 'ListCreditNotes').map((r) => r.query)).toEqual([`invoice_id=${INVOICE}`]);
    const cn = props(el).creditNotes as { kind: string; items: Record<string, unknown>[] };
    expect(cn.kind).toBe('ok');
    expect(cn.items[0]).toEqual({ id: CN, credit_note_number: 'CN-000001', reason: 'goods_returned', sales_return: { id: RETURN, sales_return_number: 'RET-000001' }, issued_at: '2026-03-06T09:00:00Z', total_amount: '987.6500', currency_code: 'GBP' });
    expect(props(el)).toMatchObject({ canOpenCreditNote: true, canOpenReturn: true });
  });
  it('a section failure does not throw (the facts and actions stay); a 401 on it redirects', async () => {
    v.answer = (op, params) => (op === 'ListCreditNotes' ? { kind: 'server-error' } : defaultAnswer(op, params));
    expect(props(await invoicePage(roleCodes('finance'))).creditNotes).toEqual({ kind: 'server-error' });
    v.answer = (op, params) => (op === 'ListCreditNotes' ? { kind: 'session-ended' } : defaultAnswer(op, params));
    expect(await caught(invoicePage(roleCodes('finance')))).toBeInstanceOf(Redirected);
  });
});
