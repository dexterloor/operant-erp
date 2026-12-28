import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: vi.fn(), refresh: nav.refresh, push: vi.fn() }), usePathname: () => '/suppliers/x' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import type { PageHistory } from '@/app/(app)/HistorySection';
import { SupplierPage, type SupplierPageProps } from '@/app/(app)/suppliers/[id]/SupplierPage';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { AuditRecord } from '@/lib/api/audit';
import type { Item } from '@/lib/api/items';
import type { Supplier, SupplierProduct } from '@/lib/api/suppliers';
import type { HistoryRow, RecordHistoryLoad } from '@/lib/audit/load';
import { SID, TZ, VIEWER_ID, empty, held, json, page, problem, refused, stubFetch, type Recorded, type Reply } from './harness';

// The supplier page's History. For someone who may see supplier catalogues it holds the catalogue's changes too; for anyone else it
// holds the supplier's own, and says so. A save, a delete or a restore of the supplier refreshes the page, which brings a new History;
// a catalogue write refreshes nothing, so the section reads itself. The real page, section, dialogs, loader and transport over a
// stubbed fetch (the customer page's twin is `customer-history.test.tsx`). Each test names its plant.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const ID = '8c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const LIVE: Supplier = { id: ID, code: 'ACME', name: 'Acme Supplies', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ARCHIVED: Supplier = { ...LIVE, archived_at: '2026-03-04T11:00:00Z' };
const entry = (n: number, sku: string): SupplierProduct => ({
  id: `e0000000-0000-4000-8000-00000000000${n}`,
  supplier_sku: `S-${n}`,
  inventory_item: { id: `9a0b1c2d-3e4f-4a5b-8c6d-7e8f9a0b1c0${n}`, sku, name: `Item ${n}` },
  unit_cost: '10.0000',
  currency_code: 'GBP',
  lead_time_days: 7,
  minimum_order_quantity: '1.000000',
  unit_of_measure_code: 'EA',
});
const [E1, E2, E9] = [entry(1, 'BOLT-1'), entry(2, 'BOLT-2'), entry(9, 'NEW-9')];
const NEW9: Item = { id: E9.inventory_item.id, sku: 'NEW-9', name: 'Item 9', unit_of_measure_code: 'EA', reorder_point: '0.000000', reorder_quantity: '0.000000', safety_stock: '0.000000', supplier: null, archived_at: null, holds_stock: false };
const CATALOGUE: NonNullable<SupplierPageProps['catalogue']> = { initial: { kind: 'ok', entries: [E1, E2], nextCursor: null }, canOpenItem: false, canEdit: true, canAdd: true, canRemove: true };

