import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BffProvider } from '@/app/(app)/BffProvider';
import { HistorySection, type PageHistory } from '@/app/(app)/HistorySection';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { AuditRecord } from '@/lib/api/audit';
import { loadRecordHistory, type HistoryRow, type RecordHistoryLoad } from '@/lib/audit/load';
import { formatDateTime } from '@/lib/format/dates';
import { SID, TZ, VIEWER_ID, json, page, problem, stubFetch } from './harness';

// A record's History section, over the real list, loader and browser transport.

afterEach(() => vi.unstubAllGlobals());

const OID = 'd1b2c3d4-0000-4000-8000-000000000001';
const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const idOf = (n: number) => `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`;
const at = (n: number) => `2026-12-${String(n).padStart(2, '0')}T05:30:00Z`;
/** The nth event, oldest first, as the page's first read hands it over. */
const row = (n: number, over: Partial<HistoryRow> = {}): HistoryRow => ({
  id: idOf(n),
  occurred_at: at(n),
  event_type: 'purchase_order.placed',
  actor: ADA,
  who: 'Ada Lovelace',
  subject_type: 'purchase_order',
  subject_id: OID,
  ...over,
});
/** The same event as the API serves it. */
const served = (n: number, over: Partial<AuditRecord> = {}): AuditRecord => ({
  id: idOf(n),
  occurred_at: at(n),
  event_type: 'purchase_order.placed',
  actor: ADA,
  actor_label: 'Ada Lovelace',
  subject_type: 'purchase_order',
  subject_id: OID,
  ...over,
});
const ok = (items: HistoryRow[], nextCursor: string | null = null): RecordHistoryLoad => ({ kind: 'ok', items, nextCursor, previousCursor: null });
let reads = 0;
const historyOf = (load: RecordHistoryLoad): PageHistory => ({ subject: { type: 'purchase_order', id: OID }, load, readId: `read-${(reads += 1)}` });
const ui = (history: PageHistory) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <HistorySection history={history} recordRead="GetPurchaseOrder" viewerId={VIEWER_ID} />
    </BffProvider>
  </TooltipProvider>
);
const show = (load: RecordHistoryLoad) => render(ui(historyOf(load)));

const COVERS =
  "This shows recorded approvals, cancellations, deletions and restores of this order, and who made them. Raising the order, edits to a draft and goods received aren't listed, and reasons aren't shown.";
const NAMES_NOW = 'People are shown by the name they have now.';
const NEWEST_FIRST = 'Most recent first. Times use the Pacific/Kiritimati time zone, set when you signed in.';
const heading = () => screen.getByRole('heading', { level: 2, name: 'History' });
const cells = (r: HTMLElement) => within(r).getAllByRole('cell').map((c) => c.textContent);
const rows = () => screen.getAllByRole('row').slice(1);
const button = (name: string) => screen.getByRole('button', { name });
const settle = () => act(() => new Promise((r) => setTimeout(r, 30)));

describe('a record’s History — the rows', () => {
  it('When, What happened and Who, in the order served, times in the viewer’s zone; no link and no search', () => {
    show(ok([row(9, { event_type: 'purchase_order.cancelled' }), row(8)]));
    expect(heading()).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['When', 'What happened', 'Who']);
    expect(rows().map(cells)).toEqual([
      [formatDateTime(at(9), TZ), 'Cancelled a purchase order', 'Ada Lovelace'],
      [formatDateTime(at(8), TZ), 'Approved a purchase order', 'Ada Lovelace'],
    ]);
    expect(rows()[0]!.querySelector('time')).toHaveAttribute('datetime', at(9));
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Archived' })).toBeNull();
  });

  it('the viewer’s own rows say "(you)", by their id and not their name', () => {
    show(ok([row(3, { actor: { id: VIEWER_ID, display_name: 'Me Myself' }, who: 'Me Myself' }), row(2, { who: 'Me Myself' })]));
    expect(rows().map((r) => cells(r)[2])).toEqual(['Me Myself (you)', 'Me Myself']);
  });

  it('a person renamed since is shown by today’s name, on the first page and after Older, with no hint of the old one; nobody signed in shows the recorded name', async () => {
    stubFetch([json(200, page([served(2, { actor_label: 'Ada Byron' }), served(1, { actor: null, actor_label: 'system' })]))]);
    const u = userEvent.setup();
    // What the page's first read hands over for the same person, through the real loader.
    const first = await loadRecordHistory(async () => ({ kind: 'ok', body: page([served(3, { actor_label: 'Ada Byron' })], { next_cursor: 'n1' }) }), { type: 'purchase_order', id: OID }, { q: '', cursor: null });
    show(first);
    expect(rows().map((r) => cells(r)[2])).toEqual(['Ada Lovelace']);
    expect(document.body.textContent).not.toMatch(/Byron|Recorded as/);
    await u.click(button('Older'));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows().map((r) => cells(r)[2])).toEqual(['Ada Lovelace', 'system']);
    expect(document.body.textContent).not.toMatch(/Byron|Recorded as/);
  });

  it('an event the app doesn’t know is shown with its code', () => {
    show(ok([row(1, { event_type: 'something.new' })]));
    expect(cells(rows()[0]!)[1]).toBe('Something this page has no description for yet something.new');
    expect(screen.getByText('something.new').tagName).toBe('CODE');
  });
});

