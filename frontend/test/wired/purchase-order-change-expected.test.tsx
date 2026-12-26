import { createRef } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: nav.refresh }), usePathname: () => '/purchase-orders/x' }));
import { PurchaseOrderPage, type PurchaseOrderPageProps } from '@/app/(app)/purchase-orders/[id]/PurchaseOrderPage';
import { ChangeExpectedDialog, type ChangeExpectedDialogProps } from '@/components/purchasing/ChangeExpectedDialog';
import type { PurchaseOrder } from '@/lib/api/purchasing';
import type { LinesLoad } from '@/lib/purchasing/load';
import { VIEWER_ID, held, json, page, problem, refused, renderWired, stubFetch, textsOf } from './harness';

// Changing the expected delivery of an approved order (docs/session13/supplier-delay-design.md §14). The page, the request and the
// re-reads are the real ones. The viewer's zone is UTC+14, where a day stored as noon UTC is already the next one.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const OID = 'd1b2c3d4-0000-4000-8000-000000000001';
const NOON = (day: string) => `${day}T12:00:00Z`;
const ORDERED: PurchaseOrder = {
  id: OID,
  order_number: 'PO-000001',
  status: 'ordered',
  supplier: { id: 'c1b2c3d4-0000-4000-8000-0000000000a1', name: 'Acme Supplies' },
  warehouse: { id: 'c1b2c3d4-0000-4000-8000-0000000000b1', name: 'Main warehouse' },
  currency_code: 'GBP',
  total_amount: '25.0000',
  ordered_at: '2026-03-05T09:00:00Z',
  expected_at: NOON('2027-01-10'),
  created_by: { id: 'e1b2c3d4-0000-4000-8000-000000000001', display_name: 'Bea Buyer' },
  archived_at: null,
  version: 3,
};
const MOVED: PurchaseOrder = { ...ORDERED, expected_at: NOON('2027-01-20'), version: 4 };
const LINES: LinesLoad = { kind: 'ok', lines: [], nextCursor: null, orderVersion: 3 };
const LINES_REPLY = () => json(200, page([]));
const CODE = 'purchase_order.changed_since_read';
const STALE = () => refused(CODE, "This purchase order has changed since you last checked it, so its expected delivery hasn't been changed. Check it again before you change it.");
const NOT_AWAITING = () => refused('purchase_order.is_awaiting_delivery', "This purchase order has been received in full, so its expected delivery can't be changed.");

const show = (over: Partial<PurchaseOrderPageProps> = {}) =>
  renderWired(<PurchaseOrderPage order={ORDERED} lines={LINES} viewerId={VIEWER_ID} canRestore canReadLines canOpenSupplier={false} canOpenWarehouse={false} canOpenItem={false} canChangeExpected {...over} />);
const URL = `/bff/api/purchase-orders/${OID}`;
const action = () => screen.getByRole('button', { name: 'Change expected delivery' });
const noAction = () => screen.queryByRole('button', { name: 'Change expected delivery' });
const dialog = () => screen.getByRole('dialog');
const press = (name: string) => userEvent.click(within(dialog()).getByRole('button', { name }));
const buttons = () => within(dialog()).getAllByRole('button').map((b) => b.textContent);
const date = () => within(dialog()).getByLabelText<HTMLInputElement>('Expected delivery (optional)');
const pick = (day: string) => fireEvent.change(date(), { target: { value: day } });
const half = () => {
  Object.defineProperty(date(), 'validity', { configurable: true, value: { badInput: true } });
};
const says = (text: string) => expect(date()).toHaveAccessibleDescription(expect.stringContaining(text));
const region = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const h1 = () => screen.getByRole('heading', { level: 1 });
const fact = () => screen.getByText('Expected delivery', { selector: 'dt' }).nextElementSibling!;
const sent = (c: { body: string | null } | undefined) => JSON.parse(c!.body!) as unknown;
const opened = async (over: Partial<PurchaseOrderPageProps> = {}) => {
  show(over);
  await userEvent.click(action());
};
/** The refusal inside the dialog has the focus; its heading and its words. */
const told = async (heading: string, body: string) => {
  const at = await within(dialog()).findByText(heading);
  await waitFor(() => expect(at.closest('[tabindex="-1"]')).toHaveFocus());
  expect(within(dialog()).getByText(body)).toBeInTheDocument();
};
const TELL = "The app doesn't tell Acme Supplies: agree the new day with them yourself.";
const LOST = "We can't tell whether the day was changed. Press Save to try again.";

