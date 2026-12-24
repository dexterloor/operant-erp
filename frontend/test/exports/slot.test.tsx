import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ArchivableList, type ArchivableListProps, type ListLoad, type PagedListProps, type PagedLoad, type ToolsView } from '@/app/(app)/ArchivableList';
import type { PageRequest } from '@/lib/bff/reads';
import { renderWired } from '../wired/harness';

// The list's `tools` slot (csv-export-design.md §6, D-3; csv-export-red.md H-1, L-6): it is told about the rows on screen,
// never about the box or a read that hasn't answered. What it is told is what a file would hold.

afterEach(() => vi.unstubAllGlobals());

interface Thing {
  id: string;
  archived_at: string | null;
  code: string;
}
const thing = (code: string, archived = false): Thing => ({ id: code, archived_at: archived ? '2026-01-02T10:00:00Z' : null, code });
const COPY = { heading: 'Things', archived: 'Archived', searchLabel: 'Search', loadFailed: 'The things could not be loaded.', shown: (n: number, q: string) => `${n} shown. ${q}` };
const columns = () => [{ header: 'Code', cell: (t: Thing) => t.code }];
const tools = (v: ToolsView) => <p data-testid="tools">{JSON.stringify(v)}</p>;
const told = () => JSON.parse(screen.getByTestId('tools').textContent!) as ToolsView;

function Whole(props: Partial<ArchivableListProps<Thing>> & Pick<ArchivableListProps<Thing>, 'initial' | 'load'>) {
  const { initial, load, header } = props;
  return (
    <ArchivableList<Thing>
      initial={initial}
      load={load}
      header={header}
      matches={(t, q) => t.code.toLowerCase().startsWith(q)}
      columns={columns}
      copy={COPY}
      empty={() => ({ heading: 'None.' })}
      archivedView={{ order: 'as-served', rows: 'plain' }}
      denied={<p>Denied.</p>}
      tools={tools}
    />
  );
}

function Paged({ initial, load, segments }: { initial: PagedLoad<Thing>; load: (archived: boolean, page: PageRequest, segment?: string) => Promise<PagedLoad<Thing>>; segments?: PagedListProps<Thing>['segments'] }) {
  return (
    <ArchivableList<Thing>
      initial={initial}
      load={(_read, archived, page, _signal, segment) => load(archived, page, segment)}
      segments={segments}
      paging={{
        pager: () => ({ previous: 'Previous', next: 'Next' }),
        pageShown: (rows) => `${rows.length} shown.`,
        noMore: () => ({ heading: 'There are no more here.', body: 'The list changed.', action: 'Back to the first page' }),
        searchSent: (typed) => typed.trim().toUpperCase(),
      }}
      columns={columns}
      copy={COPY}
      empty={() => ({ heading: 'None.' })}
      archivedView={{ order: 'as-served', caption: 'Most recently archived first', rows: 'plain' }}
      denied={<p>Denied.</p>}
      tools={tools}
    />
  );
}

const rowsOf = (...items: Thing[]): ListLoad<Thing> => ({ kind: 'ok', items });
const pageOf = (items: Thing[], next: string | null = null, previous: string | null = null): PagedLoad<Thing> => ({ kind: 'ok', items, nextCursor: next, previousCursor: previous });
const box = () => screen.getByRole('searchbox');