const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
/** The nth event, oldest first, as the API serves it; its record is the supplier, or one of its catalogue entries. */
const served = (n: number, event_type: string): AuditRecord => {
  const subject_type = event_type.split('.')[0]!;
  return {
    id: `b1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
    occurred_at: `2026-03-0${n}T09:00:00Z`,
    event_type,
    actor: ADA,
    actor_label: ADA.display_name,
    subject_type,
    subject_id: subject_type === 'supplier' ? ID : `e1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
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
const historyOf = (load: RecordHistoryLoad, readId = 'read-1', withParts = true): PageHistory => ({ subject: { type: 'supplier', id: ID, withParts }, load, readId, viewerId: VIEWER_ID });
const CREATED = row(1, 'supplier.created');

/** `POST products`, `PATCH products/x`, `GET supplier`, `GET items`, `GET history`: the method, and what it is sent to. */
const keyOf = ({ method, url }: Recorded): string => {
  const path = new URL(url, 'http://localhost').pathname;
  if (path === '/bff/api/audit-log/records') return `${method} history`;
  return `${method} ${path.replace(`/bff/api/suppliers/${ID}`, 'supplier').replace(/^supplier\/|^\/bff\/api\//, '').replace(/\/[0-9a-f-]{36}$/, '/x')}`;
};
/** Answers each request from its own queue, in order. The catalogue, the items and the live supplier are always served; anything else unqueued answers 500. */
function serve(routes: Record<string, Reply[]>): Recorded[] {
  const left = new Map<string, Reply[]>(Object.entries(routes).map(([k, replies]) => [k, [...replies]]));
  const always: Record<string, () => Response> = {
    'GET products': () => json(200, page([E1, E2])),
    'GET items': () => json(200, page([NEW9])),
    'GET supplier': () => json(200, LIVE),
  };
  const answer: Reply = (req) => {
    const key = keyOf(req);
    const next = left.get(key)?.shift() ?? always[key]?.() ?? json(500, { unexpected: `${key} ${req.url}` });
    return typeof next === 'function' ? next(req) : next;
  };
  return stubFetch(Array.from({ length: 60 }, () => answer));
}
const historyReads = (calls: Recorded[]) => calls.filter((c) => keyOf(c) === 'GET history').map((c) => Object.fromEntries(new URL(c.url, 'http://localhost').searchParams));
/** The first page of this supplier's History alone, and with its catalogue. */
const ALONE = { subject_type: 'supplier', subject_id: ID };
const FIRST_PAGE = { ...ALONE, include_parts: 'true' };

/** The page of someone who may do everything here. */
const ui = (over: Partial<SupplierPageProps> = {}) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <SupplierPage initial={LIVE} canEdit canRestore canDelete catalogue={CATALOGUE} documents={{ purchaseOrders: true }} history={historyOf(ok([CREATED]))} {...over} />
    </BffProvider>
  </TooltipProvider>
);
/** The page of someone who may not see supplier catalogues. */
const withoutCatalogue = (load: RecordHistoryLoad, readId = 'read-1') => ui({ catalogue: null, history: historyOf(load, readId, false) });
const heading = () => screen.getByRole('heading', { level: 2, name: 'History', hidden: true });
const section = () => heading().closest('section')!;
const happened = () => within(section()).queryAllByRole('row', { hidden: true }).slice(1).map((r) => within(r).getAllByRole('cell', { hidden: true })[1]!.textContent);
const inHistory = (name: string) => within(section()).getByRole('button', { name });
const pageRegion = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const historyRegion = () => within(section()).getByRole('status', { hidden: true });
const catalogue = () => screen.getByRole('region', { name: 'Catalogue' });
const catalogueHeading = () => within(catalogue()).getByRole('heading', { level: 2, name: 'Catalogue' });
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
  /** The button in the catalogue that opens its dialog. */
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
/** The three writes of a catalogue entry. */
const WRITES: readonly (readonly [string, Write])[] = [
  [
    'adding an entry',
    {
      open: 'Add to catalogue',
      fill: async (u) => {
        await press(u, 'Choose NEW-9');
        for (const [name, text] of [['Supplier SKU', 'S-9'], ['Unit cost (GBP)', '10'], ['Lead time (days)', '7'], ['Minimum order quantity', '1']] as const) await retype(u, name, text);
      },
      send: 'Add to catalogue',
      route: 'POST products',
      answer: () => json(201, E9),
      event: 'supplier_product.created',
      sentence: "Added an item to a supplier's catalogue",
    },
  ],
  ['editing an entry', { open: 'Edit BOLT-2', fill: (u) => retype(u, 'Lead time (days)', '9'), send: 'Save', route: 'PATCH products/x', answer: () => json(200, { ...E2, lead_time_days: 9 }), event: 'supplier_product.updated', sentence: "Changed an item in a supplier's catalogue" }],
  ['removing an entry', { open: 'Remove BOLT-2', fill: async () => {}, send: 'Remove', route: 'DELETE products/x', answer: () => empty(204), event: 'supplier_product.deleted', sentence: "Removed an item from a supplier's catalogue" }],
];
const REMOVE = WRITES[2]![1];
const openDialog = async (u: U, w: Write) => {
  await u.click(within(catalogue()).getByRole('button', { name: w.open }));
  await screen.findByRole('dialog');
};
const removeEntry = async (u: U) => {
  await openDialog(u, REMOVE);
  await press(u, 'Remove');
};
const REMOVED = () => json(200, page([served(2, 'supplier_product.deleted'), served(1, 'supplier.created')]));
const WITH_REMOVED = [REMOVE.sentence, 'Added a supplier'];

const COVERS =
  "This shows recorded changes to this supplier and to its catalogue, including entries since removed, and who made them. It doesn't say which item, or what was changed. Purchase orders aren't listed.";
const COVERS_ALONE =
  'This shows recorded changes to this supplier, and who made them. It doesn\'t say what was changed. Changes to supplier catalogues aren\'t shown here: to see those you need the "View supplier catalogues" permission. Purchase orders aren\'t listed.';
const HISTORY_LABEL = 'See the history of records they can view, including deleted ones, and who made each change';
const DENIED = `You can't see this history any more. It needs the "${HISTORY_LABEL}", "View suppliers" and "View supplier catalogues" permissions. Reload the page to see what you still can.`;
const DENIED_ALONE = `You can't see this history any more. It needs the "${HISTORY_LABEL}" and "View suppliers" permissions.`;

describe('/suppliers/[id] — the History section', () => {
  // Plants: put it before the catalogue → red; hide it on an archived supplier → red (archived).
  it.each([
    ['a live', LIVE],
    ['an archived', ARCHIVED],
  ])('%s supplier shows it, last on the page, after the catalogue', (_, initial) => {
    render(ui({ initial }));
    expect(screen.getAllByRole('heading').map((h) => h.textContent).slice(-2)).toEqual(['Catalogue', 'History']);
    expect(happened()).toEqual(['Added a supplier']);
  });

  it('the supplier’s and its catalogue’s seven events in one list, with what it covers above it and no link', () => {
    const events = ['supplier.restored', 'supplier.deleted', 'supplier.updated', 'supplier_product.deleted', 'supplier_product.updated', 'supplier_product.created', 'supplier.created'];
    render(ui({ history: historyOf(ok(events.map((event, i) => row(7 - i, event)))) }));
    expect(happened()).toEqual([
      'Restored a supplier',
      'Deleted a supplier',
      'Changed a supplier',
      "Removed an item from a supplier's catalogue",
      "Changed an item in a supplier's catalogue",
      "Added an item to a supplier's catalogue",
      'Added a supplier',
    ]);
    expect(within(section()).getByText(COVERS)).toBeInTheDocument();
    expect(within(section()).queryByRole('link')).toBeNull();
  });

  it('a viewer who may not read it: no section, and a catalogue write asks for none', async () => {
    const calls = serve({ [REMOVE.route]: [REMOVE.answer()] });
    render(ui({ history: null }));
    expect(screen.queryByRole('heading', { name: 'History' })).toBeNull();
    await removeEntry(userEvent.setup());
    await waitFor(noDialog);
    await settle();
    expect(historyReads(calls)).toEqual([]);
  });

  it('Older and Newer ask for the catalogue’s changes too', async () => {
    const calls = serve({ 'GET history': [json(200, page([served(1, 'supplier.created')], { previous_cursor: 'p1' })), json(200, page([served(3, 'supplier_product.created')], { next_cursor: 'n1' }))] });
    render(ui({ history: historyOf(ok([row(3, 'supplier_product.created')], 'n1')) }));
    const u = userEvent.setup();
    await u.click(inHistory('Older'));
    await waitFor(() => expect(happened()).toEqual(['Added a supplier']));
    await u.click(inHistory('Newer'));
    await waitFor(() => expect(happened()).toEqual(["Added an item to a supplier's catalogue"]));
    expect(historyReads(calls)).toEqual([
      { ...FIRST_PAGE, after: 'n1' },
      { ...FIRST_PAGE, before: 'p1' },
    ]);
  });

  // Plant: always the full sentence → red.
  it('without the catalogue: the supplier’s own rows, a sentence that says what isn’t shown, and Older doesn’t ask for it', async () => {
    const calls = serve({ 'GET history': [json(200, page([served(1, 'supplier.created')]))] });
    render(withoutCatalogue(ok([row(3, 'supplier.updated')], 'n1')));
    expect(happened()).toEqual(['Changed a supplier']);
    expect(within(section()).getByText(COVERS_ALONE)).toBeInTheDocument();
    expect(within(section()).queryByText(COVERS)).toBeNull();
    await userEvent.setup().click(inHistory('Older'));
    await waitFor(() => expect(happened()).toEqual(['Added a supplier']));
    expect(historyReads(calls)).toEqual([{ ...ALONE, after: 'n1' }]);
  });

  // Plant: leave the parts out of the list's key → red, both. The newest event is the same, so only that starts the list afresh.
  it('a refresh after the catalogue’s permission was lost, or gained: the rows change with the sentence', async () => {
    const all = ok([row(3, 'supplier.updated'), row(2, 'supplier_product.created'), CREATED]);
    const own = ok([row(3, 'supplier.updated'), CREATED]);
    const { rerender } = render(ui({ history: historyOf(all) }));
    expect(happened()).toEqual(['Changed a supplier', "Added an item to a supplier's catalogue", 'Added a supplier']);
    rerender(withoutCatalogue(own, 'read-2'));
    expect(happened()).toEqual(['Changed a supplier', 'Added a supplier']);
    expect(within(section()).getByText(COVERS_ALONE)).toBeInTheDocument();
    rerender(ui({ history: historyOf(all, 'read-3') }));
    expect(happened()).toEqual(['Changed a supplier', "Added an item to a supplier's catalogue", 'Added a supplier']);
    expect(within(section()).getByText(COVERS)).toBeInTheDocument();
  });

  it('a permission lost since: all three it may have been with the catalogue, two without', () => {
    const { unmount } = render(ui({ history: historyOf({ kind: 'forbidden' }) }));
    expect(screen.getByText(DENIED)).toBeInTheDocument();
    unmount();
    render(withoutCatalogue({ kind: 'forbidden' }));
    expect(screen.getByText(DENIED_ALONE)).toBeInTheDocument();
  });

  it.each([
    ['with the catalogue', () => ui({ history: historyOf(ok([row(2, 'supplier_product.created'), CREATED])) })],
    ['without it', () => withoutCatalogue(ok([CREATED]))],
  ])('%s: no accessibility violation', async (_, shown) => {
    const { container } = render(shown());
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});

describe('/suppliers/[id] — its History is read again after a catalogue entry may have changed', () => {
  // Plants: pass no `asOf` → red, all; leave the call out of one of the three closes → red, that one.
  it.each(WRITES)('%s: one read, and its row is shown; the page isn’t refreshed', async (_, w) => {
    const calls = serve({ [w.route]: [w.answer()], 'GET history': [json(200, page([served(2, w.event), served(1, 'supplier.created')]))] });
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, w);
    await w.fill(u);
    await press(u, w.send);
    await waitFor(noDialog);
    await waitFor(() => expect(happened()).toEqual([w.sentence, 'Added a supplier']));
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE]);
    expect(nav.refresh).not.toHaveBeenCalled();
  });

  // Plant: call it before the section asks whether to read again → red, all. Opening Add reads the items, never the History.
  it.each(WRITES)('%s, cancelled before anything is sent: the History isn’t read', async (_, w) => {
    const calls = serve({});
    render(ui());
    const u = userEvent.setup();
    await openDialog(u, w);
    await press(u, 'Cancel');
    await waitFor(noDialog);
    await settle();
    expect(calls.map(keyOf).filter((key) => key !== 'GET items')).toEqual([]);
  });

  // Plant: call it only after a success → red. The removal may have been recorded before its answer was lost.
  it('Remove, its answer lost, then Close: one read', async () => {
    const calls = serve({ [REMOVE.route]: [json(500, {})], 'GET history': [REMOVED()] });
    render(ui());
    const u = userEvent.setup();
    await removeEntry(u);
    const close = await inDialog().findByRole('button', { name: 'Close' });
    expect(historyReads(calls)).toEqual([]);
    await u.click(close);
    await waitFor(() => expect(happened()).toEqual(WITH_REMOVED));
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE]);
  });

  it('Remove refused, then Cancel: one read, and with nothing new the rows stay', async () => {
    const calls = serve({
      [REMOVE.route]: [refused('transaction.contention', 'Someone else was changing this at the same moment. Try again.')],
      'GET history': [json(200, page([served(1, 'supplier.created')]))],
    });
    render(ui());
    const u = userEvent.setup();
    await removeEntry(u);
    await inDialog().findByText('Not removed');
    await press(u, 'Cancel');
    await waitFor(noDialog);
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE]);
    expect(happened()).toEqual(['Added a supplier']);
  });

  it('the catalogue’s own Retry: nothing is read but the catalogue', async () => {
    const calls = serve({});
    render(ui({ catalogue: { ...CATALOGUE, initial: { kind: 'server-error' } } }));
    await userEvent.setup().click(within(catalogue()).getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(within(catalogue()).getAllByRole('row')).toHaveLength(3));
    await settle();
    expect(calls.map(keyOf)).toEqual(['GET products']);
  });

  it('that read is refused: the permissions it may have been, and another write asks no more', async () => {
    const calls = serve({ [REMOVE.route]: [empty(204), empty(204)], 'GET history': [problem(403, 'permission-denied')] });
    render(ui());
    const u = userEvent.setup();
    await removeEntry(u);
    expect(await screen.findByText(DENIED)).toBeInTheDocument();
    await within(catalogue()).findByRole('button', { name: 'Remove BOLT-2' });
    await removeEntry(u);
    await waitFor(noDialog);
    await settle();
    expect(historyReads(calls)).toHaveLength(1);
  });

  // Plant (`onParentStale`): refresh through the plain router while the hook stays → red: two refreshes.
  it('Remove refused because the supplier was archived, then Close: one refresh and one read; the History it brings is read once more', async () => {
    const calls = serve({
      [REMOVE.route]: [refused('supplier.is_archived', "This supplier is archived, so nothing can be removed from its catalogue until it's restored.")],
      'GET supplier': [json(200, ARCHIVED), json(200, ARCHIVED)],
      'GET history': [json(200, page([served(2, 'supplier.deleted'), served(1, 'supplier.created')])), json(200, page([served(2, 'supplier.deleted'), served(1, 'supplier.created')]))],
    });
    const { rerender } = render(ui());
    const u = userEvent.setup();
    await removeEntry(u);
    await u.click(await inDialog().findByRole('button', { name: 'Close' }));
    expect(await screen.findByText(/This supplier was archived on/)).toBeInTheDocument();
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    expect(historyReads(calls)).toEqual([FIRST_PAGE]);
    rerender(ui({ initial: ARCHIVED, history: historyOf(ok([row(2, 'supplier.deleted'), CREATED]), 'read-2') }));
    await waitFor(() => expect(historyReads(calls)).toHaveLength(2));
    await settle();
    expect(historyReads(calls)).toHaveLength(2);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('the sentence and the focus of a removal stay as they were when History starts afresh, and History says nothing', async () => {
    const reading = held();
    serve({ [REMOVE.route]: [REMOVE.answer()], 'GET products': [json(200, page([E1]))], 'GET history': [reading.reply] });
    render(ui());
    await removeEntry(userEvent.setup());
    await waitFor(() => expect(pageRegion()).toHaveTextContent('BOLT-2 was removed from the catalogue.'));
    await settle();
    expect(catalogueHeading()).toHaveFocus();
    reading.release(REMOVED());
    await waitFor(() => expect(happened()).toEqual(WITH_REMOVED));
    await settle();
    expect(pageRegion()).toHaveTextContent('BOLT-2 was removed from the catalogue.');
    expect(pageRegion()).not.toBe(historyRegion());
    expect(historyRegion()).toBeEmptyDOMElement();
    expect(catalogueHeading()).toHaveFocus();
  });
});

