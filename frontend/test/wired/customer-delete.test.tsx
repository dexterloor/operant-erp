import { StrictMode, type ReactElement } from 'react';
import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }), usePathname: () => '/customers/x' }));
import { takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { CustomerPage } from '@/app/(app)/customers/[id]/CustomerPage';
import type { Customer, CustomerAddress, CustomerContact } from '@/lib/api/customers';
import type { AddressesLoad, ContactsLoad } from '@/lib/customers/load';
import { empty, held, json, page, problem, refused, renderWired, stubFetch, textsOf, type Recorded } from './harness';

// Customers C-6 — Delete customer (authority, in precedence: c6-delete-takeover-final-red.md (every fix as prescribed) >
// c6-delete-takeover-design.md "Revision 1 — FINAL: builder's apply list" R1-1…R1-5 > customers-wip/c6/c6-ux-copy.md
// Revision 1 — FINAL `DELETE_CUSTOMER` > customers-plan.md §8 C-6 tests 1–4; the shipped twin is
// `supplier-delete.test.tsx`, whose shape and test names these follow). **Delete customer** on a live customer's page for a
// DeleteCustomer holder: the shared danger dialog (focus Cancel). After a 204 the page stays and turns archived (dialog
// closes, focus h1, "After" spoken, one refresh); the Contacts and Addresses sections lose their actions in the same mount,
// even when the delete's re-read fails and only the 204 says the customer is archived (`deletedHere`). BK-46's four
// open-work refusals / R7 (already archived) / a 404 leave Close only; P1, a 403 and an interrupted press keep Delete
// customer. Any other close after an answer re-reads: an archived answer is committed (focus h1), a live one changes
// nothing (the typed edits stay). The person's own Delete outranks their own Save (the items UX ruling M-3 / T-17 / L-1;
// final RED H-1): a Save sent before the 204 neither speaks, nor shows its refusal, nor commits its answer body, nor shows
// its failed re-read's region error, nor leaves its shared-name dialog over the delete (losing access is still shown).
// Every client sentence is pinned as a copied literal (the supplier precedent, FE-LEAD's call: copy F-3 item 5), so a
// change to `DELETE_CUSTOMER` goes red here; the server's sentences are the writer's constants byte for byte.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
  takeArrivalMessage('');
});

