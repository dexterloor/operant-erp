import { screen } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';
import { deriveNavigation } from '@/lib/navigation';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { readsPayPastReturns } from '@/lib/sales/invoices';
import { renderWired, shownText } from '../wired/harness';

// Invoices F-2a, the server halves of `/invoices` and `/invoices/[id]` (f2-fe-lead-design.md D-3, D-4, D-5, D-10 as revised;
// §9 tests 6, 9, 17, 18, 19, 20, 22–25). `@/lib/bff/server/reads` is mocked so `serverRead()` returns a RECORDING `Read` that
// answers canned bodies per operation id and records every request; the pages' `lib/sales` loaders are NOT mocked, so every
// read either page causes passes through them. `currentViewer` stays mocked. The pages' returned elements are inspected by
// type and props (the props are what reach the client: booleans, never role names). Each test names its plant.

const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const CUSTOMER = 'c0b2c3d4-0000-4000-8000-000000000009';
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
  usePathname: () => '/invoices',
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op, req.params);
  },
}));

const { default: RegisterRoute } = await import('@/app/(app)/invoices/page');
const { default: InvoiceRoute, generateMetadata } = await import('@/app/(app)/invoices/[id]/page');
const { InvoicesList } = await import('@/app/(app)/invoices/InvoicesList');
const { FilteredView } = await import('@/app/(app)/FilteredView');
const { InvoicePage } = await import('@/app/(app)/invoices/[id]/InvoicePage');
const { InvoicesDenied } = await import('@/app/(app)/invoices/InvoiceStates');

