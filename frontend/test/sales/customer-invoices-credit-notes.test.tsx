import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import type { ReactElement, ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BffProvider } from '@/app/(app)/BffProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { CreditNote, Invoice } from '@/lib/api/sales';
import { SID, TZ, held, json, page, stubFetch, type Recorded } from '../wired/harness';

// `/invoices?customer_id=…` and `/credit-notes?customer_id=…`, the registers for one customer (party-documents design), held to the
// rules `customer-sales-orders.test.tsx` holds the orders to: no path may show other customers' documents under one customer's heading.
// The parser is tested there.

const nav = vi.hoisted(() => ({ replace: vi.fn(), path: '' }));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  useRouter: () => ({ replace: nav.replace }),
  usePathname: () => nav.path,
}));
vi.mock('next/link', () => import('../wired/linkStub'));
const v = vi.hoisted(() => ({ codes: [] as string[], reads: [] as string[], list: undefined as unknown, customer: undefined as unknown }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: { id?: string }; query?: URLSearchParams } = {}) => {
    v.reads.push([op, req.params?.id, req.query?.toString()].filter((x) => x !== undefined).join(' '));
    return op === 'GetCustomer' ? v.customer : v.list;
  },
}));

const { default: InvoicesRoute } = await import('@/app/(app)/invoices/page');
const { default: CreditNotesRoute } = await import('@/app/(app)/credit-notes/page');
const { InvoicesList } = await import('@/app/(app)/invoices/InvoicesList');
const { CreditNotesList } = await import('@/app/(app)/credit-notes/CreditNotesList');
const { FilteredView } = await import('@/app/(app)/FilteredView');
const { sessionEndedPath } = await import('@/app/(app)/currentViewer');

const A = 'c1b2c3d4-0000-4000-8000-0000000000a1';
const B = 'c1b2c3d4-0000-4000-8000-0000000000b2';
const ACME = { code: 'C-001', name: 'Acme' };
const PARTY = { id: A, customer: { ...ACME, archived: false } };
const inv = (n: number, over: Partial<Invoice> = {}): Invoice => ({
  id: `a7b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  invoice_number: `INV-${String(n).padStart(6, '0')}`,
  status: 'issued',
  total_amount: '10.0000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: 'e1b2c3d4-0000-4000-8000-000000000003', fulfilment_number: 'FUL-000003' },
  customer: { id: A, ...ACME },
  amount_credited: '0.0000',
  amount_due: '10.0000',
  credited_in_full: false,
  ...over,
});
const cn = (n: number): CreditNote => ({
  id: `b7b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  credit_note_number: `CN-${String(n).padStart(6, '0')}`,
  reason: 'goods_returned',
  invoice: { id: inv(n).id, invoice_number: `INV-${String(n).padStart(6, '0')}` },
  sales_return: null,
  currency_code: 'GBP',
  total_amount: '10.0000',
  issued_at: '2026-03-06T09:00:00Z',
  issued_by: { id: 'u1', display_name: 'Fiona' },
  customer: { id: A, ...ACME },
  lines: [],
});
const okPage = <T,>(items: T[], over: { nextCursor?: string | null } = {}) => ({ kind: 'ok' as const, items, nextCursor: null, previousCursor: null, tenantHasRows: true, ...over });
const INVOICE_LINKS = { canOpenInvoice: true, canOpenCustomer: true, canListShipments: true };
const NOTE_LINKS = { canOpenCreditNote: true, canOpenCustomer: true, canOpenInvoice: true, canOpenReturn: true, canListReturns: true };
type Party = { id: string; customer: { code: string; name: string; archived: boolean } | null };
type First = 'rows' | 'none' | 'failed';

