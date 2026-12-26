import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/overview' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import { OverviewView, type OverviewViewProps } from '@/app/(app)/overview/OverviewView';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { ReorderSuggestion } from '@/lib/api/overview';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import type { Read } from '@/lib/bff/reads';
import { loadOverview, SLOW_LIST_MS, type OverviewLoad } from '@/lib/overview/load';
import { listBody, suggestion, suggestions, uuid } from '../overview/suggestions';
import { unlabelledCells } from '../stackedLabels';
import { held, json, later, problem, SID, stubFetch, textsOf, TZ, type Recorded, type Reply } from './harness';

// Overview O-2 tests 6 to 18 (overview-o2-build-brief.md §6 to §10, as amended by its review): the real client view over the REAL
// loader and the browser transport. "State A" is a page with no number, "state B" a number with the list error under it.
// Every sentence is typed here, independently of src/copy, so a drift in either is caught.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  nav.refresh.mockReset();
});

const NEEDS = "Stock on hand plus what's on order is at or below the reorder point. Draft purchase orders and stock in quarantine don't count.";
const NOTHING_BODY = "Stock on hand plus what's on order is above the reorder point for every item you reorder.";
const NOTE = "On hand includes stock already promised on confirmed sales orders. Items whose reorder point and reorder quantity are both 0 aren't counted.";
const SUGGESTED_HINT =
  "Suggested quantity is enough to get back to the reorder point, and never less than the reorder quantity or the preferred supplier's minimum order. An item stays listed until stock on hand plus what's on order is above its reorder point.";
const COLUMNS_HINT = "Reorder quantity is the amount set on the item to order when it's due; the suggestion can be larger. Lead time is how many days the goods usually take to arrive after you order.";
const COLUMNS = ['Item', 'On hand', 'On order', 'Reorder point', 'Reorder quantity', 'Suggested quantity', 'Unit', 'Preferred supplier', 'Lead time', 'Unit cost'];
const LIST = 'Reorder suggestions';
const LIST_FAILED = "The reorder suggestions couldn't be loaded.";
const NUMBER_FAILED = "The number of items to reorder couldn't be loaded.";
const NO_ITEMS = 'There are no items in this workspace yet.';
const NOTHING = 'Nothing needs reordering';
const NEED_12 = '12 items need reordering';
const OURS = 'Something went wrong on our side.';
const LOST = "We couldn't reach the server.";
const ZERO = 'At its reorder point, with no reorder quantity set.';
const ZERO_EDIT = 'Set a reorder quantity to get a suggestion.';

const listed = (rows: readonly ReorderSuggestion[], tenantHasRows = true): OverviewLoad => ({ kind: 'list', rows, tenantHasRows });
const counted = (count: number, list: 'none' | 'failed' | 'unreachable' = 'none'): OverviewLoad => ({ kind: 'count', count, list });
/** State A and state B, as the server page hands them over. A new object each time: new props. */
const noNumber = (): OverviewLoad => ({ kind: 'server-error' });
const noList = (count = 12) => counted(count, 'failed');

const ALL = { wantsList: true, canOpenItem: true, canOpenSupplier: true, canOpenItems: true, canEditItem: true, canOrder: false, proposalsWaiting: false };
const page = (initial: OverviewLoad, over: Partial<OverviewViewProps> = {}) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <button>Elsewhere</button>
      <OverviewView initial={initial} {...ALL} {...over} />
    </BffProvider>
  </TooltipProvider>
);

const listReply = (rows: readonly ReorderSuggestion[], over: Record<string, unknown> = {}) => json(200, listBody(rows, over));
const summaryReply = (n: number) => json(200, { items_below_reorder_point: n });
const lost: Reply = () => {
  throw new TypeError('fetch failed');
};
/** What was asked for, in order. */
const asked = (calls: readonly Recorded[]) => calls.map((c) => (/\/forecast\/reorder$/.test(c.url) ? 'list' : /\/forecast\/reorder\/summary$/.test(c.url) ? 'summary' : c.url));