const invoice = (over: Record<string, unknown> = {}) => ({
  id: INVOICE,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '1234.5000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  customer: { id: CUSTOMER, code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '1234.5000',
  credited_in_full: false,
  ...over,
});
const line = (id: string, item: string, n: number) => ({
  id,
  fulfilment_line: { id: `f-${id}`, sales_order_line: { id: `s-${id}`, line_number: n }, inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' }, quantity: '2.000000' },
  inventory_item: { id: item, sku: `SKU-${n}`, name: 'Thing' },
  quantity_billed: '2.000000',
  unit_price: '10.0000',
  amount_billed: '20.0000',
  quantity_credited: '0.000000',
  amount_credited: '0.0000',
  unit_of_measure_code: item === ITEM_B ? 'KG' : 'EA',
});
const LINES = [line('a1b2c3d4-0000-4000-8000-000000000001', ITEM_A, 1), line('a1b2c3d4-0000-4000-8000-000000000002', ITEM_A, 2), line('a1b2c3d4-0000-4000-8000-000000000003', ITEM_B, 3)];
const defaultAnswer: (op: string, params?: Readonly<Record<string, string>>) => Answer = (op) => {
  if (op === 'ListInvoices') return { kind: 'ok', body: { items: [invoice()], next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
  if (op === 'GetInvoice') return { kind: 'ok', body: invoice() };
  if (op === 'ListInvoiceLines') return { kind: 'ok', body: { items: LINES, next_cursor: null, previous_cursor: null, tenant_has_rows: true } };
  return { kind: 'server-error' };
};

const roleCodes = (name: string) => [...ROLES.find((r) => r.name === name && r.is_system)!.permission_codes];
const FINANCE = () => roleCodes('finance');
const VIEWER = () => roleCodes('viewer');

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
  v.codes = VIEWER();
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
/** What the page shows inside `FilteredView`; ST-4b is not wrapped. */
const unwrapped = (el: ReactElement) => (el.type === FilteredView ? (el.props as { children: ReactElement }).children : el);
async function register(codes: string[], query: Record<string, string> = {}): Promise<ReactElement> {
  v.codes = codes;
  const el = await RegisterRoute({ searchParams: Promise.resolve(query) });
  expect(isValidElement(el)).toBe(true);
  return unwrapped(el as ReactElement);
}
async function invoicePage(codes: string[], id = INVOICE): Promise<ReactElement> {
  v.codes = codes;
  const el = await InvoiceRoute({ params: Promise.resolve({ id }) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}
const props = (el: ReactElement) => el.props as Record<string, unknown>;

describe('/invoices — the register’s server half (tests 9, 17, 18)', () => {
  it('9 page 1 of the default segment: exactly one ListInvoices, status=unpaid, no sort, no limit, no cursor, no q (plant: no status sent → red)', async () => {
    const el = await register(VIEWER());
    expect(el.type).toBe(InvoicesList);
    expect(ops()).toEqual(['ListInvoices']);
    expect(v.recorded[0]!.query).toBe('status=unpaid');
    expect(props(el).initialSegment).toBe('unpaid');
  });

  it('9 the addressed segment is read first; an unknown ?status= is never sent (the default instead)', async () => {
    // As served: nothing is owed on a void invoice (BK-56).
    v.answer = (op, params) => (op === 'ListInvoices' ? { kind: 'ok', body: { items: [invoice({ status: 'void', amount_due: '0.0000' })], next_cursor: null, previous_cursor: null, tenant_has_rows: true } } : defaultAnswer(op, params));
    await register(VIEWER(), { status: 'void' });
    expect(v.recorded[0]!.query).toBe('status=void');
    v.recorded = [];
    v.answer = defaultAnswer;
    await register(VIEWER(), { status: 'overdue' });
    expect(v.recorded[0]!.query).toBe('status=unpaid');
  });

  it('17 without ListInvoices → ST-4b (View invoices and credit notes), nothing read (plant: read first → red)', async () => {
    const el = await register(['inventory_item.view']);
    expect(el.type).toBe(InvoicesDenied);
    expect(ops()).toEqual([]);
  });

  it('17 a 401 → the session-ended notice returning to /invoices (with its segment); a 403 → ST-4b (plants: each branch swapped → red)', async () => {
    v.answer = () => ({ kind: 'session-ended' });
    const e = await caught(register(VIEWER(), { status: 'paid' }));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent('/invoices?status=paid'));
    v.answer = () => ({ kind: 'forbidden' });
    expect((await register(VIEWER())).type).toBe(InvoicesDenied);
  });

  it('18 the read set is exactly one ListInvoices per render, whatever links the viewer may follow (plant: an extra GetCustomer → red)', async () => {
    await register(roleCodes('owner'));
    expect(ops()).toEqual(['ListInvoices']);
  });
});

describe('/invoices/[id] — the invoice page’s server half (tests 19, 20, 22–25)', () => {
  it('19 a missing GetInvoice → ST-4b naming it, before isRecordId and before any read (plant: read first → red)', async () => {
    const el = await invoicePage(['inventory_item.view'], 'not-a-record-id');
    expect(el.type).toBe(InvoicesDenied);
    expect(props(el).operation).toBe('GetInvoice');
    expect(ops()).toEqual([]);
  });

  it('20 a non-record id → ST-5 without a read; a 404 → ST-5; a 403 → ST-4b; a 401 → session-ended (plant: an error page for 404 → red)', async () => {
    expect(await caught(invoicePage(VIEWER(), 'nope'))).toBeInstanceOf(NotFoundThrown);
    expect(ops()).toEqual([]);
    v.answer = (op) => (op === 'GetInvoice' ? { kind: 'not-found' } : defaultAnswer(op));
    expect(await caught(invoicePage(VIEWER()))).toBeInstanceOf(NotFoundThrown);
    v.answer = (op) => (op === 'GetInvoice' ? { kind: 'forbidden' } : defaultAnswer(op));
    const denied = await invoicePage(VIEWER());
    expect(denied.type).toBe(InvoicesDenied);
    v.answer = (op) => (op === 'GetInvoice' ? { kind: 'session-ended' } : defaultAnswer(op));
    const e = await caught(invoicePage(VIEWER()));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent(`/invoices/${INVOICE}`));
    v.answer = (op) => (op === 'GetInvoice' ? { kind: 'server-error' } : defaultAnswer(op));
    expect(await caught(invoicePage(VIEWER()))).toBeInstanceOf(Error);
  });

  // N-2. Plant: restore the item join for a GetItem holder → red.
  it('22 a viewer who may open items: GetInvoice, the lines, the credit notes and the History, no item read; canOpenItem is true', async () => {
    const el = await invoicePage(VIEWER());
    expect(el.type).toBe(InvoicePage);
    expect(ops()).toEqual(['GetInvoice', 'ListInvoiceLines', 'ListCreditNotes', 'ListAuditRecords']);
    expect(props(el).canOpenItem).toBe(true);
    expect(props(el).lines).toEqual({ kind: 'ok', lines: LINES });
  });

  // N-2. Plant: restore the item join for every viewer → red.
  it('23 finance (no GetItem): the same reads and the same lines, units included; canOpenItem is false', async () => {
    const el = await invoicePage(FINANCE());
    // Credit family F-3c moved this pin: the Credit notes section's ListCreditNotes is read with the lines (D-13).
    expect(ops()).toEqual(['GetInvoice', 'ListInvoiceLines', 'ListCreditNotes', 'ListAuditRecords']);
    expect(props(el).canOpenItem).toBe(false);
    expect(props(el).lines).toEqual({ kind: 'ok', lines: LINES });
  });

  it('24 a lines read failure does not throw: the page renders with the section’s own failure (plant: throw on a lines failure → red)', async () => {
    v.answer = (op, params) => (op === 'ListInvoiceLines' ? { kind: 'server-error' } : defaultAnswer(op, params));
    const el = await invoicePage(VIEWER());
    expect(el.type).toBe(InvoicePage);
    expect(props(el).lines).toEqual({ kind: 'server-error' });
    v.answer = (op, params) => (op === 'ListInvoiceLines' ? { kind: 'session-ended' } : defaultAnswer(op, params));
    expect(await caught(invoicePage(VIEWER()))).toBeInstanceOf(Redirected);
  });

  // N-8. Plants: drop the unit check in `isInvoiceLine` → red; throw on a lines failure → red.
  it('25 one line without its unit: the Lines section fails, and the facts and actions stay (rendered as finance)', async () => {
    const noUnit: Record<string, unknown> = { ...LINES[1]! };
    delete noUnit.unit_of_measure_code;
    v.answer = (op, params) => (op === 'ListInvoiceLines' ? { kind: 'ok', body: { items: [LINES[0], noUnit], next_cursor: null, previous_cursor: null, tenant_has_rows: true } } : defaultAnswer(op, params));
    renderWired(await invoicePage(FINANCE()));
    expect(screen.getByText("This invoice's lines couldn't be loaded.")).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: 'Quantity' })).toBeNull();
    expect([...document.querySelectorAll('dt')].map((d) => d.textContent)).toContain('Total');
    expect(screen.getByRole('button', { name: 'Record payment' })).toBeInTheDocument();
  });

  // Plants: read the History before the lines → red; drop its redirect → red (below); skip its permission check → red (below).
  it('its History is read once, last, for this invoice', async () => {
    v.answer = (op, params) => (op === 'ListAuditRecords' ? { kind: 'ok', body: { items: [], next_cursor: null, previous_cursor: null } } : defaultAnswer(op, params));
    const el = await invoicePage(FINANCE());
    expect(ops()).toEqual(['GetInvoice', 'ListInvoiceLines', 'ListCreditNotes', 'ListAuditRecords']);
    expect(v.recorded.at(-1)!.query).toBe(`subject_type=invoice&subject_id=${INVOICE}`);
    expect(props(el).history).toEqual({ subject: { type: 'invoice', id: INVOICE }, load: { kind: 'ok', items: [], nextCursor: null, previousCursor: null }, readId: expect.any(String), viewerId: 'viewer' });
  });

  it('without the History permission nothing is asked for and the page is given none, even for a reader of the whole Audit log', async () => {
    const el = await invoicePage([...VIEWER().filter((code) => code !== 'audit_log.view_record'), 'audit_log.view']);
    expect(ops()).not.toContain('ListAuditRecords');
    expect(props(el).history).toBeNull();
  });

  it('a History 401 → the session-ended notice; any other failure leaves the invoice usable', async () => {
    const history = (kind: Exclude<Answer['kind'], 'ok'>) => {
      v.answer = (op, params) => (op === 'ListAuditRecords' ? { kind } : defaultAnswer(op, params));
    };
    history('session-ended');
    const e = await caught(invoicePage(VIEWER()));
    expect(e).toBeInstanceOf(Redirected);
    expect((e as Redirected).to).toContain(encodeURIComponent(`/invoices/${INVOICE}`));
    for (const kind of ['forbidden', 'server-error', 'unreachable', 'not-found'] as const) {
      history(kind);
      const el = await invoicePage(FINANCE());
      expect(props(el).history, kind).toMatchObject({ load: { kind } });
      const { unmount } = renderWired(el);
      expect(screen.getByRole('button', { name: 'Record payment' })).toBeEnabled();
      unmount();
    }
  });

  it('the title is the invoice number for a viewer passing INVOICE_GATES, the list heading otherwise', async () => {
    v.codes = VIEWER();
    expect((await generateMetadata({ params: Promise.resolve({ id: INVOICE }) })).title).toBe('INV-000001');
    v.codes = ['inventory_item.view'];
    expect((await generateMetadata({ params: Promise.resolve({ id: INVOICE }) })).title).toBe('Invoices');
  });
});

