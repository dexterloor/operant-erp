import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
import { ItemPage } from '@/app/(app)/items/[id]/ItemPage';
import { ITEM_SUPPLIER_CHOICES } from '@/copy/items';
import { SUPPLIER_CHOICES } from '@/copy/purchasing';
import type { Item } from '@/lib/api/items';
import { json, page, problem, renderWired, stubFetch, type Recorded } from './harness';

// The item page's preferred supplier: someone who may edit items and see suppliers chooses, changes or removes it, and it is
// saved with the item's other fields. Everyone else sees the name as text.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const IID = '7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e';
const ACME = { id: 'c1b2c3d4-0000-4000-8000-000000000001', code: 'ACME', name: 'Acme Supplies', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const BOLT = { ...ACME, id: 'c1b2c3d4-0000-4000-8000-000000000002', code: 'BOLT', name: 'Bolt Ltd', currency_code: 'EUR' };
const PLAIN: Item = {
  id: IID,
  sku: 'A-1',
  name: 'Washer',
  unit_of_measure_code: 'EA',
  reorder_point: '10.000000',
  reorder_quantity: '5.000000',
  safety_stock: '0.000000',
  supplier: null,
  archived_at: null,
  holds_stock: false,
};
const refOf = (s: { id: string; name: string }) => ({ id: s.id, name: s.name });
const WITH_ACME: Item = { ...PLAIN, supplier: refOf(ACME) };
const WITH_BOLT: Item = { ...PLAIN, supplier: refOf(BOLT) };
const SUPPLIERS = () => json(200, page([ACME, BOLT]));

const show = (i: Item, canChooseSupplier = true, canEdit = true) => renderWired(<ItemPage initial={i} canEdit={canEdit} canRestore canChooseSupplier={canChooseSupplier} />);
const group = () => screen.getByRole('group', { name: 'Preferred supplier' });
const chooseButton = () => within(group()).getByRole('button', { name: 'Choose a supplier' });
const changeButton = () => within(group()).getByRole('button', { name: 'Change preferred supplier' });
const removeButton = () => within(group()).getByRole('button', { name: 'Remove preferred supplier' });
const save = () => screen.getByRole('button', { name: 'Save' });
const dialog = () => screen.findByRole('dialog', { name: 'Choose a supplier' });
const patches = (calls: Recorded[]) => calls.filter((c) => c.method === 'PATCH');
const listReads = (calls: Recorded[]) => calls.filter((c) => /\/bff\/api\/suppliers(\?|$)/.test(c.url));
const closed = () => waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
type U = ReturnType<typeof userEvent.setup>;
async function pick(u: U, opener: HTMLElement, code: string) {
  await u.click(opener);
  await u.click(within(await dialog()).getByRole('button', { name: `Choose ${code}` }));
  await closed();
}
const HINT = 'Optional. The supplier this item is usually bought from. When the item needs reordering, Overview can suggest an order from them, if their catalogue lists it.';
const GONE = 'This supplier was deleted after you opened the list. Choose another one.';

describe('/items/[id] — the preferred supplier', () => {
  it('none: "No preferred supplier" and Choose a supplier with the hint; one: its name, Change and Remove. It stands between the unit and the numbers', () => {
    const { unmount } = show(PLAIN);
    expect(within(group()).getByText('No preferred supplier')).toBeInTheDocument();
    expect(chooseButton()).toHaveAccessibleDescription(`No preferred supplier ${HINT}`);
    expect(within(group()).getAllByRole('button')).toHaveLength(1);
    expect(screen.getByRole('combobox', { name: 'Unit of measure' }).compareDocumentPosition(group()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(group().compareDocumentPosition(screen.getByRole('textbox', { name: 'Reorder point' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    unmount();
    show(WITH_ACME);
    expect(within(group()).getByText('Acme Supplies')).toBeInTheDocument();
    expect(changeButton()).toHaveTextContent(/^Change$/);
    expect(changeButton()).toHaveAccessibleDescription(`Acme Supplies ${HINT}`);
    expect(removeButton()).toHaveTextContent(/^Remove$/);
    expect(within(group()).queryByText('No preferred supplier')).toBeNull();
  });

  it('Choose a supplier reads the first page of live suppliers and opens on its rows, focus in the search box', async () => {
    const calls = stubFetch([SUPPLIERS()]);
    const u = userEvent.setup();
    show(PLAIN);
    expect(calls).toHaveLength(0);
    await u.click(chooseButton());
    const d = await dialog();
    expect(listReads(calls)).toHaveLength(1);
    expect([...new URL(calls[0]!.url, 'http://x').searchParams.keys()]).toEqual([]);
    expect(within(d).getByRole('searchbox')).toHaveFocus();
    expect(within(d).getByText("Archived suppliers aren't listed.")).toBeInTheDocument();
    expect(within(d).getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell').slice(0, 3).map((c) => c.textContent))).toEqual([
      ['ACME', 'Acme Supplies', 'GBP'],
      ['BOLT', 'Bolt Ltd', 'EUR'],
    ]);
  });

  it('choose, then Save, sends only supplier_id; focus goes to Change after the choice; the saved item shows it', async () => {
    const calls = stubFetch([SUPPLIERS(), json(200, WITH_BOLT), json(200, WITH_BOLT)]);
    const u = userEvent.setup();
    show(PLAIN);
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await pick(u, chooseButton(), 'BOLT');
    expect(within(group()).getByText('Bolt Ltd')).toBeInTheDocument();
    await waitFor(() => expect(changeButton()).toHaveFocus());
    // What is read with the button: which supplier is now set.
    expect(changeButton()).toHaveAccessibleDescription(`Bolt Ltd ${HINT}`);
    expect(patches(calls)).toHaveLength(0);
    await u.click(save());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(patches(calls).map((c) => JSON.parse(c.body!))).toEqual([{ supplier_id: BOLT.id }]);
    expect(within(group()).getByText('Bolt Ltd')).toBeInTheDocument();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
  });

  it('Remove, then Save, sends {"supplier_id":null}; nothing is sent before Save; focus goes to Choose a supplier', async () => {
    const calls = stubFetch([json(200, PLAIN), json(200, PLAIN)]);
    const u = userEvent.setup();
    show(WITH_ACME);
    await u.click(removeButton());
    expect(within(group()).getByText('No preferred supplier')).toBeInTheDocument();
    expect(chooseButton()).toHaveFocus();
    expect(chooseButton()).toHaveAccessibleDescription(`No preferred supplier ${HINT}`);
    expect(calls).toHaveLength(0);
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(patches(calls)[0]!.body).toBe('{"supplier_id":null}');
    await waitFor(() => expect(save()).toHaveAttribute('aria-disabled', 'true'));
  });

  it('choosing the supplier it already has leaves "Nothing to save."', async () => {
    // The list serves a newer name for the same supplier: the ids are what is compared.
    stubFetch([json(200, page([{ ...ACME, name: 'Acme Supplies Group' }]))]);
    const u = userEvent.setup();
    show(WITH_ACME);
    await pick(u, changeButton(), 'ACME');
    expect(within(group()).getByText('Acme Supplies Group')).toBeInTheDocument();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    expect(save()).toHaveAccessibleDescription('Nothing to save.');
  });

  it('a supplier left alone is never sent: a name change sends only the name, so a supplier archived since does not stop it', async () => {
    const calls = stubFetch([json(200, { ...WITH_ACME, name: 'Washers' }), json(200, { ...WITH_ACME, name: 'Washers' })]);
    const u = userEvent.setup();
    show(WITH_ACME);
    await u.type(screen.getByRole('textbox', { name: 'Name' }), 's');
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(JSON.parse(patches(calls)[0]!.body!)).toEqual({ name: 'Washers' });
  });

  it('without access to suppliers: the name as text, no button, no sentence about it, no read of the list', () => {
    const calls = stubFetch([]);
    const { unmount } = show(WITH_ACME, false);
    expect(screen.queryByRole('group', { name: 'Preferred supplier' })).toBeNull();
    expect(screen.getByText('Preferred supplier', { selector: 'dt' }).nextElementSibling).toHaveTextContent(/^Acme Supplies$/);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Save']);
    expect(screen.queryByText(HINT)).toBeNull();
    unmount();
    // Neither does access to suppliers alone, nor an archived item, offer the choice.
    const b = show(WITH_ACME, true, false);
    expect(screen.queryByRole('button', { name: /supplier/i })).toBeNull();
    b.unmount();
    show({ ...WITH_ACME, archived_at: '2026-03-04T10:00:00Z' });
    expect(screen.queryByRole('button', { name: /supplier/i })).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it('the server refuses the chosen supplier: our sentence beside the field, focus on it, the served text absent, the choice kept; a new choice drops the sentence', async () => {
    const served = 'No supplier with this id in this workspace.';
    const calls = stubFetch([SUPPLIERS(), problem(422, 'validation-failed', { errors: [{ pointer: '/supplier_id', code: 'unknown_reference', message: served }] }), SUPPLIERS()]);
    const u = userEvent.setup();
    show(PLAIN);
    await pick(u, chooseButton(), 'BOLT');
    await u.click(save());
    expect(await within(group()).findByText(GONE)).toBeInTheDocument();
    expect(changeButton()).toHaveFocus();
    expect(changeButton()).toHaveAccessibleDescription(`Bolt Ltd ${HINT} ${GONE}`);
    expect(screen.queryByText(served)).toBeNull();
    expect(screen.queryByText('Not saved')).toBeNull();
    expect(within(group()).getByText('Bolt Ltd')).toBeInTheDocument();
    expect(patches(calls)).toHaveLength(1);
    await pick(u, changeButton(), 'ACME');
    expect(screen.queryByText(GONE)).toBeNull();
  });

  it.each([
    ['Go back', async (u: U) => u.click(within(await dialog()).getByRole('button', { name: 'Go back' }))],
    ['Escape', async (u: U) => u.keyboard('{Escape}')],
  ] as const)('%s keeps the earlier choice, and focus returns to Change', async (_, leave) => {
    const calls = stubFetch([SUPPLIERS(), SUPPLIERS(), json(200, WITH_BOLT), json(200, WITH_BOLT)]);
    const u = userEvent.setup();
    show(PLAIN);
    await pick(u, chooseButton(), 'BOLT');
    await u.click(changeButton());
    await dialog();
    await leave(u);
    await closed();
    expect(within(group()).getByText('Bolt Ltd')).toBeInTheDocument();
    await waitFor(() => expect(changeButton()).toHaveFocus());
    expect(changeButton()).toHaveAccessibleDescription(`Bolt Ltd ${HINT}`);
    await u.click(save());
    await waitFor(() => expect(patches(calls)).toHaveLength(1));
    expect(JSON.parse(patches(calls)[0]!.body!)).toEqual({ supplier_id: BOLT.id });
  });

  it('searching in the dialog sends no item request, with a change waiting to be saved: neither Enter nor a submit event reaches the form', async () => {
    const calls = stubFetch([SUPPLIERS(), json(200, page([BOLT]))]);
    const u = userEvent.setup();
    show(PLAIN);
    await u.type(screen.getByRole('textbox', { name: 'Name' }), 's');
    await u.click(chooseButton());
    const box = within(await dialog()).getByRole('searchbox');
    await u.type(box, 'bo{Enter}');
    // React carries a submit event up its own tree, through the dialog's portal.
    fireEvent.submit(box);
    await waitFor(() => expect(listReads(calls)).toHaveLength(2));
    expect(new URL(listReads(calls)[1]!.url, 'http://x').searchParams.get('q')).toBe('bo');
    expect(calls.map((c) => c.method)).toEqual(['GET', 'GET']);
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('a re-read that brings another supplier shows that supplier, and Save has nothing to send', async () => {
    const other = { id: 'c1b2c3d4-0000-4000-8000-000000000003', name: 'Cobalt Ltd' };
    const calls = stubFetch([SUPPLIERS(), json(200, WITH_BOLT), json(200, { ...PLAIN, supplier: other })]);
    const u = userEvent.setup();
    show(PLAIN);
    await pick(u, chooseButton(), 'BOLT');
    await u.click(save());
    expect(await within(group()).findByText('Cobalt Ltd')).toBeInTheDocument();
    expect(within(group()).queryByText('Bolt Ltd')).toBeNull();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await u.click(save());
    expect(patches(calls)).toHaveLength(1);
  });

  it('a failed list read opens the dialog on its Retry; a lost permission says so, with Go back focused', async () => {
    stubFetch([problem(503, 'unavailable'), problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show(PLAIN);
    await u.click(chooseButton());
    let d = await dialog();
    expect(within(d).getByText("The suppliers couldn't be loaded.")).toBeInTheDocument();
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Retry' })).toHaveFocus());
    await u.click(within(d).getByRole('button', { name: 'Go back' }));
    await closed();
    await u.click(chooseButton());
    d = await dialog();
    expect(within(d).getByText(/which you no longer have/)).toHaveTextContent('This needs the View suppliers permission, which you no longer have. Your workspace administrator can grant it.');
    await waitFor(() => expect(within(d).getByRole('button', { name: 'Go back' })).toHaveFocus());
  });

  it('a session that ended while the list was read opens no dialog', async () => {
    const calls = stubFetch([problem(401, 'x', { type: 'urn:erp:bff:session-ended' })]);
    const u = userEvent.setup();
    show(PLAIN);
    await u.click(chooseButton());
    await waitFor(() => expect(chooseButton()).not.toHaveAttribute('aria-busy'));
    expect(listReads(calls)).toHaveLength(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a workspace with no supplier at all: the list says so, without speaking of orders', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: false }))]);
    const u = userEvent.setup();
    show(PLAIN);
    await u.click(chooseButton());
    expect(within(await dialog()).getByText('No suppliers yet. One can be chosen here once it has been added on the Suppliers page.')).toBeInTheDocument();
  });

  it("the dialog's words are the ones a new purchase order uses, but for the empty list's", () => {
    const q = 'x';
    for (const [key, words] of Object.entries(ITEM_SUPPLIER_CHOICES)) {
      const theirs = SUPPLIER_CHOICES[key as keyof typeof SUPPLIER_CHOICES] as unknown;
      if (typeof words !== 'function' && key !== 'noneYet') expect(words, key).toEqual(theirs);
    }
    expect(ITEM_SUPPLIER_CHOICES.chooseSupplier('A')).toBe(SUPPLIER_CHOICES.chooseSupplier('A'));
    expect(ITEM_SUPPLIER_CHOICES.noMatch(q)).toBe(SUPPLIER_CHOICES.noMatch(q));
    expect(ITEM_SUPPLIER_CHOICES.searched(q)).toBe(SUPPLIER_CHOICES.searched(q));
    for (const n of [1, 2]) {
      expect(ITEM_SUPPLIER_CHOICES.shown(n, q)).toBe(SUPPLIER_CHOICES.shown(n, q));
      expect(ITEM_SUPPLIER_CHOICES.pageShown(n, 'A', 'B')).toBe(SUPPLIER_CHOICES.pageShown(n, 'A', 'B'));
    }
  });
});