const status = () => document.querySelector<HTMLElement>('[role="status"]')!;
const h2 = (name: string) => screen.getByRole('heading', { level: 2, name });
const noH2 = (name: string) => expect(screen.queryByRole('heading', { level: 2, name })).toBeNull();
const retry = () => screen.getByRole('button', { name: 'Retry' });
const elsewhere = () => screen.getByRole('button', { name: 'Elsewhere' });
const table = () => screen.getByRole('table', { name: LIST });
const bodyRows = () => within(table()).getAllByRole('row').slice(1);
const cell = (row: HTMLElement, column: string) => {
  const td = row.querySelector<HTMLElement>(`td[data-label="${column}"]`);
  if (td === null) throw new Error(`no ${column} cell`);
  return td;
};
/** Time for an answer that changes nothing on screen to arrive. */
const settle = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 50));
  });

/** What the status region held each time a heading took focus: '' means focus came before the words. */
function wordsAtFocus() {
  const seen: string[] = [];
  const onFocus = (e: FocusEvent) => {
    if ((e.target as HTMLElement).tagName === 'H2') seen.push(status().textContent ?? '');
  };
  document.addEventListener('focusin', onFocus);
  return { seen, stop: () => document.removeEventListener('focusin', onFocus) };
}

const NO_SUPPLIER = { preferred_supplier: null, lead_time_days: null, unit_cost: null, currency_code: null };
const NO_ENTRY = { lead_time_days: null, unit_cost: null, currency_code: null };

describe('/overview — the cells (test 6)', () => {
  it('trims quantities, shows 0, and takes each unit, lead time and cost from its own row', () => {
    render(
      page(
        listed([
          suggestion(1, { qty_on_hand_total: '12.500000', qty_on_order: '0.000000', reorder_point: '20.000000', reorder_quantity: '0.250000', suggested_quantity: '7.500000', unit_of_measure_code: 'KG', lead_time_days: 0 }),
          suggestion(2, { lead_time_days: 1, unit_cost: '250.0000', currency_code: 'JPY' }),
          suggestion(3),
        ]),
      ),
    );
    const text = bodyRows().map((r) => COLUMNS.map((c) => cell(r, c).textContent));
    expect(text).toEqual([
      ['SKU-1 — Item 1', '12.5', '0', '20', '0.25', '7.5', 'KG', 'Supplier 1', '0 days', '4.50 EUR'],
      ['SKU-2 — Item 2', '4', '2', '10', '20', '20', 'EA', 'Supplier 2', '1 day', '250 JPY'],
      ['SKU-3 — Item 3', '4', '2', '10', '20', '20', 'EA', 'Supplier 3', '14 days', '4.50 EUR'],
    ]);
  });

  it('no supplier: "None", then "No supplier" twice; a supplier without an entry: its name, then "Not in their catalogue" twice', () => {
    render(page(listed([suggestion(1, NO_SUPPLIER), suggestion(2, NO_ENTRY)])));
    const terms = bodyRows().map((r) => ['Preferred supplier', 'Lead time', 'Unit cost'].map((c) => cell(r, c).textContent));
    expect(terms).toEqual([
      ['None', 'No supplier', 'No supplier'],
      ['Supplier 2', 'Not in their catalogue', 'Not in their catalogue'],
    ]);
    expect(document.body.textContent).not.toMatch(/archived/i);
  });
});

describe('/overview — a suggestion of 0 (test 7)', () => {
  const atPoint = () => [suggestion(1, { ...NO_SUPPLIER, suggested_quantity: '0.000000', reorder_quantity: '0.000000' }), suggestion(2)];

  it('an item editor reads why, and what to do', () => {
    render(page(listed(atPoint())));
    const [zero, above] = bodyRows();
    expect(cell(zero!, 'Suggested quantity')).toHaveTextContent(`0${ZERO} ${ZERO_EDIT}`);
    expect(cell(above!, 'Suggested quantity').textContent).toBe('20');
  });

  it('everyone else reads why only', () => {
    render(page(listed(atPoint()), { canEditItem: false }));
    const [zero, above] = bodyRows();
    expect(cell(zero!, 'Suggested quantity')).toHaveTextContent(ZERO);
    expect(document.body.textContent).not.toContain(ZERO_EDIT);
    expect(cell(above!, 'Suggested quantity').textContent).toBe('20');
  });
});

