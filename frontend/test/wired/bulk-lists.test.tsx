import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace }), usePathname: () => '/items' }));
import { ArchivableList, SEARCH_SETTLE_MS } from '@/app/(app)/ArchivableList';
import { CustomersList } from '@/app/(app)/customers/CustomersList';
import { ItemsList } from '@/app/(app)/items/ItemsList';
import { SuppliersList } from '@/app/(app)/suppliers/SuppliersList';
import { WarehousesList } from '@/app/(app)/warehouses/WarehousesList';
import listStyles from '@/app/(app)/Lists.module.css';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { LIST_STATES } from '@/copy/shell';
import type { Customer } from '@/lib/api/customers';
import type { Item } from '@/lib/api/items';
import type { Supplier } from '@/lib/api/suppliers';
import type { Warehouse } from '@/lib/api/warehouses';
import { bulkMaxIds } from '@/lib/bff/surface';
import { json, page, problem, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// Bulk delete and restore on the four reference lists: the column, the run, and what happens to the ticks, the messages and
// focus when a read or an answer lands while the person is doing something else. Every answer is released by hand, so what
// is on screen while a request is open is asserted, not inferred.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
});

const AT = '2026-11-02T10:00:00Z';
const idOf = (n: number) => `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`;
const item = (n: number, archived = false): Item => ({ id: idOf(n), sku: `SKU-${n}`, name: `Item ${n}`, unit_of_measure_code: 'EA', reorder_point: '0.000000', reorder_quantity: '0.000000', safety_stock: '0.000000', supplier: null, archived_at: archived ? AT : null, holds_stock: false });
const supplier = (n: number, archived = false): Supplier => ({ id: idOf(n), code: `S-${n}`, name: `Supplier ${n}`, country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: archived ? AT : null });
const customer = (n: number, archived = false): Customer => ({ id: idOf(n), code: `C-${n}`, name: 'Acme', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: archived ? AT : null });
const warehouse = (n: number, archived = false): Warehouse => ({ id: idOf(n), code: `W${n}`, name: `Depot ${n}`, country_code: 'GB', archived_at: archived ? AT : null });
const paged = <T,>(items: T[], nextCursor: string | null = null, previousCursor: string | null = null) => ({ kind: 'ok', items, nextCursor, previousCursor, tenantHasRows: true }) as const;
const itemsList = (items: Item[], over: { archived?: boolean; next?: string } = {}) => <ItemsList initial={paged(items, over.next ?? null)} initialArchived={over.archived} canBulk />;
const warehousesList = (warehouses: Warehouse[], archived = false) => <WarehousesList initial={{ kind: 'ok', warehouses, tenantHasRows: true }} initialArchived={archived} canBulk />;

/** Every request, open until the test answers it, oldest first. */
function server() {
  const open: { req: Recorded; resolve: (r: Response) => void }[] = [];
  const reply: Reply = (req) => new Promise<Response>((resolve) => open.push({ req, resolve }));
  const calls = stubFetch(Array.from({ length: 40 }, () => reply));
  const answer = async (r: Response) => {
    await vi.waitFor(() => expect(open.length).toBeGreaterThan(0));
    const { req, resolve } = open.shift()!;
    await act(async () => {
      resolve(r);
      await new Promise((t) => setTimeout(t, 30));
    });
    return req;
  };
  return {
    calls,
    open,
    answer,
    done: (requested: number, applied = requested) => answer(json(200, { requested, applied })),
    rows: (items: unknown[], over: Record<string, unknown> = {}) => answer(json(200, page(items, { tenant_has_rows: true, ...over }))),
    fail: () => answer(json(500, {})),
  };
}

const box = (name: string) => screen.getByRole('checkbox', { name: `Select ${name}`, hidden: true });
const allBox = () => screen.getByRole('checkbox', { name: 'Select every row on this page' });
const bar = () => document.querySelector<HTMLElement>('section[aria-label="Actions for the selected rows"]');
const press = (name: string) => within(bar()!).getByRole('button', { name });
const h1 = () => screen.getByRole('heading', { level: 1 });
const search = () => screen.getByRole('searchbox');
const listRegion = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
/** The after-message: the region that comes after the list's own and isn't the export's. */
const after = () => [...document.querySelectorAll<HTMLElement>('section > div > [role="status"]')].find((el) => !el.closest(`.${listStyles.toolbar}`))!;
const ids = (req: Recorded) => (JSON.parse(req.body!) as { ids: string[] }).ids;
const key = (req: Recorded) => req.headers.get('idempotency-key');
const params = (req: Recorded) => Object.fromEntries(new URL(req.url, 'http://localhost').searchParams);
const settle = () => act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));
const confirm = (u: ReturnType<typeof userEvent.setup>) => u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete' }));

