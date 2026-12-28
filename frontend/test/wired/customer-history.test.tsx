import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: nav.refresh, push: vi.fn() }), usePathname: () => '/customers/x' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import type { PageHistory } from '@/app/(app)/HistorySection';
import { CustomerPage, type CustomerPageProps } from '@/app/(app)/customers/[id]/CustomerPage';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { AuditRecord } from '@/lib/api/audit';
import type { Customer, CustomerAddress, CustomerContact } from '@/lib/api/customers';
import type { HistoryRow, RecordHistoryLoad } from '@/lib/audit/load';
import { SID, TZ, VIEWER_ID, empty, held, json, page, problem, refused, stubFetch, type Recorded, type Reply } from './harness';

// The customer page's History, which holds its contacts' and addresses' changes too: where it stands, and that it is read again after
// anything that may have changed one of them. A save, a delete or a restore of the customer refreshes the page, which brings a new
// History; a contact or address write refreshes nothing, so the section reads itself. The real page, sections, dialogs, loader and
// transport over a stubbed fetch. Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const CID = 'd1b2c3d4-0000-4000-8000-000000000001';
const LIVE: Customer = { id: CID, code: 'NORTH', name: 'Northwind Retail', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ARCHIVED: Customer = { ...LIVE, archived_at: '2026-03-04T11:00:00Z' };
const contact = (n: number): CustomerContact => ({ id: `c1000000-0000-4000-8000-00000000000${n}`, name: `Contact ${n}`, email: `c${n}@example.com`, phone: null, is_primary: n === 1 });
const address = (n: number, line: string): CustomerAddress => ({ id: `a1000000-0000-4000-8000-00000000000${n}`, kind: 'shipping', line, city: 'Leeds', postal_code: 'LS1', country_code: 'GB' });
const [C1, C2, C9] = [contact(1), contact(2), contact(9)];
const [A1, A9] = [address(1, '1 High St'), address(9, '12 Mill Lane')];

const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
/** The nth event, oldest first, as the API serves it; its record is the customer, or one of its contacts or addresses. */
const served = (n: number, event_type: string): AuditRecord => {
  const subject_type = event_type.split('.')[0]!;
  return {
    id: `b1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
    occurred_at: `2026-03-0${n}T09:00:00Z`,
    event_type,
    actor: ADA,
    actor_label: ADA.display_name,
    subject_type,
    subject_id: subject_type === 'customer' ? CID : `e1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
    expected_date_change: null,
    note: null,
  };
};
/** The same event as the page's first read hands it over. */
const row = (n: number, event_type: string): HistoryRow => {
  const { id, occurred_at, subject_type, subject_id } = served(n, event_type);
  return { id, occurred_at, event_type, actor: ADA, who: ADA.display_name, subject_type, subject_id, expected_date_change: null, note: null };
};
const ok = (items: HistoryRow[], nextCursor: string | null = null): RecordHistoryLoad => ({ kind: 'ok', items, nextCursor, previousCursor: null });
const historyOf = (load: RecordHistoryLoad, readId = 'read-1'): PageHistory => ({ subject: { type: 'customer', id: CID }, load, readId, viewerId: VIEWER_ID });
const CREATED = row(1, 'customer.created');

/** `POST contacts`, `PATCH contacts/x`, `GET customer`, `GET history`: the method, and what it is sent to. */
const keyOf = ({ method, url }: Recorded): string => {
  const path = new URL(url, 'http://localhost').pathname;
  if (path === '/bff/api/audit-log/records') return `${method} history`;
  return `${method} ${path.replace(`/bff/api/customers/${CID}`, 'customer').replace(/^customer\//, '').replace(/\/[0-9a-f-]{36}$/, '/x')}`;
};
/** Answers each request from its own queue, in order. The lists and the live customer are always served; anything else unqueued answers 500. */
function serve(routes: Record<string, Reply[]>): Recorded[] {
  const left = new Map<string, Reply[]>(Object.entries(routes).map(([k, replies]) => [k, [...replies]]));
  const always: Record<string, () => Response> = {
    'GET contacts': () => json(200, page([C1, C2])),
    'GET addresses': () => json(200, page([A1])),
    'GET customer': () => json(200, LIVE),
  };
  const answer: Reply = (req) => {
    const key = keyOf(req);
    const next = left.get(key)?.shift() ?? always[key]?.() ?? json(500, { unexpected: `${key} ${req.url}` });
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 60 }, () => answer));
}
const historyReads = (calls: Recorded[]) => calls.filter((c) => keyOf(c) === 'GET history').map((c) => Object.fromEntries(new URL(c.url, 'http://localhost').searchParams));
/** The first page of this customer's History, with its contacts and addresses. */
const FIRST_PAGE = { subject_type: 'customer', subject_id: CID, include_parts: 'true' };