describe('/overview — no rows (test 8)', () => {
  // `tenant_has_rows` counts archived items too, so a workspace with only those reads the same as one with items.
  it('with items, or only archived ones: nothing needs reordering, both lines, and no list section', () => {
    render(page(listed([], true)));
    expect(h2(NOTHING)).toBeInTheDocument();
    expect(screen.getByText(NOTHING_BODY)).toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(screen.queryByText(NO_ITEMS)).toBeNull();
    noH2(LIST);
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('with no items at all: says so instead of both lines, with a link for a viewer who may open the items', () => {
    const { rerender } = render(page(listed([], false)));
    expect(h2(NOTHING)).toBeInTheDocument();
    expect(screen.getByText(NO_ITEMS)).toBeInTheDocument();
    for (const text of [NOTHING_BODY, NOTE]) expect(screen.queryByText(text)).toBeNull();
    noH2(LIST);
    expect(screen.getByRole('link', { name: 'View items' })).toHaveAttribute('href', '/items');
    rerender(page(listed([], false), { canOpenItems: false }));
    expect(screen.getByText(NO_ITEMS)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'View items' })).toBeNull();
  });
});

describe('/overview — the number is the rows (test 9)', () => {
  it.each([
    [12, NEED_12],
    [1, '1 item needs reordering'],
  ])('%i rows', (n, headline) => {
    render(page(listed(suggestions(n))));
    expect(h2(headline).textContent).toBe(headline);
    expect(screen.getByText(NEEDS)).toBeInTheDocument();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
    expect(bodyRows()).toHaveLength(n);
  });
});

describe('/overview — state B, Retry brings the list (tests 10, 13)', () => {
  it('test 10: the number becomes the rows’ in the same commit; the list heading takes focus, then one announcement', async () => {
    const calls = stubFetch([listReply(suggestions(11))]);
    render(page(noList()));
    expect(h2(NEED_12)).toBeInTheDocument();
    const { texts, stop } = textsOf(status());
    const focus = wordsAtFocus();
    await userEvent.click(retry());
    await waitFor(() => expect(status().textContent).toBe('11 items need reordering'));
    focus.stop();
    stop();
    expect(h2('11 items need reordering')).toBeInTheDocument();
    noH2(NEED_12);
    expect(bodyRows()).toHaveLength(11);
    expect(h2(LIST)).toHaveFocus();
    expect(focus.seen).toEqual(['']);
    expect(texts).toEqual(['', '11 items need reordering']);
    expect(asked(calls)).toEqual(['list']);
  });

  it('test 13: no rows: the section goes, and the headline takes focus', async () => {
    stubFetch([listReply([])]);
    render(page(noList()));
    await userEvent.click(retry());
    await waitFor(() => expect(status().textContent).toBe(NOTHING));
    expect(h2(NOTHING)).toHaveFocus();
    noH2(LIST);
  });

  it('test 13: focus the person moved elsewhere stays there', async () => {
    const answer = held();
    stubFetch([answer.reply]);
    render(page(noList()));
    await userEvent.click(retry());
    act(() => elsewhere().focus());
    await act(async () => answer.release(listReply(suggestions(2))));
    await waitFor(() => expect(status().textContent).toBe('2 items need reordering'));
    expect(elsewhere()).toHaveFocus();
  });

  it('test 13: a double press sends one request', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply]);
    render(page(noList()));
    const button = retry();
    act(() => {
      button.click();
      button.click();
    });
    await userEvent.click(button);
    await act(async () => answer.release(listReply(suggestions(2))));
    await waitFor(() => expect(bodyRows()).toHaveLength(2));
    expect(calls).toHaveLength(1);
  });

  it('test 13: newer props win over an older answer, which moves no focus and says nothing', async () => {
    const answer = held();
    stubFetch([answer.reply]);
    const { rerender } = render(page(noList()));
    await userEvent.click(retry());
    rerender(page(listed(suggestions(3))));
    await act(async () => answer.release(listReply(suggestions(7))));
    await settle();
    expect(h2('3 items need reordering')).not.toHaveFocus();
    expect(h2(LIST)).not.toHaveFocus();
    expect(bodyRows()).toHaveLength(3);
    expect(status().textContent).toBe('');
  });

  it('test 13: a failed Retry, then a refresh with a list, then one with a list error: focus doesn’t move', async () => {
    stubFetch([json(500, {})]);
    const { rerender } = render(page(noList()));
    await userEvent.click(retry());
    await waitFor(() => expect(h2(OURS)).toHaveFocus());
    rerender(page(listed(suggestions(3))));
    act(() => elsewhere().focus());
    rerender(page(noList(5)));
    await settle();
    expect(h2(OURS)).toBeInTheDocument();
    expect(elsewhere()).toHaveFocus();
  });
});

