import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => nav, usePathname: () => '/overview' }));
import { BffProvider } from '@/app/(app)/BffProvider';
import { OverviewDenied } from '@/app/(app)/overview/OverviewStates';
import { OverviewView } from '@/app/(app)/overview/OverviewView';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { OverviewLoad } from '@/lib/overview/load';
import { held, json, problem, renderWired, SID, stubFetch, textsOf, TZ } from './harness';

// Overview O-1 tests 8 to 14 (overview-design.md Revision 1 §3.3, §3.5, §5; overview-o1-final-red.md §4): the real client view over
// the REAL loader and the browser transport. Every sentence is typed here, independently of src/copy, so a drift in either is
// caught.
//
// Overview O-2: these are the page of a viewer who may not have the list, unchanged (`NUMBER_ONLY`). The list is in
// overview-list.test.tsx.

const NUMBER_ONLY = { wantsList: false, canOpenItem: false, canOpenSupplier: false, canOpenItems: false, canEditItem: false, canOrder: false, proposalsWaiting: false };

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const NEEDS = "Stock on hand plus what's on order is at or below the reorder point. Draft purchase orders and stock in quarantine don't count.";
const NOTHING = "Stock on hand plus what's on order is above the reorder point for every item you reorder.";
const NOTE = "On hand includes stock already promised on confirmed sales orders. Items whose reorder point and reorder quantity are both 0 aren't counted.";
const FAILED = "The number of items to reorder couldn't be loaded.";
const OURS = 'Something went wrong on our side.';
const LOST = "We couldn't reach the server.";

const ok = (count: number): OverviewLoad => ({ kind: 'count', count, list: 'none' });
const FAIL: OverviewLoad = { kind: 'server-error' };
const summary = (n: number) => json(200, { items_below_reorder_point: n });
const region = () => document.querySelector<HTMLElement>('[role="status"]')!;
const h2 = (name?: string) => screen.getByRole('heading', name === undefined ? { level: 2 } : { level: 2, name });
const retry = () => screen.getByRole('button', { name: 'Retry' });
const wired = (initial: OverviewLoad) => (
  <TooltipProvider>
    <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
      <button>Elsewhere</button>
      <OverviewView initial={initial} {...NUMBER_ONLY} />
    </BffProvider>
  </TooltipProvider>
);