/** The page of someone who may do everything here. */
const ui = (over: Partial<CustomerPageProps> = {}) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <CustomerPage
        customer={LIVE}
        canEdit
        canRestore
        canDelete
        canAddContact
        canEditContact
        canRemoveContact
        canAddAddress
        canEditAddress
        canRemoveAddress
        contacts={{ kind: 'ok', contacts: [C1, C2] }}
        addresses={{ kind: 'ok', addresses: [A1] }}
        documents={{ salesOrders: true, invoices: true, creditNotes: true }}
        history={historyOf(ok([CREATED]))}
        {...over}
      />
    </BffProvider>
  </TooltipProvider>
);
const heading = () => screen.getByRole('heading', { level: 2, name: 'History', hidden: true });
const section = () => heading().closest('section')!;
const happened = () => within(section()).queryAllByRole('row', { hidden: true }).slice(1).map((r) => within(r).getAllByRole('cell', { hidden: true })[1]!.textContent);
const inHistory = (name: string) => within(section()).getByRole('button', { name });
const pageRegion = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const historyRegion = () => within(section()).getByRole('status', { hidden: true });
const part = (name: 'Contacts' | 'Addresses') => screen.getByRole('region', { name });
const partHeading = (name: 'Contacts' | 'Addresses') => within(part(name)).getByRole('heading', { level: 2, name });
const inDialog = () => within(screen.getByRole('dialog'));
const noDialog = () => expect(screen.queryByRole('dialog')).toBeNull();
/** Long enough for a read or a refresh that shouldn't happen to happen. */
const settle = () => act(() => new Promise((r) => setTimeout(r, 50)));
type U = ReturnType<typeof userEvent.setup>;
const press = (u: U, name: string) => u.click(inDialog().getByRole('button', { name }));
const retype = async (u: U, name: string, text: string) => {
  const field = inDialog().getByRole('textbox', { name });
  await u.clear(field);
  await u.type(field, text);
};

interface Write {
  /** The button on the page that opens its dialog. */
  readonly open: string;
  /** Fills the dialog in; a removal has nothing to fill in. */
  readonly fill: (u: U) => Promise<void>;
  /** The dialog's button that sends it. */
  readonly send: string;
  readonly route: string;
  readonly answer: () => Response;
  readonly event: string;
  readonly sentence: string;
}
const nothing = async () => {};
/** The six writes of a contact or an address. */
const WRITES: readonly (readonly [string, Write])[] = [
  ['adding a contact', { open: 'Add contact', fill: (u) => retype(u, 'Name', 'Contact 9'), send: 'Add contact', route: 'POST contacts', answer: () => json(201, C9), event: 'customer_contact.created', sentence: 'Added a customer contact' }],
  ['editing a contact', { open: 'Edit Contact 2', fill: (u) => retype(u, 'Name', 'Contact 2b'), send: 'Save', route: 'PATCH contacts/x', answer: () => json(200, { ...C2, name: 'Contact 2b' }), event: 'customer_contact.updated', sentence: 'Changed a customer contact' }],
  ['removing a contact', { open: 'Remove Contact 2', fill: nothing, send: 'Remove', route: 'DELETE contacts/x', answer: () => empty(204), event: 'customer_contact.deleted', sentence: 'Removed a customer contact' }],
  [
    'adding an address',
    {
      open: 'Add address',
      fill: async (u) => {
        await u.selectOptions(inDialog().getByRole('combobox', { name: 'Kind' }), 'shipping');
        for (const [name, text] of [['Address line', '12 Mill Lane'], ['City', 'Leeds'], ['Postal code', 'LS1'], ['Country', 'GB']] as const) await retype(u, name, text);
      },
      send: 'Add address',
      route: 'POST addresses',
      answer: () => json(201, A9),
      event: 'customer_address.created',
      sentence: 'Added a customer address',
    },
  ],
  ['editing an address', { open: 'Edit shipping address 1 High St', fill: (u) => retype(u, 'City', 'York'), send: 'Save', route: 'PATCH addresses/x', answer: () => json(200, { ...A1, city: 'York' }), event: 'customer_address.updated', sentence: 'Changed a customer address' }],
  ['removing an address', { open: 'Remove shipping address 1 High St', fill: nothing, send: 'Remove', route: 'DELETE addresses/x', answer: () => empty(204), event: 'customer_address.deleted', sentence: 'Removed a customer address' }],
];
const openDialog = async (u: U, w: Write) => {
  await u.click(screen.getByRole('button', { name: w.open }));
  await screen.findByRole('dialog');
};
const [ADD_CONTACT, , REMOVE_CONTACT] = WRITES.map(([, w]) => w) as [Write, Write, Write];