const CID = 'd1b2c3d4-0000-4000-8000-000000000001';
const NORTH: Customer = { id: CID, code: 'NORTH', name: 'Northwind Retail', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ARCHIVED: Customer = { ...NORTH, archived_at: '2026-03-04T10:00:00Z' };
const contact = (n: number, over: Partial<CustomerContact> = {}): CustomerContact => ({ id: `c1000000-0000-4000-8000-00000000000${n}`, name: `Contact ${n}`, email: `c${n}@example.com`, phone: `+44 20 7946 000${n}`, is_primary: false, ...over });
const address = (n: number, kind: string, line: string): CustomerAddress => ({ id: `a1000000-0000-4000-8000-00000000000${n}`, kind, line, city: `City ${n}`, postal_code: `PC${n}`, country_code: 'GB' });
const C1 = contact(1, { is_primary: true });
const A1 = address(1, 'shipping', '1 High St');
const okContacts = (contacts: CustomerContact[]): ContactsLoad => ({ kind: 'ok', contacts });
const okAddresses = (addresses: CustomerAddress[]): AddressesLoad => ({ kind: 'ok', addresses });

/** c6-ux-copy.md Revision 1 — FINAL F-1 `DELETE_CUSTOMER`, copied. */
const TITLE = 'Delete NORTH — Northwind Retail?';
const BODY =
  "It moves to the archived customers. Until it's restored, it can't be chosen for sales orders, and its contacts and addresses can't be added, changed or removed. Its contacts and addresses are kept and come back with it. Sales orders and invoices that already name it keep showing it.";
const AFTER = "NORTH was deleted. It's now in the archived customers.";
const AFTER_RESTORED = 'NORTH was deleted, and has since been restored.';
const INTERRUPTED = "We can't tell whether NORTH was deleted. Press Delete customer to try again.";
/** BK-46 as landed (`CustomerWriter::HAS_OPEN_SALES_ORDERS` … `IS_OWED_A_CREDIT`, `%s` = `Counted::of`), shown as sent. */
const BK46 = [
  ['customer.has_open_sales_orders', "This customer still has 2 open sales orders, so it can't be deleted while it has any. Drafts count as open."],
  ['customer.has_unbilled_shipments', "This customer still has 1 shipment waiting to be invoiced, so it can't be deleted while it has any."],
  ['customer.has_unpaid_invoices', "This customer still has 3 unpaid invoices, so it can't be deleted while it has any."],
  ['customer.is_owed_a_credit', "This customer is still owed a credit for 1 return, so it can't be deleted until no credit is owed to it."],
] as const;
/** R7 (`CustomerWriter::ALREADY_ARCHIVED`). */
const R7 = "This customer is already archived. It's in the archived customers.";
/** R3 (`CustomerWriter::ARCHIVED`): UpdateCustomer's sentence on an archived customer. */
const R3 = "This customer is archived, so it can't be changed until it's restored.";
/** BK-47 (`CustomerWriter`'s shared-name sentence on UpdateCustomer). */
const SHARED = 'Another customer, live or archived, already has this name, so the change was not saved. Two customers can share a name: to save it anyway, send the request again with allow_shared_name=true.';
const CONTENTION = 'Some of the same records were being changed at the same moment. Nothing was saved; try again.';
const REREAD_FAILED = "We couldn't load this customer again, so what's shown may be out of date.";
const ARCHIVED_BANNER = /This customer was archived on/;
const CONTACTS_NOTE = "Contacts can't be added, changed or removed while the customer is archived.";
const ADDRESSES_NOTE = "Addresses can't be added, changed or removed while the customer is archived.";
const LIST_STALE = "We couldn't load the list again, so it may be out of date.";
const SAVED = 'NORTH was saved.';

const show = (o: { c?: Customer; canDelete?: boolean; canEdit?: boolean } = {}) =>
  renderWired(<CustomerPage customer={o.c ?? NORTH} canEdit={o.canEdit ?? true} canRestore canDelete={o.canDelete ?? true} />);
/** Both sections, every section action offered; no editor (the sections' own buttons are the only ones besides Delete). */
const showWithSections = (o: { contacts?: ContactsLoad; addresses?: AddressesLoad } = {}) =>
  renderWired(
    <CustomerPage
      customer={NORTH}
      canEdit={false}
      canRestore
      canDelete
      canAddContact
      canEditContact
      canRemoveContact
      canAddAddress
      canEditAddress
      canRemoveAddress
      contacts={o.contacts ?? okContacts([C1])}
      addresses={o.addresses ?? okAddresses([A1])}
    />,
  );
const region = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const dialog = () => screen.getByRole('dialog');
const deleteButton = () => screen.queryByRole('button', { name: 'Delete customer' });
const confirm = () => within(dialog()).getByRole('button', { name: 'Delete customer' });
const field = (name: string) => screen.queryByRole('textbox', { name });
const h1 = () => screen.getByRole('heading', { level: 1 });
const path = (c: Recorded) => c.url.replace(/^.*\/bff\/api/, '').replace(/\?.*$/, '');
const what = (calls: Recorded[]) => calls.map((c) => `${c.method} ${path(c)}`);
const CUSTOMER = `/customers/${CID}`;
const CONTACTS = `/customers/${CID}/contacts`;
const ADDRESSES = `/customers/${CID}/addresses`;
const contactsSection = () => screen.getByRole('region', { name: 'Contacts' });
const addressesSection = () => screen.getByRole('region', { name: 'Addresses' });

type U = ReturnType<typeof userEvent.setup>;
const openAndConfirm = async (u: U) => {
  await u.click(deleteButton()!);
  await u.click(confirm());
};
const tick = async (ms = 50) => {
  await act(async () => {
    await new Promise((t) => setTimeout(t, ms));
  });
};
const rename = async (u: U) => {
  await u.type(field('Name')!, 'x');
  await u.click(screen.getByRole('button', { name: 'Save' }));
};

describe('/customers/[id] — Delete customer: the offer and the dialog (C-6, ST-9a)', () => {
  it('offered on a live customer to a DeleteCustomer holder only, never on an archived one', () => {
    const one = show();
    expect(deleteButton()).toBeInTheDocument();
    one.unmount();
    const two = show({ canDelete: false });
    expect(deleteButton()).toBeNull();
    two.unmount();
    show({ c: ARCHIVED });
    expect(deleteButton()).toBeNull();
  });

  it('the dialog: "Delete {code} — {name}?", the F-1 body verbatim, focus on Cancel; Cancel sends nothing and re-reads nothing', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.click(deleteButton()!);
    expect(within(dialog()).getByRole('heading', { name: TITLE })).toBeInTheDocument();
    expect(dialog()).toHaveAccessibleDescription(BODY);
    expect(within(dialog()).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toEqual([]);
  });
});

describe('/customers/[id] — Delete customer: answers', () => {
  it('a 204: DELETE with no body and no key, the re-read turns the page archived, Restore customer, no form, focus h1, "After" once, one refresh', async () => {
    const calls = stubFetch([empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    spoken.stop();
    expect(what(calls)).toEqual([`DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(calls[0]!.body).toBeNull();
    expect(calls[0]!.headers.get('idempotency-key')).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Restore customer' })).toBeInTheDocument();
    expect(deleteButton()).toBeNull();
    expect(field('Name')).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
  });

  it('typed edits, then a 204: the archived page shows the served name (the edits go with the form)', async () => {
    stubFetch([empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show();
    await u.type(field('Name')!, 'Z');
    await openAndConfirm(u);
    await waitFor(() => expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument());
    expect(field('Name')).toBeNull();
    expect(screen.getByText('Northwind Retail', { selector: 'dd' })).toBeInTheDocument();
  });

  // Final RED H-1 fix 5 (the twin of `supplier-delete.test.tsx` plan test 2): only the 204 says the customer is archived.
  it('plan test 2 — a 204 whose re-read fails: region error, no Delete customer, a read-only page; Retry → archived → Restore → editable again', async () => {
    const calls = stubFetch([empty(204), json(503, {}), json(200, ARCHIVED), json(200, NORTH), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    expect(what(calls)).toEqual([`DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(deleteButton()).toBeNull();
    expect(field('Name')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Save' })).toBeNull();
    expect(screen.getByText('Northwind Retail', { selector: 'dd' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await u.click(await screen.findByRole('button', { name: 'Restore customer' }));
    await waitFor(() => expect(screen.queryByText(ARCHIVED_BANNER)).toBeNull());
    expect(field('Name')).toBeInTheDocument();
    expect(deleteButton()).toBeInTheDocument();
  });

  // customers-plan.md §8 C-6 tests 1 and 3: each of BK-46's four sentences verbatim with its count, Close only.
  it.each(BK46)('plan tests 1 and 3 — %s: "Not deleted" + the server sentence verbatim, heading focused; Close only; Close re-reads once, and the live answer leaves the typed edit and focus on Delete customer', async (rule, sentence) => {
    const calls = stubFetch([refused(rule, sentence), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await u.type(field('Name')!, 'Z');
    await openAndConfirm(u);
    await waitFor(() => expect(within(dialog()).getByText('Not deleted')).toHaveFocus());
    expect(dialog()).toHaveTextContent(sentence);
    expect(dialog()).not.toHaveTextContent(rule);
    expect(within(dialog()).queryByRole('button', { name: 'Delete customer' })).toBeNull();
    expect(within(dialog()).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(what(calls)).toEqual([`DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]));
    await tick();
    expect(field('Name')).toHaveValue('Northwind RetailZ');
    expect(deleteButton()).toHaveFocus();
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  it('plan test 4 — R7 (already archived) → Close, the re-read held until focus is back on Delete customer: the archived answer shows the banner and moves focus to the h1, never <body>', async () => {
    const reread = held();
    stubFetch([refused('customer.is_archived', R7), reread.reply]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    expect(await within(dialog()).findByText(R7)).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Delete customer' })).toBeNull();
    await u.click(within(dialog()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(deleteButton()).toHaveFocus());
    reread.release(json(200, ARCHIVED));
    await waitFor(() => expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument());
    await tick();
    expect(h1()).toHaveFocus();
    expect(document.activeElement).not.toBe(document.body);
    expect(field('Name')).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('P1 with the server sentence: Delete customer stays; a second press sends a second DELETE', async () => {
    const calls = stubFetch([refused('transaction.contention', CONTENTION), empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(within(dialog()).getByText('Not deleted')).toHaveFocus());
    expect(dialog()).toHaveTextContent(CONTENTION);
    expect(within(dialog()).queryByRole('button', { name: 'Close' })).toBeNull();
    await u.click(confirm());
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'DELETE', 'GET']);
  });

  it('P1 → Cancel → the live re-read: the typed edit is still in the form (nothing committed)', async () => {
    const calls = stubFetch([refused('transaction.contention', CONTENTION), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await u.type(field('Name')!, 'Z');
    await openAndConfirm(u);
    await waitFor(() => expect(dialog()).toHaveTextContent(CONTENTION));
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']));
    await tick();
    expect(field('Name')).toHaveValue('Northwind RetailZ');
    expect(screen.getByRole('button', { name: 'Save' })).not.toHaveAttribute('aria-disabled');
  });

  it('a 403 names "Delete and restore customers"; Delete customer stays', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(within(dialog()).getByText('Not deleted')).toHaveFocus());
    expect(dialog()).toHaveTextContent('This needs the Delete and restore customers permission, which you no longer have. Your workspace administrator can grant it.');
    expect(within(dialog()).getByRole('button', { name: 'Delete customer' })).toBeInTheDocument();
  });

  it('a 404: "We couldn’t find that." under "Not deleted", Close only', async () => {
    stubFetch([problem(404, 'not-found')]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(dialog()).toHaveTextContent("We couldn't find that. It may have been deleted, or you may not have access."));
    expect(within(dialog()).queryByRole('button', { name: 'Delete customer' })).toBeNull();
    expect(within(dialog()).getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('a lost connection: "We couldn’t reach the server." + the interrupted sentence; Delete customer stays; Escape → the re-read finds it archived → the h1', async () => {
    stubFetch([
      () => {
        throw new TypeError('Failed to fetch');
      },
      json(200, ARCHIVED),
    ]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(dialog()).toHaveTextContent("We couldn't reach the server."));
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(within(dialog()).getByRole('button', { name: 'Delete customer' })).toBeInTheDocument();
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument());
    expect(h1()).toHaveFocus();
  });

  it('a 500: "Something went wrong on our side." + the interrupted sentence; Delete customer stays', async () => {
    stubFetch([problem(500, 'x')]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(dialog()).toHaveTextContent('Something went wrong on our side.'));
    expect(dialog()).toHaveTextContent(INTERRUPTED);
    expect(within(dialog()).getByRole('button', { name: 'Delete customer' })).toBeInTheDocument();
  });

  it('S-2 — a 204 whose re-read reads the customer live (restored in between): the page is live, offers Delete, and says it has since been restored', async () => {
    stubFetch([empty(204), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await openAndConfirm(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER_RESTORED));
    spoken.stop();
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER_RESTORED]);
    await tick();
    expect(screen.queryByText(ARCHIVED_BANNER)).toBeNull();
    expect(deleteButton()).toBeInTheDocument();
    expect(field('Name')).toBeInTheDocument();
  });

  it('a Save changing the code lands while the delete is in flight: "After" names the code last committed (committedCode)', async () => {
    const patch = held();
    const del = held();
    stubFetch([patch.reply, del.reply, json(200, { ...NORTH, code: 'NORTH2' }), json(200, { ...ARCHIVED, code: 'NORTH2' })]);
    const u = userEvent.setup();
    show();
    await u.clear(field('Code')!);
    await u.type(field('Code')!, 'NORTH2');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await openAndConfirm(u);
    patch.release(json(200, { ...NORTH, code: 'NORTH2' }));
    await tick();
    del.release(empty(204));
    await tick();
    await tick();
    expect(region().textContent).toBe("NORTH2 was deleted. It's now in the archived customers.");
  });
});

// customers-plan.md §8 C-6 test 2 (the supplier M-3 twin, `supplier-delete.test.tsx:325`): after a 204 the two sections'
// actions are gone in the SAME mount — even when the delete's re-read fails and only the 204 says the customer is archived.
describe('/customers/[id] — Delete customer: the two sections after a 204 (C-6 test 2)', () => {
  const actionsOf = (s: HTMLElement) => within(s).queryAllByRole('button').map((b) => b.textContent);

  it.each([
    ['archived', () => json(200, ARCHIVED)],
    ['fails (503)', () => json(503, {})],
  ] as const)('the re-read %s: no Add, Edit or Remove in either section; each archived note; the same section elements', async (_n, reread) => {
    stubFetch([empty(204), reread()]);
    const u = userEvent.setup();
    showWithSections();
    const contactsBefore = contactsSection();
    const addressesBefore = addressesSection();
    expect(actionsOf(contactsBefore).length).toBeGreaterThan(0);
    expect(actionsOf(addressesBefore).length).toBeGreaterThan(0);
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await tick();
    expect(contactsSection()).toBe(contactsBefore);
    expect(addressesSection()).toBe(addressesBefore);
    expect(actionsOf(contactsSection())).toEqual([]);
    expect(actionsOf(addressesSection())).toEqual([]);
    expect(within(contactsSection()).getByText(CONTACTS_NOTE)).toBeInTheDocument();
    expect(within(addressesSection()).getByText(ADDRESSES_NOTE)).toBeInTheDocument();
  });
});

describe("/customers/[id] — the person's own Delete outranks their own Save (the items UX ruling M-3 / T-17 / L-1; final RED H-1, M-3)", () => {
  // The I-A / I-Afail twins (`supplier-delete.test.tsx:352-382`): a Save whose re-read is in flight when the customer is
  // deleted asked for that reading before the delete, so it must not turn the page live again, and its "saved" sentence is
  // never spoken.
  const saveThenDelete = async (deleteReread: Response) => {
    const saveReread = held();
    const calls = stubFetch([json(200, { ...NORTH, name: 'Northwind Retailx' }), saveReread.reply, empty(204), deleteReread]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await rename(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    saveReread.release(json(200, { ...NORTH, name: 'Northwind Retailx' }));
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(2));
    await tick(20);
    spoken.stop();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'GET', 'DELETE', 'GET']);
    expect(region().textContent).toBe(AFTER);
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
  };

  it('an older Save re-read landing after a 204 does not turn the page live; "saved" is never spoken (I-A)', async () => {
    await saveThenDelete(json(200, { ...ARCHIVED, name: 'Northwind Retailx' }));
    expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument();
    expect(deleteButton()).toBeNull();
    expect(field('Name')).toBeNull();
  });

  it("…and the same when the delete's own re-read fails: no Delete customer, no form, the delete's region error (I-Afail, the 204 floor)", async () => {
    await saveThenDelete(json(503, {}));
    expect(deleteButton()).toBeNull();
    expect(field('Name')).toBeNull();
    expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument();
  });

  // T1 (the twin of `supplier-delete.test.tsx:387`; final RED M-3): the 200 path, where the commit floor is reached. One
  // field suffices (Code, M-3's example): the delete's re-read is NORTH so the dropped Save body is observable.
  it('T1 — a Code Save answering 200 after the 204, whose re-read fails: not live again, the body not committed, no "saved", no region error; the h1 keeps focus', async () => {
    const patch = held();
    const calls = stubFetch([patch.reply, empty(204), json(200, ARCHIVED), json(503, {})]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await u.clear(field('Code')!);
    await u.type(field('Code')!, 'NORTH2');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await openAndConfirm(u);
    await waitFor(() => expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument());
    patch.release(json(200, { ...NORTH, code: 'NORTH2' }));
    await tick();
    await tick();
    spoken.stop();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
    expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument();
    expect(deleteButton()).toBeNull();
    expect(field('Name')).toBeNull();
    expect(screen.getByText('NORTH', { selector: 'dd' })).toBeInTheDocument();
    expect(region().textContent).toBe(AFTER);
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    expect(h1()).toHaveFocus();
  });

  it('T2 — a Save refused R3 after the 204, whose re-read fails: no "Not saved", no region error; the h1 keeps focus, "After" only', async () => {
    const patch = held();
    const calls = stubFetch([patch.reply, empty(204), json(200, ARCHIVED), json(503, {})]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument());
    patch.release(refused('customer.is_archived', R3));
    await tick();
    await tick();
    spoken.stop();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    // Belt and braces: with the re-read failing, no refusal can reach the page (the refusal half is T-17a/b/c).
    expect(screen.queryByText('Not saved')).toBeNull();
    expect(screen.queryByText(R3)).toBeNull();
    expect(h1()).toHaveFocus();
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
  });

  it("C1 (control) — the delete's own re-read fails too: exactly one region error (the delete's), whose heading keeps focus after the Save's late answer", async () => {
    const patch = held();
    const calls = stubFetch([patch.reply, empty(204), json(503, {}), json(503, {})]);
    const u = userEvent.setup();
    show();
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(screen.getByText(REREAD_FAILED)).toBeInTheDocument());
    const errorHeading = () => screen.getByText(REREAD_FAILED).closest('section')!.querySelector('h2');
    await waitFor(() => expect(errorHeading()).toHaveFocus());
    const shown = errorHeading();
    patch.release(json(200, { ...NORTH, name: 'Northwind Retailx' }));
    await tick();
    await tick();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
    expect(screen.getAllByText(REREAD_FAILED)).toHaveLength(1);
    expect(errorHeading()).toHaveFocus();
    expect(errorHeading()).toBe(shown);
    expect(deleteButton()).toBeNull();
    expect(field('Name')).toBeNull();
  });

  it('C2 (control) — own delete, then Restore, then a Save sent after it whose re-read fails: the region error IS shown', async () => {
    const calls = stubFetch([empty(204), json(200, ARCHIVED), json(200, NORTH), json(200, NORTH), json(200, { ...NORTH, name: 'Northwind Retailx' }), json(503, {})]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await u.click(await screen.findByRole('button', { name: 'Restore customer' }));
    await waitFor(() => expect(field('Name')).toBeInTheDocument());
    await rename(u);
    expect(await screen.findByText(REREAD_FAILED)).toBeInTheDocument();
    await waitFor(() => expect(region()).toHaveTextContent(SAVED));
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET', 'POST', 'GET', 'PATCH', 'GET']);
  });

  it('C3 (control) — a Save answering 200 after the 204 whose re-read is answered 403: the denied state renders (the swap is kept)', async () => {
    const patch = held();
    const calls = stubFetch([patch.reply, empty(204), json(200, ARCHIVED), problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument());
    patch.release(json(200, { ...NORTH, name: 'Northwind Retailx' }));
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to customers." })).toBeInTheDocument();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
  });

  it("…and the same 200 while the delete's re-read is in flight: no region error flashes, no \"saved\"", async () => {
    const patch = held();
    const reread = held();
    const calls = stubFetch([patch.reply, empty(204), reread.reply, json(503, {})]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(calls).toHaveLength(3));
    patch.release(json(200, { ...NORTH, name: 'Northwind Retailx' }));
    await tick();
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    reread.release(json(200, ARCHIVED));
    await tick();
    spoken.stop();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
    expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument();
    expect(field('Name')).toBeNull();
    expect(screen.queryByText(REREAD_FAILED)).toBeNull();
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER]);
  });

  const expectOwnDeleteOnly = (spoken: string[]) => {
    expect(screen.queryByText('Not saved')).toBeNull();
    expect(screen.queryByText(R3)).toBeNull();
    expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument();
    expect(h1()).toHaveFocus();
    expect(spoken.filter((t) => t !== '')).toEqual([AFTER]);
    expect(region().textContent).toBe(AFTER);
    expect(screen.queryAllByRole('textbox')).toEqual([]);
  };

  it('T-17a — the refusal settles first (its re-read reads archived, under the dialog), then the 204: the banner that showed is cleared', async () => {
    const patch = held();
    const del = held();
    const calls = stubFetch([patch.reply, del.reply, json(200, ARCHIVED), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    patch.release(refused('customer.is_archived', R3));
    await waitFor(() => expect(screen.getByText(R3)).toBeInTheDocument());
    del.release(empty(204));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await tick();
    spoken.stop();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
    expectOwnDeleteOnly(spoken.texts);
  });

  it("T-17b — the 204 is handled first, and the refusal settles while the delete's re-read is in flight: no banner", async () => {
    const patch = held();
    const del = held();
    const delReread = held();
    const calls = stubFetch([patch.reply, del.reply, delReread.reply, json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    del.release(empty(204));
    await waitFor(() => expect(calls).toHaveLength(3));
    patch.release(refused('customer.is_archived', R3));
    await waitFor(() => expect(calls).toHaveLength(4));
    await tick();
    delReread.release(json(200, ARCHIVED));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await tick();
    spoken.stop();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
    expectOwnDeleteOnly(spoken.texts);
  });

  it('T-17c — the refusal settles after the dialog has closed and the h1 has focus: no banner, and the h1 keeps focus', async () => {
    const patch = held();
    const del = held();
    const calls = stubFetch([patch.reply, del.reply, json(200, ARCHIVED), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show();
    const spoken = textsOf(region());
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    del.release(empty(204));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(h1()).toHaveFocus();
    patch.release(refused('customer.is_archived', R3));
    await waitFor(() => expect(calls).toHaveLength(4));
    await tick();
    await tick();
    spoken.stop();
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET', 'GET']);
    expectOwnDeleteOnly(spoken.texts);
  });

  it('T-17d (control) — after an own delete and a restore, a Save refused and re-read archived (deleted elsewhere) still shows its banner, focused', async () => {
    const calls = stubFetch([empty(204), json(200, ARCHIVED), json(200, NORTH), json(200, NORTH), refused('customer.is_archived', R3), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show();
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await u.click(await screen.findByRole('button', { name: 'Restore customer' }));
    await waitFor(() => expect(field('Name')).toBeInTheDocument());
    await rename(u);
    expect(await screen.findByText(R3)).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Not saved')).toHaveFocus());
    expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET', 'POST', 'GET', 'PATCH', 'GET']);
    expect(screen.getByText(ARCHIVED_BANNER)).toBeInTheDocument();
  });

  // Final RED H-1 fix 3 (R1-4.5, no supplier twin): the shared-name dialog lives inside the form. A Save refused
  // `customer.name_is_shared` while the DELETE is held opens it over the busy Delete dialog; the 204 (its re-read failing)
  // unmounts the form on `deletedHere`, and with it the dialog, so **Save anyway** can never be pressed over an own 204.
  it('R1-4.5 — Save refused shared-name while the DELETE is held, then the 204 with a 503 re-read: no shared-name dialog, no Save anyway; PATCH, DELETE, GET only', async () => {
    const patch = held();
    const del = held();
    const calls = stubFetch([patch.reply, del.reply, json(503, {})]);
    const u = userEvent.setup();
    show();
    await rename(u);
    await openAndConfirm(u);
    await waitFor(() => expect(calls).toHaveLength(2));
    patch.release(refused('customer.name_is_shared', SHARED));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save anyway', hidden: true })).toBeInTheDocument());
    del.release(empty(204));
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await tick();
    await tick();
    expect(screen.queryByRole('button', { name: 'Save anyway', hidden: true })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Another customer is already called “Northwind Retailx”.', hidden: true })).toBeNull();
    expect(screen.queryAllByRole('dialog', { hidden: true })).toEqual([]);
    expect(calls.map((c) => c.method)).toEqual(['PATCH', 'DELETE', 'GET']);
  });
});

// The section probes (the D-3 twins of `supplier-delete.test.tsx:680`, `:704`, `:725`; final RED L-3: once per section kind).
// A section write's (or Retry's) list re-read still out when Delete customer is pressed: its late answer speaks nothing —
// `onDeleteStarted`'s counted clear supersedes the write a correction would replace (K-9) — and moves no focus.
describe('/customers/[id] — section actions still answering when Delete customer is pressed (D-3 probes)', () => {
  it('Contacts — Edit saved, the section re-read held, then Delete customer 204: the re-read failing later says nothing and moves no focus', async () => {
    const reread = held();
    const calls = stubFetch([json(200, { ...C1, name: 'Ann' }), reread.reply, empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    showWithSections({ addresses: okAddresses([]) });
    const spoken = textsOf(region());
    await u.click(within(contactsSection()).getByRole('button', { name: 'Edit Contact 1' }));
    const name = within(dialog()).getByRole('textbox', { name: 'Name' });
    await u.clear(name);
    await u.type(name, 'Ann');
    await u.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(region()).toHaveTextContent('“Ann” was saved.'));
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    reread.release(json(503, {}));
    await tick();
    await tick();
    spoken.stop();
    expect(what(calls)).toEqual([`PATCH ${CONTACTS}/${C1.id}`, `GET ${CONTACTS}`, `DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(region().textContent).toBe(AFTER);
    expect(spoken.texts.filter((t) => t !== '')).toEqual(['“Ann” was saved.', AFTER]);
    expect(h1()).toHaveFocus();
  });

  it('Addresses — Edit saved, the section re-read held, then Delete customer 204: the re-read failing later says nothing and moves no focus', async () => {
    const reread = held();
    const calls = stubFetch([json(200, { ...A1, city: 'York' }), reread.reply, empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    showWithSections({ contacts: okContacts([]) });
    const spoken = textsOf(region());
    await u.click(within(addressesSection()).getByRole('button', { name: 'Edit shipping address 1 High St' }));
    const city = within(dialog()).getByRole('textbox', { name: 'City' });
    await u.clear(city);
    await u.type(city, 'York');
    await u.click(within(dialog()).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(region()).toHaveTextContent('The shipping address “1 High St” was saved.'));
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    reread.release(json(503, {}));
    await tick();
    await tick();
    spoken.stop();
    expect(what(calls)).toEqual([`PATCH ${ADDRESSES}/${A1.id}`, `GET ${ADDRESSES}`, `DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(region().textContent).toBe(AFTER);
    expect(spoken.texts.filter((t) => t !== '')).toEqual(['The shipping address “1 High St” was saved.', AFTER]);
    expect(h1()).toHaveFocus();
  });

  it('Contacts — Remove 204, the section re-read held, then Delete customer 204: the re-read failing later says nothing and moves no focus', async () => {
    const reread = held();
    const calls = stubFetch([empty(204), reread.reply, empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    showWithSections({ addresses: okAddresses([]) });
    const spoken = textsOf(region());
    await u.click(within(contactsSection()).getByRole('button', { name: 'Remove Contact 1' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(region()).toHaveTextContent('“Contact 1” was removed from the contacts.'));
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    reread.release(json(503, {}));
    await tick();
    await tick();
    spoken.stop();
    expect(what(calls)).toEqual([`DELETE ${CONTACTS}/${C1.id}`, `GET ${CONTACTS}`, `DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(region().textContent).toBe(AFTER);
    expect(spoken.texts.filter((t) => t !== '')).toEqual(['“Contact 1” was removed from the contacts.', AFTER]);
    expect(h1()).toHaveFocus();
  });

  it('Addresses — Remove 204, the section re-read held, then Delete customer 204: the re-read failing later says nothing and moves no focus', async () => {
    const reread = held();
    const calls = stubFetch([empty(204), reread.reply, empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    showWithSections({ contacts: okContacts([]) });
    const spoken = textsOf(region());
    await u.click(within(addressesSection()).getByRole('button', { name: 'Remove shipping address 1 High St' }));
    await u.click(within(dialog()).getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(region()).toHaveTextContent('The shipping address “1 High St” was removed.'));
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    reread.release(json(503, {}));
    await tick();
    await tick();
    spoken.stop();
    expect(what(calls)).toEqual([`DELETE ${ADDRESSES}/${A1.id}`, `GET ${ADDRESSES}`, `DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(region().textContent).toBe(AFTER);
    expect(spoken.texts.filter((t) => t !== '')).toEqual(['The shipping address “1 High St” was removed.', AFTER]);
    expect(h1()).toHaveFocus();
  });

  // The `:725` twin, its "speaks no count" half STRUCK by FE-LEAD (final RED L-3 allows it, with a reason): unlike the
  // supplier's CatalogueSection (S-7 D-3: the count goes through `replaceIfCurrent` with the Retry press's own clear), the
  // shipped customer sections (C-1 / C-4a / C-5a) write a successful Retry's count with the counted `announce`, so a Retry
  // answered after the 204 still speaks its count after "After". The count is true (contacts and addresses are kept), but it
  // is the one sentence a Delete press does not supersede. Changing it changes shipped section code outside the C-6 apply
  // list, so it is pinned here as a KNOWN LIMIT: `docs/design/frontend-residuals.md` FE-R17 (Low, OPEN; its closing work, the
  // CatalogueSection shape in its own commit, moves this pin deliberately). The "moves no focus" half and the section's lost
  // actions are asserted as in the twin.
  it.each([
    ['Contacts', CONTACTS, () => contactsSection(), () => json(200, page([C1])), '1 contact for this customer.'],
    ['Addresses', ADDRESSES, () => addressesSection(), () => json(200, page([A1])), '1 address for this customer.'],
  ] as const)("%s — the section's Retry held, then Delete customer 204: the Retry's late answer moves no focus; KNOWN LIMIT: it still speaks its count after \"After\"", async (which, list, sectionOf, answer, count) => {
    const retryRead = held();
    const calls = stubFetch([retryRead.reply, empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    showWithSections(which === 'Contacts' ? { contacts: { kind: 'server-error' }, addresses: okAddresses([]) } : { contacts: okContacts([]), addresses: { kind: 'server-error' } });
    const spoken = textsOf(region());
    await u.click(within(sectionOf()).getByRole('button', { name: 'Retry' }));
    await openAndConfirm(u);
    await waitFor(() => expect(region()).toHaveTextContent(AFTER));
    await act(async () => retryRead.release(answer()));
    await tick();
    spoken.stop();
    expect(what(calls)).toEqual([`GET ${list}`, `DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(spoken.texts.filter((t) => t !== '')).toEqual([AFTER, count]);
    expect(h1()).toHaveFocus();
    expect(within(sectionOf()).queryAllByRole('button')).toEqual([]);
  });
});

// R1-4.4 (design L-9, as corrected by final RED M-2): the K-9 late correction. A Contacts write's list re-read is held; Delete
// customer runs to a 204 (archived re-read); the held re-read then fails, so the section's list-stale correction would land
// through `replaceIfCurrent` — but `onDeleteStarted`'s counted clear and the counted "After" have moved the page counter on,
// so the region still reads "After". A guard against MC-4b (both through the raw writer); MC-4 alone cannot redden it.
describe('/customers/[id] — Delete customer: a section correction never overwrites "After" (K-9, R1-4.4)', () => {
  it("an Add contact 201 whose list re-read is held; Delete customer 204 → archived; the re-read fails: the region still reads \"After\", the stale form is never written", async () => {
    const reread = held();
    const calls = stubFetch([json(201, contact(9, { name: 'Ann Lee', email: null, phone: null })), reread.reply, empty(204), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    showWithSections({ addresses: okAddresses([]) });
    const spoken = textsOf(region());
    await u.click(within(contactsSection()).getAllByRole('button', { name: 'Add contact' })[0]!);
    await u.type(within(dialog()).getByRole('textbox', { name: 'Name' }), 'Ann Lee');
    await u.click(within(dialog()).getByRole('button', { name: 'Add contact' }));
    await waitFor(() => expect(region()).toHaveTextContent('“Ann Lee” was added to the contacts.'));
    await openAndConfirm(u);
    await waitFor(() => expect(region().textContent).toBe(AFTER));
    await act(async () => reread.release(json(503, {})));
    await tick();
    await tick();
    spoken.stop();
    expect(what(calls)).toEqual([`POST ${CONTACTS}`, `GET ${CONTACTS}`, `DELETE ${CUSTOMER}`, `GET ${CUSTOMER}`]);
    expect(region().textContent).toBe(AFTER);
    expect(spoken.texts).not.toContain(`“Ann Lee” was added to the contacts. ${LIST_STALE}`);
    expect(spoken.texts.filter((t) => t !== '')).toEqual(['“Ann Lee” was added to the contacts.', AFTER]);
  });
});

// FE-D1 order on the customer delete (design R1-4.2; the `item-delete.test.tsx:980-1002` shape), plain and under
// StrictMode: when the h1 takes focus the dialog is gone and the "After" sentence is not yet written.
for (const strict of [false, true]) {
  const wrap = (ui: ReactElement) => (strict ? <StrictMode>{ui}</StrictMode> : ui);
  describe(`Delete customer — FE-D1 order${strict ? ' (StrictMode)' : ''}`, () => {
    // "announce" is a deferred setState, so the h1 always takes focus before the text reaches the DOM whichever is called
    // first; this test pins the flushSync close (R18b), not the call order.
    it('204: the dialog closes, the h1 takes focus, THEN "After" is written; one refresh', async () => {
      stubFetch([empty(204), json(200, ARCHIVED)]);
      const u = userEvent.setup();
      renderWired(wrap(<CustomerPage customer={NORTH} canEdit={false} canRestore canDelete />));
      await u.click(deleteButton()!);
      const atFocus: { text: boolean; dialog: boolean }[] = [];
      const onFocusIn = (e: FocusEvent) => {
        if ((e.target as HTMLElement).tagName === 'H1') atFocus.push({ text: (document.body.textContent ?? '').includes(AFTER), dialog: document.querySelector('[role="dialog"]') !== null });
      };
      document.addEventListener('focusin', onFocusIn);
      await u.click(confirm());
      await waitFor(() => expect(region()).toHaveTextContent(AFTER));
      document.removeEventListener('focusin', onFocusIn);
      expect(atFocus[0]).toEqual({ text: false, dialog: false });
      expect(h1()).toHaveFocus();
      expect(nav.refresh).toHaveBeenCalledTimes(1);
    });
  });
}

// R10-8 (b4-architecture.md; c6-delete-takeover-design.md R1-4.1; registered in `test/architecture.test.ts`
// `R10_8_RECORD_PAGES`): a 204 whose own re-read answers 403/404 swaps the page to ST-4b/ST-5. Focus moves ONCE, to the
// swapped h1 — `closeDelete`'s flushSync commits the pending swap together with the close — nothing says "was deleted"
// (Q-UX-A), the router refreshes once, only DELETE + GET are sent, and the dialog is gone with the view. (h) identifies the
// pressed button by node (the confirm element itself), not by its text.
describe('Delete customer — its own re-read hides the record (delete-swap, branch A1)', () => {
  for (const [st, answer, heading] of [
    [403, () => problem(403, 'permission-denied'), "You don't have access to customers."],
    [404, () => problem(404, 'not-found'), "We couldn't find that."],
  ] as const) {
    it(`a 204 whose re-read answers ${st}: focus moves once, to "${heading}"; nothing says it was deleted; one refresh; no dialog`, async () => {
      const calls = stubFetch([empty(204), answer()]);
      const u = userEvent.setup();
      show();
      await u.click(deleteButton()!);
      const pressed = confirm();
      const stops: EventTarget[] = [];
      const rec = (e: FocusEvent) => {
        if (e.target !== null) stops.push(e.target);
      };
      document.addEventListener('focusin', rec);
      try {
        await u.click(pressed);
        await screen.findByRole('heading', { level: 1, name: heading });
        await new Promise((t) => setTimeout(t, 50));
      } finally {
        document.removeEventListener('focusin', rec);
      }
      // (h) every focus stop after the pressed button's own: exactly the swapped h1 (all elements, not only headings).
      const at = stops.indexOf(pressed);
      expect(at).toBeGreaterThanOrEqual(0);
      const after = stops.slice(at + 1) as HTMLElement[];
      expect(after.map((t) => `${t.tagName} ${t.textContent?.trim()}`)).toEqual([`H1 ${heading}`]);
      // (a)
      expect(screen.getByRole('heading', { level: 1, name: heading })).toHaveFocus();
      expect(after[0]).toBe(screen.getByRole('heading', { level: 1, name: heading }));
      // (n)
      expect(document.body.textContent).not.toContain(AFTER);
      expect(document.body.textContent).not.toContain(AFTER_RESTORED);
      // (r)
      expect(nav.refresh).toHaveBeenCalledTimes(1);
      // (f) / (g)
      expect(calls.map((c) => c.method)).toEqual(['DELETE', 'GET']);
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  }
});