/** What differs between the two registers. `status` is what every read of the default view sends. */
const REGISTERS = [
  {
    path: '/invoices',
    op: 'ListInvoices',
    status: { status: 'unpaid' } as Record<string, string>,
    route: InvoicesRoute,
    row: (n: number): unknown => inv(n),
    number: (n: number) => inv(n).invoice_number,
    heading: 'Invoices',
    noun: 'invoice',
    nouns: 'invoices',
    empty: 'No unpaid invoices for',
    miss: (who: string, q: string) => `No unpaid invoice for ${who} has a number starting with “${q}”.`,
    list: (first: First, party?: Party) => <InvoicesList initial={first === 'failed' ? { kind: 'server-error' } : okPage(first === 'rows' ? [inv(1)] : [])} {...INVOICE_LINKS} party={party} />,
  },
  {
    path: '/credit-notes',
    op: 'ListCreditNotes',
    status: {} as Record<string, string>,
    route: CreditNotesRoute,
    row: (n: number): unknown => cn(n),
    number: (n: number) => cn(n).credit_note_number,
    heading: 'Credit notes',
    noun: 'credit note',
    nouns: 'credit notes',
    empty: 'No credit notes for',
    miss: (who: string, q: string) => `No credit note for ${who} has a number starting with “${q}”.`,
    list: (first: First, party?: Party) => <CreditNotesList initial={first === 'failed' ? { kind: 'server-error' } : okPage(first === 'rows' ? [cn(1)] : [])} {...NOTE_LINKS} party={party} />,
  },
];

type Query = Record<string, string | string[] | undefined>;
type El = ReactElement<Record<string, unknown>>;
const wrap = (el: ReactNode) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      {el}
    </BffProvider>
  </TooltipProvider>
);
const h1 = () => screen.getByRole('heading', { level: 1 });
const button = (name: string) => screen.getByRole('button', { name });
const region = () => h1().closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const queries = (calls: readonly Recorded[]) => calls.map((c) => Object.fromEntries(new URL(c.url, 'http://localhost').searchParams));
const headers = () => screen.getAllByRole('columnheader').map((h) => h.textContent);

beforeEach(() => {
  v.codes = ['invoice.view', 'inventory_item.view', 'customer.view'];
  v.reads = [];
  v.customer = { kind: 'ok', body: { id: A, ...ACME, archived_at: null, country_code: 'GB', payment_terms_days: 30 } };
});
afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

