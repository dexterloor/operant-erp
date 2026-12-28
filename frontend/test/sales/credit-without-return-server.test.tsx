import { render } from '@testing-library/react';
import { isValidElement, type ReactElement } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';

// Credit without a return, the server half of `/invoices/[id]/credit` and the invoice page's boolean for its link. `serverRead()` returns
// a recording `Read`, and the loaders aren't mocked, so every read passes through it. Each test names its plant.

const INVOICE = 'a7b2c3d4-0000-4000-8000-000000000001';
const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';

type Answer = { kind: 'ok'; body: unknown } | { kind: 'session-ended' | 'forbidden' | 'not-found' | 'server-error' | 'unreachable' };
const v = vi.hoisted(() => ({
  codes: [] as string[],
  recorded: [] as { op: string; params?: Readonly<Record<string, string>>; query?: string }[],
  answer: null as null | ((op: string) => Answer),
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
  useRouter: () => ({ push: () => {}, replace: () => {}, refresh: () => {} }),
  usePathname: () => '/invoices/x/credit',
}));
vi.mock('@/lib/bff/server/reads', () => ({
  serverRead: () => async (op: string, req: { params?: Readonly<Record<string, string>>; query?: URLSearchParams } = {}) => {
    v.recorded.push({ op, params: req.params, query: req.query?.toString() });
    return v.answer!(op);
  },
}));

const { default: CreditRoute, generateMetadata } = await import('@/app/(app)/invoices/[id]/credit/page');
const { default: InvoiceRoute } = await import('@/app/(app)/invoices/[id]/page');
const { CreditWithoutReturnPage } = await import('@/app/(app)/invoices/[id]/credit/CreditWithoutReturnPage');
const { InvoicesDenied } = await import('@/app/(app)/invoices/InvoiceStates');

const invoice = (over: Record<string, unknown> = {}) => ({
  id: INVOICE,
  invoice_number: 'INV-000001',
  status: 'issued',
  total_amount: '30.0000',
  currency_code: 'GBP',
  issued_at: '2026-03-04T11:00:00Z',
  due_at: '2026-04-03T11:00:00Z',
  paid_at: null,
  paid_by: null,
  fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' },
  customer: { id: 'f1b2c3d4-0000-4000-8000-000000000001', code: 'C-001', name: 'Acme Ltd' },
  amount_credited: '0.0000',
  amount_due: '30.0000',
  credited_in_full: false,
  ...over,
});
const item = { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'SKU-1', name: 'Bolt' };
const line = {
  id: 'a1b2c3d4-0000-4000-8000-000000000001',
  fulfilment_line: { id: 'f1000000-0000-4000-8000-000000000001', sales_order_line: { id: 's1', line_number: 1 }, inventory_item: item, quantity: '4.000000' },
  inventory_item: item,
  quantity_billed: '4.000000',
  unit_price: '7.5000',
  amount_billed: '30.0000',
  quantity_credited: '0.000000',
  amount_credited: '0.0000',
  unit_of_measure_code: 'KG',
};
/** The same order line's other part, from another location. */
const otherPart = { ...line, id: 'a1b2c3d4-0000-4000-8000-000000000002', fulfilment_line: { ...line.fulfilment_line, id: 'f1000000-0000-4000-8000-000000000002' } };
const shippedLine = (id: string, code: string) => ({ id, sales_order_line: { id: 's1', line_number: 1 }, inventory_item: item, quantity: '4.000000', storage_location: { id: `bin-${code}`, code }, unit_of_measure_code: 'KG' });
const shipment = {
  id: SHIPMENT,
  fulfilment_number: 'FUL-000003',
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: { id: 'd1', order_number: 'SO-000001' },
  shipped_by: { id: 'u', display_name: 'Wanda Warehouse' },
  lines: [shippedLine(line.fulfilment_line.id, 'A-01'), shippedLine(otherPart.fulfilment_line.id, 'B-02')],
};
const page = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
const defaultAnswer = (op: string): Answer => {
  if (op === 'GetInvoice') return { kind: 'ok', body: invoice() };
  if (op === 'ListInvoiceLines') return { kind: 'ok', body: page([line]) };
  if (op === 'ListCreditNotes' || op === 'ListSalesReturns') return { kind: 'ok', body: page([]) };
  return { kind: 'server-error' };
};
const answering = (changed: Readonly<Record<string, Answer>>) => {
  v.answer = (op) => changed[op] ?? defaultAnswer(op);
};
const NEEDED = ['credit_note.adjust', 'invoice.view'];
const roleCodes = (name: string) => [...ROLES.find((r) => r.name === name && r.is_system)!.permission_codes];