interface Case {
  list: string;
  resource: string;
  ui: (archived: boolean, canBulk?: boolean) => ReactElement;
  row: (n: number, archived?: boolean) => unknown;
  name: (n: number) => string;
  plural: string;
  effect: string;
  note: string;
}
const CASES: Case[] = [
  {
    list: '/items', resource: 'inventory_item', plural: 'items', row: item, name: (n) => `SKU-${n}`, note: '',
    ui: (a, canBulk = true) => <ItemsList initial={paged([item(1, a), item(2, a)])} initialArchived={a} canBulk={canBulk} />,
    effect: "Until they're restored, they can't be added to orders or supplier catalogues, and any that customers return can't be counted or moved between locations.",
  },
  {
    list: '/suppliers', resource: 'supplier', plural: 'suppliers', row: supplier, name: (n) => `Supplier ${n}`,
    note: ' A supplier is left out if another one has the same name, or one that differs only in capitals or in spaces at the start or end. Open it to restore it there. If a current supplier has exactly the same name or code, that one has to be changed first.',
    ui: (a, canBulk = true) => <SuppliersList initial={paged([supplier(1, a), supplier(2, a)])} initialArchived={a} canBulk={canBulk} />,
    effect: "Until they're restored, they can't be chosen for new purchase orders.",
  },
  {
    // Two customers may share a name, so the code comes first.
    list: '/customers', resource: 'customer', plural: 'customers', row: customer, name: (n) => `C-${n} — Acme`,
    note: ' A customer that shares its name with another one can still be restored: open it and restore it there.',
    ui: (a, canBulk = true) => <CustomersList initial={paged([customer(1, a), customer(2, a)])} initialArchived={a} canBulk={canBulk} />,
    effect: "Until they're restored, they can't be chosen for sales orders.",
  },
  {
    list: '/warehouses', resource: 'warehouse', plural: 'warehouses', row: warehouse, name: (n) => `W${n}`, note: '',
    ui: (a, canBulk = true) => <WarehousesList initial={{ kind: 'ok', warehouses: [warehouse(1, a), warehouse(2, a)], tenantHasRows: true }} initialArchived={a} canBulk={canBulk} />,
    effect: "Until they're restored, their locations can't be used, and returns of goods shipped from them can't be recorded.",
  },
];