const COVERS =
  "This shows recorded changes to this customer and to its contacts and addresses, including ones since removed, and who made them. It doesn't say which contact or address, or what was changed. Orders, invoices and credit notes aren't listed. Choosing a new primary contact can add a row for the previous one too.";

describe('/customers/[id] — the History section', () => {
  // Plants: put it before Contacts → red; hide it on an archived customer → red (archived).
  it.each([
    ['a live', LIVE],
    ['an archived', ARCHIVED],
  ])('%s customer shows it, last on the page, after Addresses', (_, customer) => {
    render(ui({ customer }));
    expect(screen.getAllByRole('heading').map((h) => h.textContent).slice(-2)).toEqual(['Addresses', 'History']);
    expect(happened()).toEqual(['Added a customer']);
  });

  it('the customer’s, its contacts’ and its addresses’ events in one list, with what it covers above it and no link', () => {
    render(ui({ history: historyOf(ok([row(4, 'customer_contact.deleted'), row(3, 'customer_address.updated'), row(2, 'customer.updated'), CREATED])) }));
    expect(happened()).toEqual(['Removed a customer contact', 'Changed a customer address', 'Changed a customer', 'Added a customer']);
    expect(within(section()).getByText(COVERS)).toBeInTheDocument();
    expect(within(section()).queryByRole('link')).toBeNull();
  });

  it('a viewer who may not read it: no section, and a contact write asks for none', async () => {
    const calls = serve({ [REMOVE_CONTACT.route]: [REMOVE_CONTACT.answer()] });
    render(ui({ history: null }));
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
    const u = userEvent.setup();
    await openDialog(u, REMOVE_CONTACT);
    await press(u, 'Remove');
    await waitFor(noDialog);
    await settle();
    expect(historyReads(calls)).toEqual([]);
  });

  it('a permission lost since: both permissions it may have been', () => {
    render(ui({ history: historyOf({ kind: 'forbidden' }) }));
    expect(
      screen.getByText('You can\'t see this history any more. It needs the "See the history of records they can view, including deleted ones, and who made each change" and "View customers" permissions.'),
    ).toBeInTheDocument();
  });

  // Plant (`load.ts`): send it only when there is no cursor → red.
  it('Older and Newer ask for the contacts and addresses too', async () => {
    const calls = serve({ 'GET history': [json(200, page([served(1, 'customer.created')], { previous_cursor: 'p1' })), json(200, page([served(3, 'customer_contact.created')], { next_cursor: 'n1' }))] });
    render(ui({ history: historyOf(ok([row(3, 'customer_contact.created')], 'n1')) }));
    const u = userEvent.setup();
    await u.click(inHistory('Older'));
    await waitFor(() => expect(happened()).toEqual(['Added a customer']));
    await u.click(inHistory('Newer'));
    await waitFor(() => expect(happened()).toEqual(['Added a customer contact']));
    expect(historyReads(calls)).toEqual([
      { ...FIRST_PAGE, after: 'n1' },
      { ...FIRST_PAGE, before: 'p1' },
    ]);
  });

  it('the customer is gone by the time the page reads it again: the not-found page has no History', async () => {
    serve({ 'POST contacts': [problem(404, 'not-found')], 'GET customer': [problem(404, 'not-found')], 'GET history': [problem(404, 'not-found')] });
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, ADD_CONTACT);
    await ADD_CONTACT.fill(u);
    await press(u, 'Add contact');
    await u.click(await inDialog().findByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('heading', { level: 1, name: "We couldn't find that." })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
  });

  it.each<[string, RecordHistoryLoad]>([
    ['rows', ok([row(2, 'customer_contact.created'), CREATED])],
    ['empty', ok([])],
    ['failed', { kind: 'server-error' }],
    ['permission lost', { kind: 'forbidden' }],
  ])('%s: no accessibility violation', async (_, load) => {
    const { container } = render(ui({ history: historyOf(load) }));
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

describe('/customers/[id] — its History is read again after a contact or address may have changed', () => {
  // Plants: pass no `asOf` → red, all; leave the call out of one section's one close → red, that one.
  it.each(WRITES)('%s: one read, and its row is shown; the page isn’t refreshed', async (_, w) => {
    const calls = serve({ [w.route]: [w.answer()], 'GET history': [json(200, page([served(2, w.event), served(1, 'customer.created')]))] });
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, w);
    await w.fill(u);
    await press(u, w.send);
    await waitFor(noDialog);
    await waitFor(() => expect(happened()).toEqual([w.sentence, 'Added a customer']));
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // Plant: call it before the section asks whether to read again → red, all.
  it.each(WRITES)('%s, cancelled before anything is sent: nothing is read', async (_, w) => {
    const calls = serve({});
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, w);
    await press(u, 'Cancel');
    await waitFor(noDialog);
    await settle();
    expect(calls).toEqual([]);
  });

  // Plant: call it only after a success → red. The removal may have been recorded before its answer was lost.
  it('Remove, its answer lost, then Close: one read', async () => {
    const calls = serve({ [REMOVE_CONTACT.route]: [json(500, {})], 'GET history': [json(200, page([served(2, 'customer_contact.deleted'), served(1, 'customer.created')]))] });
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, REMOVE_CONTACT);
    await press(u, 'Remove');
    const close = await inDialog().findByRole('button', { name: 'Close' });
    expect(historyReads(calls)).toEqual([]);
    await u.click(close);
    await waitFor(() => expect(happened()).toEqual(['Removed a customer contact', 'Added a customer']));
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE]);
  });

  it('Add refused, then Cancel: one read, and with nothing new the rows stay', async () => {
    const calls = serve({
      'POST contacts': [refused('transaction.contention', 'Some of the same records were being changed at the same moment. Nothing was saved; try again.')],
      'GET history': [json(200, page([served(1, 'customer.created')]))],
    });
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, ADD_CONTACT);
    await ADD_CONTACT.fill(u);
    await press(u, 'Add contact');
    await inDialog().findByText('Not added');
    await press(u, 'Cancel');
    await waitFor(noDialog);
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE]);
    expect(happened()).toEqual(['Added a customer']);
  });

  it('the Contacts section’s own Retry: nothing is read', async () => {
    const calls = serve({});
    render(ui({ contacts: { kind: 'server-error' } }));
    await userEvent.setup().click(within(part('Contacts')).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(part('Contacts')).getAllByRole('row')).toHaveLength(3));
    await settle();
    expect(calls.map(keyOf)).toEqual(['GET contacts']);
  });

  // Plant (`HistorySection.tsx`): always focus the heading → red.
  it('the sentence and the focus of a removal stay as they were when History starts afresh, and History says nothing', async () => {
    const reading = held();
    serve({ [REMOVE_CONTACT.route]: [REMOVE_CONTACT.answer()], 'GET contacts': [json(200, page([C1]))], 'GET history': [reading.reply] });
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, REMOVE_CONTACT);
    await press(u, 'Remove');
    await waitFor(() => expect(pageRegion()).toHaveTextContent('“Contact 2” was removed from the contacts.'));
    await settle();
    expect(partHeading('Contacts')).toHaveFocus();
    reading.release(json(200, page([served(2, 'customer_contact.deleted'), served(1, 'customer.created')])));
    await waitFor(() => expect(happened()).toEqual(['Removed a customer contact', 'Added a customer']));
    await settle();
    expect(pageRegion()).toHaveTextContent('“Contact 2” was removed from the contacts.');
    expect(pageRegion()).not.toBe(historyRegion());
    expect(historyRegion()).toBeEmptyDOMElement();
    expect(partHeading('Contacts')).toHaveFocus();
  });

  it('the reader has gone on to Older when the new row arrives: History’s heading has the focus', async () => {
    const reading = held();
    serve({ [REMOVE_CONTACT.route]: [REMOVE_CONTACT.answer()], 'GET contacts': [json(200, page([C1]))], 'GET history': [reading.reply] });
    render(ui({ history: historyOf(ok([CREATED], 'n1')) }));
    const u = userEvent.setup();
    await openDialog(u, REMOVE_CONTACT);
    await press(u, 'Remove');
    await waitFor(noDialog);
    await settle();
    act(() => inHistory('Older').focus());
    reading.release(json(200, page([served(2, 'customer_contact.deleted'), served(1, 'customer.created')])));
    await waitFor(() => expect(happened()).toEqual(['Removed a customer contact', 'Added a customer']));
    await settle();
    expect(heading()).toHaveFocus();
  });
});

