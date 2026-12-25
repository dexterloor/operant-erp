import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactElement } from 'react';
import { expect, vi } from 'vitest';
import type { Read } from '@/lib/bff/reads';
import { exportResource, type ExportList } from '@/lib/bff/surface';
import { json, page, renderWired } from '../wired/harness';
import { captureSaves, csv } from './capture';

// csv-export-red.md H-1: what a file is asked for is what the rows on screen were read with. The list's own requests are
// read off the wire, and each export's filters are compared with the last of them, cursor aside.

export interface Asked {
  readonly resource: string;
  readonly filters: Record<string, string>;
}

/** Answers every read with one page of `row` (and a next page), every export with a file; records both. */
export function stubListAndExports(row: object, over: Record<string, unknown> = { next_cursor: 'n1' }) {
  const reads: Record<string, string>[] = [];
  const asked: Asked[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init: RequestInit = {}) => {
      if (init.method === 'POST') {
        expect(input).toBe('/bff/api/exports');
        asked.push(JSON.parse(init.body as string) as Asked);
        return csv();
      }
      reads.push(Object.fromEntries(new URL(input, 'http://localhost').searchParams));
      return json(200, page([row], over));
    }),
  );
  return { reads, asked };
}

/** The query a loader sends, as the server page sends it for the first rows. */
export async function firstQuery(load: (read: Read) => Promise<unknown>): Promise<Record<string, string>> {
  const sent: Record<string, string>[] = [];
  await load(async (_operationId, request = {}) => {
    sent.push(Object.fromEntries(request.query ?? new URLSearchParams()));
    return { kind: 'server-error' };
  });
  expect(sent).toHaveLength(1);
  return sent[0]!;
}

export const withoutCursor = (query: Record<string, string>) => Object.fromEntries(Object.entries(query).filter(([name]) => name !== 'after' && name !== 'before'));

/** Lets an answered read commit its rows. */
const committed = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 50)));

export interface PagedCase {
  readonly name: string;
  readonly list: ExportList;
  readonly ui: ReactElement;
  /** The page's own first read, with the same view and filter as `ui`. */
  readonly first: (read: Read) => Promise<unknown>;
  readonly row: object;
  /** What is typed in the box, and what the list sends for it; null for a list with no search. */
  readonly search: { readonly typed: string; readonly sent: string } | null;
  /** The segment control's group name, or null. Every button in it is pressed. */
  readonly segments: string | null;
  readonly archived: boolean;
  /** A filter every request of this list carries. */
  readonly fixed?: Record<string, string>;
}

/** Walks a paged list through its first view, a search, a second page, every segment and Archived, exporting at each. */
export async function walkPaged(c: PagedCase): Promise<Asked[]> {
  const saves = captureSaves();
  try {
    const { reads, asked } = stubListAndExports(c.row);
    const u = userEvent.setup();
    renderWired(c.ui);
    const exportsAre = async (want: Record<string, string>, at: string) => {
      const before = asked.length;
      // S-2: one control that saves a file, and its name.
      const controls = [...screen.queryAllByRole('button', { name: /export|download|print/i }), ...screen.queryAllByRole('link', { name: /export|download|print/i })];
      expect(controls, at).toHaveLength(1);
      expect(controls[0], at).toHaveAccessibleName('Export CSV');
      await u.click(controls[0]!);
      await waitFor(() => expect(saves.saved).toHaveLength(before + 1));
      expect(asked).toHaveLength(before + 1);
      expect(asked[before], at).toEqual({ resource: exportResource(c.list), filters: want });
      if (c.fixed !== undefined) expect(want, at).toMatchObject(c.fixed);
    };
    const reads_ = async (press: () => Promise<void>, at: string) => {
      const before = reads.length;
      await press();
      await waitFor(() => expect(reads.length, at).toBe(before + 1));
      await committed();
      await exportsAre(withoutCursor(reads.at(-1)!), at);
    };

    await exportsAre(await firstQuery(c.first), `${c.name}: the first view`);
    if (c.search !== null) {
      const { typed, sent } = c.search;
      // In one step: typed key by key, a slow machine can settle halfway and read twice.
      await reads_(async () => void fireEvent.change(screen.getByRole('searchbox'), { target: { value: typed } }), `${c.name}: a search`);
      expect(asked.at(-1)!.filters.q).toBe(sent);
    }
    await reads_(() => u.click(screen.getByRole('button', { name: /^(Next|Older)$/ })), `${c.name}: a second page`);
    expect(reads.at(-1)).toHaveProperty('after', 'n1');
    if (c.segments !== null) {
      const names = within(screen.getByRole('group', { name: c.segments })).getAllByRole('button').map((b) => b.textContent!);
      expect(names.length).toBeGreaterThan(1);
      // Every other segment, and back to the first.
      for (const name of [...names.slice(1), names[0]!]) {
        await reads_(() => u.click(within(screen.getByRole('group', { name: c.segments! })).getByRole('button', { name })), `${c.name}: ${name}`);
      }
      expect(new Set(asked.map((a) => JSON.stringify(a.filters))).size, `${c.name}: each segment asks for its own rows`).toBeGreaterThanOrEqual(names.length);
    }
    if (c.archived) {
      await reads_(() => u.click(screen.getByRole('button', { name: 'Archived' })), `${c.name}: Archived`);
      expect(asked.at(-1)!.filters.archived).toBe('true');
      expect(asked.at(-1)!.filters).not.toHaveProperty('status');
    } else expect(screen.queryByRole('button', { name: 'Archived' })).toBeNull();
    return asked;
  } finally {
    saves.restore();
  }
}