describe('a record’s History — its states', () => {
  it('above the rows and above the empty sentence, it says what it lists, what it leaves out and that names are today’s, renamed or not', () => {
    /** The three notes, in this order, all before `end`. */
    const notesBefore = (end: Element) => {
      const notes = [NEWEST_FIRST, COVERS, NAMES_NOW].map((text) => screen.getByText(text));
      [...notes, end].reduce((a, b) => {
        expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
        return b;
      });
    };
    const { unmount } = show(ok([row(1)]));
    notesBefore(screen.getByRole('table'));
    unmount();
    show(ok([]));
    expect(heading()).toBeInTheDocument();
    notesBefore(screen.getByText('Nothing is recorded here yet.'));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it.each(['server-error', 'unreachable', 'not-found'] as const)('a first read that failed (%s): the heading, the error and Retry, with nothing said about what is listed; Retry reads it again', async (kind) => {
    const calls = stubFetch([json(200, page([served(1)]))]);
    const u = userEvent.setup();
    show({ kind });
    expect(heading()).toBeInTheDocument();
    expect(screen.getByText("This history couldn't be loaded.")).toBeInTheDocument();
    expect(screen.queryByText(COVERS)).toBeNull();
    expect(screen.queryByText(NAMES_NOW)).toBeNull();
    expect(screen.queryByText('Nothing is recorded here yet.')).toBeNull();
    await u.click(button('Retry'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.getByText(COVERS)).toBeInTheDocument();
    expect(calls.map((c) => c.url)).toEqual([`/bff/api/audit-log/records?subject_type=purchase_order&subject_id=${OID}`]);
  });

  it('a permission lost since the page loaded: the heading, and both permissions it may have been', () => {
    show({ kind: 'forbidden' });
    expect(heading()).toBeInTheDocument();
    expect(
      screen.getByText(
        'You can\'t see this history any more. It needs the "See the history of records they can view, including deleted ones, and who made each change" and "View purchase orders" permissions.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('a record’s History — paging and a new reading', () => {
  it('Older and Newer send the record with the cursor; the page is spoken; an empty page has the way back', async () => {
    const calls = stubFetch([json(200, page([served(2), served(1)], { next_cursor: 'n2', previous_cursor: 'p2' })), json(200, page([], { previous_cursor: 'p3' })), json(200, page([served(4)]))]);
    const u = userEvent.setup();
    show(ok([row(4), row(3)], 'n1'));
    await u.click(button('Older'));
    await waitFor(() => expect(cells(rows()[0]!)[0]).toBe(formatDateTime(at(2), TZ)));
    await waitFor(() =>
      expect(document.querySelector('[role="status"]')).toHaveTextContent(`2 events shown, from ${formatDateTime(at(2), TZ)} back to ${formatDateTime(at(1), TZ)}, starting with Approved a purchase order.`),
    );
    await u.click(button('Older'));
    expect(await screen.findByText('There are no more events here.', { selector: 'p[tabindex="-1"]' })).toBeInTheDocument();
    expect(screen.getByText(COVERS)).toBeInTheDocument();
    await u.click(button('Back to the first page'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    const queries = calls.map((c) => Object.fromEntries(new URL(c.url, 'http://x').searchParams));
    const named = { subject_type: 'purchase_order', subject_id: OID };
    expect(queries).toEqual([{ ...named, after: 'n1' }, { ...named, after: 'n2' }, named]);
  });

  it('a new newest event starts the list afresh; the same one leaves the reader’s page alone, with their focus; neither speaks', async () => {
    stubFetch([json(200, page([served(1)], { previous_cursor: 'p1' }))]);
    const u = userEvent.setup();
    const { rerender } = show(ok([row(3), row(2)], 'n1'));
    await u.click(button('Older'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    // The page has no Older any more, so the list gave its heading the focus.
    const focused = document.activeElement;
    expect(focused).not.toBe(document.body);
    rerender(ui(historyOf(ok([row(3), row(2)], 'n1'))));
    await settle();
    expect(rows().map((r) => cells(r)[0])).toEqual([formatDateTime(at(1), TZ)]);
    expect(document.activeElement).toBe(focused);
    rerender(ui(historyOf(ok([row(4, { event_type: 'purchase_order.cancelled' }), row(3), row(2)]))));
    await settle();
    expect(rows().map((r) => cells(r)[1])).toEqual(['Cancelled a purchase order', 'Approved a purchase order', 'Approved a purchase order']);
    expect(document.querySelector('[role="status"]')).toHaveTextContent('');
  });

  it.each<[string, RecordHistoryLoad]>([
    ['a new event', ok([row(4)])],
    ['a new failure', { kind: 'unreachable' }],
  ])('starting afresh with %s: a reader on Older gets the new heading; one elsewhere on the page keeps their place', async (_, next) => {
    const { rerender, unmount } = show(ok([row(3)], 'n1'));
    act(() => button('Older').focus());
    rerender(ui(historyOf(next)));
    await settle();
    expect(heading()).toHaveFocus();
    unmount();
    const outside = document.body.appendChild(document.createElement('button'));
    const again = show(ok([row(3)], 'n1'));
    outside.focus();
    again.rerender(ui(historyOf(next)));
    await settle();
    expect(outside).toHaveFocus();
    outside.remove();
  });

  it('refused on a page press, then read again by the server with the same newest event: the rows come back, once', async () => {
    stubFetch([problem(403, 'permission-denied'), json(200, page([served(1)]))]);
    const u = userEvent.setup();
    const { rerender } = show(ok([row(3), row(2)], 'n1'));
    await u.click(button('Older'));
    expect(await screen.findByText(/^You can't see this history any more\./)).toBeInTheDocument();
    rerender(ui(historyOf(ok([row(3), row(2)], 'n1'))));
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(screen.queryByText(/^You can't see this history any more\./)).toBeNull();
    // The list is an ordinary one again: the next reading with the same newest event leaves the reader's page alone.
    await u.click(button('Older'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    rerender(ui(historyOf(ok([row(3), row(2)], 'n1'))));
    await settle();
    expect(rows()).toHaveLength(1);
  });

  it('a second failure like the first, with rows shown in between, is shown: old rows never stand for the new state', async () => {
    stubFetch([json(200, page([served(1)]))]);
    const u = userEvent.setup();
    const { rerender } = show({ kind: 'unreachable' });
    await u.click(button('Retry'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    rerender(ui(historyOf({ kind: 'unreachable' })));
    expect(await screen.findByText("This history couldn't be loaded.")).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(button('Retry')).toBeInTheDocument();
  });

  it('the first event on a record that had none is shown', async () => {
    const { rerender } = show(ok([]));
    rerender(ui(historyOf(ok([row(1)]))));
    await waitFor(() => expect(rows()).toHaveLength(1));
  });
});

describe('a record’s History — accessibility', () => {
  it.each<[string, RecordHistoryLoad]>([
    ['rows', ok([row(3), row(2, { event_type: 'something.new' })], 'n1')],
    ['empty', ok([])],
    ['failed', { kind: 'server-error' }],
    ['permission lost', { kind: 'forbidden' }],
  ])('%s: no violation', async (_, load) => {
    const { container } = show(load);
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