describe('a list filtered in the browser', () => {
  it('H-1: the search is the box, which filters the rows as it is typed in; no matching row is not ready', async () => {
    const u = userEvent.setup();
    renderWired(<Whole initial={rowsOf(thing('A1'), thing('B1'))} load={vi.fn()} />);
    expect(told()).toEqual({ archived: false, q: '', ready: true, busy: false });
    await u.type(box(), 'b');
    expect(screen.queryByText('A1')).toBeNull();
    expect(told()).toMatchObject({ q: 'b', ready: true });
    await u.type(box(), 'x');
    expect(told()).toMatchObject({ q: 'bx', ready: false });
  });

  it('a switch that fails leaves it on the view still shown; one that works moves it', async () => {
    const load = vi.fn<() => Promise<ListLoad<Thing>>>().mockResolvedValueOnce({ kind: 'server-error' }).mockResolvedValueOnce(rowsOf(thing('Z1', true)));
    const u = userEvent.setup();
    renderWired(<Whole initial={rowsOf(thing('A1'))} load={load} />);
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(told()).toMatchObject({ archived: false, ready: true });
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('Z1')).toBeInTheDocument();
    expect(told()).toMatchObject({ archived: true, ready: true });
  });

  it('before a view has loaded there is nothing to act on: no slot, or a slot that is not ready beside a header', () => {
    const { unmount } = renderWired(<Whole initial={{ kind: 'unreachable' }} load={vi.fn()} />);
    expect(screen.queryByTestId('tools')).toBeNull();
    unmount();
    renderWired(<Whole initial={{ kind: 'unreachable' }} load={vi.fn()} header={() => <span>Header</span>} />);
    expect(told().ready).toBe(false);
  });

  it('the slot comes after the header controls and the search box', () => {
    renderWired(<Whole initial={rowsOf(thing('A1'))} load={vi.fn()} />);
    const slot = screen.getByTestId('tools');
    for (const before of [screen.getByRole('button', { name: 'Archived' }), box()]) expect(before.compareDocumentPosition(slot) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(slot.compareDocumentPosition(screen.getByRole('table')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('a paged list', () => {
  it('the search is the one its rows were read with, as sent: not the box, and not a search that failed', async () => {
    const load = vi
      .fn<(archived: boolean, page: PageRequest) => Promise<PagedLoad<Thing>>>()
      .mockResolvedValueOnce(pageOf([thing('AB')]))
      .mockResolvedValueOnce({ kind: 'server-error' });
    const u = userEvent.setup();
    renderWired(<Paged initial={pageOf([thing('A1'), thing('AB')])} load={load} />);
    await u.type(box(), ' ab');
    expect(told().q).toBe('');
    await waitFor(() => expect(told().q).toBe('AB'));
    expect(load.mock.calls[0]).toEqual([false, { q: 'AB', cursor: null }, undefined]);
    await u.type(box(), 'c');
    expect(await screen.findByRole('button', { name: 'Retry' })).toBeInTheDocument();
    expect(box()).toHaveValue(' abc');
    expect(told()).toMatchObject({ q: 'AB', ready: true });
  });

  it('L-6: an empty first page is not ready; an empty page past the end still is, because the view has rows', async () => {
    const { unmount } = renderWired(<Paged initial={pageOf([])} load={vi.fn()} />);
    expect(told().ready).toBe(false);
    unmount();
    const u = userEvent.setup();
    renderWired(<Paged initial={pageOf([thing('A1')], 'n1')} load={async () => pageOf([])} />);
    await u.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('There are no more here.', { selector: 'p' })).toBeInTheDocument();
    expect(told()).toEqual({ archived: false, q: '', ready: true, busy: false });
  });

  it('the segment on screen, and none in the Archived view', async () => {
    const u = userEvent.setup();
    const segments = { keys: ['open', 'draft'], initial: 'open', name: 'Status', label: (k: string) => k };
    renderWired(<Paged initial={pageOf([thing('A1')])} segments={segments} load={async (archived, _page, segment) => pageOf([thing(archived ? 'Z1' : `S-${segment}`, archived)])} />);
    expect(told().segment).toBe('open');
    await u.click(screen.getByRole('button', { name: 'draft' }));
    expect(await screen.findByText('S-draft')).toBeInTheDocument();
    expect(told().segment).toBe('draft');
    await u.click(screen.getByRole('button', { name: 'Archived' }));
    expect(await screen.findByText('Z1')).toBeInTheDocument();
    expect(told()).toEqual({ archived: true, q: '', ready: true, busy: false });
  });
});
