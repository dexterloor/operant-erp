import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/purchase-orders/x', useSearchParams: () => new URLSearchParams() }));
import { NewPurchaseOrderPage } from '@/app/(app)/purchase-orders/new/NewPurchaseOrderPage';
import { PurchaseOrderPage, type PurchaseOrderPageProps } from '@/app/(app)/purchase-orders/[id]/PurchaseOrderPage';
import { PurchaseOrdersList } from '@/app/(app)/purchase-orders/PurchaseOrdersList';
import { OrderHeaderForm } from '@/components/purchasing/OrderHeaderForm';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { PurchaseOrder, UpdatePurchaseOrderInput } from '@/lib/api/purchasing';
import type { LinesLoad, WarehouseChoice } from '@/lib/purchasing/load';
import type { SaveOrderResult } from '@/lib/purchasing/results';
import { VIEWER_ID, held, json, page, problem, renderWired, stubFetch } from './harness';

// Expected delivery (docs/design/expected-date-design.md Revision 1): a calendar day, stored as noon UTC, set on New purchase order
// and on a draft. jsdom's date field never reports half a date, so `validity.badInput` is planted (`half`); a real browser's events
// were measured for the design: typing half a date sends no change event, only key events.

afterEach(() => {
  vi.unstubAllGlobals();
  for (const f of Object.values(nav)) f.mockClear();
});

const OID = 'd1b2c3d4-0000-4000-8000-000000000001';
const W1: WarehouseChoice = { id: 'c1b2c3d4-0000-4000-8000-0000000000b1', code: 'MAIN', name: 'Main warehouse' };
const W2: WarehouseChoice = { id: 'c1b2c3d4-0000-4000-8000-0000000000b2', code: 'EAST', name: 'East depot' };
const DRAFT: PurchaseOrder = {
  id: OID,
  order_number: 'PO-000001',
  status: 'draft',
  supplier: { id: 'c1b2c3d4-0000-4000-8000-0000000000a1', name: 'Acme Supplies' },
  warehouse: { id: W1.id, name: W1.name },
  currency_code: 'GBP',
  total_amount: '0.0000',
  ordered_at: null,
  expected_at: null,
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Bea Buyer' },
  archived_at: null,
  version: 1,
};
/** Late on the 28th in UTC: already the 29th in the viewer's zone (the harness's), and not the noon this app stores. */
const LATE = '2026-12-28T23:30:00Z';
const DATED: PurchaseOrder = { ...DRAFT, expected_at: LATE };
const NOON = (day: string) => `${day}T12:00:00Z`;
const LINES: LinesLoad = { kind: 'ok', lines: [], nextCursor: null, orderVersion: 1 };
const HINT = "One date for the whole order. It can still be changed after approval, until the order is received in full or cancelled.";
const NOT_WHOLE = 'Enter a full date that exists, or clear it.';
const YEAR = 'Enter a year from 2000 to 2099.';

const show = (over: Partial<PurchaseOrderPageProps> = {}) =>
  renderWired(<PurchaseOrderPage order={DRAFT} lines={LINES} viewerId={VIEWER_ID} canRestore canReadLines canOpenSupplier={false} canOpenWarehouse={false} canOpenItem={false} canApprove edit={{ warehouses: { kind: 'ok', warehouses: [W1, W2] } }} {...over} />);
const date = () => screen.getByLabelText<HTMLInputElement>('Expected delivery (optional)');
const deliverTo = () => screen.getByRole('combobox', { name: 'Deliver to' });
const button = (name: string) => screen.getByRole('button', { name });
const pick = (day: string) => fireEvent.change(date(), { target: { value: day } });
/** Half a date is typed (or finished): no change event, a key event, and the browser's own `badInput`. */
const half = (on = true) => {
  Object.defineProperty(date(), 'validity', { configurable: true, value: { badInput: on } });
  fireEvent.keyUp(date(), { key: '2' });
};
const says = (text: string) => expect(date()).toHaveAccessibleDescription(expect.stringContaining(text));
const body = (c: { body: string | null } | undefined) => JSON.parse(c!.body!) as unknown;
const saved = (order: PurchaseOrder) => [json(200, order), json(200, order), json(200, page([]))];
const isSaved = () => waitFor(() => expect(document.querySelector('section > [role="status"]')).toHaveTextContent('PO-000001 was saved.'));