// Test 6 (D-10 as revised): the per-seat matrix over the eight default roles' real code sets, written out row by row (never
// derived), read from what the pages hand the client. F-2a's columns only: nav, register, invoice page, quantities (read
// from the rendered page: every opener sees them, R26-1), item link, customer link, shipment link, and
// the empty register's Go to shipments. Issue, Record / Reverse and Void arrive with F-2b–F-2d.
// Invoices F-2c added Record payment (`pay`) and Reverse payment (`reverse`), each read from its own prop (D-10: owner and
// finance only). Plant: compute `canReverse` from GetInvoice → the admin, sales_rep and viewer rows red;
// compute `canPay` from IssueInvoice → the admin, sales_rep and finance rows red. `viewerId` crosses for words only (R16-5 as amended).
// Plants: compute finance's shipment link from GetInvoice → its row turns red; hide quantities from finance → red; compute the
// register's customer link from GetInvoice → finance's customerLinkRegister turns red (each page's link is checked on its own).
const SEATS: Readonly<Record<string, { nav: boolean; register: boolean; page: boolean; quantities: boolean; itemLink: boolean; customerLinkPage: boolean; customerLinkRegister: boolean; shipmentLink: boolean; goToShipments: boolean; pay: boolean; reverse: boolean }>> = {
  owner: { nav: true, register: true, page: true, quantities: true, itemLink: true, customerLinkPage: true, customerLinkRegister: true, shipmentLink: true, goToShipments: true, pay: true, reverse: true },
  admin: { nav: true, register: true, page: true, quantities: true, itemLink: true, customerLinkPage: true, customerLinkRegister: true, shipmentLink: true, goToShipments: true, pay: false, reverse: false },
  sales_rep: { nav: true, register: true, page: true, quantities: true, itemLink: true, customerLinkPage: true, customerLinkRegister: true, shipmentLink: true, goToShipments: true, pay: false, reverse: false },
  finance: { nav: true, register: true, page: true, quantities: true, itemLink: false, customerLinkPage: false, customerLinkRegister: false, shipmentLink: false, goToShipments: false, pay: true, reverse: true },
  viewer: { nav: true, register: true, page: true, quantities: true, itemLink: true, customerLinkPage: true, customerLinkRegister: true, shipmentLink: true, goToShipments: true, pay: false, reverse: false },
  warehouse_operator: { nav: false, register: false, page: false, quantities: false, itemLink: false, customerLinkPage: false, customerLinkRegister: false, shipmentLink: false, goToShipments: false, pay: false, reverse: false },
  buyer: { nav: false, register: false, page: false, quantities: false, itemLink: false, customerLinkPage: false, customerLinkRegister: false, shipmentLink: false, goToShipments: false, pay: false, reverse: false },
  purchasing_manager: { nav: false, register: false, page: false, quantities: false, itemLink: false, customerLinkPage: false, customerLinkRegister: false, shipmentLink: false, goToShipments: false, pay: false, reverse: false },
};
/** From the rendered page, not a prop: a Quantity column whose first cell reads "2 EA" (`textContent` also holds the spoken unit). */
function showsQuantities(page: ReactElement): boolean {
  const { container, unmount } = renderWired(page);
  const at = [...container.querySelectorAll('th')].findIndex((h) => h.textContent === 'Quantity');
  const cell = at < 0 ? undefined : container.querySelectorAll('tbody tr')[0]?.querySelectorAll('td')[at];
  const shown = cell !== undefined && shownText(cell) === '2 EA';
  unmount();
  return shown;
}
describe('test 6 — the per-seat matrix (D-10, F-2a columns)', () => {
  it('the eight default roles are the seats written here', () => {
    expect(ROLES.filter((r) => r.is_system).map((r) => r.name).sort()).toEqual(Object.keys(SEATS).sort());
  });
  it.each(Object.keys(SEATS))('%s', async (name) => {
    const want = SEATS[name]!;
    const codes = roleCodes(name);
    const nav = deriveNavigation(codes, undefined, BUILT_PAGE_HREFS).some((g) => g.items.some((i) => i.href === '/invoices'));
    const reg = await register(codes);
    const page = await invoicePage(codes);
    const got = {
      nav,
      register: reg.type === InvoicesList,
      page: page.type === InvoicePage,
      quantities: page.type === InvoicePage && showsQuantities(page),
      itemLink: page.type === InvoicePage && props(page).canOpenItem === true,
      customerLinkPage: page.type === InvoicePage && props(page).canOpenCustomer === true,
      customerLinkRegister: reg.type === InvoicesList && props(reg).canOpenCustomer === true,
      shipmentLink: page.type === InvoicePage && props(page).canOpenShipment === true,
      goToShipments: reg.type === InvoicesList && props(reg).canListShipments === true,
      pay: page.type === InvoicePage && props(page).canPay === true,
      reverse: page.type === InvoicePage && props(page).canReverse === true,
    };
    expect(got).toEqual(want);
    // Every register viewer can open the page: the invoice-number link is never a way into ST-4b.
    if (reg.type === InvoicesList) expect(props(reg).canOpenInvoice).toBe(want.page);
    // No role name reaches the client. Invoices F-2d adds `canVoid` (a boolean; never the viewer's id, R16-5).
    // Credit family F-3c adds `creditNotes` (the section's first page) and two booleans, `canOpenCreditNote` and `canOpenReturn`.
    // Credit family F-3e adds two booleans, `canListReturns` and `canIssueCredit` (the pay-past read and exit 1; D-14).
    // Credit without a return adds one boolean, `canCreditWithoutReturn` (its link).
    // `history` is the invoice's History, whose value holds the viewer's id for "(you)", and `viewerId` is for the words about a lost
    // payment press (R16-5 as amended).
    if (page.type === InvoicePage) expect(Object.keys(props(page)).sort()).toEqual(['canCreditWithoutReturn', 'canIssueCredit', 'canListReturns', 'canOpenCreditNote', 'canOpenCustomer', 'canOpenItem', 'canOpenReturn', 'canOpenShipment', 'canPay', 'canReverse', 'canVoid', 'creditNotes', 'history', 'invoice', 'lines', 'viewerId']);
  });
});