describe('/overview — state B, Retry fails again (test 11)', () => {
  const PARTIAL = () => listReply(suggestions(2), { next_cursor: 'abc' });
  it.each<[string, Reply[], string[]]>([
    ['a server error, then no connection', [json(500, {}), lost], [OURS, LOST]],
    ['part of a list, twice', [PARTIAL(), PARTIAL()], [OURS, OURS]],
  ])('%s: the number stays, only the list is asked for, and the new error takes focus each time', async (_, replies, headings) => {
    const calls = stubFetch(replies);
    render(page(noList()));
    const { texts, stop } = textsOf(status());
    const list = h2(LIST);
    let previous = h2(OURS);
    for (const heading of headings) {
      await userEvent.click(retry());
      await waitFor(() => expect(h2(heading)).toHaveFocus());
      expect(h2(heading)).not.toBe(previous);
      previous = h2(heading);
      expect(h2(NEED_12)).toBeInTheDocument();
      expect(screen.getByText(LIST_FAILED)).toBeInTheDocument();
      // The section's own heading is the same node throughout.
      expect(h2(LIST)).toBe(list);
    }
    stop();
    expect(asked(calls)).toEqual(['list', 'list']);
    expect(texts).toEqual(['']);
  });
});

describe('/overview — state A, Retry asks for everything (test 12)', () => {
  it('the list arrives: number, table, headline focused, then the headline spoken', async () => {
    const calls = stubFetch([listReply(suggestions(12))]);
    render(page(noNumber()));
    expect(screen.getByText(NUMBER_FAILED)).toBeInTheDocument();
    const focus = wordsAtFocus();
    await userEvent.click(retry());
    await waitFor(() => expect(status().textContent).toBe(NEED_12));
    focus.stop();
    expect(h2(NEED_12)).toHaveFocus();
    expect(focus.seen).toEqual(['']);
    expect(bodyRows()).toHaveLength(12);
    expect(asked(calls)).toEqual(['list']);
  });

  it.each([
    ['with items', true, NOTHING_BODY],
    ['with none', false, NO_ITEMS],
  ])('an empty list, in a workspace %s', async (_, tenant_has_rows, line) => {
    stubFetch([listReply([], { tenant_has_rows })]);
    render(page(noNumber()));
    await userEvent.click(retry());
    await waitFor(() => expect(status().textContent).toBe(NOTHING));
    expect(h2(NOTHING)).toHaveFocus();
    expect(screen.getByText(line)).toBeInTheDocument();
    noH2(LIST);
  });

  it.each([
    [12, NEED_12],
    [1, '1 item needs reordering'],
    [0, NOTHING],
  ])('the list fails and the number is %i: both sentences, and the headline has focus, not the list error', async (n, headline) => {
    const calls = stubFetch([json(500, {}), summaryReply(n)]);
    render(page(noNumber()));
    const focus = wordsAtFocus();
    await userEvent.click(retry());
    await waitFor(() => expect(status().textContent).toBe(`${headline}. ${LIST_FAILED}`));
    await settle();
    focus.stop();
    expect(h2(headline)).toHaveFocus();
    expect(focus.seen).toEqual(['']);
    expect(h2(LIST)).toBeInTheDocument();
    expect(h2(OURS)).toBeInTheDocument();
    expect(asked(calls)).toEqual(['list', 'summary']);
  });

  it('the list is refused: the number alone, with no section and no message', async () => {
    const calls = stubFetch([problem(403, 'permission-denied'), summaryReply(12)]);
    render(page(noNumber()));
    await userEvent.click(retry());
    await waitFor(() => expect(status().textContent).toBe(NEED_12));
    expect(h2(NEED_12)).toHaveFocus();
    noH2(LIST);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(asked(calls)).toEqual(['list', 'summary']);
  });

  it('both fail, twice: a new page error takes focus each time, and nothing is said', async () => {
    stubFetch([json(500, {}), json(500, {}), json(500, {}), lost]);
    render(page(noNumber()));
    const { texts, stop } = textsOf(status());
    const first = h2(OURS);
    await userEvent.click(retry());
    await waitFor(() => expect(h2(OURS)).toHaveFocus());
    expect(h2(OURS)).not.toBe(first);
    await userEvent.click(retry());
    await waitFor(() => expect(h2(LOST)).toHaveFocus());
    expect(screen.getByText(NUMBER_FAILED)).toBeInTheDocument();
    noH2(LIST);
    stop();
    expect(texts).toEqual(['']);
  });

  it('a list that takes six seconds to fail still gets its number; the page’s own call gives up', async () => {
    let clock = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => clock);
    const slow: Reply = () => {
      clock += 6_000;
      return json(500, {});
    };
    const calls = stubFetch([slow, summaryReply(12)]);
    render(page(noNumber()));
    await userEvent.click(retry());
    await waitFor(() => expect(h2(NEED_12)).toBeInTheDocument());
    expect(asked(calls)).toEqual(['list', 'summary']);
    // Control: the same clock, with the page's own limit.
    const operations: string[] = [];
    const read: Read = async (operation) => {
      operations.push(operation);
      clock += 6_000;
      return { kind: 'server-error' };
    };
    expect(await loadOverview(read, { list: true, giveUpAfterMs: SLOW_LIST_MS })).toEqual({ kind: 'server-error' });
    expect(operations).toEqual(['ListReorderSuggestions']);
  });
});