// A save, a delete or a restore starts a refresh. The History it brings may have been read before a catalogue write made while it was
// on its way, and the section always takes the server's. So the page has the section read once more.
describe('/suppliers/[id] — a refresh doesn’t take a catalogue change out of its History', () => {
  // Plant (`useHistoryAsOf`): the count alone → red, here and on the customer page.
  it('an older History arrives after the section’s own reading: one more read, and the change is back', async () => {
    const both = () => json(200, page([served(3, 'supplier_product.deleted'), served(2, 'supplier.updated'), served(1, 'supplier.created')]));
    const shown = [REMOVE.sentence, 'Changed a supplier', 'Added a supplier'];
    const calls = serve({ [REMOVE.route]: [REMOVE.answer()], 'GET history': [both(), both()] });
    const { rerender } = render(ui());
    await removeEntry(userEvent.setup());
    await waitFor(() => expect(happened()).toEqual(shown));
    expect(historyReads(calls)).toHaveLength(1);
    rerender(ui({ history: historyOf(ok([row(2, 'supplier.updated'), CREATED]), 'read-2') }));
    await waitFor(() => expect(historyReads(calls)).toHaveLength(2));
    await waitFor(() => expect(happened()).toEqual(shown));
    await settle();
    expect(historyReads(calls)).toEqual([FIRST_PAGE, FIRST_PAGE]);
  });
});