// Invoices F-2d, test 6's Void column and the F-2a carry (f2a-commit-red.md Info-2): per seat, from the eight default roles'
// real code sets, what the page hands the client (`canVoid`, owner alone among the defaults, B-9) and what the rendered page
// shows — Void invoice on an unpaid invoice, `notePaidNoVoid` after `notePaid` on a paid one. Written out, never derived.
// Plants: give `canVoid` from `invoice.view` (show Void to admin) → admin's row red; drop `notePaidNoVoid` → owner's row red.
const VOID_SEATS: Readonly<Record<string, boolean>> = {
  owner: true,
  admin: false,
  sales_rep: false,
  finance: false,
  viewer: false,
  warehouse_operator: false,
  buyer: false,
  purchasing_manager: false,
};
const NOTE_PAID_NO_VOID = "A paid invoice can't be voided. If its payment is reversed, only an owner can void it.";
// Credit family F-3e, test 45's server half (D-14 as replaced by R-10): per seat, from the eight default roles' real code sets,
// whether the Record payment dialog would read the creditable returns on an unpaid invoice (`canPay` AND `canListReturns`,
// read off what the page hands the client) and whether exit 1 is offered (`canIssueCredit`). Written out, never derived.
// Plant: drop `canPay` from `readsPayPastReturns` (read for `admin`, `sales_rep`, `viewer`, who hold `sales_return.view`) → red.
const PAY_PAST_SEATS: Readonly<Record<string, { read: boolean; creditFirst: boolean }>> = {
  owner: { read: true, creditFirst: true },
  admin: { read: false, creditFirst: false },
  sales_rep: { read: false, creditFirst: false },
  finance: { read: true, creditFirst: true },
  viewer: { read: false, creditFirst: false },
  warehouse_operator: { read: false, creditFirst: false },
  buyer: { read: false, creditFirst: false },
  purchasing_manager: { read: false, creditFirst: false },
};
describe('F-3e test 45 — who reads the pay-past list (server half)', () => {
  it.each(Object.keys(PAY_PAST_SEATS))('%s', async (name) => {
    const page = await invoicePage(roleCodes(name));
    if (page.type !== InvoicePage) {
      expect(PAY_PAST_SEATS[name]).toEqual({ read: false, creditFirst: false });
      return;
    }
    const p = props(page);
    expect({ read: readsPayPastReturns({ status: 'issued' }, p.canPay === true, p.canListReturns === true), creditFirst: p.canIssueCredit === true }).toEqual(PAY_PAST_SEATS[name]);
  });
});