for (const c of CASES) {
  describe(`${c.list} — bulk`, () => {
    it('without the delete permission: no checkbox, no extra column, no space kept and no second message region', () => {
      renderWired(c.ui(false, false));
      const headers = screen.getAllByRole('columnheader').length;
      expect(screen.queryAllByRole('checkbox')).toEqual([]);
      expect(document.querySelector(`.${listStyles.bulkSpace}`)).toBeNull();
      expect(after()).toBeUndefined();
      document.body.innerHTML = '';
      renderWired(c.ui(false));
      expect(screen.getAllByRole('columnheader')).toHaveLength(headers + 1);
    });

    it('Delete: names the count and what stops working, sends this list’s rows, says how many, and reads the list again', async () => {
      const srv = server();
      const u = userEvent.setup();
      renderWired(c.ui(false));
      await u.click(box(c.name(1)));
      await u.click(box(c.name(2)));
      await u.click(press('Delete'));
      const dialog = screen.getByRole('dialog', { name: `Delete 2 ${c.plural}?` });
      expect(dialog).toHaveAccessibleDescription(expect.stringContaining(c.effect));
      await confirm(u);
      const sent = await srv.done(2, 1);
      expect([sent.method, sent.url]).toEqual(['POST', '/bff/api/bulk/archivals']);
      expect(JSON.parse(sent.body!)).toEqual({ resource: c.resource, ids: [idOf(1), idOf(2)] });
      expect(after()).toHaveTextContent(/^1 of 2 deleted\. The other 1 wasn't changed\./);
      expect(h1()).toHaveFocus();
      expect((await srv.rows([c.row(2)])).method).toBe('GET');
      expect(screen.queryByRole('checkbox', { name: `Select ${c.name(1)}` })).toBeNull();
      expect(box(c.name(2))).not.toBeChecked();
      expect(after()).toHaveTextContent('1 of 2 deleted.');
      expect(srv.open).toEqual([]);
    });

    it('Restore in the Archived view: at once, and what it says about the ones left out', async () => {
      const srv = server();
      const u = userEvent.setup();
      renderWired(c.ui(true));
      await u.click(allBox());
      await u.click(press('Restore'));
      const sent = await srv.done(2, 1);
      expect(sent.url).toBe('/bff/api/bulk/restorations');
      expect(JSON.parse(sent.body!)).toEqual({ resource: c.resource, ids: [idOf(1), idOf(2)] });
      expect(after().textContent).toBe(
        `1 of 2 restored. The other 1 wasn't changed. It may no longer be archived or exist, another record may now use its code or name, or a record it depends on may be archived.${c.note}`,
      );
      expect(params(await srv.rows([c.row(2, true)]))).toMatchObject({ archived: 'true' });
    });
  });
}

describe('a list without bulk', () => {
  const plain = (bulk?: Parameters<typeof ArchivableList<Warehouse>>[0]['bulk']) => (
    <ArchivableList<Warehouse>
      initial={{ kind: 'ok', items: [warehouse(1), warehouse(2)] }}
      load={async () => ({ kind: 'ok', items: [] })}
      columns={() => [{ header: 'Code', cell: (w) => w.code }, { header: 'Name', cell: (w) => w.name }]}
      copy={{ heading: () => 'Depots', archived: 'Archived', loadFailed: 'Not loaded.', shown: (n) => `${n} shown.` }}
      search={{ label: 'Search', placeholder: 'Code' }}
      matches={() => true}
      empty={() => ({ heading: 'None.' })}
      archivedView={{ order: 'newest-deleted-first', caption: 'Newest first', rows: 'plain' }}
      denied={<p>Denied.</p>}
      header={() => null}
      bulk={bulk}
    />
  );
  /** The markup with React's generated ids taken out: they count up from one render to the next. */
  const markup = (ui: ReactElement) => {
    const { container, unmount } = renderWired(ui);
    const html = container.innerHTML.replace(/_r_[0-9a-z]+_/g, 'id');
    unmount();
    return html;
  };

  it('has no checkbox, no space kept and one message region, and its header cells are its columns', () => {
    renderWired(plain());
    expect(screen.queryAllByRole('checkbox')).toEqual([]);
    expect(document.querySelector(`.${listStyles.bulkSpace}, .${listStyles.bulkNoSpace}`)).toBeNull();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect([...document.querySelectorAll('thead tr > *')].map((c) => c.textContent)).toEqual(['Code', 'Name']);
    expect([...document.querySelectorAll('tbody tr')].map((r) => r.children.length)).toEqual([2, 2]);
  });

  it('renders the same markup as one whose bulk isn’t offered to this person', () => {
    const none = markup(plain());
    expect(none).toContain('Depot 1');
    expect(markup(plain({ offered: false, nouns: { singular: 'depot', plural: 'depots' }, maxMembers: 5, run: () => async () => ({ kind: 'unreachable' }), firstColumn: (w) => w.code }))).toBe(none);
  });
});

describe('bulk on a list — where it sits', () => {
  it('the bar’s space is there before the first tick; then the messages, then the rows; the list’s own region stays first', async () => {
    renderWired(itemsList([item(1)]));
    const space = document.querySelector<HTMLElement>(`.${listStyles.bulkSpace}`)!;
    const table = document.querySelector('table')!;
    const follows = (a: Node, b: Node) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    expect(space).toBeEmptyDOMElement();
    expect(follows(listRegion(), after())).toBe(true);
    expect(follows(space, after()) && follows(after(), table)).toBe(true);
    await userEvent.setup().click(box('SKU-1'));
    expect(space.contains(bar())).toBe(true);
  });

  it('a failed Restore’s banner comes after the bar, so the bar stays where it was pressed', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1, true)], { archived: true }));
    await u.click(box('SKU-1'));
    await u.click(press('Restore'));
    await srv.fail();
    const heading = screen.getByText(WENT_WRONG);
    expect(heading).toHaveFocus();
    expect(bar()!.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    // It asks for Restore, so it goes with the view that has it.
    await u.click(screen.getByRole('button', { name: 'Back to items' }));
    expect(screen.queryByText(WENT_WRONG)).toBeNull();
  });
});