// A save, a delete or a restore starts a refresh. The History it brings may have been read before a contact or address write made
// while it was on its way, and the section always takes the server's. So the page has the section read once more.
describe('/customers/[id] — a refresh doesn’t take a contact’s change out of its History', () => {
  const BOTH = () => json(200, page([served(3, 'customer_contact.created'), served(2, 'customer.updated'), served(1, 'customer.created')]));
  const WITH_ADDED = ['Added a customer contact', 'Changed a customer', 'Added a customer'];
  /** What the refresh brings: it has the save, but was read before the contact was added. */
  const older = () => ui({ history: historyOf(ok([row(2, 'customer.updated'), CREATED]), 'read-2') });
  const addContact = async (u: U) => {
    await openDialog(u, ADD_CONTACT);
    await ADD_CONTACT.fill(u);
    await press(u, 'Add contact');
    await waitFor(noDialog);
  };

  // Plant: `asOf` is the count alone → red, both.
  it('an older History arrives after the section’s own reading: one more read, and the change is back', async () => {
    const calls = serve({ 'POST contacts': [json(201, C9)], 'GET history': [BOTH(), BOTH()] });
    const { rerender } = render(ui());
    await addContact(userEvent.setup());
    await waitFor(() => expect(happened()).toEqual(WITH_ADDED));
    expect(historyReads(calls)).toHaveLength(1);
    rerender(older());
    await waitFor(() => expect(historyReads(calls)).toHaveLength(2));
    await waitFor(() => expect(happened()).toEqual(WITH_ADDED));
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE, FIRST_PAGE]);
  });

  it('an older History arrives while the section’s own reading is still out: one more read, and the change is shown', async () => {
    const reading = held();
    const calls = serve({ 'POST contacts': [json(201, C9)], 'GET history': [reading.reply, BOTH()] });
    const { rerender } = render(ui());
    await addContact(userEvent.setup());
    await waitFor(() => expect(historyReads(calls)).toHaveLength(1));
    rerender(older());
    reading.release(BOTH());
    await waitFor(() => expect(historyReads(calls)).toHaveLength(2));
    await waitFor(() => expect(happened()).toEqual(WITH_ADDED));
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE, FIRST_PAGE]);
    expect(happened()).toEqual(WITH_ADDED);
  });

  // Plant (`HistorySection.tsx`): ask unless the list has already said it was refused → red. Each refusal is recorded against the person.
  it('a refused History arrives after a contact was added: the lost permission is shown, and nothing more is asked', async () => {
    const calls = serve({ 'POST contacts': [json(201, C9)], 'GET history': [BOTH()] });
    const { rerender } = render(ui());
    await addContact(userEvent.setup());
    await waitFor(() => expect(happened()).toEqual(WITH_ADDED));
    rerender(ui({ history: historyOf({ kind: 'forbidden' }, 'read-2') }));
    expect(await screen.findByText(/^You can't see this history any more\./)).toBeInTheDocument();
    await settle();
    expect(historyReads(calls)).toHaveLength(1);
  });

  it('with no contact or address write, a new History from the server is shown as it came, and nothing is read', async () => {
    const calls = serve({});
    const { rerender } = render(ui());
    rerender(older());
    await waitFor(() => expect(happened()).toEqual(['Changed a customer', 'Added a customer']));
    await settle();
    expect(calls).toEqual([]);
  });
});

