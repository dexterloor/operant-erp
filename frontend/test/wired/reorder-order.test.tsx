import { StrictMode, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/purchase-orders/new' }));
import { takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { BffProvider } from '@/app/(app)/BffProvider';
import { ReorderOrderPage, type ReorderStart } from '@/app/(app)/purchase-orders/new/ReorderOrderPage';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { ReorderSuggestion } from '@/lib/api/overview';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import { listBody, suggestion, uuid } from '../overview/suggestions';
import { unlabelledCells } from '../stackedLabels';
import { held, json, page, problem, refused, SID, textsOf, TZ, type Recorded, type Reply } from './harness';

// A purchase order started from one supplier's reorder suggestions: the real page over the real loaders and actions, and the
// browser transport. Every sentence is typed here, independently of src/copy.

const CHECKING = "Checking this supplier's draft orders…";
const UNREAD = "This supplier has draft orders we couldn't check. Look at them first: items on a draft are still suggested until the order is approved.";
const NO_LIST = "We couldn't check whether this supplier has draft orders. Look at the Draft list first:";
const FAILED = "This supplier's reorder suggestions couldn't be loaded.";
const NOTHING = 'Nothing from this supplier needs reordering now';
const NONE = "None of this supplier's suggested items can go on an order from here";
const EMPTY = 'Start an empty order instead';
const INTERRUPTED = "We can't tell whether the purchase order was created. Check the Draft list before you try again.";
const LOST = "We couldn't reach the server.";
const OURS = 'Something went wrong on our side.';

const ACME = { id: uuid(2, 1), code: 'ACME', name: 'Acme Ltd', currency_code: 'EUR', archived_at: null };
const MAIN = { id: uuid(3, 1), code: 'MAIN', name: 'Main warehouse' };
const NEW_ID = uuid(4, 99);
/** Item `n`, suggested from Acme. */
const row = (n: number, over: Partial<ReorderSuggestion> = {}) => suggestion(n, { preferred_supplier: { id: ACME.id, name: ACME.name }, ...over });
const item = (n: number) => uuid(1, n);
const order = (n: number, over: Record<string, unknown> = {}) => ({
  id: uuid(4, n),
  order_number: `PO-${String(n).padStart(6, '0')}`,
  status: 'draft',
  supplier: { id: ACME.id, name: ACME.name },
  warehouse: { id: MAIN.id, name: MAIN.name },
  currency_code: 'EUR',
  total_amount: '0.0000',
  ordered_at: null,
  expected_at: null,
  created_by: null,
  archived_at: null,
  version: 1,
  ...over,
});
const line = (n: number, items: number[], over: Record<string, unknown> = {}) =>
  json(200, {
    items: items.map((i, at) => ({ id: uuid(5, n * 100 + at), line_number: at + 1, inventory_item: { id: item(i), sku: `SKU-${i}`, name: `Item ${i}` }, quantity: '1.000000', quantity_received: '0.000000', quantity_outstanding: '1.000000', unit_cost: '1.0000', archived_at: null })),
    next_cursor: null,
    ...over,
  });

/** What each address answers; a list is used up in order, its last one kept. `gone` counts requests the page gave up on. */
const api = { drafts: [] as Reply[], lines: {} as Record<string, Reply[]>, suggestions: [] as Reply[], create: [] as Reply[], calls: [] as Recorded[], gone: 0 };
const fails: Reply = () => problem(500, 'internal');
const lost: Reply = () => {
  throw new TypeError('offline');
};
const take = (replies: Reply[] | undefined): Reply => (replies === undefined || replies.length === 0 ? fails : replies.length === 1 ? replies[0]! : replies.shift()!);
const kindOf = (c: Recorded): string => {
  const { pathname } = new URL(c.url, 'http://x');
  if (c.method === 'POST') return 'create';
  if (/\/forecast\/reorder$/.test(pathname)) return 'suggestions';
  const lines = /\/purchase-orders\/([^/]+)\/lines$/.exec(pathname);
  if (lines) return `lines ${lines[1]}`;
  return /\/purchase-orders$/.test(pathname) ? 'drafts' : c.url;
};
const asked = () => api.calls.map(kindOf);

beforeEach(() => {
  api.drafts = [() => json(200, page([], { tenant_has_rows: true }))];
  api.lines = {};
  api.suggestions = [];
  api.create = [() => json(201, order(99))];
  api.calls = [];
  api.gone = 0;
  vi.stubGlobal('fetch', (input: RequestInfo | URL, init: RequestInit = {}) => {
    const call: Recorded = { url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : null };
    if (init.signal?.aborted) return Promise.reject(new DOMException('aborted', 'AbortError'));
    api.calls.push(call);
    const kind = kindOf(call);
    const reply = take(kind === 'drafts' ? api.drafts : kind === 'suggestions' ? api.suggestions : kind === 'create' ? api.create : api.lines[kind.slice(6)]);
    return new Promise<Response>((resolve, reject) => {
      init.signal?.addEventListener('abort', () => {
        api.gone += 1;
        reject(new DOMException('aborted', 'AbortError'));
      });
      if (reply === 'hang') return;
      Promise.resolve()
        .then(() => (typeof reply === 'function' ? (reply(call) as Response | Promise<Response>) : reply))
        .then(resolve, reject);
    });
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nav.push.mockReset();
  nav.refresh.mockReset();
  takeArrivalMessage('');
});

const started = (rows: readonly ReorderSuggestion[]): ReorderStart => ({ kind: 'ok', supplier: ACME, rows });
/** The page, with the suggestions read again answering `fresh` (by default what it opened with). */
function show(rows: readonly ReorderSuggestion[], { fresh = rows, start = started(rows), canOpenItem = true, canEditLines = true, strict = false }: { fresh?: readonly ReorderSuggestion[]; start?: ReorderStart; canOpenItem?: boolean; canEditLines?: boolean; strict?: boolean } = {}) {
  if (api.suggestions.length === 0) api.suggestions = [() => json(200, listBody(fresh))];
  const next: { set: (s: ReorderStart) => void } = { set: () => {} };
  function Host() {
    const [current, setCurrent] = useState(start);
    next.set = setCurrent;
    return <ReorderOrderPage start={current} warehouses={{ kind: 'ok', warehouses: [MAIN] }} canOpenItem={canOpenItem} canEditLines={canEditLines} />;
  }
  const tree = (
    <TooltipProvider>
      <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
        <button>Elsewhere</button>
        <Host />
      </BffProvider>
    </TooltipProvider>
  );
  return { ...render(strict ? <StrictMode>{tree}</StrictMode> : tree), serve: (s: ReorderStart) => act(() => next.set(s)) };
}
/** On the page, not in the status region, which says the same words. */
const shown = (text: string) => screen.getByText(text, { exact: false, ignore: '[role="status"]' });
const status = () => document.querySelector<HTMLElement>('[role="status"]')!;
const box = (n: number) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Order SKU-${n}` });
const boxes = () => screen.getAllByRole<HTMLInputElement>('checkbox');
const ticks = () => boxes().filter((b) => b.checked).map((b) => b.closest('label')!.textContent!.replace('Order SKU-', ''));
const create = () => screen.getByRole('button', { name: 'Create purchase order' });
const settled = () => waitFor(() => expect(screen.queryByText(CHECKING)).toBeNull());
const bodies = () => api.calls.filter((c) => c.method === 'POST').map((c) => JSON.parse(c.body!) as { lines: { inventory_item_id: string }[] });
const deliver = (u: ReturnType<typeof userEvent.setup>) => u.selectOptions(screen.getByRole('combobox', { name: 'Deliver to' }), MAIN.id);
const rowOf = (n: number) => box(n).closest('tr')!;

describe('the form', () => {
  it('the supplier as text with the way to an empty order, their currency, and each item with its figures; no choice of supplier and no supplier hint', async () => {
    show([row(1), row(2, { unit_of_measure_code: 'KG', qty_on_hand_total: '1.500000' })]);
    await settled();
    expect(screen.getByRole('heading', { level: 1, name: 'New purchase order' })).toBeInTheDocument();
    expect(screen.getByText('ACME — Acme Ltd')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: EMPTY })).toHaveAttribute('href', '/purchase-orders/new');
    expect(screen.queryByRole('button', { name: /supplier/i })).toBeNull();
    expect(document.body.textContent).not.toContain("Only suppliers that aren't archived can be chosen.");
    expect(screen.getByText(/^Currency: EUR, this supplier's\./)).toBeInTheDocument();
    const table = screen.getByRole('table', { name: 'Items to order' });
    expect(within(table).getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Order', 'Item', 'On hand', 'On order', 'Reorder point', 'Suggested quantity', 'Unit cost']);
    expect(within(rowOf(2)).getAllByRole('cell').slice(1).map((c) => c.textContent)).toEqual(['SKU-2 — Item 2', '1.5', '2', '10', '20 KGkilograms', '4.50 EUR']);
    expect(unlabelledCells(table)).toEqual([]);
    expect((await axe.run(document.body, { rules: { region: { enabled: false }, 'color-contrast': { enabled: false } } })).violations).toEqual([]);
  });

  it.each([
    [true, 1],
    [false, 0],
  ])('says quantities and costs can be changed on the draft only to people who may (%s)', async (canEditLines, n) => {
    show([row(1)], { canEditLines });
    await settled();
    expect(screen.queryAllByText('Quantities and costs can be changed on the draft.')).toHaveLength(n);
  });

  it('left out, with why, and linked for people who may open an item: no catalogue entry, no quantity, another currency', async () => {
    const rows = [row(1), row(2, { lead_time_days: null, unit_cost: null, currency_code: null }), row(3, { suggested_quantity: '0.000000' }), row(4, { currency_code: 'USD' })];
    const first = show(rows);
    await settled();
    expect(boxes()).toHaveLength(1);
    const list = () => within(screen.getByRole('heading', { level: 2, name: 'Not on this order' }).parentElement!).getAllByRole('listitem');
    expect(list().map((l) => l.textContent)).toEqual(["SKU-2 — Item 2. Not in this supplier's catalogue", 'SKU-3 — Item 3. No suggested quantity', "SKU-4 — Item 4. Its cost isn't in this supplier's currency"]);
    expect(within(list()[0]!).getByRole('link')).toHaveAttribute('href', `/items/${item(2)}`);
    first.unmount();
    show(rows, { canOpenItem: false });
    await settled();
    expect(within(list()[0]!).queryByRole('link')).toBeNull();
  });

  it('nothing left out: no such list', async () => {
    show([row(1)]);
    await settled();
    expect(screen.queryByText('Not on this order')).toBeNull();
  });
});

describe('the check before anything is ticked', () => {
  it('while it runs: said, nothing ticked, ticks locked and Create busy; then everything is ticked, said once, and focus hasn’t moved', async () => {
    const drafts = held();
    api.drafts = [drafts.reply];
    show([row(1), row(2)]);
    const said = textsOf(status());
    const u = userEvent.setup();
    expect(screen.getByText(CHECKING)).toBeInTheDocument();
    expect(ticks()).toEqual([]);
    expect(create()).toHaveAttribute('aria-busy', 'true');
    await deliver(u);
    for (const b of boxes()) expect(b).toHaveAttribute('aria-disabled', 'true');
    await u.click(box(1));
    await u.click(screen.getByRole('button', { name: 'Select all' }));
    expect(ticks()).toEqual([]);
    await u.click(create());
    fireEvent.submit(create().closest('form')!);
    expect(asked()).toEqual(['drafts']);
    // Not refused for having nothing ticked either: it does nothing yet.
    expect(screen.queryByText('Choose at least one item.')).toBeNull();
    screen.getByRole('button', { name: 'Elsewhere' }).focus();
    drafts.release(json(200, page([], { tenant_has_rows: true })));
    await settled();
    expect(ticks()).toEqual(['1', '2']);
    expect(create()).not.toHaveAttribute('aria-busy');
    expect(boxes()[0]).not.toHaveAttribute('aria-disabled');
    await new Promise((r) => setTimeout(r, 20));
    await waitFor(() => expect(said.texts).toEqual(['', '2 of 2 items ticked.']));
    expect(screen.getByRole('button', { name: 'Elsewhere' })).toHaveFocus();
    said.stop();
  });

  it('asks for the supplier’s drafts first, then their lines and the suggestions side by side', async () => {
    const lines = held();
    api.drafts = [() => json(200, page([order(1)]))];
    api.lines[uuid(4, 1)] = [lines.reply];
    show([row(1)]);
    await waitFor(() => expect(asked()).toEqual(['drafts', `lines ${uuid(4, 1)}`, 'suggestions']));
    expect(new URL(api.calls[0]!.url, 'http://x').search).toBe(`?status=draft&supplier_id=${ACME.id}`);
    lines.release(line(1, []));
    await settled();
  });

  it('an item on a draft says which, linked, and starts unticked; one on two drafts names both; the rest are ticked', async () => {
    api.drafts = [() => json(200, page([order(15), order(16)]))];
    api.lines = { [uuid(4, 15)]: [line(15, [1, 1, 3])], [uuid(4, 16)]: [line(16, [1])] };
    show([row(1), row(2), row(3)]);
    const said = textsOf(status());
    await settled();
    expect(ticks()).toEqual(['2']);
    expect(rowOf(1).textContent).toContain('Already on draft PO-000015, PO-000016');
    expect(within(rowOf(1)).getAllByRole('link').map((a) => a.getAttribute('href'))).toEqual([`/purchase-orders/${uuid(4, 15)}`, `/purchase-orders/${uuid(4, 16)}`]);
    expect(rowOf(3).textContent).toContain('Already on draft PO-000015');
    expect(box(1)).toHaveAccessibleDescription(expect.stringMatching(/^Already on draft PO-000015 ?, PO-000016$/));
    expect(rowOf(2).textContent).not.toContain('Already');
    await waitFor(() => expect(said.texts.at(-1)).toBe('1 of 3 items ticked. 2 already on a draft.'));
    expect(document.body.textContent).not.toContain("couldn't check");
    // Its own checkbox still ticks it.
    await userEvent.setup().click(box(1));
    expect(ticks()).toEqual(['1', '2']);
    said.stop();
  });

  it('the rows it opened with are replaced before anything is ticked: figures change, and an item now on order is gone', async () => {
    show([row(1), row(2)], { fresh: [row(2, { suggested_quantity: '7.000000' })] });
    await settled();
    expect(boxes()).toHaveLength(1);
    expect(rowOf(2).textContent).toContain('7 EA');
    expect(ticks()).toEqual(['2']);
    expect(shown('1 of 1 item ticked.')).toBeInTheDocument();
    await waitFor(() => expect(status()).toHaveTextContent('1 of 1 item ticked.'));
  });

  it('an item suggested since the page was opened is there, and ticked', async () => {
    show([row(1)], { fresh: [row(1), row(2)] });
    await settled();
    expect(ticks()).toEqual(['1', '2']);
    await waitFor(() => expect(status()).toHaveTextContent('2 of 2 items ticked.'));
  });

  it('Back after the order was approved: nothing of this supplier’s is suggested any more, so there is no form', async () => {
    show([row(1)], { fresh: [suggestion(2)] });
    const said = textsOf(status());
    await screen.findByRole('heading', { level: 2, name: NOTHING });
    expect(screen.getByText("Stock or orders may have changed since you opened the link, or the items' preferred supplier may have.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create purchase order' })).toBeNull();
    expect(screen.getByRole('link', { name: EMPTY })).toBeInTheDocument();
    expect(screen.queryByText(CHECKING)).toBeNull();
    await waitFor(() => expect(said.texts.at(-1)).toBe(`${NOTHING}.`));
    said.stop();
  });

  it('focus that was in a form that went goes to the page’s heading', async () => {
    const drafts = held();
    api.drafts = [drafts.reply];
    show([row(1)], { fresh: [] });
    screen.getByRole('combobox', { name: 'Deliver to' }).focus();
    drafts.release(json(200, page([])));
    await screen.findByRole('heading', { level: 2, name: NOTHING });
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  const READ_ONE = { drafts: () => json(200, page([order(1)])), lines: () => line(1, [1]) };
  it.each<[string, () => void]>([
    ['a draft’s lines failed', () => (api.lines[uuid(4, 2)] = [fails])],
    ['a draft’s lines were refused', () => (api.lines[uuid(4, 2)] = [() => problem(403, 'permission-denied')])],
    ['part of a draft’s lines came', () => (api.lines[uuid(4, 2)] = [line(2, [], { next_cursor: 'x' })])],
    ['the supplier has more pages of drafts', () => {
      api.lines[uuid(4, 2)] = [line(2, [])];
      api.drafts = [() => json(200, page([order(1), order(2)], { next_cursor: 'x' }))];
    }],
  ])('%s: nothing starts ticked, and the page says to look at the drafts first; what was read is still marked', async (_name, arrange) => {
    api.drafts = [() => json(200, page([order(1), order(2)]))];
    api.lines[uuid(4, 1)] = [READ_ONE.lines()];
    arrange();
    show([row(1), row(2)]);
    const said = textsOf(status());
    await settled();
    expect(ticks()).toEqual([]);
    const sentence = shown(UNREAD);
    expect(within(sentence).getByRole('link', { name: 'Draft orders for Acme Ltd' })).toHaveAttribute('href', `/purchase-orders?status=draft&supplier_id=${ACME.id}`);
    expect(rowOf(1).textContent).toContain('Already on draft PO-000001');
    await waitFor(() => expect(said.texts.at(-1)).toBe(`${UNREAD} 0 of 2 items ticked. 1 already on a draft.`));
    // The person can go on.
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Select all not on a draft' }));
    expect(ticks()).toEqual(['2']);
    said.stop();
  });

  it('six drafts: only the last five are read, and the rest are said', async () => {
    api.drafts = [() => json(200, page([1, 2, 3, 4, 5, 6].map((n) => order(n))))];
    for (const n of [1, 2, 3, 4, 5, 6]) api.lines[uuid(4, n)] = [line(n, [])];
    show([row(1)]);
    await settled();
    expect(asked().filter((k) => k.startsWith('lines')).sort()).toEqual([2, 3, 4, 5, 6].map((n) => `lines ${uuid(4, n)}`));
    expect(shown(UNREAD)).toBeInTheDocument();
    expect(ticks()).toEqual([]);
  });

  it('five drafts: all read, nothing said', async () => {
    api.drafts = [() => json(200, page([1, 2, 3, 4, 5].map((n) => order(n))))];
    for (const n of [1, 2, 3, 4, 5]) api.lines[uuid(4, n)] = [line(n, [])];
    show([row(1)]);
    await settled();
    expect(document.body.textContent).not.toContain("couldn't check");
    expect(ticks()).toEqual(['1']);
  });

  it.each<[string, Reply]>([
    ['failed', fails],
    ['refused', () => problem(403, 'permission-denied')],
    ['lost', lost],
  ])('the list of drafts %s: it isn’t claimed that there are any, and nothing starts ticked', async (_name, reply) => {
    api.drafts = [reply];
    show([row(1)]);
    const said = textsOf(status());
    await settled();
    expect(shown(NO_LIST)).toBeInTheDocument();
    expect(document.body.textContent).not.toContain('This supplier has draft orders');
    expect(ticks()).toEqual([]);
    expect(create()).not.toHaveAttribute('aria-busy');
    await waitFor(() => expect(said.texts.at(-1)).toBe("We couldn't check whether this supplier has draft orders. 0 of 1 item ticked."));
    said.stop();
  });

  it.each<[string, Reply, string]>([
    ['failed', fails, OURS],
    ['were lost', lost, LOST],
    ['were refused', () => problem(403, 'permission-denied'), OURS],
  ])('the suggestions %s this time: the form gives way to the error, which is said; Retry reads the page again and starts afresh', async (_name, reply, heading) => {
    api.suggestions = [reply, () => json(200, listBody([row(1)]))];
    const view = show([row(1)]);
    const said = textsOf(status());
    await waitFor(() => expect(shown(FAILED)).toBeInTheDocument());
    expect(screen.getByRole('heading', { level: 2, name: heading })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create purchase order' })).toBeNull();
    expect(screen.getByRole('link', { name: EMPTY })).toBeInTheDocument();
    await waitFor(() => expect(said.texts.at(-1)).toBe(`${heading} ${FAILED}`));
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    view.serve(started([row(1)]));
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    await settled();
    expect(ticks()).toEqual(['1']);
    said.stop();
  });

  it('focus that was in a form the error replaced goes to the error’s heading, and nothing is said twice', async () => {
    const drafts = held();
    api.drafts = [drafts.reply];
    api.suggestions = [fails];
    show([row(1)]);
    const said = textsOf(status());
    screen.getByRole('combobox', { name: 'Deliver to' }).focus();
    drafts.release(json(200, page([])));
    expect(await screen.findByRole('heading', { level: 2, name: OURS })).toHaveFocus();
    expect(said.texts).toEqual(['']);
    said.stop();
  });

  it('after its time limit everything unread counts as unread: the suggestions weren’t read again, so the error', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.drafts = [() => json(200, page([order(1)]))];
    api.lines[uuid(4, 1)] = ['hang'];
    api.suggestions = ['hang'];
    show([row(1)]);
    await waitFor(() => expect(asked()).toHaveLength(3));
    act(() => {
      vi.advanceTimersByTime(ACTION_DEADLINES_MS.reread);
    });
    await waitFor(() => expect(shown(FAILED)).toBeInTheDocument());
  });

  it('a draft’s lines still unread at the time limit: nothing starts ticked', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    api.drafts = [() => json(200, page([order(1)]))];
    api.lines[uuid(4, 1)] = ['hang'];
    show([row(1)]);
    await waitFor(() => expect(asked()).toHaveLength(3));
    act(() => {
      vi.advanceTimersByTime(ACTION_DEADLINES_MS.reread);
    });
    await settled();
    expect(shown(UNREAD)).toBeInTheDocument();
    expect(ticks()).toEqual([]);
  });

  it('leaving stops it; mounted twice in development, one check answers', async () => {
    api.drafts = ['hang'];
    const view = show([row(1)]);
    await waitFor(() => expect(asked()).toEqual(['drafts']));
    view.unmount();
    expect(api.gone).toBe(1);

    api.calls = [];
    api.gone = 0;
    api.drafts = [() => json(200, page([]))];
    show([row(1)], { strict: true });
    const said = textsOf(status());
    await settled();
    expect(api.gone).toBe(1);
    expect(asked().filter((k) => k === 'suggestions')).toHaveLength(1);
    await waitFor(() => expect(said.texts).toEqual(['', '1 of 1 item ticked.']));
    said.stop();
  });

  it('a 401 leaves the form locked: the session-ended notice is on its way', async () => {
    api.drafts = [() => new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })];
    show([row(1)]);
    await waitFor(() => expect(asked()).toEqual(['drafts']));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByText(CHECKING)).toBeInTheDocument();
    expect(create()).toHaveAttribute('aria-busy', 'true');
    expect(asked()).toEqual(['drafts']);
  });
});

describe('Select all, Clear all and the limit', () => {
  it('Select all and Clear all say how many are ticked; with an item on a draft, Select all leaves it as it is', async () => {
    api.drafts = [() => json(200, page([order(1)]))];
    api.lines[uuid(4, 1)] = [line(1, [2])];
    show([row(1), row(2), row(3)]);
    await settled();
    const u = userEvent.setup();
    const all = () => screen.getByRole('button', { name: 'Select all not on a draft' });
    await u.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(ticks()).toEqual([]);
    await waitFor(() => expect(status()).toHaveTextContent('0 of 3 items ticked.'));
    await u.click(all());
    expect(ticks()).toEqual(['1', '3']);
    await waitFor(() => expect(status()).toHaveTextContent('2 of 3 items ticked.'));
    // Ticked by hand, it stays.
    await u.click(box(2));
    await u.click(box(1));
    await u.click(all());
    expect(ticks()).toEqual(['1', '2', '3']);
    expect(screen.queryByRole('button', { name: 'Select all' })).toBeNull();
  });

  it('no item on a draft: Select all', async () => {
    show([row(1)]);
    await settled();
    expect(screen.getByRole('button', { name: 'Select all' })).toBeInTheDocument();
  });

  it('the first 200 start ticked; with more, nothing is sent and the page says how many to untick, with focus on a ticked item', async () => {
    const many = Array.from({ length: 202 }, (_, i) => row(i + 1));
    show(many);
    await settled();
    expect(ticks()).toHaveLength(200);
    expect(box(200).checked).toBe(true);
    expect(box(201).checked).toBe(false);
    fireEvent.click(box(201));
    fireEvent.click(box(202));
    fireEvent.click(box(1));
    fireEvent.change(screen.getByRole('combobox', { name: 'Deliver to' }), { target: { value: MAIN.id } });
    fireEvent.click(create());
    expect(screen.getByText('An order can start with at most 200 items. Untick 1.')).toBeInTheDocument();
    expect(box(2)).toHaveFocus();
    expect(box(2)).toHaveAccessibleDescription('An order can start with at most 200 items. Untick 1.');
    expect(bodies()).toEqual([]);
    fireEvent.click(box(2));
    expect(screen.queryByText(/Untick 1\./)).toBeNull();
    fireEvent.click(create());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(bodies()[0]!.lines).toHaveLength(200);
    // Select all takes 200 again.
    fireEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  }, 30_000);

  it('nothing ticked: said, focus on the first item, nothing sent; a field that is missing above it takes focus first', async () => {
    show([row(1), row(2)]);
    await settled();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Clear all' }));
    await u.click(create());
    expect(screen.getByText('Choose at least one item.')).toBeInTheDocument();
    expect(screen.getByText("Choose where it's delivered to.")).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Deliver to' })).toHaveFocus();
    await deliver(u);
    await u.click(create());
    expect(box(1)).toHaveFocus();
    expect(box(1)).toHaveAccessibleDescription('Choose at least one item.');
    expect(bodies()).toEqual([]);
    await u.click(box(1));
    expect(screen.queryByText('Choose at least one item.')).toBeNull();
  });
});

describe('Create purchase order', () => {
  const ready = async (rows: readonly ReorderSuggestion[] = [row(1), row(2), row(3)]) => {
    const view = show(rows);
    await settled();
    const u = userEvent.setup();
    await deliver(u);
    return { u, view };
  };

  it('sends today’s body and the ticked lines, in the order shown, every figure as served; then goes to the draft, busy', async () => {
    const { u } = await ready([row(3, { suggested_quantity: '0.500000', unit_cost: '10.0000' }), row(1), row(2)]);
    await u.click(box(1));
    await u.click(create());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/purchase-orders/${NEW_ID}`));
    expect(bodies()).toEqual([
      {
        supplier_id: ACME.id,
        warehouse_id: MAIN.id,
        currency_code: 'EUR',
        lines: [
          { inventory_item_id: item(3), quantity: '0.500000', unit_cost: '10.0000' },
          { inventory_item_id: item(2), quantity: '20.000000', unit_cost: '4.5000' },
        ],
      },
    ]);
    expect(takeArrivalMessage(`/purchase-orders/${NEW_ID}`)).toBe('PO-000099 was created as a draft.');
    expect(create()).toHaveAttribute('aria-busy', 'true');
    expect(box(2)).toHaveAttribute('aria-disabled', 'true');
  });

  it('ticks can’t change while it is being sent', async () => {
    api.create = ['hang'];
    const { u } = await ready();
    await u.click(create());
    await waitFor(() => expect(bodies()).toHaveLength(1));
    await u.click(box(1));
    await u.click(screen.getByRole('button', { name: 'Clear all' }));
    expect(ticks()).toEqual(['1', '2', '3']);
  });

  const invalid = (...errors: [string, string][]) => () => problem(422, 'validation-failed', { errors: errors.map(([pointer, message]) => ({ pointer, code: 'x', message })) });
  it('a sentence about a sent line is beside its item, not the item in that place on the screen; focus on its checkbox; it goes when that tick changes, not another', async () => {
    api.create = [invalid(['/lines/1/inventory_item_id', 'This item is archived.'])];
    const { u } = await ready();
    await u.click(box(1));
    await u.click(create());
    await waitFor(() => expect(box(3)).toHaveFocus());
    expect(box(3)).toHaveAccessibleDescription('This item is archived.');
    expect(box(3)).toHaveAttribute('aria-invalid', 'true');
    expect(rowOf(2).textContent).not.toContain('archived');
    expect(ticks()).toEqual(['2', '3']);
    expect(screen.queryByText('Not created')).toBeNull();
    await u.click(box(1));
    expect(screen.getByText('This item is archived.')).toBeInTheDocument();
    await u.click(box(3));
    expect(screen.queryByText('This item is archived.')).toBeNull();
  });

  it('a line that wasn’t sent, and /lines, are the banner’s; an item marked at the same time is mentioned', async () => {
    api.create = [invalid(['/lines/7/quantity', 'Line eight.'], ['/lines', 'Too many.'], ['/lines/0/quantity', 'Wrong.'])];
    const { u } = await ready();
    await u.click(create());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText('Line eight.')).toBeInTheDocument();
    expect(screen.getByText('Too many.')).toBeInTheDocument();
    expect(screen.getByText('Check the marked fields below too.')).toBeInTheDocument();
    expect(box(1)).toHaveAccessibleDescription('Wrong.');
  });

  it('a sentence about the supplier is the banner’s, with the way to an empty order', async () => {
    api.create = [invalid(['/supplier_id', 'This supplier is archived.'])];
    const { u } = await ready();
    await u.click(create());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText('This supplier is archived.')).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: EMPTY })).toHaveLength(2);
  });

  it('a refusal that names a line: the server’s sentence as sent, and which item that was', async () => {
    const sentence = "This order's supplier doesn't list the item on line 2 in its catalogue, so it can't go on this order.";
    api.create = [() => refused('purchase_order_line.supplier_lists_the_item', sentence)];
    const { u } = await ready();
    await u.click(box(1));
    await u.click(create());
    await waitFor(() => expect(screen.getByText('Not created')).toHaveFocus());
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.getByText('Line 2 is SKU-3 — Item 3.')).toBeInTheDocument();
    // It speaks of the request, so later ticks don't touch it.
    await u.click(box(1));
    expect(screen.getByText('Line 2 is SKU-3 — Item 3.')).toBeInTheDocument();
    expect(ticks()).toEqual(['1', '2', '3']);
  });

  it.each<[string, Reply, string]>([
    ['lost', lost, LOST],
    ['a server error', fails, OURS],
  ])('%s: today’s sentence, and the drafts are checked again; an item found on one is marked and unticked, no other tick changes', async (_name, reply, heading) => {
    api.create = [reply];
    const again = held();
    api.drafts = [() => json(200, page([])), again.reply];
    api.lines[uuid(4, 50)] = [line(50, [1])];
    const { u } = await ready();
    await u.click(box(3));
    api.calls = [];
    await u.click(create());
    await waitFor(() => expect(screen.getByText(heading)).toHaveFocus());
    expect(screen.getByText(INTERRUPTED)).toBeInTheDocument();
    expect(create()).toHaveAttribute('aria-busy', 'true');
    expect(box(2)).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByText(CHECKING)).toBeInTheDocument();
    // A second order can't be sent before the check has answered.
    fireEvent.submit(create().closest('form')!);
    again.release(json(200, page([order(50)])));
    await settled();
    expect(ticks()).toEqual(['2']);
    expect(rowOf(1).textContent).toContain('Already on draft PO-000050');
    await waitFor(() => expect(status()).toHaveTextContent('1 of 3 items ticked. 1 already on a draft.'));
    expect(screen.getByText(heading)).toHaveFocus();
    // The suggestions aren't read again.
    expect(asked()).toEqual(['create', 'drafts', `lines ${uuid(4, 50)}`]);
  });

  it('a lost answer and no draft found: nothing is said, today’s sentence stays, and no tick changes', async () => {
    api.create = [lost];
    const { u } = await ready();
    await u.click(box(3));
    const said = textsOf(status());
    await u.click(create());
    await screen.findByText(INTERRUPTED);
    await settled();
    await waitFor(() => expect(create()).not.toHaveAttribute('aria-busy'));
    expect(ticks()).toEqual(['1', '2']);
    // Emptied for the check, and nothing said after it.
    await waitFor(() => expect(said.texts).toEqual([said.texts[0], '']));
    await act(() => new Promise((r) => setTimeout(r, 30)));
    expect(said.texts).toHaveLength(2);
    expect(screen.getByText(INTERRUPTED)).toBeInTheDocument();
    said.stop();
  });

  it('two lost answers in a row, both checks failing: the region is empty while the second one looks, so the same sentence is heard again', async () => {
    const again = held();
    api.create = [lost, lost];
    api.drafts = [() => json(200, page([])), fails, again.reply];
    const { u } = await ready();
    await u.click(create());
    const COULDNT = "We couldn't check whether this supplier has draft orders.";
    await waitFor(() => expect(status().textContent).toContain(COULDNT));
    const sentence = status().textContent;
    await waitFor(() => expect(create()).not.toHaveAttribute('aria-busy'));
    api.calls = [];
    await u.click(create());
    await waitFor(() => expect(asked()).toEqual(['create', 'drafts']));
    await waitFor(() => expect(status().textContent).toBe(''));
    again.release(json(500, {}));
    await waitFor(() => expect(status().textContent).toBe(sentence));
  });

  it('a lost answer and a check that fails too: the page says it couldn’t check', async () => {
    api.create = [lost];
    api.drafts = [() => json(200, page([])), fails];
    const { u } = await ready();
    await u.click(create());
    await waitFor(() => expect(shown(NO_LIST)).toBeInTheDocument());
    expect(ticks()).toEqual(['1', '2', '3']);
    // Nothing was unticked, but the person must hear that nobody could look.
    await waitFor(() => expect(screen.getAllByRole('status').some((e) => (e.textContent ?? '').startsWith("We couldn't check whether this supplier has draft orders."))).toBe(true));
  });

  it('a refusal starts no check', async () => {
    api.create = [() => refused('x', 'No.')];
    const { u } = await ready();
    api.calls = [];
    await u.click(create());
    await screen.findByText('No.');
    await new Promise((r) => setTimeout(r, 20));
    expect(asked()).toEqual(['create']);
  });
});