describe('a draft: Expected delivery', () => {
  it('shows the stored day in UTC, whatever its time and the viewer’s zone; nothing to save', () => {
    show({ order: DATED });
    expect(date()).toHaveValue('2026-12-28');
    says(`28 Dec 2026. ${HINT}`);
    expect(date()).toHaveAttribute('min', '2000-01-01');
    expect(date()).toHaveAttribute('max', '2099-12-31');
    expect(button('Save')).toHaveAccessibleDescription('Nothing to save.');
  });

  it('a chosen day is sent alone, as noon UTC', async () => {
    const calls = stubFetch(saved({ ...DRAFT, expected_at: NOON('2027-01-05') }));
    show();
    pick('2027-01-05');
    says('5 Jan 2027.');
    await userEvent.click(button('Save'));
    await isSaved();
    expect(body(calls[0])).toEqual({ expected_at: '2027-01-05T12:00:00Z' });
    expect(date()).toHaveValue('2027-01-05');
    expect(button('Save')).toHaveAccessibleDescription('Nothing to save.');
  });

  it('a cleared day is sent as null', async () => {
    const calls = stubFetch(saved(DRAFT));
    show({ order: DATED });
    pick('');
    says('Not set.');
    await userEvent.click(button('Save'));
    await isSaved();
    expect(body(calls[0])).toEqual({ expected_at: null });
  });

  it('a warehouse Save never rewrites a time another program stored, even after the day was changed and put back', async () => {
    const calls = stubFetch(saved({ ...DATED, warehouse: { id: W2.id, name: W2.name } }));
    show({ order: DATED });
    pick('2026-12-30');
    pick('2026-12-28');
    expect(button('Save')).toHaveAccessibleDescription('Nothing to save.');
    await userEvent.selectOptions(deliverTo(), W2.id);
    await userEvent.click(button('Save'));
    await isSaved();
    expect(body(calls[0])).toEqual({ warehouse_id: W2.id });
  });

  it('half a date: the line says so, Approve waits, and Save sends nothing and asks for a whole one', async () => {
    const calls = stubFetch([]);
    show();
    half();
    says('Not a date yet.');
    expect(button('Save')).not.toHaveAccessibleDescription('Nothing to save.');
    expect(button('Approve')).toHaveAccessibleDescription("Save or undo your changes to this order's details before approving.");
    await userEvent.click(button('Save'));
    says(NOT_WHOLE);
    expect(date()).toHaveFocus();
    expect(calls).toEqual([]);
    half(false);
    expect(date()).not.toHaveAccessibleDescription(expect.stringContaining(NOT_WHOLE));
    expect(button('Save')).toHaveAccessibleDescription('Nothing to save.');
    expect(button('Approve')).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('half a date with a changed warehouse: the warehouse is not saved without it, and undoing one leaves the other unsaved', async () => {
    const calls = stubFetch([]);
    show();
    await userEvent.selectOptions(deliverTo(), W2.id);
    half();
    await userEvent.click(button('Save'));
    expect(calls).toEqual([]);
    says(NOT_WHOLE);
    await userEvent.selectOptions(deliverTo(), W1.id);
    expect(button('Approve')).toHaveAttribute('aria-disabled', 'true');
  });

  it('every day a year passes through while it is typed is drawn, and one outside 2000 to 2099 is refused only on Save', async () => {
    const calls = stubFetch([]);
    show();
    for (const day of ['0002-12-28', '0020-12-28', '0202-12-28']) {
      pick(day);
      says("The year isn't from 2000 to 2099.");
    }
    expect(screen.queryByText(YEAR)).toBeNull();
    await userEvent.click(button('Save'));
    says(YEAR);
    expect(date()).toHaveFocus();
    expect(calls).toEqual([]);
    pick('2026-12-28');
    expect(date()).not.toHaveAccessibleDescription(expect.stringContaining(YEAR));
  });

  it('a stored day outside those years is shown, and does not stop another change', async () => {
    const calls = stubFetch(saved({ ...DRAFT, warehouse: { id: W2.id, name: W2.name }, expected_at: NOON('1999-12-31') }));
    show({ order: { ...DRAFT, expected_at: NOON('1999-12-31') } });
    says('31 Dec 1999.');
    await userEvent.selectOptions(deliverTo(), W2.id);
    await userEvent.click(button('Save'));
    await isSaved();
    expect(body(calls[0])).toEqual({ warehouse_id: W2.id });
  });

  it('a date changed after the press is kept, and keeps the focus, when the answer arrives', async () => {
    const patch = held();
    const [first, ...rest] = saved({ ...DRAFT, expected_at: NOON('2027-01-05') });
    stubFetch([patch.reply, ...rest]);
    show();
    pick('2027-01-05');
    await userEvent.click(button('Save'));
    date().focus();
    pick('2027-01-09');
    await act(async () => patch.release(first!));
    await isSaved();
    expect(date()).toHaveValue('2027-01-09');
    expect(date()).toHaveFocus();
    expect(button('Save')).not.toHaveAccessibleDescription('Nothing to save.');
  });

  it('the server’s sentence about the date shows beside it, focused', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/expected_at', code: 'invalid', message: 'This date is refused.' }] })]);
    show();
    pick('2027-01-05');
    await userEvent.click(button('Save'));
    await waitFor(() => says('This date is refused.'));
    await waitFor(() => expect(date()).toHaveFocus());
  });
});

/** The form alone, so that what is served, and when Save answers, are the test's to choose. */
describe('a draft: the two fields together', () => {
  const at = (day: string | null, over: Partial<PurchaseOrder> = {}): PurchaseOrder => ({ ...DRAFT, expected_at: day === null ? null : NOON(day), ...over });
  const IN_W2 = { warehouse: { id: W2.id, name: W2.name } };
  const form = (first: PurchaseOrder) => {
    const reports: boolean[] = [];
    let answer!: (r: SaveOrderResult) => void;
    const save = vi.fn<(changes: UpdatePurchaseOrderInput) => Promise<SaveOrderResult>>(() => new Promise((res) => (answer = res)));
    const heading = createRef<HTMLHeadingElement>();
    const ui = (order: PurchaseOrder) => (
      <TooltipProvider>
        <h1 tabIndex={-1} ref={heading}>
          PO-000001
        </h1>
        <OrderHeaderForm order={order} warehouses={{ kind: 'ok', warehouses: [W1, W2] }} reloadWarehouses={async () => ({ kind: 'unreachable' })} save={save} editCode={null} warehousesViewCode={null} supplier={null} deliverTo="" announce={() => {}} fallbackFocusRef={heading} onSaved={() => {}} onRefusedStale={() => {}} onDirtyChange={(d) => reports.push(d)} />
      </TooltipProvider>
    );
    const v = render(ui(first));
    /** Save's own order of events: the re-read order is shown while the press is still out, then it answers. */
    const answered = async (order: PurchaseOrder) => {
      v.rerender(ui(order));
      await act(async () => answer({ kind: 'saved', order, sentAsOf: 1 }));
    };
    return { reports, save, heading, serve: (order: PurchaseOrder) => v.rerender(ui(order)), answered };
  };
  const last = (reports: boolean[]) => reports[reports.length - 1];

  it('a changed date still counts after Deliver to is changed and put back', async () => {
    const f = form(at('2026-12-28'));
    pick('2026-12-30');
    await userEvent.selectOptions(deliverTo(), W2.id);
    f.reports.length = 0;
    await userEvent.selectOptions(deliverTo(), W1.id);
    expect(f.reports).not.toContain(false);
    pick('2026-12-28');
    expect(last(f.reports)).toBe(false);
  });

  it('a newly served day is taken, with its error gone; the same day served again leaves the typed one', async () => {
    const f = form(at('2026-12-28'));
    pick('0002-12-28');
    await userEvent.click(button('Save'));
    says(YEAR);
    f.serve(at('2026-12-28', { total_amount: '5.0000' }));
    expect(date()).toHaveValue('0002-12-28');
    f.serve(at('2027-02-01'));
    expect(date()).toHaveValue('2027-02-01');
    expect(date()).not.toHaveAccessibleDescription(expect.stringContaining(YEAR));
  });

  it('a half date is replaced by a newly served day: a new field, with the focus only if the old one had it', () => {
    const f = form(at(null));
    const old = date();
    old.focus();
    half();
    f.serve(at('2027-02-01'));
    expect(date()).not.toBe(old);
    expect(date()).toHaveValue('2027-02-01');
    expect(date()).toHaveFocus();
    says('1 Feb 2027.');
    half();
    act(() => date().blur());
    f.serve(at('2027-02-02'));
    expect(date()).toHaveValue('2027-02-02');
    expect(document.body).toHaveFocus();
  });

  it('half a date typed after pressing Save on a cleared one is kept, in the same field, with the focus', async () => {
    const f = form(at('2026-12-28'));
    pick('');
    await userEvent.click(button('Save'));
    expect(f.save).toHaveBeenCalledWith({ expected_at: null });
    const field = date();
    field.focus();
    half();
    await f.answered(at(null));
    expect(date()).toBe(field);
    expect(field).toHaveFocus();
    says('Not a date yet.');
    expect(last(f.reports)).toBe(true);
  });

  it('a warehouse changed after pressing Save is kept, with the focus; one left alone follows, and the focus goes to the heading', async () => {
    const f = form(at(null));
    await userEvent.selectOptions(deliverTo(), W2.id);
    await userEvent.click(button('Save'));
    await userEvent.selectOptions(deliverTo(), W1.id);
    deliverTo().focus();
    await f.answered(at(null, IN_W2));
    expect(deliverTo()).toHaveValue(W1.id);
    expect(deliverTo()).toHaveFocus();
    await userEvent.click(button('Save'));
    expect(f.save).toHaveBeenLastCalledWith({ warehouse_id: W1.id });
    await f.answered(at(null));
    expect(f.heading.current).toHaveFocus();
  });

  it('leaving the field reads it too', () => {
    form(at(null));
    Object.defineProperty(date(), 'validity', { configurable: true, value: { badInput: true } });
    act(() => date().focus());
    act(() => date().blur());
    says('Not a date yet.');
  });

  it('Enter before the key that would have said so: half a date is refused and stays refused; a cleared one sends nothing', async () => {
    const f = form(at(null));
    Object.defineProperty(date(), 'validity', { configurable: true, value: { badInput: true } });
    fireEvent.submit(date().form!);
    says(NOT_WHOLE);
    says('Not a date yet.');
    fireEvent.keyUp(date(), { key: '2' });
    says(NOT_WHOLE);
    Object.defineProperty(date(), 'validity', { configurable: true, value: { badInput: false } });
    fireEvent.submit(date().form!);
    expect(f.save).not.toHaveBeenCalled();
    says('Not set.');
  });
});

describe('Expected delivery elsewhere', () => {
  it('an approved order shows the day under Order, with no time and no field', () => {
    show({ order: { ...DATED, status: 'ordered', ordered_at: '2026-12-01T09:00:00Z' } });
    const value = screen.getByText('28 Dec 2026');
    expect(value.tagName).toBe('TIME');
    expect(value).toHaveAttribute('dateTime', '2026-12-28');
    expect(value.closest('dd')!.previousElementSibling).toHaveTextContent('Expected');
    expect(screen.queryByLabelText('Expected delivery (optional)')).toBeNull();
  });

  it('someone who can’t edit the draft reads it as text; a draft with the field doesn’t say it twice', () => {
    const a = show({ order: DATED, edit: null });
    expect(screen.getByText('28 Dec 2026')).toBeInTheDocument();
    a.unmount();
    show({ order: DATED });
    expect(screen.queryByText('28 Dec 2026')).toBeNull();
  });

  it('the list shows the same day', () => {
    renderWired(<PurchaseOrdersList initial={{ kind: 'ok', items: [{ ...DATED, status: 'ordered', ordered_at: '2026-12-01T09:00:00Z' }], nextCursor: null, previousCursor: null, tenantHasRows: true }} />);
    expect(within(screen.getByRole('table')).getByText('28 Dec 2026')).toBeInTheDocument();
  });
});

describe('/purchase-orders/new: Expected delivery', () => {
  const SUPPLIER = { id: 'c1b2c3d4-0000-4000-8000-0000000000a1', code: 'ACME', name: 'Acme Supplies', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
  const open = () => renderWired(<NewPurchaseOrderPage warehouses={{ kind: 'ok', warehouses: [W1, W2] }} />);
  const fill = async () => {
    await userEvent.click(button('Choose a supplier'));
    await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Choose ACME' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.selectOptions(deliverTo(), W1.id);
  };
  const create = () => userEvent.click(button('Create purchase order'));

  it('a chosen day goes with the create as noon UTC', async () => {
    const calls = stubFetch([json(200, page([SUPPLIER])), json(201, DRAFT)]);
    open();
    await fill();
    pick('2026-12-28');
    says('28 Dec 2026.');
    await create();
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(body(calls[1])).toEqual({ supplier_id: SUPPLIER.id, warehouse_id: W1.id, currency_code: 'GBP', expected_at: '2026-12-28T12:00:00Z' });
  });

  it('half a date, or a year outside 2000 to 2099, sends nothing, and is said together with what is missing', async () => {
    const calls = stubFetch([json(200, page([SUPPLIER]))]);
    open();
    Object.defineProperty(date(), 'validity', { configurable: true, value: { badInput: true } });
    await create();
    says(NOT_WHOLE);
    says('Not a date yet.');
    fireEvent.keyUp(date(), { key: '2' });
    says(NOT_WHOLE);
    expect(screen.getByText('Choose a supplier.')).toBeInTheDocument();
    expect(date()).not.toHaveFocus();
    await fill();
    await create();
    expect(date()).toHaveFocus();
    half(false);
    pick('0026-12-28');
    await create();
    says(YEAR);
    expect(calls.filter((c) => c.method === 'POST')).toEqual([]);
  });
});