describe('the button', () => {
  it('beside the day of an ordered or partly received order, for someone who may, whoever raised it', () => {
    for (const order of [ORDERED, { ...ORDERED, status: 'partially_received' }, { ...ORDERED, created_by: { id: VIEWER_ID, display_name: 'Me' } }]) {
      const { unmount } = show({ order });
      expect(within(fact() as HTMLElement).getByRole('button', { name: 'Change expected delivery' })).toBeEnabled();
      unmount();
    }
  });

  it('never without the permission, on a draft, a deleted, received or cancelled order, or without a version to send', () => {
    const cases: Partial<PurchaseOrderPageProps>[] = [
      { canChangeExpected: false },
      ...['draft', 'received', 'cancelled'].map((status) => ({ order: { ...ORDERED, status } })),
      { order: { ...ORDERED, archived_at: '2026-03-06T09:00:00Z' }, lines: null },
      { order: { ...ORDERED, version: undefined } as unknown as PurchaseOrder },
    ];
    for (const over of cases) {
      const { unmount } = show(over);
      expect(noAction()).toBeNull();
      unmount();
    }
  });
});

describe('the dialog', () => {
  it('names the order, the day it holds and what the app does not do; the field has the focus; Go back sends nothing', async () => {
    const calls = stubFetch([]);
    await opened();
    expect(dialog()).toHaveAccessibleName('Change the expected delivery of PO-000001?');
    expect(dialog()).toHaveAccessibleDescription(`Now: 10 Jan 2027. ${TELL}`);
    expect(date()).toHaveValue('2027-01-10');
    expect(date()).toHaveFocus();
    says("10 Jan 2027. One date for the whole order. Clear it if they can't say when.");
    expect(buttons()).toEqual(['Go back', 'Save']);
    await press('Go back');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(action()).toHaveFocus();
    expect(calls).toEqual([]);
  });

  it('the same day, no day, half a date and a year out of range: said on the field, which takes the focus, and nothing is sent', async () => {
    const calls = stubFetch([]);
    await opened();
    await press('Save');
    says('Choose a different day, or clear the date.');
    expect(date()).toHaveFocus();
    pick('0202-01-10');
    expect(date()).not.toHaveAccessibleDescription(expect.stringContaining('Choose a different day'));
    await press('Save');
    says('Enter a year from 2000 to 2099.');
    pick('');
    half();
    await press('Save');
    says('Enter a full date that exists, or clear it.');
    expect(date()).toHaveFocus();
    expect(calls).toEqual([]);
  });

  it('an order with no day: it says so, and Save asks for one', async () => {
    const calls = stubFetch([]);
    await opened({ order: { ...ORDERED, expected_at: null } });
    expect(dialog()).toHaveAccessibleDescription(`Now: not set. ${TELL}`);
    await press('Save');
    says('Choose a day.');
    expect(calls).toEqual([]);
  });

  it('a day outside 2000 to 2099 that another program set is shown as a day, not as a mistake', async () => {
    stubFetch([]);
    await opened({ order: { ...ORDERED, expected_at: NOON('2130-05-01') } });
    says('1 May 2130.');
  });

  it('saved: noon UTC with the version read, no key; the order and its lines are read again; the button has the focus; said once; one refresh', async () => {
    const calls = stubFetch([json(200, MOVED), json(200, MOVED), LINES_REPLY()]);
    await opened();
    const spoken = textsOf(region());
    pick('2027-01-20');
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls.map((c) => `${c.method} ${c.url.split('?')[0]}`)).toEqual([`POST ${URL}/expected-date-change`, `GET ${URL}`, `GET ${URL}/lines`]);
    expect(sent(calls[0])).toEqual({ expected_at: '2027-01-20T12:00:00Z', expected_version: 3 });
    expect(calls[0]!.headers.has('idempotency-key')).toBe(false);
    expect(fact()).toHaveTextContent('20 Jan 2027');
    expect(action()).toHaveFocus();
    await waitFor(() => expect(region()).toHaveTextContent('The expected delivery of PO-000001 is now 20 Jan 2027.'));
    expect(spoken.texts.filter((t) => t !== '')).toHaveLength(1);
    spoken.stop();
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('cleared: null is sent and it is now not set', async () => {
    const cleared = { ...MOVED, expected_at: null };
    const calls = stubFetch([json(200, cleared), json(200, cleared), LINES_REPLY()]);
    await opened();
    pick('');
    await press('Save');
    await waitFor(() => expect(region()).toHaveTextContent('The expected delivery of PO-000001 is now not set.'));
    expect(sent(calls[0])).toEqual({ expected_at: null, expected_version: 3 });
    expect(fact()).toHaveTextContent('Not set');
  });

  it('saved, but the order could not be read again: the saved day is shown, and the page says it may be out of date', async () => {
    stubFetch([json(200, MOVED), problem(500, 'internal'), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await waitFor(() => expect(fact()).toHaveTextContent('20 Jan 2027'));
    expect(await screen.findByText("We couldn't load this purchase order again, so what's shown may be out of date.")).toBeInTheDocument();
  });

  it('saved, and received in full before it was read again: the button is gone, so the page heading has the focus', async () => {
    stubFetch([json(200, MOVED), json(200, { ...MOVED, status: 'received' }), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await waitFor(() => expect(h1()).toHaveFocus());
    expect(noAction()).toBeNull();
  });

  it('while it is sent there is one request, no Go back, and Escape does nothing', async () => {
    const post = held();
    const calls = stubFetch([post.reply, json(200, MOVED), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    expect(buttons()).toHaveLength(1);
    expect(date()).toHaveAttribute('readonly');
    fireEvent.click(within(dialog()).getByRole('button'));
    await userEvent.keyboard('{Escape}');
    expect(dialog()).toBeInTheDocument();
    expect(calls).toHaveLength(1);
    await act(async () => post.release(json(200, MOVED)));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('changed since read: what it is now, the chosen day kept, and the next Save sends the new version', async () => {
    const now = { ...ORDERED, status: 'partially_received', expected_at: NOON('2027-01-15'), version: 7 };
    const calls = stubFetch([STALE(), json(200, now), LINES_REPLY(), json(200, { ...now, expected_at: NOON('2027-01-20'), version: 8 }), json(200, { ...now, expected_at: NOON('2027-01-20'), version: 8 }), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await told('This order has changed', "This order changed while you were looking at it. It's now partly received, expected 15 Jan 2027.");
    expect(dialog()).toHaveAccessibleDescription(`Now: 15 Jan 2027. ${TELL}`);
    expect(date()).toHaveValue('2027-01-20');
    await press('Save');
    await waitFor(() => expect(region()).toHaveTextContent('is now 20 Jan 2027.'));
    expect(sent(calls[3])).toEqual({ expected_at: '2027-01-20T12:00:00Z', expected_version: 7 });
  });

  it('changed since read, and the day was cleared: it says that none is set', async () => {
    stubFetch([STALE(), json(200, { ...ORDERED, expected_at: null, version: 5 }), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await told('This order has changed', "This order changed while you were looking at it. It's now ordered, with no expected delivery set.");
  });

  it.each([
    ['received', NOT_AWAITING, NOON('2027-01-20'), "This order is now received in full, so its expected delivery can't be changed any more. Its expected delivery is 20 Jan 2027."],
    ['cancelled', STALE, null, "This order is now cancelled, so its expected delivery can't be changed any more. It has no expected delivery set."],
  ] as const)('%s meanwhile: which, the day it holds, never "not saved", and only Close; then the page heading has the focus', async (status, answer, expected_at, body) => {
    const now = { ...ORDERED, status, expected_at, version: 5 };
    stubFetch([answer(), json(200, now), LINES_REPLY(), json(200, now), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await told('This order has changed', body);
    expect(within(dialog()).queryByText('Not saved')).toBeNull();
    expect(buttons()).toEqual(['Close']);
    expect(within(dialog()).queryByLabelText('Expected delivery (optional)')).toBeNull();
    await press('Close');
    await waitFor(() => expect(h1()).toHaveFocus());
  });

  it('changed since read, and it could not be read again: reload is asked for, and only Close is left', async () => {
    stubFetch([STALE(), problem(500, 'internal'), json(200, ORDERED), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await told('Not saved', "PO-000001 changed since this page was loaded, so this wasn't done. Reload the page to see where it stands.");
    expect(buttons()).toEqual(['Close']);
  });

  it('no answer: it can’t tell, the day is kept and Save sends the same again; Go back reads the order again', async () => {
    const calls = stubFetch([problem(500, 'internal'), () => { throw new TypeError('offline'); }, json(200, MOVED), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await waitFor(() => expect(within(dialog()).getByText(LOST)).toBeInTheDocument());
    await press('Save');
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(sent(calls[1])).toEqual(sent(calls[0]));
    await waitFor(() => expect(buttons()).toEqual(['Go back', 'Save']));
    await press('Go back');
    await waitFor(() => expect(fact()).toHaveTextContent('20 Jan 2027'));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalled());
  });

  /** Loses the first answer to a Save of 20 Jan. */
  const lose = async () => {
    await opened();
    pick('2027-01-20');
    await press('Save');
    await waitFor(() => expect(within(dialog()).getByText(LOST)).toBeInTheDocument());
  };
  const UNKNOWN = "We can't tell whether the day was changed.";

  it('after a lost answer the day from before can be chosen again and is sent; meanwhile no day is said to be the present one', async () => {
    const calls = stubFetch([problem(500, 'internal'), STALE(), json(200, MOVED), LINES_REPLY()]);
    await lose();
    expect(dialog()).toHaveAccessibleDescription(expect.stringContaining('Before you pressed Save: 10 Jan 2027.'));
    expect(dialog()).not.toHaveAccessibleDescription(expect.stringContaining('Now:'));
    pick('2027-01-10');
    await press('Save');
    await told('This order has changed', "This order changed while you were looking at it. It's now ordered, expected 20 Jan 2027.");
    expect(sent(calls[1])).toEqual({ expected_at: '2027-01-10T12:00:00Z', expected_version: 3 });
    expect(dialog()).toHaveAccessibleDescription(expect.stringContaining('Now: 20 Jan 2027.'));
    // Read again: the same day is refused here once more.
    pick('2027-01-20');
    await press('Save');
    says('Choose a different day, or clear the date.');
    expect(calls).toHaveLength(4);
  });

  it('half a date after a lost answer is said on the field, and the warning stays', async () => {
    stubFetch([problem(500, 'internal')]);
    await lose();
    half();
    await press('Save');
    says('Enter a full date that exists, or clear it.');
    expect(within(dialog()).getByText(LOST)).toBeInTheDocument();
  });

  it.each([
    ['records busy', () => [refused('transaction.contention', 'Nothing was saved; try again.')], 'This press changed nothing: some of the same records were being changed at the same moment. Try again.', ['Go back', 'Save']],
    ['permission lost', () => [problem(403, 'permission-denied', { required_permission: 'purchase_order.edit' })], 'Edit purchase orders', ['Go back', 'Save']],
    ['not found', () => [problem(404, 'not-found')], null, ['Close']],
    ['changed, and not read again', () => [STALE(), problem(500, 'internal')], 'This order changed while you were looking at it. Reload the page to see where it stands.', ['Close']],
  ] as const)('after a lost answer, %s: it can’t tell, and never "Not saved" or "this wasn’t done"', async (_, answers, words, left) => {
    stubFetch([problem(500, 'internal'), ...answers()]);
    await lose();
    await press('Save');
    const heading = await within(dialog()).findByText(UNKNOWN);
    await waitFor(() => expect(heading.closest('[tabindex="-1"]')).toHaveFocus());
    if (words !== null) expect(within(dialog()).getByText(words)).toBeInTheDocument();
    expect(dialog().textContent).not.toMatch(/Not saved|wasn't done|Nothing was saved/);
    expect(buttons()).toEqual(left);
  });

  it('records busy at the first press: "Not saved" with the server’s sentence, and Save stays', async () => {
    stubFetch([refused('transaction.contention', 'Nothing was saved; try again.')]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await told('Not saved', 'Nothing was saved; try again.');
    expect(buttons()).toEqual(['Go back', 'Save']);
  });

  it('changed twice while it is open: each time what it is now, and each Save sends the latest version read', async () => {
    const second = { ...ORDERED, expected_at: NOON('2027-01-15'), version: 7 };
    const third = { ...ORDERED, expected_at: NOON('2027-01-16'), version: 9 };
    const calls = stubFetch([STALE(), json(200, second), LINES_REPLY(), STALE(), json(200, third), LINES_REPLY(), json(200, { ...MOVED, version: 10 }), json(200, { ...MOVED, version: 10 }), LINES_REPLY()]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await within(dialog()).findByText(/expected 15 Jan 2027/);
    await press('Save');
    await within(dialog()).findByText(/expected 16 Jan 2027/);
    await press('Save');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect([calls[0], calls[3], calls[6]].map((c) => (sent(c) as { expected_version: number }).expected_version)).toEqual([3, 7, 9]);
  });

  it('a closed order: nothing about agreeing a new day; one that couldn’t be read again: no "Now" either', async () => {
    const now = { ...ORDERED, status: 'received', version: 5 };
    stubFetch([NOT_AWAITING(), json(200, now), LINES_REPLY()]);
    const { unmount } = show();
    await userEvent.click(action());
    pick('2027-01-20');
    await press('Save');
    await within(dialog()).findByText('This order has changed');
    expect(dialog().textContent).toContain('Now: 10 Jan 2027.');
    expect(dialog().textContent).not.toContain(TELL);
    unmount();
    stubFetch([STALE(), problem(500, 'internal')]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await within(dialog()).findByText('Not saved');
    expect(dialog().textContent).not.toMatch(/Now:|agree the new day/);
  });

  it('a "Not saved" left on the page by an edit refused earlier goes when the day is saved', async () => {
    const draft: PurchaseOrder = { ...ORDERED, status: 'draft', ordered_at: null, version: 2 };
    const other = { id: 'c1b2c3d4-0000-4000-8000-0000000000b2', code: 'NORTH', name: 'North depot' };
    stubFetch([refused('purchase_order.is_editable_only_while_draft', 'x'), json(200, ORDERED), LINES_REPLY(), json(200, MOVED), json(200, MOVED), LINES_REPLY()]);
    show({ order: draft, edit: { warehouses: { kind: 'ok', warehouses: [{ ...draft.warehouse, code: 'MAIN' }, other] } } });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), other.id);
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('Not saved');
    await userEvent.click(action());
    pick('2027-01-20');
    await press('Save');
    await waitFor(() => expect(fact()).toHaveTextContent('20 Jan 2027'));
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  it('the permission was lost: it is named, and Save stays; not found: only Close', async () => {
    stubFetch([problem(403, 'permission-denied', { required_permission: 'purchase_order.edit' }), problem(404, 'not-found')]);
    await opened();
    pick('2027-01-20');
    await press('Save');
    await waitFor(() => expect(within(dialog()).getByText('Edit purchase orders')).toBeInTheDocument());
    expect(buttons()).toEqual(['Go back', 'Save']);
    await press('Save');
    await waitFor(() => expect(buttons()).toEqual(['Close']));
  });
});

describe('one snapshot', () => {
  it('a newer order from the page changes neither a word of the open dialog nor the version it sends', async () => {
    const run = vi.fn<ChangeExpectedDialogProps['run']>().mockResolvedValue({ kind: 'saved', order: MOVED });
    const ui = (order: PurchaseOrder) => <ChangeExpectedDialog order={order} run={run} changeCode="purchase_order.edit" onClose={vi.fn()} fallbackFocusRef={createRef<HTMLElement>()} />;
    const { rerender } = render(ui(ORDERED));
    rerender(ui({ ...ORDERED, order_number: 'PO-000009', supplier: { id: 's', name: 'Other' }, expected_at: NOON('2027-02-02'), status: 'received', version: 9 }));
    expect(dialog()).toHaveAccessibleName('Change the expected delivery of PO-000001?');
    expect(dialog()).toHaveAccessibleDescription(`Now: 10 Jan 2027. ${TELL}`);
    expect(date()).toHaveValue('2027-01-10');
    pick('2027-02-02');
    await press('Save');
    expect(run).toHaveBeenCalledExactlyOnceWith('2027-02-02T12:00:00Z', 3);
  });
});