describe.each(REGISTERS)('$path?customer_id', (r) => {
  const open = async (query: Query = {}) => (await r.route({ searchParams: Promise.resolve(query) })) as El;
  const showAll = `Show all ${r.nouns}`;
  beforeEach(() => {
    nav.path = r.path;
    v.list = { kind: 'ok', body: page([r.row(1)]) };
  });

  it.each<[string, Query]>([
    ['malformed', { customer_id: 'acme' }],
    ['empty', { customer_id: '' }],
    ['repeated', { customer_id: [A, B] }],
    ['with archived=true', { customer_id: A, archived: 'true' }],
  ])('%s: nothing is read, and the page offers the whole list', async (_, query) => {
    const el = await open(query);
    expect(el.type).toBe(FilteredView);
    expect(v.reads).toEqual([]);
    render(el);
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading}$`));
    expect(screen.getByText("This link asks for a filter we don't recognise.")).toBeInTheDocument();
    expect(screen.getByRole('link', { name: showAll })).toHaveAttribute('href', r.path);
  });

  it('the first read carries the customer; the name is read beside it, and only its code, its name and whether they are archived go further', async () => {
    const el = await open({ customer_id: A });
    expect(v.reads).toEqual([`${r.op} ${new URLSearchParams({ ...r.status, customer_id: A })}`, `GetCustomer ${A}`]);
    expect((el.props.children as El).props.party).toEqual(PARTY);
    render(wrap(el));
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading} for C-001 — Acme$`));
    expect(screen.getByRole('link', { name: 'C-001 — Acme' })).toHaveAttribute('href', `/customers/${A}`);
  });

  it('without customer.view, or when the name read fails: the list still shows, for one customer', async () => {
    v.codes = ['invoice.view'];
    const { unmount } = render(wrap(await open({ customer_id: A })));
    expect(v.reads).toHaveLength(1);
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading} for one customer$`));
    expect(screen.getByText(r.number(1))).toBeInTheDocument();
    unmount();
    v.codes = ['invoice.view', 'customer.view'];
    v.customer = { kind: 'server-error' };
    render(wrap(await open({ customer_id: A })));
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading} for one customer$`));
  });

  it('an archived customer: the heading says so, with no further read', async () => {
    v.customer = { kind: 'ok', body: { id: A, ...ACME, archived_at: '2026-03-04T11:00:00Z' } };
    render(wrap(await open({ customer_id: A })));
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading} for C-001 — Acme \\(archived\\)$`));
    expect(v.reads).toHaveLength(2);
  });

  it('a session that ends in either read returns to the whole filtered address', async () => {
    const to = sessionEndedPath(r.path, { customer_id: A });
    expect(new URL(to, 'https://x.invalid').searchParams.get('return_to')).toBe(`${r.path}?customer_id=${A}`);
    v.customer = { kind: 'session-ended' };
    await expect(open({ customer_id: A })).rejects.toThrow(`redirect ${to}`);
    v.customer = { kind: 'ok', body: { id: A, ...ACME, archived_at: null } };
    v.list = { kind: 'session-ended' };
    await expect(open({ customer_id: A })).rejects.toThrow(`redirect ${to}`);
  });

  it('another customer, then none, then an unusable value: a new list each time, with focus on its heading', async () => {
    const { rerender } = render(wrap(await open({ customer_id: A })));
    v.list = { kind: 'ok', body: page([r.row(2)]) };
    v.customer = { kind: 'ok', body: { id: B, code: 'C-002', name: 'Acme', archived_at: null } };
    rerender(wrap(await open({ customer_id: B })));
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading} for C-002 — Acme$`));
    expect(h1()).toHaveFocus();
    expect(screen.queryByText(r.number(1))).toBeNull();
    expect(screen.getByText(r.number(2))).toBeInTheDocument();
    v.list = { kind: 'ok', body: page([r.row(3)]) };
    rerender(wrap(await open()));
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading}$`));
    expect(h1()).toHaveFocus();
    expect(screen.queryByText(r.number(2))).toBeNull();
    rerender(wrap(await open({ customer_id: 'acme' })));
    expect(screen.queryByText(r.number(3))).toBeNull();
    expect(h1()).toHaveFocus();
  });

  it('Retry, paging, search, Clear search and Back to the first page all carry the customer (mut: drop the filter from the list’s load → red)', async () => {
    const calls = stubFetch([
      json(200, page([r.row(1)], { next_cursor: 'n1' })),
      json(200, page([r.row(2)], { previous_cursor: 'p1' })),
      json(200, page([r.row(1)], { next_cursor: 'n1' })),
      json(200, page([], { tenant_has_rows: true })),
      json(200, page([r.row(1)], { next_cursor: 'n1' })),
      json(200, page([], { previous_cursor: 'p1' })),
      json(200, page([r.row(1)])),
    ]);
    const u = userEvent.setup();
    const pager = r.path === '/invoices' ? ['Next', 'Previous'] : ['Older', 'Newer'];
    render(wrap(r.list('failed', PARTY)));
    expect(h1()).toHaveTextContent(new RegExp(`^${r.heading} for C-001 — Acme$`));
    expect(screen.getByRole('link', { name: showAll })).toHaveAttribute('href', r.path);
    await u.click(button('Retry'));
    await screen.findByText(r.number(1));
    await u.click(button(pager[0]!));
    await screen.findByText(r.number(2));
    expect(region()).toHaveTextContent(`1 ${r.noun} for C-001 — Acme shown, ${r.number(2)}.`);
    await u.click(button(pager[1]!));
    await screen.findByText(r.number(1));
    await u.type(screen.getByRole('searchbox'), 'x-9');
    await screen.findByText(r.miss('C-001 — Acme', 'X-9'), { selector: 'p' }, { timeout: 2000 });
    await u.click(button('Clear search'));
    await screen.findByText(r.number(1));
    await u.click(button(pager[0]!));
    await u.click(await screen.findByRole('button', { name: 'Back to the first page' }));
    await screen.findByText(r.number(1));
    const same = { ...r.status, customer_id: A };
    expect(queries(calls)).toEqual([same, { ...same, after: 'n1' }, { ...same, before: 'p1' }, { ...same, q: 'X-9' }, same, { ...same, after: 'n1' }, same]);
  });

  it('empty: names the customer and offers no other way on; one full stop; no name says "this customer"', () => {
    const { rerender } = render(wrap(r.list('none', PARTY)));
    expect(screen.getByText(`${r.empty} C-001 — Acme.`)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /^Go to/ })).toBeNull();
    rerender(wrap(r.list('none', { id: A, customer: { code: 'C-9', name: 'Demo Co.', archived: false } })));
    expect(screen.getByText(`${r.empty} C-9 — Demo Co.`)).toBeInTheDocument();
    rerender(wrap(r.list('none', { id: A, customer: null })));
    expect(screen.getByText(`${r.empty} this customer.`)).toBeInTheDocument();
  });

  it('without a customer the list has no way back and sends no customer', async () => {
    const calls = stubFetch([json(200, page([r.row(1)]))]);
    const u = userEvent.setup();
    render(wrap(r.list('failed')));
    expect(screen.queryByRole('link', { name: showAll })).toBeNull();
    await u.click(button('Retry'));
    await screen.findByText(r.number(1));
    expect(queries(calls)).toEqual([r.status]);
  });

  it('no accessibility violation', async () => {
    const { container } = render(wrap(r.list('rows', PARTY)));
    expect((await axe.run(container, { rules: { region: { enabled: false } } })).violations).toEqual([]);
  });
});

describe('/invoices?customer_id — the statuses', () => {
  beforeEach(() => {
    nav.path = '/invoices';
  });
  const list = (over: object = {}) => wrap(<InvoicesList initial={okPage([inv(1)])} {...INVOICE_LINKS} party={PARTY} {...over} />);

  // The server sorts one customer's invoices by issue date in every status, so the date has to be on screen in every status.
  it.each([
    ['unpaid', 'No unpaid invoices for C-001 — Acme.', ['Invoice', 'Customer', 'Issued', 'Status', 'Due', 'Amount due']],
    ['paid', 'No paid invoices for C-001 — Acme.', ['Invoice', 'Customer', 'Issued', 'Paid', 'Total']],
    ['credited', 'No invoices for C-001 — Acme have been credited in full.', ['Invoice', 'Customer', 'Issued', 'Total', 'Credited']],
    ['void', 'No void invoices for C-001 — Acme.', ['Invoice', 'Customer', 'Issued', 'Total']],
  ] as const)('%s: the order line, the Issued column and the empty sentence', (segment, sentence, columns) => {
    const { unmount } = render(list({ initialSegment: segment }));
    expect(screen.getByText('Issued longest ago first', { selector: 'p' })).toBeInTheDocument();
    expect(headers()).toEqual(columns);
    unmount();
    render(list({ initialSegment: segment, initial: okPage([]) }));
    expect(screen.getByText(sentence)).toBeInTheDocument();
  });

  it.each([
    ['credited', 'No invoice for C-001 — Acme that is credited in full has a number starting with “INV-9”.'],
    ['void', 'No void invoice for C-001 — Acme has a number starting with “INV-9”.'],
  ] as const)('%s, a search with no match: "credited in full" follows the invoice, the other words stand before it', async (segment, sentence) => {
    stubFetch([json(200, page([]))]);
    const u = userEvent.setup();
    render(list({ initialSegment: segment }));
    await u.type(screen.getByRole('searchbox'), 'INV-9');
    expect(await screen.findByText(sentence, { selector: 'p' }, { timeout: 2000 })).toBeInTheDocument();
  });

  it('the whole register keeps its own columns and order lines', () => {
    const { unmount } = render(list({ party: undefined }));
    expect(headers()).toEqual(['Invoice', 'Customer', 'Status', 'Due', 'Amount due']);
    expect(screen.getByText('Earliest due first', { selector: 'p' })).toBeInTheDocument();
    unmount();
    render(list({ party: undefined, initialSegment: 'paid' }));
    expect(headers()).toEqual(['Invoice', 'Customer', 'Paid', 'Total']);
    expect(screen.getByText('Lowest invoice number first', { selector: 'p' })).toBeInTheDocument();
  });

  it('a status press sends, speaks and writes the customer; a failed one changes nothing', async () => {
    const paid = inv(2, { status: 'paid', paid_at: '2026-03-09T11:00:00Z', amount_due: '0.0000' });
    const calls = stubFetch([json(500, {}), json(200, page([paid])), json(200, page([inv(1)]))]);
    const u = userEvent.setup();
    render(list());
    await u.click(button('Paid'));
    await screen.findByRole('button', { name: 'Retry' });
    expect(button('Unpaid')).toHaveAttribute('aria-pressed', 'true');
    expect(nav.replace).not.toHaveBeenCalled();
    await u.click(button('Retry'));
    await screen.findByText('INV-000002');
    await waitFor(() => expect(region()).toHaveTextContent('1 paid invoice for C-001 — Acme shown.'));
    await u.click(button('Unpaid'));
    await screen.findByText('INV-000001');
    expect(queries(calls)).toEqual([
      { status: 'paid', customer_id: A },
      { status: 'paid', customer_id: A },
      { status: 'unpaid', customer_id: A },
    ]);
    await waitFor(() => expect(nav.replace.mock.calls.map((c) => c[0])).toEqual([`/invoices?customer_id=${A}&status=paid`, `/invoices?customer_id=${A}`]));
  });

  it('the count of invoices credited in full: the words follow the invoices, one or more', async () => {
    const credited = (n: number) => inv(n, { credited_in_full: true, amount_due: '0.0000' });
    stubFetch([json(200, page([credited(1)])), json(200, page([inv(3)])), json(200, page([credited(1), credited(2)]))]);
    const u = userEvent.setup();
    render(list());
    await u.click(button('Credited'));
    await waitFor(() => expect(region()).toHaveTextContent('1 invoice credited in full for C-001 — Acme shown.'));
    await u.click(button('Unpaid'));
    await screen.findByText('INV-000003');
    await u.click(button('Credited'));
    await waitFor(() => expect(region()).toHaveTextContent('2 invoices credited in full for C-001 — Acme shown.'));
  });

  it('after Show all invoices is pressed, a late status answer writes no address', async () => {
    const late = held();
    const calls = stubFetch([late.reply]);
    const u = userEvent.setup();
    render(list());
    await u.click(button('Void'));
    await waitFor(() => expect(calls).toHaveLength(1));
    await u.click(screen.getByRole('link', { name: 'Show all invoices' }));
    await act(async () => late.release(json(200, page([inv(2, { status: 'void', amount_due: '0.0000' })]))));
    await screen.findByText('INV-000002');
    expect(nav.replace).not.toHaveBeenCalled();
  });

  // The search looks inside one status, so "no invoice number starts with …" was false when the number was another status's.
  it.each([
    ['unpaid', 'No invoice that is unpaid has a number starting with “INV-9”.'],
    ['paid', 'No invoice that is paid has a number starting with “INV-9”.'],
    ['credited', 'No invoice that is credited in full has a number starting with “INV-9”.'],
    ['void', 'No invoice that is void has a number starting with “INV-9”.'],
  ] as const)('the whole register, a search with no match in %s names the status', async (segment, sentence) => {
    stubFetch([json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    render(list({ party: undefined, initialSegment: segment }));
    await u.type(screen.getByRole('searchbox'), 'INV-9');
    expect(await screen.findByText(sentence, { selector: 'p' }, { timeout: 2000 })).toBeInTheDocument();
  });
});
