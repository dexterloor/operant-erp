import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArchivableList, ArchivedToggle, SEARCH_SETTLE_MS, type PagedListProps, type PagedLoad, type Paging } from '@/app/(app)/ArchivableList';
import { Button } from '@/components/ui/Button';
import { pageQuery, type PageRequest, type Read } from '@/lib/bff/reads';
import { json, page, renderWired, stubFetch, type Recorded, type Reply } from './harness';

// R14-2 (b4-architecture.md): a paged list may declare `searchSent`, the search a read sends for the box's text. The
// call site is a planted TEST list (no sales file), with the function the sales lists will use: trim, upper-case, at most
// 20 characters. A list without `searchSent` is test/wired/paged-list.test.tsx's (sent as typed, unedited). Every answer
// is a deferred fetch resolved by hand, so what the list sends is asserted, not inferred.

afterEach(() => vi.unstubAllGlobals());

interface Doc {
  id: string;
  archived_at: string | null;
  number: string;
}
const live = (number: string): Doc => ({ id: `l-${number}`, archived_at: null, number });

const SALES_SENT = (t: string) => t.trim().toUpperCase().slice(0, 20);

async function loadDocs(read: Read, archived: boolean, p: PageRequest, signal: AbortSignal, segment?: string): Promise<PagedLoad<Doc>> {
  const a = await read('ListWarehouses', { query: pageQuery(archived, p, segment), signal });
  if (a.kind !== 'ok') return a;
  const b = a.body as { items: Doc[]; next_cursor: string | null; previous_cursor: string | null; tenant_has_rows: boolean };
  return { kind: 'ok', items: b.items, nextCursor: b.next_cursor, previousCursor: b.previous_cursor, tenantHasRows: b.tenant_has_rows };
}

function deferredServer() {
  const open: { answer: (r: Response) => Promise<void> }[] = [];
  const sent: URL[] = [];
  const replies: Reply[] = Array.from({ length: 40 }, () => (req: Recorded) =>
    new Promise<Response>((resolve) => {
      sent.push(new URL(req.url, 'http://localhost'));
      open.push({
        answer: async (r) => {
          await act(async () => {
            resolve(r);
            await new Promise((t) => setTimeout(t, 30));
          });
        },
      });
    }),
  );
  stubFetch(replies);
  const oldest = async () => {
    await vi.waitFor(() => expect(open.length).toBeGreaterThan(0));
    return open.shift()!;
  };
  return {
    sent,
    answer: async (items: Doc[], over: Record<string, unknown> = {}) => (await oldest()).answer(json(200, page(items, over))),
  };
}
const params = (u: URL) => Object.fromEntries(u.searchParams);
const settle = () => act(() => new Promise((r) => setTimeout(r, SEARCH_SETTLE_MS + 100)));

const PAGING: Paging<Doc> = {
  pager: () => ({ previous: 'Previous', next: 'Next' }),
  pageShown: (rows, q) => `${rows.length} orders shown, ${rows[0]!.number} to ${rows[rows.length - 1]!.number}.${q !== '' ? ` Number starts with “${q}”.` : ''}`,
  noMore: () => ({ heading: 'There are no more orders here.', body: 'The list changed.', action: 'Back to the first page' }),
  searchSent: SALES_SENT,
};

type Fixture = Partial<Omit<PagedListProps<Doc>, 'initial'>> & { initial: PagedLoad<Doc> };
function SentFixture(props: Fixture) {
  return (
    <ArchivableList<Doc>
      paging={PAGING}
      load={loadDocs}
      segments={{ keys: ['open', 'draft'], initial: 'open', label: (k) => (k === 'open' ? 'Open' : 'Draft'), name: 'Show orders' }}
      columns={() => [{ header: 'Number', cell: (d: Doc) => d.number }]}
      copy={{
        heading: (archived) => (archived ? 'Archived orders' : 'Orders'),
        archived: 'Archived',
        loadFailed: "The list of orders couldn't be loaded.",
        shown: (n, q, _archived, segment) => [`${n} ${segment ?? 'archived'} orders shown.`, q !== '' ? `Number starts with “${q}”.` : null].filter(Boolean).join(' '),
      }}
      search={{ label: 'Search by number', placeholder: 'Start of a number' }}
      empty={({ q, clearSearch }) => (q !== '' ? { heading: `No order's number starts with “${q}”.`, actions: <Button onClick={clearSearch}>Clear search</Button> } : { heading: 'No orders yet.' })}
      archivedView={{ order: 'as-served', caption: 'Most recently archived first', rows: 'plain' }}
      denied={<p>You can’t see orders.</p>}
      header={({ archived, busy, loaded, switchTo, viewControlRef }) =>
        loaded && archived ? (
          <Button ref={viewControlRef} onClick={() => switchTo(false)}>
            Back to orders
          </Button>
        ) : loaded ? (
          <ArchivedToggle ref={viewControlRef} archived={archived} busy={busy} onClick={() => switchTo(true)} label="Archived" />
        ) : null
      }
      {...props}
    />
  );
}