describe('bulk on a list — a read that lands behind it', () => {
  it('while a page is being read, Delete waits', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1), item(2)], { next: 'c1' }));
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await u.click(box('SKU-1'));
    expect(press('Delete')).toHaveAttribute('aria-busy', 'true');
    await u.click(press('Delete'));
    expect(screen.queryByRole('dialog')).toBeNull();
    await srv.rows([item(3)], { previous_cursor: 'c0' });
    expect(bar()).toBeNull();
  });

  it('a search that lands behind the open dialog changes neither its count nor what it sends; a second try has the same ids and key', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1), item(2)]));
    await u.click(allBox());
    await u.type(search(), 'S');
    await u.click(press('Delete'));
    await settle();
    await srv.rows([item(1)]);
    expect(bar()).toBeNull();
    expect(screen.getByRole('dialog', { name: 'Delete 2 items?' })).toBeInTheDocument();
    await confirm(u);
    const one = await srv.fail();
    expect(within(screen.getByRole('dialog')).getByText(WENT_WRONG)).toHaveFocus();
    await confirm(u);
    const two = await srv.done(2);
    expect([ids(one), ids(two)]).toEqual([[idOf(1), idOf(2)], [idOf(1), idOf(2)]]);
    expect(key(two)).toBe(key(one));
    expect(key(one)).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(h1()).toHaveFocus();
    expect(after()).toHaveTextContent('2 of 2 deleted.');
    expect(params(await srv.rows([]))).toEqual({ q: 'S' });
  });
});

describe('bulk on a list — ticks don’t come back', () => {
  it('live → Archived → live', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1), item(2)]));
    await u.click(box('SKU-1'));
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await srv.rows([item(9, true)]);
    expect(bar()).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Back to items' }));
    await srv.rows([item(1), item(2)]);
    expect(bar()).toBeNull();
    expect(box('SKU-1')).not.toBeChecked();
  });

  it('a search, then the search cleared', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1), item(2)]));
    await u.click(box('SKU-1'));
    await u.type(search(), 'S');
    await settle();
    await srv.rows([item(1), item(2)]);
    expect(bar()).toBeNull();
    await u.clear(search());
    await settle();
    await srv.rows([item(1), item(2)]);
    expect(bar()).toBeNull();
  });

  it('a read that fails changes no rows and keeps them', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1), item(2)]));
    await u.click(box('SKU-1'));
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    await srv.fail();
    expect(bar()).toHaveTextContent('1 selected');
  });

  it('warehouses, filtered as you type: typing clears them and erasing doesn’t bring them back; the header ticks only the rows shown', async () => {
    const u = userEvent.setup();
    renderWired(warehousesList([warehouse(1), warehouse(12), warehouse(2)]));
    await u.click(box('W1'));
    await u.type(search(), 'w1');
    expect(bar()).toBeNull();
    await u.clear(search());
    expect(bar()).toBeNull();
    await u.type(search(), 'w1');
    await u.click(allBox());
    expect(bar()).toHaveTextContent('2 selected');
  });

  it('warehouses: over the served limit, Delete says why it can’t be used', async () => {
    renderWired(warehousesList(Array.from({ length: bulkMaxIds() + 1 }, (_, i) => warehouse(i + 1))));
    fireEvent.click(allBox());
    expect(press('Delete')).toHaveAttribute('aria-disabled', 'true');
    expect(press('Delete')).toHaveAccessibleDescription(`You can delete up to ${bulkMaxIds()} at a time.`);
    fireEvent.click(box('W1'));
    expect(press('Delete')).not.toHaveAttribute('aria-disabled');
  });
});