describe('when there is nothing to start from', () => {
  it.each<[string, ReorderStart, string]>([
    ['archived', { kind: 'archived', name: 'Acme Ltd' }, "Acme Ltd is archived, so a new order can't be placed with them."],
    ['not found', { kind: 'not-found' }, "This supplier can't be found."],
  ])('the supplier is %s: said, with the empty order; no form and no read', async (_name, start, sentence) => {
    show([], { start });
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: EMPTY })).toHaveAttribute('href', '/purchase-orders/new');
    expect(screen.queryByRole('button')).toBe(screen.getByRole('button', { name: 'Elsewhere' }));
    expect(api.calls).toEqual([]);
  });

  it('no suggestion: said, and nothing is checked', async () => {
    show([]);
    expect(screen.getByRole('heading', { level: 2, name: NOTHING })).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 20));
    expect(api.calls).toEqual([]);
  });

  it('suggestions, but none that can be ordered: said, with why for each', async () => {
    show([row(1, { suggested_quantity: '0.000000' })]);
    expect(screen.getByRole('heading', { level: 2, name: NONE })).toBeInTheDocument();
    expect(screen.queryByText(NOTHING)).toBeNull();
    expect(screen.getByText('SKU-1 — Item 1').closest('li')).toHaveTextContent('No suggested quantity');
    expect(api.calls).toEqual([]);
  });

  it('the first read failed: the error without taking focus; Retry again fails: its heading takes focus; Retry works: the page’s heading does', async () => {
    const view = show([], { start: { kind: 'failed', unreachable: false } });
    expect(screen.getByRole('heading', { level: 2, name: OURS })).not.toHaveFocus();
    expect(screen.getByRole('link', { name: EMPTY })).toBeInTheDocument();
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(nav.refresh).toHaveBeenCalledTimes(1);
    view.serve({ kind: 'failed', unreachable: true });
    expect(screen.getByRole('heading', { level: 2, name: LOST })).toHaveFocus();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    api.suggestions = [() => json(200, listBody([row(1)]))];
    view.serve(started([row(1)]));
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
    await settled();
    expect(ticks()).toEqual(['1']);
  });
});