const first = (items: Doc[], next: string | null = null): PagedLoad<Doc> => ({ kind: 'ok', items, nextCursor: next, previousCursor: null, tenantHasRows: true });
const region = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const box = () => screen.getByRole<HTMLInputElement>('searchbox', { name: 'Search by number' });

describe('R14-2 — a paged list that declares searchSent sends that value', () => {
  it('a settle sends the trimmed, upper-cased, bounded text; a segment switch, a view switch and Next send it too', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<SentFixture initial={first([live('SO-1')])} />);
    await u.type(box(), '  so-1234567890abcdefghijk  ');
    await settle();
    await srv.answer([live('SO-1234567890ABCDEFGH')], { next_cursor: 'c-1' });
    await u.click(screen.getByRole('button', { name: 'Next' }));
    await srv.answer([live('SO-1234567890ABCDEFGHZ')]);
    await u.click(screen.getByRole('button', { name: 'Draft' })); // a segment switch
    await srv.answer([live('SO-1234567890ABCDEFGH')]);
    await u.click(screen.getByRole('button', { name: 'Archived' })); // a view switch
    await srv.answer([live('SO-1234567890ABCDEFGH')]);
    const q = 'SO-1234567890ABCDEFG'; // 20 characters
    expect(q).toHaveLength(20);
    expect(srv.sent.map(params)).toEqual([
      { status: 'open', q },
      { status: 'open', q, after: 'c-1' },
      { status: 'draft', q },
      { archived: 'true', q },
    ]);
  });

  it('a typed search that sends empty sends no q at all (never q=)', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<SentFixture initial={first([live('SO-1')])} />);
    await u.click(screen.getByRole('button', { name: 'Draft' })); // a switch with "" in the box
    await srv.answer([live('SO-2')]);
    await u.type(box(), 'a');
    await settle();
    await srv.answer([live('A-1')]);
    await u.clear(box());
    await u.type(box(), '   ');
    await settle(); // "   " sends "": a changed search, read with no q
    await srv.answer([live('SO-2')]);
    expect(srv.sent.map((s) => s.search)).toEqual(['?status=draft', '?status=draft&q=A', '?status=draft']);
    expect(srv.sent.every((s) => !s.searchParams.has('q') || s.searchParams.get('q') !== '')).toBe(true);
  });

  it('the empty heading and the live region show the SENT value, never the typed text', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<SentFixture initial={first([live('SO-1')])} />);
    await u.type(box(), ' so-1 ');
    await settle();
    await srv.answer([]);
    expect(screen.getByText('No order\'s number starts with “SO-1”.', { selector: 'p' })).toBeInTheDocument(); // the on-screen empty heading
    expect(region()).toHaveTextContent('No order\'s number starts with “SO-1”.');
    expect(document.body.textContent).not.toContain('“ so-1 ”');
  });

  it('the settled sentence names the SENT value', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<SentFixture initial={first([live('SO-1')])} />);
    await u.type(box(), ' so ');
    await settle();
    await srv.answer([live('SO-1'), live('SO-2')]);
    expect(region()).toHaveTextContent('2 open orders shown. Number starts with “SO”.');
  });

  it('typing so-1, letting it settle, then changing to " SO-1 " sends no second request', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<SentFixture initial={first([live('SO-1')])} />);
    await u.type(box(), 'so-1');
    await settle();
    await srv.answer([live('SO-1')]);
    await u.clear(box());
    await u.type(box(), ' SO-1 ');
    await settle();
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(srv.sent.map(params)).toEqual([{ status: 'open', q: 'SO-1' }]);
  });

  it('the box carries maxLength="20" when the search copy gives it, and no maxLength when absent', async () => {
    deferredServer();
    const { unmount } = renderWired(<SentFixture initial={first([live('SO-1')])} search={{ label: 'Search by number', placeholder: 'Start of a number', maxLength: 20 }} />);
    expect(box().getAttribute('maxlength')).toBe('20');
    unmount();
    renderWired(<SentFixture initial={first([live('SO-1')])} />);
    expect(box().hasAttribute('maxlength')).toBe(false);
  });

  it('the box keeps the typed text', async () => {
    const srv = deferredServer();
    const u = userEvent.setup();
    renderWired(<SentFixture initial={first([live('SO-1')])} />);
    await u.type(box(), ' so-1 ');
    await settle();
    await srv.answer([live('SO-1')]);
    expect(box().value).toBe(' so-1 ');
  });
});