describe('/overview — the headline and its two lines (tests 8, 9)', () => {
  // Names are strings, never patterns: a string is matched whole. The name alone can't see a lost space after the figure,
  // because under jsdom the name is computed with a space between the two parts either way. The text content can.
  it.each([
    [12, '12 items need reordering'],
    [1, '1 item needs reordering'],
    [0, 'Nothing needs reordering'],
  ])('test 8: %i → the headline is "%s"', (n, name) => {
    renderWired(<OverviewView initial={ok(n)} {...NUMBER_ONLY} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(h2(name)).toBeInTheDocument();
    expect(h2().textContent).toBe(name);
    expect(screen.getByRole('region', { name })).toContainElement(h2());
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
  });

  it.each([
    [12, NEEDS, NOTHING],
    [1, NEEDS, NOTHING],
    [0, NOTHING, NEEDS],
  ])('test 9: %i → its own line and not the other one, and the note about what is counted', (n, shown, absent) => {
    renderWired(<OverviewView initial={ok(n)} {...NUMBER_ONLY} />);
    expect(screen.getByText(shown)).toBeInTheDocument();
    expect(screen.queryByText(absent)).toBeNull();
    expect(screen.getByText(NOTE)).toBeInTheDocument();
  });

  it('a failed read shows the region error under the h1, and no number, line or note', () => {
    renderWired(<OverviewView initial={FAIL} {...NUMBER_ONLY} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Overview' })).toBeInTheDocument();
    expect(h2(OURS)).toBeInTheDocument();
    expect(screen.getByText(FAILED)).toBeInTheDocument();
    for (const text of [NEEDS, NOTHING, NOTE]) expect(screen.queryByText(text)).toBeNull();
  });
});

describe('/overview — first paint moves no focus and says nothing (test 10)', () => {
  it.each<[string, OverviewLoad]>([
    ['more than 0', ok(12)],
    ['0', ok(0)],
    ['a server error', FAIL],
    ['a lost connection', { kind: 'unreachable' }],
  ])('%s', async (_, initial) => {
    renderWired(<OverviewView initial={initial} {...NUMBER_ONLY} />);
    await act(async () => {
      await Promise.resolve();
    });
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(region().textContent).toBe('');
    expect(document.activeElement).toBe(document.body);
  });
});

describe('/overview — Retry that succeeds (test 11)', () => {
  it.each([
    [12, '12 items need reordering'],
    [0, 'Nothing needs reordering'],
  ])('%i: one GET; the headline takes the focus lost with Retry, then one announcement', async (n, sentence) => {
    const calls = stubFetch([summary(n)]);
    renderWired(<OverviewView initial={FAIL} {...NUMBER_ONLY} />);
    const status = region();
    const { texts, stop } = textsOf(status);
    const atFocus: string[] = [];
    const onFocus = (e: FocusEvent) => {
      if ((e.target as HTMLElement).tagName === 'H2') atFocus.push(status.textContent ?? '');
    };
    document.addEventListener('focusin', onFocus);
    await userEvent.click(retry());
    await waitFor(() => expect(status.textContent).toBe(sentence));
    document.removeEventListener('focusin', onFocus);
    stop();
    expect(h2(sentence)).toHaveFocus();
    // Nothing had been said yet when the headline took focus, and it was said once.
    expect(atFocus).toEqual(['']);
    expect(texts).toEqual(['', sentence]);
    // The same node, mounted from first render.
    expect(region()).toBe(status);
    expect(calls.map((c) => [c.method, c.url])).toEqual([['GET', expect.stringMatching(/\/forecast\/reorder\/summary$/)]]);
  });

  it('focus the person moved elsewhere stays there', async () => {
    const answer = held();
    stubFetch([answer.reply]);
    render(wired(FAIL));
    await userEvent.click(retry());
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => elsewhere.focus());
    await act(async () => answer.release(summary(1)));
    await waitFor(() => expect(region().textContent).toBe('1 item needs reordering'));
    expect(elsewhere).toHaveFocus();
  });
});

describe('/overview — Retry that fails (test 12)', () => {
  it('the new error heading takes focus, also the second time, and nothing is announced', async () => {
    const calls = stubFetch([
      json(500, {}),
      () => {
        throw new TypeError('fetch failed');
      },
    ]);
    renderWired(<OverviewView initial={FAIL} {...NUMBER_ONLY} />);
    const { texts, stop } = textsOf(region());
    const first = h2(OURS);
    await userEvent.click(retry());
    await waitFor(() => expect(h2(OURS)).toHaveFocus());
    const second = h2(OURS);
    expect(second).not.toBe(first);
    await userEvent.click(retry());
    await waitFor(() => expect(h2(LOST)).toHaveFocus());
    expect(h2(LOST)).not.toBe(second);
    expect(screen.getByText(FAILED)).toBeInTheDocument();
    expect(calls).toHaveLength(2);
    stop();
    expect(texts).toEqual(['']);
  });

  it('the same failure twice still moves focus to the heading each time', async () => {
    stubFetch([json(500, {}), json(500, {})]);
    renderWired(<OverviewView initial={FAIL} {...NUMBER_ONLY} />);
    for (let i = 0; i < 2; i += 1) {
      await userEvent.click(retry());
      await waitFor(() => expect(h2(OURS)).toHaveFocus());
    }
  });
});

describe('/overview — Retry: 403, a double press, and newer props (test 13)', () => {
  it('a 403 asks the server page again, and Retry stays busy until it answers', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    let answered!: () => void;
    nav.refresh.mockImplementation(() => new Promise<void>((r) => (answered = r)));
    renderWired(<OverviewView initial={FAIL} {...NUMBER_ONLY} />);
    await userEvent.click(retry());
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
    expect(retry()).toHaveAttribute('aria-busy', 'true');
    expect(region().textContent).toBe('');
    await act(async () => answered());
    await waitFor(() => expect(retry()).not.toHaveAttribute('aria-busy'));
  });

  it('a double press sends one request', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply]);
    renderWired(<OverviewView initial={FAIL} {...NUMBER_ONLY} />);
    const button = retry();
    // Both presses land before React renders the busy state.
    act(() => {
      button.click();
      button.click();
    });
    await userEvent.click(button);
    await act(async () => answer.release(summary(12)));
    await waitFor(() => expect(h2('12 items need reordering')).toBeInTheDocument());
    expect(calls).toHaveLength(1);
  });

  it('newer props win over an older Retry answer, which moves no focus and says nothing', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply]);
    const { rerender } = render(wired(FAIL));
    await userEvent.click(retry());
    expect(calls).toHaveLength(1);
    rerender(wired(ok(3)));
    await act(async () => answer.release(summary(12)));
    // Nothing on screen changes when the old answer is dropped, so give it time to arrive before asserting (the stock view's form).
    await act(async () => {
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(h2('3 items need reordering')).toBeInTheDocument();
    expect(h2()).not.toHaveFocus();
    expect(region().textContent).toBe('');
  });

  it('newer props win over a Retry answer already shown; a newer error is ordinary content', async () => {
    stubFetch([json(500, {}), summary(12)]);
    const { rerender } = render(wired(FAIL));
    await userEvent.click(retry());
    await waitFor(() => expect(h2(OURS)).toHaveFocus());
    await userEvent.click(retry());
    await waitFor(() => expect(h2('12 items need reordering')).toBeInTheDocument());
    const elsewhere = screen.getByRole('button', { name: 'Elsewhere' });
    act(() => elsewhere.focus());
    rerender(wired({ kind: 'server-error' }));
    expect(h2(OURS)).toBeInTheDocument();
    expect(elsewhere).toHaveFocus();
  });
});

