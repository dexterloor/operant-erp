import { readFileSync } from 'node:fs';
import path from 'node:path';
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
import { SID, TZ, VIEWER_ID, held, json, page, problem, stubFetch } from './harness';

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
  expected_date_change: null,
  note: null,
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
  expected_date_change: null,
  note: null,
  ...over,
});
const ok = (items: HistoryRow[], nextCursor: string | null = null): RecordHistoryLoad => ({ kind: 'ok', items, nextCursor, previousCursor: null });
let reads = 0;
const historyOf = (load: RecordHistoryLoad): PageHistory => ({ subject: { type: 'purchase_order', id: OID }, load, readId: `read-${(reads += 1)}`, viewerId: VIEWER_ID });
const ui = (history: PageHistory, asOf?: string) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <HistorySection history={history} recordRead="GetPurchaseOrder" asOf={asOf} />
    </BffProvider>
  </TooltipProvider>
);
const show = (load: RecordHistoryLoad) => render(ui(historyOf(load)));

const COVERS =
  "This shows recorded approvals, cancellations, deletions and restores of this order, and changes to its expected delivery after approval, and who made them. A cancellation shows its reason, if one was given. Raising the order, edits to a draft and goods received aren't listed.";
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

  // The viewer's zone is UTC+14: the local day of each of these is the day after.
  it.each([
    ['2027-01-10T12:00:00Z', '2027-01-20T12:00:00Z', 'Changed the expected delivery from 10 Jan 2027 to 20 Jan 2027'],
    [null, '2027-01-20T12:00:00Z', 'Set the expected delivery to 20 Jan 2027'],
    ['2027-01-10T12:00:00Z', null, 'Cleared the expected delivery, which was 10 Jan 2027'],
    ['2027-01-10T12:00:00Z', '2027-01-10T23:30:00Z', 'Changed the expected delivery, which is still 10 Jan 2027'],
  ])('a changed expected delivery, %s to %s: the row and the spoken page say the same', async (old_expected_at, new_expected_at, sentence) => {
    const over = { event_type: 'purchase_order.expected_date_changed', expected_date_change: { old_expected_at, new_expected_at } };
    stubFetch([json(200, page([served(1, over)]))]);
    show(ok([row(3, over), row(2)], 'c1'));
    expect(cells(rows()[0]!)[1]).toBe(sentence);
    await userEvent.setup().click(button('Older'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    await waitFor(() => expect(document.body.textContent).toContain(`, ${sentence}.`));
  });

  it('that event without its days has the audit log’s sentence', () => {
    show(ok([row(1, { event_type: 'purchase_order.expected_date_changed' })]));
    expect(cells(rows()[0]!)[1]).toBe('Changed the expected delivery of a purchase order');
  });

  // Plants: render it as markup → red; join it to the sentence → red; collapse its lines (drop `writtenText`) → the class check.
  it('what a person wrote is shown under the sentence exactly as typed, in an element of its own; nothing is shown when nothing was written', () => {
    const typed = 'Raised twice\n<b>x</b> https://example.com';
    show(ok([row(3, { event_type: 'purchase_order.cancelled', note: typed }), row(2, { event_type: 'purchase_order.cancelled' })]));
    const [written, bare] = rows().map((r) => within(r).getAllByRole('cell')[1]!);
    const own = written!.querySelector<HTMLElement>('[dir="auto"]')!;
    expect(own.textContent).toBe(typed);
    expect(own.children).toHaveLength(0);
    expect(own.className).toMatch(/writtenText/);
    expect(own.parentElement!.textContent).toBe(`Reason: ${typed}`);
    expect(screen.queryByRole('link')).toBeNull();
    expect(bare!.textContent).toBe('Cancelled a purchase order');
  });

  // jsdom lays nothing out: this holds the element and the rules it needs, and the browser check holds the look.
  it('a character that turns the writing direction round stays in its own isolated element: the name and the time hold none of it', () => {
    show(ok([row(3, { event_type: 'purchase_order.cancelled', note: '\u202Edesrever' })]));
    const [when, happened, who] = within(rows()[0]!).getAllByRole('cell');
    expect(when!.textContent).toBe(formatDateTime(at(3), TZ));
    expect(who!.textContent).toBe('Ada Lovelace');
    expect(happened!.querySelector('[dir="auto"]')!.textContent).toBe('\u202Edesrever');
    expect([...happened!.childNodes].filter((n) => n.nodeType === Node.TEXT_NODE).map((n) => n.textContent).join('')).toBe('Cancelled a purchase order');
    const css = readFileSync(path.join(process.cwd(), 'src/app/(app)/History.module.css'), 'utf8');
    const rule = /\.writtenText \{([^}]*)\}/.exec(css)![1]!;
    for (const wanted of ['unicode-bidi: isolate;', 'white-space: pre-wrap;', 'overflow-wrap: anywhere;']) expect(rule).toContain(wanted);
  });

  it('on a stock movement it is called a note', () => {
    show(ok([row(1, { event_type: 'stock_movement.adjusted', subject_type: 'stock_movement', note: 'Broken in the aisle' })]));
    expect(cells(rows()[0]!)[1]).toMatch(/Note: Broken in the aisle$/);
    expect(document.body.textContent).not.toContain('Reason:');
  });

  it('after Older, what was written is there too, and isn’t spoken', async () => {
    stubFetch([json(200, page([served(1, { event_type: 'purchase_order.cancelled', note: 'Raised twice' })]))]);
    show(ok([row(3), row(2)], 'c1'));
    await userEvent.setup().click(button('Older'));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(cells(rows()[0]!)[1]).toBe('Cancelled a purchase orderReason: Raised twice');
    await waitFor(() => expect(document.querySelector('[role="status"]')).toHaveTextContent(/Cancelled a purchase order\.$/));
    expect(document.querySelector('[role="status"]')).not.toHaveTextContent('Raised twice');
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

// `asOf`: the page passes what its record's events change, and the section reads its own first page again each time it changes. Each
// test names its plants, all in `HistorySection.tsx`.
describe('a record’s History — read again by the section when `asOf` changes', () => {
  const whens = () => rows().map((r) => cells(r)[0]);
  const times = (...ns: number[]) => ns.map((n) => formatDateTime(at(n), TZ));
  const region = () => document.querySelector('[role="status"]');
  const FIRST_PAGE_URL = `/bff/api/audit-log/records?subject_type=purchase_order&subject_id=${OID}`;
  const FAILED = "This history couldn't be loaded.";
  const LOST = /^You can't see this history any more\./;

  // Plant: read when nothing has changed yet → red.
  it('without `asOf`, and on the first render with one, nothing is sent', async () => {
    const calls = stubFetch([]);
    const history = historyOf(ok([row(3)]));
    const { rerender, unmount } = render(ui(history));
    rerender(ui(history));
    rerender(ui(historyOf(ok([row(4), row(3)]))));
    await settle();
    expect(whens()).toEqual(times(4, 3));
    unmount();
    render(ui(history, 'v5'));
    await settle();
    expect(calls).toEqual([]);
  });

  // Plants: start the list afresh on every read → red; read nothing → red.
  it('a change is one request, for this record and with no cursor; with the same newest event the reader’s page and focus stay', async () => {
    const calls = stubFetch([json(200, page([served(1)], { previous_cursor: 'p1' })), json(200, page([served(3), served(2)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    const history = historyOf(ok([row(3), row(2)], 'n1'));
    const { rerender } = render(ui(history, 'v5'));
    await u.click(button('Older'));
    await waitFor(() => expect(whens()).toEqual(times(1)));
    act(() => button('Newer').focus());
    rerender(ui(history, 'v6'));
    await settle();
    expect(calls.slice(1).map((c) => c.url)).toEqual([FIRST_PAGE_URL]);
    expect(whens()).toEqual(times(1));
    expect(button('Newer')).toHaveFocus();
  });

  // Plants: don't notice that the reader was inside → red (inside); always focus the heading → red (outside).
  it.each([['inside the section', true], ['elsewhere on the page', false]] as const)('a new event, with the reader on an older page and %s: page 1, nothing spoken, and focus moves only from inside', async (_, inside) => {
    stubFetch([json(200, page([served(1)], { previous_cursor: 'p1' })), json(200, page([served(4), served(3)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    const history = historyOf(ok([row(3), row(2)], 'n1'));
    const { rerender } = render(ui(history, 'v5'));
    const outside = document.body.appendChild(document.createElement('button'));
    await u.click(button('Older'));
    await waitFor(() => expect(whens()).toEqual(times(1)));
    act(() => (inside ? button('Newer') : outside).focus());
    rerender(ui(history, 'v6'));
    await waitFor(() => expect(whens()).toEqual(times(4, 3)));
    await settle();
    expect(inside ? heading() : outside).toHaveFocus();
    expect(region()).toBeEmptyDOMElement();
    outside.remove();
  });

  // Plant: leave the newest event out of the list's key → red.
  it('Older is pressed, then the new first page comes, then the press’s answer: page 1 stays, nothing is spoken, focus stays on the heading', async () => {
    const older = held();
    const calls = stubFetch([older.reply, json(200, page([served(4), served(3)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    const history = historyOf(ok([row(3), row(2)], 'n1'));
    const { rerender } = render(ui(history, 'v5'));
    await u.click(button('Older'));
    rerender(ui(history, 'v6'));
    await waitFor(() => expect(whens()).toEqual(times(4, 3)));
    expect(calls).toHaveLength(2);
    expect(heading()).toHaveFocus();
    older.release(json(200, page([served(1)], { previous_cursor: 'p1' })));
    await settle();
    expect(whens()).toEqual(times(4, 3));
    expect(heading()).toHaveFocus();
    expect(region()).toBeEmptyDOMElement();
  });

  // Plant: keep a read that a later change has replaced → red.
  it('two changes, the first read answered last: the second one’s rows stay', async () => {
    const [first, second] = [held(), held()];
    const calls = stubFetch([first.reply, second.reply]);
    const history = historyOf(ok([row(3)]));
    const { rerender } = render(ui(history, 'v5'));
    rerender(ui(history, 'v6'));
    rerender(ui(history, 'v7'));
    await waitFor(() => expect(calls).toHaveLength(2));
    second.release(json(200, page([served(5), served(4), served(3)])));
    await waitFor(() => expect(whens()).toEqual(times(5, 4, 3)));
    first.release(json(200, page([served(4), served(3)])));
    await settle();
    expect(whens()).toEqual(times(5, 4, 3));
  });

  // Plant: take the first value for up to date, instead of counting the changes → red. An invoice with no version goes unpaid, paid, unpaid.
  it('the value changes and changes back before anything answers: it is read twice, and the last answer’s rows show', async () => {
    const first = held();
    const calls = stubFetch([first.reply, json(200, page([served(5), served(4), served(3)]))]);
    const history = historyOf(ok([row(3)]));
    const { rerender } = render(ui(history, 'unpaid'));
    rerender(ui(history, 'paid'));
    rerender(ui(history, 'unpaid'));
    await waitFor(() => expect(whens()).toEqual(times(5, 4, 3)));
    expect(calls).toHaveLength(2);
  });

  // Plant: show the section's own reading whenever there is one → red.
  it('a new History from the server while a read is out: the server’s rows stay', async () => {
    const reading = held();
    const calls = stubFetch([reading.reply]);
    const history = historyOf(ok([row(3)]));
    const { rerender } = render(ui(history, 'v5'));
    rerender(ui(history, 'v6'));
    await waitFor(() => expect(calls).toHaveLength(1));
    rerender(ui(historyOf(ok([row(5), row(3)])), 'v6'));
    reading.release(json(200, page([served(4), served(3)])));
    await settle();
    expect(whens()).toEqual(times(5, 3));
  });

  // Plants: ignore a failure → red; give every reading the same `readId` → red (the second failure, over rows a Retry brought).
  it('a failed read replaces the rows with the error and Retry, silently and without taking focus; a second one does so again', async () => {
    stubFetch([json(500, {}), json(200, page([served(4), served(3)])), json(500, {}), json(200, page([served(5), served(4)]))]);
    const u = userEvent.setup();
    const history = historyOf(ok([row(3)]));
    const { rerender } = render(ui(history, 'v5'));
    const outside = document.body.appendChild(document.createElement('button'));
    outside.focus();
    rerender(ui(history, 'v6'));
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    expect(outside).toHaveFocus();
    expect(region()).toBeEmptyDOMElement();
    await u.click(button('Retry'));
    await waitFor(() => expect(whens()).toEqual(times(4, 3)));
    rerender(ui(history, 'v7'));
    expect(await screen.findByText(FAILED)).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
    await u.click(button('Retry'));
    await waitFor(() => expect(whens()).toEqual(times(5, 4)));
    outside.remove();
  });

  // Plant: ask again after a refusal → red.
  it('refused: the lost permission; the next change asks nothing; a new History from the server brings the rows back', async () => {
    const calls = stubFetch([problem(403, 'permission-denied')]);
    const history = historyOf(ok([row(3)]));
    const { rerender } = render(ui(history, 'v5'));
    rerender(ui(history, 'v6'));
    expect(await screen.findByText(LOST)).toBeInTheDocument();
    rerender(ui(history, 'v7'));
    await settle();
    expect(calls).toHaveLength(1);
    expect(screen.getByText(LOST)).toBeInTheDocument();
    rerender(ui(historyOf(ok([row(4), row(3)])), 'v7'));
    await waitFor(() => expect(whens()).toEqual(times(4, 3)));
  });

  // Plant: show a signed-out answer as a failure → red.
  it('signed out: the rows stay as they were', async () => {
    const calls = stubFetch([new Response(JSON.stringify({ type: 'urn:erp:bff:session-ended', title: 'x', status: 401 }), { status: 401, headers: { 'content-type': 'application/problem+json' } })]);
    const history = historyOf(ok([row(3)]));
    const { rerender } = render(ui(history, 'v5'));
    rerender(ui(history, 'v6'));
    await settle();
    expect(calls).toHaveLength(1);
    expect(whens()).toEqual(times(3));
    expect(screen.queryByText(FAILED)).toBeNull();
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