describe('/customers/[id] — the page turns archived, or live again, without an action of its own: the server’s History is asked for again', () => {
  const ARCHIVED_ELSEWHERE = () => refused('customer.is_archived', "This customer is archived, so it can't be changed until it's restored.");
  const save = async (u: U) => {
    await u.type(screen.getByRole('textbox', { name: 'Name' }), 'x');
    await u.click(screen.getByRole('button', { name: 'Save' }));
  };
  const banner = () => screen.findByText(/This customer was archived on/);

  // Plant: use the plain router → red, both.
  it('Save refused, and the customer reads archived: one refresh', async () => {
    serve({ 'PATCH customer': [ARCHIVED_ELSEWHERE()], 'GET customer': [json(200, ARCHIVED)] });
    render(ui());
    await save(userEvent.setup());
    expect(await banner()).toBeInTheDocument();
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('the customer couldn’t be read again, then Retry reads it archived: one refresh', async () => {
    serve({ 'PATCH customer': [ARCHIVED_ELSEWHERE()], 'GET customer': [json(500, {}), json(200, ARCHIVED)] });
    render(ui());
    const u = userEvent.setup();
    await save(u);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(retry);
    expect(await banner()).toBeInTheDocument();
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  // Plant: a state that never goes back → red.
  it('Save refused and read archived, then Retry reads it live again: a second refresh, and no third', async () => {
    serve({
      'PATCH customer': [ARCHIVED_ELSEWHERE()],
      'POST restoration': [refused('transaction.contention', 'Some of the same records were being changed at the same moment. Nothing was saved; try again.')],
      'GET customer': [json(200, ARCHIVED), json(500, {}), json(200, LIVE)],
    });
    render(ui());
    const u = userEvent.setup();
    await save(u);
    await banner();
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    await u.click(retry);
    await waitFor(() => expect(screen.queryByText(/This customer was archived on/)).toBeNull());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(2));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(2);
  });

  // Plant: refresh again after the close's own reading → red.
  it('Delete refused and closed while a Save is out; the Save reads it archived, then the close’s own reading does: one refresh', async () => {
    const [patch, savesReading, reading] = [held(), held(), held()];
    serve({
      'PATCH customer': [patch.reply],
      'DELETE customer': [refused('customer.is_archived', "This customer is already archived. It's in the archived customers.")],
      'GET customer': [savesReading.reply, reading.reply],
    });
    render(ui());
    const u = userEvent.setup();
    await save(u);
    await u.click(screen.getByRole('button', { name: 'Delete customer' }));
    await screen.findByRole('dialog');
    await press(u, 'Delete customer');
    const close = await inDialog().findByRole('button', { name: 'Close' });
    patch.release(ARCHIVED_ELSEWHERE());
    await settle();
    await u.click(close);
    await waitFor(noDialog);
    savesReading.release(json(200, ARCHIVED));
    await banner();
    await settle();
    reading.release(json(200, ARCHIVED));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  /** Save is out when Delete customer is opened; it is refused and reads the customer archived; then Delete is refused, and closed. */
  const closeAfterBoth = async (u: U, reading: ReturnType<typeof held>, ...then: Reply[]) => {
    const patch = held();
    serve({
      'PATCH customer': [patch.reply],
      'DELETE customer': [refused('customer.is_archived', "This customer is already archived. It's in the archived customers.")],
      'GET customer': [json(200, ARCHIVED), reading.reply, ...then],
    });
    render(ui());
    await save(u);
    await u.click(screen.getByRole('button', { name: 'Delete customer' }));
    await screen.findByRole('dialog');
    patch.release(ARCHIVED_ELSEWHERE());
    await banner();
    await press(u, 'Delete customer');
    await u.click(await inDialog().findByRole('button', { name: 'Close' }));
    await waitFor(noDialog);
    await settle();
  };

  // Plant: hold the refresh only while the dialog is open → red, both: it goes out before the reading has answered.
  it('archived under the open Delete dialog, then Delete refused and closed: nothing until the reading answers, then one refresh', async () => {
    const reading = held();
    await closeAfterBoth(userEvent.setup(), reading);
    expect(nav.refresh).not.toHaveBeenCalled();
    reading.release(json(200, ARCHIVED));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('the same, and that reading fails: no refresh until Retry reads it archived, then one', async () => {
    const reading = held();
    const u = userEvent.setup();
    await closeAfterBoth(u, reading, json(200, ARCHIVED));
    reading.release(json(500, {}));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(retry);
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  // Plant: leave the hold in place after a live answer → red. The customer was restored meanwhile, and the page still shows it archived.
  it('the same, and that reading finds it live: one refresh', async () => {
    const reading = held();
    await closeAfterBoth(userEvent.setup(), reading);
    expect(nav.refresh).not.toHaveBeenCalled();
    reading.release(json(200, LIVE));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });
});