describe('/overview — denied, and axe (test 14)', () => {
  it('the denied page names the permission and takes focus on its h1', () => {
    render(<OverviewDenied />);
    const h1 = screen.getByRole('heading', { level: 1, name: "You don't have access to the overview." });
    expect(h1).toHaveFocus();
    expect(screen.getByText('View the reorder forecast')).toBeInTheDocument();
  });

  it.each([
    ['more than 0', () => renderWired(<OverviewView initial={ok(12)} {...NUMBER_ONLY} />)],
    ['0', () => renderWired(<OverviewView initial={ok(0)} {...NUMBER_ONLY} />)],
    ['error', () => renderWired(<OverviewView initial={FAIL} {...NUMBER_ONLY} />)],
    ['denied', () => render(<OverviewDenied />)],
  ])('axe finds nothing: %s', async (_, mount) => {
    const { container } = mount();
    // Colours are checked from the tokens (test/tokens.test.ts): jsdom computes none.
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((x) => `${x.id}: ${x.nodes.length} × ${x.help}`)).toEqual([]);
  });
});

// The line about role proposals (role-requests-b-delta-red.md, Builder's list 6, tests 9 and 10).
describe('/overview — role proposals waiting for an owner', () => {
  const LINE = 'Role proposals are waiting for an owner.';

  // Plants: show it only with a number → red; add words for "none" → red.
  it.each<[string, OverviewLoad]>([
    ['a number', ok(12)],
    ['nothing to reorder', ok(0)],
    ["the number's error", FAIL],
  ])('with %s: the sentence and its link come before the first heading under the title; nothing is announced or focused', (_name, initial) => {
    const { unmount } = renderWired(<OverviewView initial={initial} {...NUMBER_ONLY} proposalsWaiting />);
    const link = screen.getByRole('link', { name: 'View role proposals' });
    expect(link).toHaveAttribute('href', '/admin/users/role-proposals');
    for (const el of [screen.getByText(LINE), link]) expect(el.compareDocumentPosition(h2()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(region().textContent).toBe('');
    expect(document.body).toHaveFocus();
    unmount();
    renderWired(<OverviewView initial={initial} {...NUMBER_ONLY} />);
    expect(screen.queryByRole('link', { name: 'View role proposals' })).toBeNull();
    expect(document.body.textContent).not.toMatch(/waiting|proposal/i);
  });

  // Plant: remove `prefetch` → red. Read in advance, the page behind the link would bring its names here.
  it('the page behind the link is not read in advance', () => {
    const source = readFileSync(join(__dirname, '../../src/app/(app)/overview/OverviewView.tsx'), 'utf8');
    expect(source).toMatch(/<Link href="\/admin\/users\/role-proposals" prefetch=\{false\}>/);
  });

  // Plant: remove either `prefetch` → red. A page of 25 people would otherwise read 25 person pages, each with its proposals.
  it.each([
    ['admin/users/UsersList.tsx', 'u.id'],
    ['admin/users/role-proposals/RoleProposalsList.tsx', 'p.user.id'],
  ])('%s: the people listed are not read in advance', (file, id) => {
    const source = readFileSync(join(__dirname, '../../src/app/(app)', file), 'utf8');
    expect(source).toContain(`<Link href={\`/admin/users/\${${id}}\`} prefetch={false}>`);
  });
});