describe('bulk on a list — an answer that lands after the person moved on', () => {
  it('a restore, then another page and a tick there: the count is said, the new tick stays, and nothing is read again', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1, true), item(2, true)], { archived: true, next: 'c1' }));
    await u.click(box('SKU-1'));
    await u.click(press('Restore'));
    await vi.waitFor(() => expect(srv.open).toHaveLength(1));
    const run = srv.open.shift()!;
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await srv.rows([item(3, true)], { previous_cursor: 'c0' });
    await u.click(box('SKU-3'));
    srv.open.unshift(run);
    await srv.done(1);
    expect(after()).toHaveTextContent('1 of 1 restored.');
    expect(box('SKU-3')).toBeChecked();
    expect(box('SKU-3')).toHaveFocus();
    expect(srv.open).toEqual([]);
    expect(srv.calls).toHaveLength(2);
  });

  it('a restore, then typing in the search box: the count is said and focus stays in the box', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1, true)], { archived: true }));
    await u.click(box('SKU-1'));
    await u.click(press('Restore'));
    await u.click(search());
    await srv.done(1);
    expect(after()).toHaveTextContent('1 of 1 restored.');
    expect(search()).toHaveFocus();
    await srv.rows([]);
    expect(search()).toHaveFocus();
  });

  it('a restore, then typing in the search box, then no answer: it’s announced and focus stays in the box', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1, true)], { archived: true }));
    await u.click(box('SKU-1'));
    await u.click(press('Restore'));
    await u.click(search());
    await srv.fail();
    expect(screen.getByRole('alert')).toHaveTextContent('Press Restore to try again');
    expect(search()).toHaveFocus();
  });

  it('a restore, then a page still being read when no answer comes: it says so, and that outlasts the page', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1, true)], { archived: true, next: 'c1' }));
    await u.click(box('SKU-1'));
    await u.click(press('Restore'));
    await vi.waitFor(() => expect(srv.open).toHaveLength(1));
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await vi.waitFor(() => expect(srv.open).toHaveLength(2));
    await srv.fail();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("We can't tell whether these items were restored. Check the list once it has been updated.");
    expect(params(await srv.rows([item(3, true)], { previous_cursor: 'c0' }))).toMatchObject({ after: 'c1' });
    expect(bar()).toBeNull();
    expect(screen.getByRole('alert')).toBe(alert);
    expect(params(await srv.rows([item(3, true)], { previous_cursor: 'c0' }))).toMatchObject({ after: 'c1' });
    expect(screen.getByRole('alert')).toBe(alert);
  });

  it('the same, and the list can’t be read again either: nothing says that the list is up to date', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1, true)], { archived: true, next: 'c1' }));
    await u.click(box('SKU-1'));
    await u.click(press('Restore'));
    await vi.waitFor(() => expect(srv.open).toHaveLength(1));
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await vi.waitFor(() => expect(srv.open).toHaveLength(2));
    await srv.fail();
    await srv.rows([item(3, true)], { previous_cursor: 'c0' });
    await srv.fail();
    expect(screen.getByText("We can't tell whether these items were restored. Check the list once it has been updated.")).toBeInTheDocument();
    expect(document.body).not.toHaveTextContent('as it is now');
  });

  it('a restore, then the live list, then no answer: it says so without asking for Restore, still there after the re-read, gone with the next move', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1, true)], { archived: true }));
    await u.click(box('SKU-1'));
    await u.click(press('Restore'));
    await vi.waitFor(() => expect(srv.open).toHaveLength(1));
    const run = srv.open.shift()!;
    await u.click(screen.getByRole('button', { name: 'Back to items' }));
    await srv.rows([item(2)]);
    await u.click(search());
    srv.open.unshift(run);
    await srv.fail();
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("We can't tell whether these items were restored. Check the list once it has been updated.");
    expect(alert).not.toHaveTextContent('Press Restore');
    expect(search()).toHaveFocus();
    expect(params(await srv.rows([item(1), item(2)]))).toEqual({});
    expect(screen.getByRole('alert')).toBe(alert);
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('warehouses: a restore, then typing and a tick among the rows left: the count is said, the new tick stays, and nothing is read again', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(warehousesList([warehouse(1, true), warehouse(12, true), warehouse(2, true)], true));
    await u.click(box('W2'));
    await u.click(press('Restore'));
    await u.type(search(), 'w1');
    await u.click(box('W12'));
    await srv.done(1);
    expect(after()).toHaveTextContent('1 of 1 restored.');
    expect(box('W12')).toBeChecked();
    expect(srv.open).toEqual([]);
    expect(srv.calls).toHaveLength(1);
  });

  it('warehouses: another row ticked during a restore, focus left on Restore: after the re-read focus is on the heading', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(warehousesList([warehouse(1, true), warehouse(2, true)], true));
    await u.click(box('W1'));
    await u.click(press('Restore'));
    fireEvent.click(box('W2')); // as a script or assistive technology clicks: focus doesn't move
    await srv.done(1);
    expect(press('Restore')).toHaveFocus();
    await srv.rows([warehouse(2, true)]);
    expect(bar()).toBeNull();
    expect(h1()).toHaveFocus();
  });
});