describe('/suppliers/[id] — the page turns archived, or live again, without an action of its own: the server’s History is asked for again', () => {
  const ARCHIVED_ELSEWHERE = () => refused('supplier.is_archived', "This supplier is archived, so it can't be changed until it's restored.");
  const save = async (u: U) => {
    await u.type(screen.getByRole('textbox', { name: 'Name' }), 'x');
    await u.click(screen.getByRole('button', { name: 'Save' }));
  };
  const banner = () => screen.findByText(/This supplier was archived on/);
  const refreshedOnce = async () => {
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  };

  // Plant: use the plain router → red, all three.
  it('Save refused, and the supplier reads archived: one refresh', async () => {
    serve({ 'PATCH supplier': [ARCHIVED_ELSEWHERE()], 'GET supplier': [json(200, ARCHIVED)] });
    render(ui());
    await save(userEvent.setup());
    expect(await banner()).toBeInTheDocument();
    await refreshedOnce();
  });

  it('the supplier couldn’t be read again, then Retry reads it archived: one refresh', async () => {
    serve({ 'PATCH supplier': [ARCHIVED_ELSEWHERE()], 'GET supplier': [json(500, {}), json(200, ARCHIVED)] });
    render(ui());
    const u = userEvent.setup();
    await save(u);
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await settle();
    expect(nav.refresh).not.toHaveBeenCalled();
    await u.click(retry);
    expect(await banner()).toBeInTheDocument();
    await refreshedOnce();
  });

  // Plant: a state that never goes back → red.
  it('Save refused and read archived, then Retry reads it live again: a second refresh, and no third', async () => {
    serve({
      'PATCH supplier': [ARCHIVED_ELSEWHERE()],
      'POST restoration': [refused('transaction.contention', 'Someone else was changing this at the same moment. Try again.')],
      'GET supplier': [json(200, ARCHIVED), json(500, {}), json(200, LIVE)],
    });
    render(ui());
    const u = userEvent.setup();
    await save(u);
    await banner();
    await refreshedOnce();
    await u.click(screen.getByRole('button', { name: 'Restore supplier' }));
    const retry = await screen.findByRole('button', { name: 'Retry' });
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    await u.click(retry);
    await waitFor(() => expect(screen.queryByText(/This supplier was archived on/)).toBeNull());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(2));
    await settle();
    expect(nav.refresh).toHaveBeenCalledTimes(2);
  });

  // Plant: refresh again after the close's own reading → red.
  it('Delete refused and closed while a Save is out; the Save reads it archived, then the close’s own reading does: one refresh', async () => {
    const [patch, savesReading, reading] = [held(), held(), held()];
    serve({
      'PATCH supplier': [patch.reply],
      'DELETE supplier': [refused('supplier.is_archived', "This supplier is already archived. It's in the archived suppliers.")],
      'GET supplier': [savesReading.reply, reading.reply],
    });
    render(ui());
    const u = userEvent.setup();
    await save(u);
    await u.click(screen.getByRole('button', { name: 'Delete supplier' }));
    await screen.findByRole('dialog');
    await press(u, 'Delete supplier');
    const close = await inDialog().findByRole('button', { name: 'Close' });
    patch.release(ARCHIVED_ELSEWHERE());
    await settle();
    await u.click(close);
    await waitFor(noDialog);
    savesReading.release(json(200, ARCHIVED));
    await banner();
    await settle();
    reading.release(json(200, ARCHIVED));
    await refreshedOnce();
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  /** Save is out when Delete supplier is opened; it is refused and reads the supplier archived; then Delete is refused, and closed. */
  const closeAfterBoth = async (u: U, reading: ReturnType<typeof held>, ...then: Reply[]) => {
    const patch = held();
    serve({
      'PATCH supplier': [patch.reply],
      'DELETE supplier': [refused('supplier.is_archived', "This supplier is already archived. It's in the archived suppliers.")],
      'GET supplier': [json(200, ARCHIVED), reading.reply, ...then],
    });
    render(ui());
    await save(u);
    await u.click(screen.getByRole('button', { name: 'Delete supplier' }));
    await screen.findByRole('dialog');
    patch.release(ARCHIVED_ELSEWHERE());
    await banner();
    await press(u, 'Delete supplier');
    await u.click(await inDialog().findByRole('button', { name: 'Close' }));
    await waitFor(noDialog);
    await settle();
  };

  // Plant: hold the refresh only while the dialog is open → red, all three: it goes out before the reading has answered.
  it('archived under the open Delete dialog, then Delete refused and closed: nothing until the reading answers, then one refresh', async () => {
    const reading = held();
    await closeAfterBoth(userEvent.setup(), reading);
    expect(nav.refresh).not.toHaveBeenCalled();
    reading.release(json(200, ARCHIVED));
    await refreshedOnce();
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
    await refreshedOnce();
  });

  // Plant: leave the hold in place after a live answer → red. The supplier was restored meanwhile, and the page still shows it archived.
  it('the same, and that reading finds it live: one refresh', async () => {
    const reading = held();
    await closeAfterBoth(userEvent.setup(), reading);
    expect(nav.refresh).not.toHaveBeenCalled();
    reading.release(json(200, LIVE));
    await refreshedOnce();
  });
});