describe('/overview — Retry when the session has ended (test 12, tables 7A and 7B)', () => {
  const ended = () =>
    new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } });

  it.each<[string, () => OverviewLoad, string | null]>([
    ['state A', noNumber, null],
    ['state B', () => noList(), NEED_12],
  ])('%s: one request, the same error, no focus on it, and nothing said', async (_, state, headline) => {
    const calls = stubFetch([ended()]);
    render(page(state()));
    const { texts, stop } = textsOf(status());
    const error = h2(OURS);
    await userEvent.click(retry());
    await waitFor(() => expect(retry()).not.toHaveAttribute('aria-busy'));
    await settle();
    stop();
    expect(calls).toHaveLength(1);
    expect(h2(OURS)).toBe(error);
    expect(error).not.toHaveFocus();
    if (headline !== null) expect(h2(headline)).toBeInTheDocument();
    expect(texts).toEqual(['']);
  });
});

describe('/overview — Retry never answers (tables 7A and 7B)', () => {
  const pressRetry = async (initial: OverviewLoad, replies: Reply[]) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const calls = stubFetch(replies);
    render(page(initial));
    await userEvent.setup({ advanceTimers: vi.advanceTimersByTime }).click(retry());
    return calls;
  };
  const pass = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  // One request: the transport's own 20 s limit ends it before the action's 30 s one, so this can't see the latter.
  it('state B: the server can’t be reached, the number stays, and one request was sent', async () => {
    try {
      const calls = await pressRetry(noList(), ['hang']);
      await pass(ACTION_DEADLINES_MS.reread);
      await waitFor(() => expect(h2(LOST)).toHaveFocus());
      expect(h2(NEED_12)).toBeInTheDocument();
      expect(asked(calls)).toEqual(['list']);
    } finally {
      vi.useRealTimers();
    }
  });

  // Two requests share the 30 s: without the action's limit the second would run to 39 s, on the transport's own.
  it('state A: a list that fails at 19 s and a number that never comes end together at 30 s', async () => {
    try {
      const calls = await pressRetry(noNumber(), [later(19_000, () => json(500, {})), 'hang']);
      await pass(ACTION_DEADLINES_MS.reread - 1_000);
      expect(asked(calls)).toEqual(['list', 'summary']);
      expect(retry()).toHaveAttribute('aria-busy', 'true');
      await pass(2_000);
      await waitFor(() => expect(h2(LOST)).toHaveFocus());
      expect(asked(calls)).toEqual(['list', 'summary']);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('/overview — links (test 14)', () => {
  it('the item and the supplier each link to their own record', () => {
    render(page(listed(suggestions(2))));
    bodyRows().forEach((r, i) => {
      expect(within(cell(r, 'Item')).getByRole('link', { name: `SKU-${i + 1} — Item ${i + 1}` })).toHaveAttribute('href', `/items/${uuid(1, i + 1)}`);
      expect(within(cell(r, 'Preferred supplier')).getByRole('link', { name: `Supplier ${i + 1}` })).toHaveAttribute('href', `/suppliers/${uuid(2, i + 1)}`);
    });
  });

  it.each<[string, Partial<OverviewViewProps>, string, string]>([
    ['items', { canOpenItem: false }, 'Item', 'SKU-1 — Item 1'],
    ['suppliers', { canOpenSupplier: false }, 'Preferred supplier', 'Supplier 1'],
  ])('plain text without the right to open %s, and the other link stays', (_, over, column, text) => {
    render(page(listed(suggestions(1)), over));
    expect(cell(bodyRows()[0]!, column).textContent).toBe(text);
    expect(within(cell(bodyRows()[0]!, column)).queryByRole('link')).toBeNull();
    expect(within(table()).getAllByRole('link')).toHaveLength(1);
  });
});

describe('/overview — the table (test 15)', () => {
  it('is named by its heading, has the ten columns, and keeps the served order', () => {
    render(page(listed([suggestion(3), suggestion(1), suggestion(2)])));
    expect(table()).toBeInTheDocument();
    expect(within(table()).getAllByRole('columnheader').map((th) => th.textContent)).toEqual(COLUMNS);
    expect(bodyRows().map((r) => cell(r, 'Item').textContent)).toEqual(['SKU-3 — Item 3', 'SKU-1 — Item 1', 'SKU-2 — Item 2']);
  });

  it('each cell’s label is its column’s heading', () => {
    render(page(listed([suggestion(1), suggestion(2, NO_SUPPLIER)])));
    for (const r of bodyRows()) expect([...r.querySelectorAll('td')].map((td) => td.getAttribute('data-label'))).toEqual(COLUMNS);
    expect(unlabelledCells(table() as HTMLTableElement)).toEqual([]);
  });

  it('both hints are on the page, and three headings are described by the right one', () => {
    render(page(listed(suggestions(1))));
    const header = (name: string) => within(table()).getByRole('columnheader', { name });
    expect(screen.getByText(SUGGESTED_HINT)).toBeInTheDocument();
    expect(screen.getByText(COLUMNS_HINT)).toBeInTheDocument();
    expect(header('Suggested quantity')).toHaveAccessibleDescription(SUGGESTED_HINT);
    expect(header('Reorder quantity')).toHaveAccessibleDescription(COLUMNS_HINT);
    expect(header('Lead time')).toHaveAccessibleDescription(COLUMNS_HINT);
    expect(within(table()).getAllByRole('columnheader').filter((th) => th.hasAttribute('aria-describedby'))).toHaveLength(3);
  });
});

describe('/overview — first paint, and axe (test 16)', () => {
  const STATES: [string, () => OverviewLoad][] = [
    ['rows', () => listed([suggestion(1), suggestion(2, NO_SUPPLIER), suggestion(3, { suggested_quantity: '0.000000' })])],
    ['no rows', () => listed([])],
    ['no items', () => listed([], false)],
    ['a list error', () => noList()],
    ['a list out of reach', () => counted(12, 'unreachable')],
    ['no number', noNumber],
  ];

  it.each(STATES)('%s: moves no focus and says nothing', async (_, state) => {
    render(page(state()));
    await settle();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(status().textContent).toBe('');
    expect(document.activeElement).toBe(document.body);
  });

  it('a list error names its cause', () => {
    const { rerender } = render(page(noList()));
    expect(h2(OURS)).toBeInTheDocument();
    rerender(page(counted(12, 'unreachable')));
    expect(h2(LOST)).toBeInTheDocument();
    expect(screen.getByText(LIST_FAILED)).toBeInTheDocument();
  });

  it.each(STATES)('axe finds nothing: %s', async (_, state) => {
    const { container } = render(page(state()));
    // Colours are checked from the tokens (test/tokens.test.ts): jsdom computes none.
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((x) => `${x.id}: ${x.nodes.length} × ${x.help}`)).toEqual([]);
  });
});

describe('/overview — Retry without the list right (test 17)', () => {
  it('asks for the number only', async () => {
    const calls = stubFetch([summaryReply(12)]);
    render(page(noNumber(), { wantsList: false }));
    await userEvent.click(retry());
    await waitFor(() => expect(status().textContent).toBe(NEED_12));
    expect(asked(calls)).toEqual(['summary']);
  });
});

describe('/overview — Retry is refused (test 18)', () => {
  /** A refresh the test ends by hand, as the page's new props arrive. */
  function heldRefresh() {
    let end!: () => void;
    nav.refresh.mockImplementation(() => new Promise<void>((r) => (end = r)));
    return () => act(async () => end());
  }

  it('state B: one refresh, Retry busy, the number unchanged; the new page has no section, so the headline takes focus', async () => {
    const end = heldRefresh();
    stubFetch([problem(403, 'permission-denied')]);
    const { rerender } = render(page(noList()));
    await userEvent.click(retry());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(retry()).toHaveAttribute('aria-busy', 'true');
    expect(retry()).toHaveFocus();
    expect(h2(NEED_12)).toBeInTheDocument();
    rerender(page(counted(12), { wantsList: false }));
    await end();
    noH2(LIST);
    expect(h2(NEED_12)).toHaveFocus();
    expect(status().textContent).toBe('');
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('state B: focus the person moved elsewhere stays there', async () => {
    const end = heldRefresh();
    stubFetch([problem(403, 'permission-denied')]);
    const { rerender } = render(page(noList()));
    await userEvent.click(retry());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    act(() => elsewhere().focus());
    rerender(page(counted(12), { wantsList: false }));
    await end();
    expect(elsewhere()).toHaveFocus();
  });

  it('state A: the number is refused, and the new page has one after all: the headline takes focus', async () => {
    const end = heldRefresh();
    stubFetch([json(500, {}), problem(403, 'permission-denied')]);
    const { rerender } = render(page(noNumber()));
    await userEvent.click(retry());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    rerender(page(listed(suggestions(12))));
    await end();
    expect(h2(NEED_12)).toHaveFocus();
    expect(status().textContent).toBe('');
  });
});