describe('bulk on a list — the re-read after a run', () => {
  const deleteAll = async (srv: ReturnType<typeof server>, u: ReturnType<typeof userEvent.setup>, n: number) => {
    await u.click(allBox());
    await u.click(press('Delete'));
    await confirm(u);
    return srv.done(n);
  };

  it('failing: the banner says the rows are the earlier ones and the list’s region says why; the next run’s re-read clears it', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1), item(2)]));
    await deleteAll(srv, u, 2);
    await srv.fail();
    expect(screen.getByText(LIST_STATES.refetchFailed)).toBeInTheDocument();
    expect(listRegion()).toHaveTextContent(WENT_WRONG);
    expect(bar()).toBeNull();
    // Again, with the same answer: the region is emptied in between, so the heading is said again.
    const said: string[] = [];
    const seen = new MutationObserver(() => said.push(listRegion().textContent ?? ''));
    seen.observe(listRegion(), { childList: true, characterData: true, subtree: true });
    await deleteAll(srv, u, 2);
    await srv.fail();
    seen.disconnect();
    expect(said).toEqual(['', WENT_WRONG]);
    await deleteAll(srv, u, 2);
    await srv.rows([item(3)]);
    expect(screen.queryByText(LIST_STATES.refetchFailed)).toBeNull();
    expect(listRegion()).toHaveTextContent('');
    expect(box('SKU-3')).toBeInTheDocument();
  });

  it('failing after a search that failed: the page buttons stay away, and Retry reads the search in the box', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1), item(2)], { next: 'c1' }));
    await u.type(search(), 'S');
    await settle();
    await srv.fail();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await deleteAll(srv, u, 2);
    expect(params(await srv.fail())).toEqual({});
    expect(screen.getByText(LIST_STATES.refetchFailed)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Next' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(params(await srv.rows([item(3)], { next_cursor: 'c2' }))).toEqual({ q: 'S' });
    expect(screen.queryByText(LIST_STATES.refetchFailed)).toBeNull();
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
  });

  it('a banner about another page is not cleared by it', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1)], { next: 'c1' }));
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await srv.fail();
    await deleteAll(srv, u, 1);
    await srv.rows([item(2)], { next_cursor: 'c1' });
    expect(screen.getByText(LIST_STATES.refetchFailed)).toBeInTheDocument();
  });

  it('a page reached by Previous and emptied by the run: the first page is read before anything changes on screen', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1)], { next: 'c1' }));
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await srv.rows([item(2)], { previous_cursor: 'c2' });
    await u.click(screen.getByRole('button', { name: 'Previous' }));
    await srv.rows([item(1)], { next_cursor: 'c1' });
    await deleteAll(srv, u, 1);
    expect(params(await srv.rows([]))).toEqual({ before: 'c2' });
    expect(box('SKU-1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Back to the first page' })).toBeNull();
    expect(params(await srv.rows([item(2)]))).toEqual({});
    expect(box('SKU-2')).toBeInTheDocument();
    expect(h1()).toHaveFocus();
  });

  it('…and when that second read fails, the empty page and its way back are shown, with no banner', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1)], { next: 'c1' }));
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await srv.rows([item(2)], { previous_cursor: 'c2' });
    await deleteAll(srv, u, 1);
    await srv.rows([]);
    await srv.fail();
    expect(screen.getByRole('button', { name: 'Back to the first page' })).toBeInTheDocument();
    expect(screen.queryByText(LIST_STATES.refetchFailed)).toBeNull();
  });

  it('refused because the list may no longer be seen: the page says so', async () => {
    const srv = server();
    const u = userEvent.setup();
    renderWired(itemsList([item(1)]));
    await deleteAll(srv, u, 1);
    await srv.answer(problem(403, 'permission-denied'));
    await waitFor(() => expect(screen.queryByRole('table')).toBeNull());
    expect(screen.queryByText(COULD_NOT_REACH)).toBeNull();
  });
});
