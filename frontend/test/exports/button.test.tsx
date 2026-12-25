import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ExportButton, type ExportButtonProps } from '@/components/exports/ExportButton';
import { REVOKE_AFTER_MS, saveFile } from '@/lib/exports/save';
import { empty, held, json, problem, refused, stubFetch, testCaller, textsOf, type Reply } from '../wired/harness';
import { CSV_BYTES, bytesOf, captureSaves, csv } from './capture';

// Export CSV's button: its states and words (csv-export-design.md §8, Revision 1 items 5, 7 and 8; csv-export-sec.md S-4).
// Strings typed here independently of src/copy.

const NOTE = 'Exports every row in this view. The file has more details than this page.';
const FAILED = 'Something went wrong and no file was saved. Try again.';
const NO_ANSWER = "We didn't get the file. Nothing was saved. Try again.";

let saves: ReturnType<typeof captureSaves>;
beforeEach(() => {
  saves = captureSaves();
});
afterEach(() => {
  saves.restore();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const ui = (over: Partial<ExportButtonProps> = {}) => <ExportButton caller={testCaller()} list="ListCustomers" query={new URLSearchParams()} ready {...over} />;
const button = () => screen.getByRole('button', { name: 'Export CSV' });
const region = () => screen.getByRole('status');

describe('Export CSV', () => {
  it('one press: busy and said so, one request, the file saved as it arrived under its served name, focus still on the button', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply]);
    const u = userEvent.setup();
    render(ui());
    expect(button()).toHaveAccessibleDescription(NOTE);
    expect(region()).toHaveTextContent('');
    const heard = textsOf(region());
    await u.click(button());
    expect(button()).toHaveAttribute('aria-busy', 'true');
    expect(region()).toHaveTextContent('Preparing the file…');
    // A second press does nothing.
    await u.click(button());
    expect(calls).toHaveLength(1);
    answer.release(csv('customer-20261225.csv'));
    await waitFor(() => expect(region()).toHaveTextContent('Saved customer-20261225.csv.'));
    expect(button()).not.toHaveAttribute('aria-busy');
    expect(button()).toHaveFocus();
    heard.stop();
    expect(heard.texts).toEqual(['', 'Preparing the file…', 'Saved customer-20261225.csv.']);
    expect(saves.saved.map((s) => s.fileName)).toEqual(['customer-20261225.csv']);
    // S-4: byte for byte, the mark at the start and the byte that isn't UTF-8 included.
    expect(await bytesOf(saves.saved[0]!.file)).toEqual([...CSV_BYTES]);
    // The link leaves nothing on the page.
    expect(document.querySelector('a')).toBeNull();
  });

  it('the object URL is revoked after a minute, not at once', () => {
    vi.useFakeTimers();
    saveFile(CSV_BYTES.buffer, 'customer-1.csv');
    expect(saves.saved.map((s) => s.fileName)).toEqual(['customer-1.csv']);
    expect(REVOKE_AFTER_MS).toBe(60_000);
    vi.advanceTimersByTime(REVOKE_AFTER_MS - 1);
    expect(saves.revokeObjectURL).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(saves.revokeObjectURL).toHaveBeenCalledExactlyOnceWith(saves.saved[0]!.href);
  });

  const TOO_MANY = 'This view has more than 10,000 rows. Narrow the filters and export again.';
  const SERVED_LARGE = 'This view is too large for one file. Narrow the filters and export again.';
  const bff = (status: number, type: string) => new Response(JSON.stringify({ type: `urn:erp:bff:${type}`, status }), { status, headers: { 'content-type': 'application/problem+json' } });
  const failures: [string, () => Reply, string][] = [
    ['409, too many rows: the served sentence', () => refused('export.too_many_rows', TOO_MANY), TOO_MANY],
    ['409, too large for the server: the served sentence', () => refused('export.too_large', SERVED_LARGE), SERVED_LARGE],
    ['409 with no sentence', () => problem(409, 'stale-record'), FAILED],
    ['422: a filter this app got wrong', () => problem(422, 'validation-failed', { errors: [{ pointer: '/filters/x', code: 'undeclared_parameter', message: 'x is not a filter.' }] }), FAILED],
    ['422: a view this person may no longer see', () => problem(422, 'validation-failed', { errors: [{ pointer: '/filters/adjustment_decided', code: 'not_permitted', message: 'x' }] }), 'You no longer have permission to export this view. Your workspace administrator can grant it.'],
    ['403', () => problem(403, 'permission-denied'), 'You no longer have permission to export this view. Your workspace administrator can grant it.'],
    ['429', () => problem(429, 'too-many-attempts'), 'Too many requests just now. Wait a moment and try again.'],
    ['a file over the limit', () => bff(502, 'file-too-large'), 'This file is too large to export. Narrow the filters and try again.'],
    ['no file in time', () => bff(504, 'upstream-timeout'), NO_ANSWER],
    [
      'nothing answered',
      () => () => {
        throw new TypeError('fetch failed');
      },
      NO_ANSWER,
    ],
    ['any other 502', () => bff(502, 'server-error'), FAILED],
    ['a 200 that is not a CSV', () => json(200, { id: 'x' }), FAILED],
    ['a 204', () => empty(), FAILED],
  ];
  it.each(failures)('%s: says so, saves nothing, and can be pressed again', async (_n, reply, words) => {
    stubFetch([reply(), csv('customer-1.csv')]);
    const u = userEvent.setup();
    render(ui());
    await u.click(button());
    await waitFor(() => expect(region()).toHaveTextContent(words));
    expect(region().textContent).toBe(words);
    expect(saves.createObjectURL).not.toHaveBeenCalled();
    expect(button()).toHaveFocus();
    await u.click(button());
    await waitFor(() => expect(region()).toHaveTextContent('Saved customer-1.csv.'));
    expect(saves.saved).toHaveLength(1);
  });

  const HINT = 'Open one of them instead.';
  it.each([
    ['too many rows', () => refused('export.too_many_rows', TOO_MANY), `${TOO_MANY} ${HINT}`],
    ['too large for the server', () => refused('export.too_large', SERVED_LARGE), `${SERVED_LARGE} ${HINT}`],
    ['too large', () => bff(502, 'file-too-large'), `This file is too large to export. Narrow the filters and try again. ${HINT}`],
    ['any other answer', () => problem(403, 'permission-denied'), 'You no longer have permission to export this view. Your workspace administrator can grant it.'],
  ] as [string, () => Reply, string][])('a list with no filters to narrow adds its own way after the advice to narrow them: %s', async (_n, reply, words) => {
    stubFetch([reply()]);
    const u = userEvent.setup();
    render(ui({ narrowHint: HINT }));
    await u.click(button());
    await waitFor(() => expect(region().textContent).toBe(words));
  });

  it('leaving the page stops the request, and a file that arrives after that is not saved', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply]);
    const u = userEvent.setup();
    const { unmount } = render(<StrictMode>{ui()}</StrictMode>);
    await u.click(button());
    const { signal } = vi.mocked(fetch).mock.calls[0]![1]!;
    expect(signal!.aborted).toBe(false);
    unmount();
    expect(signal!.aborted).toBe(true);
    answer.release(csv('customer-3.csv'));
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(calls).toHaveLength(1);
    expect(saves.createObjectURL).not.toHaveBeenCalled();
    expect(saves.saved).toEqual([]);
  });

  it('an answer that ignores the stop is not saved either', async () => {
    let release!: () => void;
    const file = vi.fn(() => new Promise<{ kind: 'ok'; bytes: ArrayBuffer; headers: Headers }>((resolve) => (release = () => resolve({ kind: 'ok', bytes: CSV_BYTES.buffer, headers: new Headers() }))));
    const u = userEvent.setup();
    const { unmount } = render(ui({ caller: { ...testCaller(), file } }));
    await u.click(button());
    unmount();
    release();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(file).toHaveBeenCalledTimes(1);
    expect(saves.saved).toEqual([]);
  });

  it('a session that ended says nothing here: the page is leaving', async () => {
    stubFetch([bff(401, 'session-ended')]);
    const u = userEvent.setup();
    render(ui());
    await u.click(button());
    await waitFor(() => expect(button()).not.toHaveAttribute('aria-busy'));
    expect(region()).toHaveTextContent('');
    expect(saves.saved).toEqual([]);
  });

  it('with no rows to export there is no button, and the region stays; an export already running still says how it ended', async () => {
    const answer = held();
    stubFetch([answer.reply]);
    const u = userEvent.setup();
    const { rerender } = render(ui());
    const node = region();
    await u.click(button());
    rerender(ui({ ready: false }));
    expect(screen.queryByRole('button')).toBeNull();
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(region()).toBe(node);
    answer.release(csv('customer-2.csv'));
    await waitFor(() => expect(node).toHaveTextContent('Saved customer-2.csv.'));
  });

  it('unavailable: the reason is shown and read, a press sends nothing, and the button keeps its node and focus when it comes back', async () => {
    const calls = stubFetch([csv()]);
    const u = userEvent.setup();
    const reason = 'Clear the search to export this list.';
    const { rerender } = render(ui());
    const node = button();
    await u.click(node);
    await waitFor(() => expect(region()).toHaveTextContent(/^Saved/));
    rerender(ui({ unavailableReason: reason }));
    expect(button()).toBe(node);
    expect(node).toHaveAttribute('aria-disabled', 'true');
    expect(node).toHaveAccessibleDescription(`${NOTE} ${reason}`);
    expect(screen.getByText(reason)).toBeVisible();
    await u.click(node);
    expect(calls).toHaveLength(1);
    rerender(ui());
    expect(button()).toBe(node);
    expect(node).toHaveFocus();
  });

  it("a list's own caution follows the note, in the button's description too", () => {
    render(ui({ caution: 'Codes only.' }));
    expect(screen.getByText(`${NOTE} Codes only.`)).toBeVisible();
    expect(button()).toHaveAccessibleDescription(`${NOTE} Codes only.`);
  });
});