describe('test 6 — the per-seat matrix, Void (F-2d) and notePaidNoVoid (the F-2a D-1 carry)', () => {
  it('the eight default roles are the seats written here', () => {
    expect(Object.keys(VOID_SEATS).sort()).toEqual(Object.keys(SEATS).sort());
  });
  it.each(Object.keys(VOID_SEATS))('%s', async (name) => {
    const want = VOID_SEATS[name]!;
    const codes = roleCodes(name);
    const unpaid = await invoicePage(codes);
    if (unpaid.type !== InvoicePage) {
      expect(want).toBe(false);
      return;
    }
    expect(props(unpaid).canVoid).toBe(want);
    const first = renderWired(unpaid);
    expect(screen.queryByRole('button', { name: 'Void invoice' }) !== null).toBe(want);
    first.unmount();
    v.answer = (op, params) => (op === 'GetInvoice' ? { kind: 'ok', body: invoice({ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Fiona Finance' }, amount_due: '0.0000' }) } : defaultAnswer(op, params));
    const paid = await invoicePage(codes);
    renderWired(paid);
    expect(document.body.textContent).toContain('Marked paid on');
    expect(document.body.textContent!.includes(NOTE_PAID_NO_VOID)).toBe(want);
    expect(screen.queryByRole('button', { name: 'Void invoice' })).toBeNull();
  });
});