beforeEach(() => {
  v.recorded = [];
  v.answer = defaultAnswer;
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
const props = (el: ReactElement) => el.props as Record<string, unknown>;
const credit = async (codes: string[], id = INVOICE) => {
  v.codes = codes;
  return element(await CreditRoute({ params: Promise.resolve({ id }) }));
};

describe('/invoices/[id]/credit — gates before any read', () => {
  // Plants: read first → red; check the reads before the write → red.
  it('the first gate the viewer fails is named, the write first, and nothing is read', async () => {
    for (const [codes, operation] of [[[], 'IssueAdjustmentCreditNote'], [['invoice.view', 'credit_note.issue'], 'IssueAdjustmentCreditNote'], [['credit_note.adjust'], 'GetInvoice']] as const) {
      const el = await credit([...codes]);
      expect(el.type).toBe(InvoicesDenied);
      expect(props(el).operation).toBe(operation);
    }
    expect(v.recorded).toEqual([]);
    render(await credit([]));
    expect(document.body.textContent).toContain('Issue credit notes without a return');
  });

  // Plants: drop `resource` → red; pass it always → red; check the reads before the write → red.
  it('names crediting without a return when that is what is missing, and invoices when those are', async () => {
    const heading = async (codes: string[]) => {
      const view = render(await credit(codes));
      const text = view.container.querySelector('h1')!.textContent;
      view.unmount();
      return text;
    };
    const action = "You don't have access to crediting without a return.";
    const invoices = "You don't have access to invoices.";
    const finance = roleCodes('finance');
    expect(finance).toContain('invoice.view');
    expect(finance).not.toContain('credit_note.adjust');
    expect(await heading(finance)).toBe(action);
    expect(await heading([])).toBe(action);
    expect(await heading(['credit_note.adjust'])).toBe(invoices);
    expect(v.recorded).toEqual([]);
    answering({ GetInvoice: { kind: 'forbidden' } });
    expect(await heading(NEEDED)).toBe(invoices);
  });

  // Plant: give the link to everyone who sees the invoice → red.
  it('of the default roles only the owner opens it, and only the owner’s invoice page has the link', async () => {
    const may: Record<string, boolean[]> = {};
    for (const role of ROLES.filter((r) => r.is_system)) {
      const codes = roleCodes(role.name);
      if (!codes.includes('invoice.view')) continue;
      v.codes = codes;
      const invoicePage = element(await InvoiceRoute({ params: Promise.resolve({ id: INVOICE }) }));
      may[role.name] = [(await credit(codes)).type === CreditWithoutReturnPage, props(invoicePage).canCreditWithoutReturn === true];
    }
    expect(may.owner).toEqual([true, true]);
    expect(Object.keys(may).length).toBeGreaterThan(2);
    expect(Object.entries(may).filter(([name, seen]) => name !== 'owner' && seen.some(Boolean))).toEqual([]);
  });

  it('a non-record id is ST-5 without a read; a 404 is ST-5; a 403 is ST-4b; a 401 goes to the session-ended notice and back here', async () => {
    expect(await caught(credit(NEEDED, 'not-an-id'))).toBeInstanceOf(NotFoundThrown);
    expect(v.recorded).toEqual([]);
    answering({ GetInvoice: { kind: 'not-found' } });
    expect(await caught(credit(NEEDED))).toBeInstanceOf(NotFoundThrown);
    answering({ GetInvoice: { kind: 'forbidden' } });
    expect((await credit(NEEDED)).type).toBe(InvoicesDenied);
    for (const op of ['GetInvoice', 'ListInvoiceLines', 'ListCreditNotes', 'ListSalesReturns']) {
      answering({ [op]: { kind: 'session-ended' } });
      const e = await caught(credit([...NEEDED, 'sales_return.view']));
      expect(e, op).toBeInstanceOf(Redirected);
      expect((e as Redirected).to, op).toContain(encodeURIComponent(`/invoices/${INVOICE}/credit`));
    }
  });
});

describe('/invoices/[id]/credit — the reads and what crosses', () => {
  // Plants: read the returns without the permission → red; ask for the creditable ones only → red.
  it('the invoice, then its lines, its credit notes and, with the permission, every return of the shipment', async () => {
    const el = await credit([...NEEDED, 'sales_return.view']);
    expect(el.type).toBe(CreditWithoutReturnPage);
    expect(ops()[0]).toBe('GetInvoice');
    expect(ops().slice(1).sort()).toEqual(['ListCreditNotes', 'ListInvoiceLines', 'ListSalesReturns']);
    expect(v.recorded.find((r) => r.op === 'ListSalesReturns')!.query).toBe(`fulfilment_id=${SHIPMENT}&limit=200`);
    expect(new URLSearchParams(v.recorded.find((r) => r.op === 'ListCreditNotes')!.query).get('invoice_id')).toBe(INVOICE);
    expect(Object.keys(props(el)).sort()).toEqual(['canListReturns', 'canOpenCreditNote', 'canOpenReturn', 'canOpenShipment', 'form', 'invoice']);
    expect(props(el)).toMatchObject({ canListReturns: true, canOpenCreditNote: true, form: { lines: [{ id: line.id }], creditNotes: { kind: 'ok' }, returns: { kind: 'ok', items: [], complete: true } } });
    v.recorded = [];
    const without = await credit(NEEDED);
    expect(ops()).not.toContain('ListSalesReturns');
    expect(props(without)).toMatchObject({ canListReturns: false, canOpenReturn: false, form: { returns: null } });
  });

  const IN_PARTS: Readonly<Record<string, Answer>> = { ListInvoiceLines: { kind: 'ok', body: page([line, otherPart]) }, GetFulfilment: { kind: 'ok', body: shipment } };
  const OPENS_SHIPMENT = [...NEEDED, 'fulfilment.view', 'inventory_item.view'];
  const shippedFrom = async (codes: string[]) => (props(await credit(codes)).form as { shippedFrom: unknown }).shippedFrom;
  // Plants: read it for every invoice → red; read it without the shipment page's permissions → red; pass the shipment on → red.
  it('the shipment is read only for an order line in several parts, and only for who may open its page; just the codes cross', async () => {
    expect(await shippedFrom(OPENS_SHIPMENT)).toBeNull();
    expect(ops()).not.toContain('GetFulfilment');
    answering(IN_PARTS);
    for (const codes of [NEEDED, [...NEEDED, 'fulfilment.view'], [...NEEDED, 'inventory_item.view', 'storage_location.view']]) expect(await shippedFrom(codes), codes.join()).toBeNull();
    expect(ops()).not.toContain('GetFulfilment');
    const el = await credit(OPENS_SHIPMENT);
    expect(v.recorded.filter((x) => x.op === 'GetFulfilment')).toEqual([{ op: 'GetFulfilment', params: { id: SHIPMENT }, query: undefined }]);
    expect(props(el).form).toMatchObject({ shippedFrom: { [line.fulfilment_line.id]: 'A-01', [otherPart.fulfilment_line.id]: 'B-02' } });
    expect(JSON.stringify(props(el))).not.toMatch(/Wanda|bin-A-01|SO-000001/);
  });
  // Plant: treat it like the other reads → red.
  it('whatever happens to that read, the page opens with its lines', async () => {
    for (const kind of ['session-ended', 'forbidden', 'not-found', 'server-error', 'unreachable'] as const) {
      answering({ ...IN_PARTS, GetFulfilment: { kind } });
      const el = await credit(OPENS_SHIPMENT);
      expect(el.type, kind).toBe(CreditWithoutReturnPage);
      expect(props(el).form, kind).toMatchObject({ lines: [{ id: line.id }, { id: otherPart.id }], shippedFrom: null });
    }
  });

  // Plant: read the lines for every invoice → red.
  it('an invoice that takes no credit: nothing more is read, and no form crosses', async () => {
    for (const over of [{ status: 'paid', paid_at: '2026-03-20T09:00:00Z', paid_by: { id: 'u', display_name: 'Uma' } }, { status: 'void' }, { credited_in_full: true, amount_due: '0.0000', amount_credited: '30.0000' }]) {
      v.recorded = [];
      answering({ GetInvoice: { kind: 'ok', body: invoice(over) } });
      const el = await credit([...NEEDED, 'sales_return.view']);
      expect(ops()).toEqual(['GetInvoice']);
      expect(props(el).form).toBeNull();
    }
  });

  // Plant: open the form without the lines → red.
  it('no form without the lines; a failure of the credit notes or the returns is passed on for the page to say', async () => {
    answering({ ListInvoiceLines: { kind: 'server-error' } });
    expect(await caught(credit(NEEDED))).toBeInstanceOf(Error);
    answering({ ListCreditNotes: { kind: 'server-error' }, ListSalesReturns: { kind: 'unreachable' } });
    expect(props(await credit([...NEEDED, 'sales_return.view'])).form).toMatchObject({ creditNotes: { kind: 'server-error' }, returns: { kind: 'unreachable' } });
  });

  it('the title names the invoice for who may open the page, and only then (plant: read before the gates → red)', async () => {
    const title = async (codes: string[], id = INVOICE) => {
      v.codes = codes;
      return (await generateMetadata({ params: Promise.resolve({ id }) })).title;
    };
    // The page's own action when that's what is missing. Plant: ignore the reason → red.
    expect(await title(roleCodes('finance'))).toBe('Credit without a return');
    expect(await title([])).toBe('Credit without a return');
    expect(await title(['credit_note.adjust'])).toBe('Invoices');
    expect(await title(NEEDED, 'not-an-id')).toBe('Invoices');
    expect(v.recorded).toEqual([]);
    expect(await title(NEEDED)).toBe('Credit INV-000001 without a return');
  });
});
