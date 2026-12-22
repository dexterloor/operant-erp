import { readFileSync } from 'node:fs';
import path from 'node:path';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import React, { Suspense, use, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ replace: nav.replace, push: nav.push }), usePathname: () => '/admin/audit-log' }));
import styles from '@/app/(app)/admin/audit-log/AuditLog.module.css';
import { AuditLogList } from '@/app/(app)/admin/audit-log/AuditLogList';
import { AuditLogUnknownFilter } from '@/app/(app)/admin/audit-log/AuditLogStates';
import { AuditLogView } from '@/app/(app)/admin/audit-log/AuditLogView';
import { BffProvider } from '@/app/(app)/BffProvider';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { AUDIT_EVENT_CODES } from '@/copy/audit';
import { WENT_WRONG } from '@/copy/headings';
import type { AuditLogEntry } from '@/lib/api/audit';
import type { ListFilter } from '@/lib/audit/filter';
import { loadAuditLog, type AuditLogLoad } from '@/lib/audit/load';
import { openableBy, type Openable } from '@/lib/audit/subject';
import { formatDateTime } from '@/lib/format/dates';
import { held, json, page, problem, renderWired, SID, stubFetch, textsOf, TZ } from './harness';

// Audit log T-8, T-9 and T-12 (audit-log-design.md Revision 1 as changed by audit-log-final-red.md M-1, M-2; audit-log-email-sec.md
// §1). The real list over the REAL loader: the first page is loaded from served rows, and a page press is read off the wire.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.replace.mockReset();
  nav.push.mockReset();
});

const NOTE = 'planted-note';
const ADDRESS = '203.0.113.9';
const ADA = { id: '0b7c1f9e-3f4a-4c8e-9d2b-5a6e7f8091a2', display_name: 'Ada Lovelace' };
const SUPPLIER = 'b1b2c3d4-0000-4000-8000-000000000001';
const at = (time: string) => formatDateTime(time, TZ);
const entry = (n: number, over: Partial<AuditLogEntry> = {}): AuditLogEntry => ({
  id: `a1b2c3d4-0000-4000-8000-${String(n).padStart(12, '0')}`,
  occurred_at: '2026-12-18T05:30:00Z',
  event_type: 'supplier.updated',
  actor: ADA,
  actor_label: ADA.display_name,
  subject_type: 'supplier',
  subject_id: SUPPLIER,
  metadata: { note: NOTE },
  ip_address: ADDRESS,
  ...over,
});
const ALL = openableBy(() => true);
const NONE = openableBy(() => false);
const EVERY: ListFilter = { kind: 'all' };
const DELETED_ROLE: ListFilter = { kind: 'event', code: 'role.deleted' };
const BY_ADA: ListFilter = { kind: 'person', id: ADA.id };
const loaded = (items: AuditLogEntry[], over: Record<string, unknown> = {}): Promise<AuditLogLoad> => loadAuditLog(async () => ({ kind: 'ok', body: page(items, over) }), { q: '', cursor: null });
const show = async (items: AuditLogEntry[], { openable = ALL, filter = EVERY, ...over }: { openable?: Openable; filter?: ListFilter } & Record<string, unknown> = {}) =>
  renderWired(<AuditLogList initial={await loaded(items, over)} openable={openable} filter={filter} />);
const bodyRows = () => screen.getAllByRole('row').slice(1);
const cells = (n: number) => within(bodyRows()[n]!).getAllByRole('cell');
/** The lines of the Who cell: the name, then what is under it. */
const whoLines = (n: number) => [...cells(n)[2]!.children].map((el) => el.textContent);
const region = () => screen.getByRole('heading', { level: 1 }).closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;

describe('/admin/audit-log — the rows (T-8)', () => {
  it('When · What happened · Who: the sentence, the record under it, the name', async () => {
    await show([entry(1)]);
    expect(screen.getByRole('heading', { level: 1, name: 'Audit log' })).toBeInTheDocument();
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['When', 'What happened', 'Who']);
    expect(cells(0).map((c) => c.textContent)).toEqual([at('2026-12-18T05:30:00Z'), 'Changed a supplierSupplier', 'Ada Lovelace']);
    expect(screen.getByRole('link', { name: `Supplier, Changed a supplier, ${at('2026-12-18T05:30:00Z')}` })).toHaveAttribute('href', `/suppliers/${SUPPLIER}`);
    expect(screen.getByRole('link', { name: 'Ada Lovelace' })).toHaveAttribute('href', `/admin/users/${ADA.id}`);
    expect(screen.getByText('1 shown', { selector: 'p' })).toBeInTheDocument();
  });

  it('keeps the served order, even out of time order', async () => {
    const times = ['2026-12-16T01:00:00Z', '2026-12-18T01:00:00Z', '2026-12-17T01:00:00Z'];
    await show(times.map((occurred_at, i) => entry(i, { occurred_at })));
    expect(bodyRows().map((_, i) => cells(i)[0]!.textContent)).toEqual(times.map(at));
  });

  it('a viewer who can open nothing gets words and no link', async () => {
    await show([entry(1)], { openable: NONE });
    expect(cells(0).map((c) => c.textContent)).toEqual([at('2026-12-18T05:30:00Z'), 'Changed a supplierSupplier', 'Ada Lovelace']);
    expect(screen.queryAllByRole('link')).toEqual([]);
  });

  it('a row about no record shows only its sentence', async () => {
    await show([entry(1, { event_type: 'auth.password.changed', subject_type: null, subject_id: null })]);
    expect(cells(0)[1]!.textContent).toBe('Changed their own password');
    expect(cells(0)[1]!.querySelector('p, a')).toBeNull();
  });

  it('an event with no sentence shows the fallback and its code', async () => {
    await show([entry(1, { event_type: 'something.new' })]);
    expect(cells(0)[1]!.textContent).toBe('Something this page has no description for yet something.newSupplier');
    expect(screen.getByText('something.new').tagName).toBe('CODE');
  });

  it('the note, the address and the ids are nowhere in the text', async () => {
    // Only the id half of this test can fail: the real loader has already dropped the note and the address before the list
    // sees a row, and the list has no code that could print them. The guards for the note and the address are T-4's
    // (`test/audit/load.test.ts`, mutation T4-spread) and R22-4's scan in `test/architecture.test.ts`.
    await show([entry(1), entry(2, { event_type: 'auth.login.failure', actor_label: 'ada@example.test', subject_type: null, subject_id: null })]);
    const text = document.body.textContent!;
    expect(text).toContain('Sign-in failed');
    for (const hidden of [NOTE, ADDRESS, ADA.id, SUPPLIER, entry(1).id]) expect(text).not.toContain(hidden);
  });

  it('a sign-in row shows the account’s email under the name, as plain text, with no "Recorded as"', async () => {
    await show([entry(1, { event_type: 'auth.login.success', actor_label: 'ada@example.test' })]);
    expect(whoLines(0)).toEqual(['Ada Lovelace', 'ada@example.test']);
    expect(screen.queryByText(/Recorded as/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'ada@example.test' })).toBeNull();
    expect(document.querySelector('a[href^="mailto:"]')).toBeNull();
  });

  // F-E6 = audit-log-a1-red.md A-5 (live-check-2026-12-21-evening-recommendation.md C2 as amended by Revision 1 R1-4): the name sits
  // in a `.person` wrapper (at least 7em wide), so the link inside stays inline and its focus ring hugs the name.
  it('the name is wrapped in .person: the link inside has no class, and a plain name is its own .person span', async () => {
    expect(styles.person).toBeTruthy();
    expect(styles.person).not.toBe(styles.breakable);
    await show([entry(1), entry(2, { actor: null, actor_label: 'system' })]);
    const link = screen.getByRole('link', { name: 'Ada Lovelace' });
    expect(link.parentElement!.tagName).toBe('SPAN');
    expect(link.parentElement!.className).toBe(styles.person);
    expect(link.getAttribute('class')).toBeNull();
    const plain = cells(1)[2]!.firstElementChild!;
    expect(plain.tagName).toBe('SPAN');
    expect(plain.className).toBe(styles.person);
    expect(plain.textContent).toBe('system');
  });

  // F-E5 (C2 step 3): one preferred line break, before the email's last "@"; the text is unchanged.
  it('the account’s email has one <wbr> just before its "@", and its text is unchanged', async () => {
    await show([entry(1, { event_type: 'auth.login.success', actor_label: 'ada@example.test' })]);
    const email = cells(0)[2]!.querySelector('p')!;
    expect(email.textContent).toBe('ada@example.test');
    const breaks = email.querySelectorAll('wbr');
    expect(breaks).toHaveLength(1);
    expect(breaks[0]!.previousSibling!.textContent).toBe('ada');
    expect(breaks[0]!.nextSibling!.textContent).toBe('@example.test');
  });

  it('a recorded account with no "@" (the stored label may have been altered) shows as it is, with no <wbr>', async () => {
    await show([entry(1, { event_type: 'auth.login.success', actor_label: 'not-an-email' })]);
    const email = cells(0)[2]!.querySelector('p')!;
    expect(email.textContent).toBe('not-an-email');
    expect(email.querySelector('wbr')).toBeNull();
  });

  // vitest runs with `css: false`, so a class proves nothing about the rule: read the LAST `.person` rule of the comment-stripped
  // stylesheet, as test/accessible-name-punctuation.test.ts's `rules()` does (copied here; R1-7 = evening RED L-6).
  it('the last .person rule is inline-block, at least 7em wide, and breaks anywhere', () => {
    const css = readFileSync(path.resolve(__dirname, '../../src/app/(app)/admin/audit-log/AuditLog.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const declarations = (body: string): Record<string, string> =>
      Object.fromEntries(
        body
          .split(';')
          .map((d) => d.trim())
          .filter((d) => d !== '')
          .map((d) => [d.slice(0, d.indexOf(':')).trim(), d.slice(d.indexOf(':') + 1).trim()]),
      );
    const end = /(^|[\s>+~\w\]\)-])\.person(:[\w-]+(\([^)]*\))?)*$/;
    const found: Record<string, string>[] = [];
    for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (m[1]!.split(',').some((sel) => end.test(sel.trim()))) found.push(declarations(m[2]!));
    }
    expect(found.length, '.person is not in the stylesheet').toBeGreaterThan(0);
    const last = found[found.length - 1]!;
    expect(last.display).toBe('inline-block');
    expect(last['min-inline-size']).toBe('7em');
    expect(last['overflow-wrap']).toBe('anywhere');
  });

  it('a name that looks like another email doesn’t hide the account: both show, the name first', async () => {
    await show([entry(1, { event_type: 'auth.login.success', actor: { ...ADA, display_name: 'a@example.com' }, actor_label: 'b@example.com' })]);
    expect(whoLines(0)).toEqual(['a@example.com', 'b@example.com']);
  });

  it('the account still has its own line when it equals the name', async () => {
    await show([entry(1, { event_type: 'auth.login.success', actor: { ...ADA, display_name: 'a@example.com' }, actor_label: 'a@example.com' })]);
    expect(whoLines(0)).toEqual(['a@example.com', 'a@example.com']);
  });

  it('"Recorded as" shows for a person renamed since, and for nobody else', async () => {
    await show([entry(1, { actor_label: 'Ada Byron' }), entry(2), entry(3, { actor: null, actor_label: 'system' })]);
    expect(whoLines(0)).toEqual(['Ada Lovelace', 'Recorded as Ada Byron']);
    expect(whoLines(1)).toEqual(['Ada Lovelace']);
    expect(whoLines(2)).toEqual(['system']);
  });

  it('When is a time that takes no focus', async () => {
    await show([entry(1)], { openable: NONE });
    const time = cells(0)[0]!.querySelector('time')!;
    expect(time).toHaveAttribute('dateTime', '2026-12-18T05:30:00Z');
    expect(time).not.toHaveAttribute('tabindex');
    // The filter's select and button are the only stops on the page; the one after them would be the row's.
    const u = userEvent.setup();
    await u.tab();
    await u.tab();
    expect(screen.getByRole('button', { name: 'Show' })).toHaveFocus();
    await u.tab();
    expect(document.body).toHaveFocus();
  });

  it.each([
    ['Asia/Manila', 'Asia/Manila', '18 Dec 2026, 13:30'],
    ['America/New_York', 'America/New York', '18 Dec 2026, 00:30'],
    ['UTC', 'UTC', '18 Dec 2026, 05:30'],
  ])('%s: the notice names the zone the times are in, with its three other lines', async (tz, shown, when) => {
    render(
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz }} reload={() => {}}>
          <AuditLogList initial={await loaded([entry(1)])} openable={ALL} filter={EVERY} />
        </BffProvider>
      </TooltipProvider>,
    );
    expect(screen.getByText(`Most recent first. Times use the ${shown} time zone, set when you signed in.`)).toBeInTheDocument();
    expect(cells(0)[0]!.textContent).toBe(when);
    expect(screen.getByText('For sign-ins and password links, Who is the account, not necessarily the person using it.')).toBeInTheDocument();
    expect(screen.getByText("Some failed sign-ins and refused actions aren't recorded, so there may have been more than you see here.")).toBeInTheDocument();
    expect(screen.getByText("Reasons, notes and the values that changed aren't shown here.")).toBeInTheDocument();
  });

  it('there is no Archived control and no search box: the filter’s Show is the only button', async () => {
    await show([entry(1)]);
    expect(screen.queryByRole('searchbox')).toBeNull();
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Show']);
  });
});

describe('/admin/audit-log — paging, speech and states (T-9)', () => {
  const paths = (calls: ReturnType<typeof stubFetch>) => calls.map((c) => c.url);

  it('Older sends after, Newer sends before, and focus stays on the pressed button', async () => {
    const calls = stubFetch([
      json(200, page([entry(2, { event_type: 'role.deleted' })], { previous_cursor: 'p2', next_cursor: 'n2' })),
      json(200, page([entry(1)], { next_cursor: 'n1', previous_cursor: 'p1' })),
    ]);
    const u = userEvent.setup();
    await show([entry(1)], { next_cursor: 'n1' });
    expect(screen.queryByRole('button', { name: 'Newer' })).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(screen.getByText(/^Deleted a role/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Older' })).toHaveFocus();
    await u.click(screen.getByRole('button', { name: 'Newer' }));
    await waitFor(() => expect(screen.getByText(/^Changed a supplier/)).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Newer' })).toHaveFocus();
    expect(paths(calls)).toEqual(['/bff/api/audit-log?after=n1', '/bff/api/audit-log?before=p2']);
    expect(nav.replace).not.toHaveBeenCalled();
    expect(nav.push).not.toHaveBeenCalled();
  });

  const EARLY = '2026-12-17T01:00:00Z';
  const LATE = '2026-12-18T05:30:00Z';
  it.each([
    ['one event', [entry(2, { occurred_at: EARLY, event_type: 'role.deleted' })], `1 event shown, ${at(EARLY)}, Deleted a role.`],
    ['one rendered minute', [entry(2, { occurred_at: '2026-12-18T05:30:40Z' }), entry(3, { occurred_at: LATE })], `2 events shown, all at ${at(LATE)}, starting with Changed a supplier.`],
    ['a range', [entry(2, { occurred_at: LATE }), entry(3, { occurred_at: EARLY })], `2 events shown, from ${at(LATE)} back to ${at(EARLY)}, starting with Changed a supplier.`],
  ])('a page press speaks %s', async (_, items, sentence) => {
    stubFetch([json(200, page(items, { previous_cursor: 'p2' }))]);
    await show([entry(1)], { next_cursor: 'n1' });
    const said = textsOf(region());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(said.texts).toContain(sentence));
    said.stop();
  });

  it('past the end says so, and Back to the first page sends no cursor', async () => {
    const calls = stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([entry(1), entry(2)]))]);
    const u = userEvent.setup();
    await show([entry(1)], { next_cursor: 'n1' });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(screen.getByText('There are no more events here.', { selector: 'p' })).toBeInTheDocument());
    expect(screen.getByText('The page you asked for came back empty.')).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Back to the first page' }));
    await waitFor(() => expect(screen.getByText('2 shown', { selector: 'p' })).toBeInTheDocument());
    expect(paths(calls)).toEqual(['/bff/api/audit-log?after=n1', '/bff/api/audit-log']);
  });

  it('a first read that failed says so; its Retry announces how many', async () => {
    stubFetch([json(200, page([entry(1), entry(2)]))]);
    renderWired(<AuditLogList initial={{ kind: 'server-error' }} openable={ALL} filter={EVERY} />);
    expect(screen.getByText("The audit log couldn't be loaded.")).toBeInTheDocument();
    const said = textsOf(region());
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(said.texts).toContain('2 events shown.'));
    said.stop();
  });

  it('a page press refused because the permission went shows the permission state', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    await show([entry(1)], { next_cursor: 'n1' });
    await userEvent.setup().click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent("You don't have access to the audit log"));
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('an empty log says nothing has been recorded', async () => {
    await show([]);
    expect(screen.getByText('Nothing has been recorded yet.')).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });
});

describe('/admin/audit-log — one kind of event, or one person (T-14 to T-17)', () => {
  const select = () => screen.getByRole('combobox', { name: 'Kind of event' });
  const pressShow = (u: ReturnType<typeof userEvent.setup>) => u.click(screen.getByRole('button', { name: 'Show' }));

  it.each<[string, ListFilter, string]>([
    ['a kind', DELETED_ROLE, 'event_type=role.deleted'],
    ['a person', BY_ADA, `actor_user_id=${ADA.id}`],
  ])('%s: Older, Newer and the banner’s Retry all carry it (T-14)', async (_, filter, sent) => {
    const calls = stubFetch([json(200, page([entry(2)], { previous_cursor: 'p2' })), problem(500, 'internal'), json(200, page([entry(1)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    await show([entry(1)], { filter, next_cursor: 'n1' });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await u.click(await screen.findByRole('button', { name: 'Newer' }));
    await u.click(await screen.findByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(calls).toHaveLength(3));
    expect(calls.map((c) => c.url)).toEqual([`/bff/api/audit-log?${sent}&after=n1`, `/bff/api/audit-log?${sent}&before=p2`, `/bff/api/audit-log?${sent}&before=p2`]);
    await screen.findByRole('button', { name: 'Older' });
  });

  it('a first read that failed is retried with the filter, and the kind can still be changed (T-14)', async () => {
    const calls = stubFetch([json(200, page([entry(1, { event_type: 'role.deleted' })]))]);
    renderWired(<AuditLogList initial={{ kind: 'unreachable' }} openable={ALL} filter={DELETED_ROLE} />);
    expect(select()).toHaveValue('role.deleted');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('table');
    expect(calls.map((c) => c.url)).toEqual(['/bff/api/audit-log?event_type=role.deleted']);
  });

  it('every code is an option, after "Every kind of event" (T-15)', async () => {
    await show([entry(1)]);
    const options = within(select()).getAllByRole<HTMLOptionElement>('option');
    expect(options.map((o) => o.value)).toEqual(['', ...AUDIT_EVENT_CODES]);
    expect(options[0]!.textContent).toBe('Every kind of event');
    expect(within(select()).getByRole('option', { name: 'People and roles: Deleted a role' })).toHaveValue('role.deleted');
    expect(select()).toHaveValue('');
  });

  it('choosing does nothing; Show goes to the filtered address, and to the plain one for every kind (T-15)', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    await show([entry(1, { event_type: 'role.updated' })], { filter: { kind: 'event', code: 'role.updated' } });
    await u.selectOptions(select(), 'role.deleted');
    expect(nav.push).not.toHaveBeenCalled();
    expect(nav.replace).not.toHaveBeenCalled();
    await pressShow(u);
    expect(nav.push.mock.calls).toEqual([['/admin/audit-log?event_type=role.deleted']]);
    await u.selectOptions(select(), '');
    await pressShow(u);
    expect(nav.push.mock.calls[1]).toEqual(['/admin/audit-log']);
    // The list never reads for a new choice: the new address brings its own first page.
    expect(calls).toEqual([]);
  });

  it.each<[string, ListFilter, string]>([
    ['every kind', EVERY, ''],
    ['one kind', DELETED_ROLE, 'event_type=role.deleted'],
  ])('Show on the filter already shown, %s, reads its first page again from a later page, and says so (L-3)', async (_, filter, sent) => {
    const calls = stubFetch([json(200, page([entry(2)], { previous_cursor: 'p2' })), json(200, page([entry(3, { event_type: 'role.deleted' }), entry(1)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    await show([entry(1)], { filter, next_cursor: 'n1' });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await screen.findByRole('button', { name: 'Newer' });
    const said = textsOf(region());
    await pressShow(u);
    await screen.findByText(/^Deleted a role/);
    expect(calls.map((c) => c.url)).toEqual([`/bff/api/audit-log?${sent === '' ? '' : `${sent}&`}after=n1`, `/bff/api/audit-log${sent === '' ? '' : `?${sent}`}`]);
    expect(nav.push).not.toHaveBeenCalled();
    await waitFor(() => expect(said.texts).toContain('2 events shown.'));
    said.stop();
    expect(screen.getByRole('button', { name: 'Show' })).toHaveFocus();
    expect(screen.queryByRole('button', { name: 'Newer' })).toBeNull();
  });

  it('changing back to the shown filter while a new one is on its way asks for it by address, not by a read (L-1)', async () => {
    const calls = stubFetch([json(200, page([entry(1, { event_type: 'role.deleted' })]))]);
    // As the router: the push starts an update that waits for the new page, so the press stays pending until it arrives.
    let arrive!: () => void;
    const newPage = new Promise<void>((resolve) => (arrive = resolve));
    let wait!: (p: Promise<void>) => void;
    function Route() {
      const [p, setP] = useState<Promise<void> | null>(null);
      wait = setP;
      if (p === null) return null;
      use(p);
      return <p>The new page</p>;
    }
    nav.push.mockImplementation(() => wait(newPage));
    const initial = await loaded([entry(1, { event_type: 'role.deleted' })]);
    renderWired(
      <Suspense>
        <Route />
        <AuditLogList initial={initial} openable={ALL} filter={DELETED_ROLE} />
      </Suspense>,
    );
    const u = userEvent.setup();
    // A press that suspends must sit in an awaited act, or React never picks the waiting update up again.
    const press = () => act(async () => screen.getByRole('button', { name: 'Show' }).click());
    await u.selectOptions(select(), 'role.updated');
    await press();
    await u.selectOptions(select(), 'role.deleted');
    await press();
    expect(nav.push.mock.calls).toEqual([['/admin/audit-log?event_type=role.updated'], ['/admin/audit-log?event_type=role.deleted']]);
    expect(calls).toEqual([]);
    // Once it has arrived, the shown filter is read again as usual.
    await act(async () => arrive());
    await screen.findByText('The new page');
    await press();
    await waitFor(() => expect(calls).toHaveLength(1));
    expect(nav.push).toHaveBeenCalledTimes(2);
  });

  it('Show is busy while it reads again, and only while the shown filter is the one chosen (L-2)', async () => {
    const answer = held();
    stubFetch([answer.reply]);
    const u = userEvent.setup();
    await show([entry(1)]);
    const button = screen.getByRole('button', { name: 'Show' });
    expect(button).not.toHaveAttribute('aria-busy');
    await pressShow(u);
    expect(button).toHaveAttribute('aria-busy', 'true');
    // Another kind can still be asked for.
    await u.selectOptions(select(), 'role.deleted');
    expect(button).not.toHaveAttribute('aria-busy');
    await u.selectOptions(select(), '');
    expect(button).toHaveAttribute('aria-busy', 'true');
    await act(async () => answer.release(json(200, page([entry(1)]))));
    await waitFor(() => expect(button).not.toHaveAttribute('aria-busy'));
  });

  it('Show fails, then works: the banner goes, the error then the count are spoken, focus stays on Show (L-3)', async () => {
    stubFetch([problem(500, 'internal'), json(200, page([entry(1)]))]);
    const u = userEvent.setup();
    await show([entry(1)]);
    const said = textsOf(region());
    await pressShow(u);
    await screen.findByRole('button', { name: 'Retry' });
    expect(screen.getByRole('button', { name: 'Show' })).toHaveFocus();
    await pressShow(u);
    await waitFor(() => expect(said.texts).toEqual(['', WENT_WRONG, '', '1 event shown.']));
    said.stop();
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show' })).toHaveFocus();
  });

  it('the first read failed and Show is pressed instead of Retry: the rows load, the count is spoken once, focus stays (L-3)', async () => {
    const calls = stubFetch([json(200, page([entry(1), entry(2)]))]);
    renderWired(<AuditLogList initial={{ kind: 'server-error' }} openable={ALL} filter={EVERY} />);
    const said = textsOf(region());
    await pressShow(userEvent.setup());
    await screen.findByRole('table');
    await waitFor(() => expect(said.texts).toEqual(['', '2 events shown.']));
    said.stop();
    expect(calls.map((c) => c.url)).toEqual(['/bff/api/audit-log']);
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Show' })).toHaveFocus();
  });

  it('for one person, Show on every kind goes to every event: it is not the filter shown (L-3)', async () => {
    const calls = stubFetch([]);
    await show([entry(1)], { filter: BY_ADA });
    await pressShow(userEvent.setup());
    expect(nav.push.mock.calls).toEqual([['/admin/audit-log']]);
    expect(calls).toEqual([]);
  });

  it('one person, the first read failed: the line and the way back show, and a Retry names the person (L-4)', async () => {
    stubFetch([json(200, page([entry(1)]))]);
    renderWired(<AuditLogList initial={{ kind: 'unreachable' }} openable={ALL} filter={BY_ADA} />);
    const line = () => screen.getByRole('link', { name: 'Show everything' }).closest('p')!.textContent;
    expect(line()).toBe("Showing only one person's account. Show everything");
    await userEvent.setup().click(screen.getByRole('button', { name: 'Retry' }));
    await screen.findByRole('table');
    expect(line()).toBe("Showing only Ada Lovelace's account. Show everything");
  });

  it('one kind, the first read failed: the line shows (L-4)', () => {
    renderWired(<AuditLogList initial={{ kind: 'server-error' }} openable={ALL} filter={DELETED_ROLE} />);
    expect(screen.getByRole('link', { name: 'Show everything' }).closest('p')!.textContent).toBe('Showing only: Deleted a role. Show everything');
  });

  it('an empty later page keeps the person’s name (L-4)', async () => {
    stubFetch([json(200, page([], { tenant_has_rows: true }))]);
    const u = userEvent.setup();
    await show([entry(1)], { filter: BY_ADA, next_cursor: 'n1' });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await screen.findByText('There are no more events here.', { selector: 'p' });
    expect(screen.getByRole('link', { name: 'Show everything' }).closest('p')!.textContent).toBe("Showing only Ada Lovelace's account. Show everything");
  });

  it('Show never submits the form natively (T-15)', async () => {
    await show([entry(1)]);
    // `false`: the event was cancelled.
    expect(fireEvent.submit(select().closest('form')!)).toBe(false);
  });

  it('a filtered list in a workspace with no events says nothing has been recorded (T-17)', async () => {
    await show([], { filter: DELETED_ROLE, tenant_has_rows: false });
    expect(screen.getByText('Nothing has been recorded yet.')).toBeInTheDocument();
    expect(screen.queryByText('No events of this kind.')).toBeNull();
  });

  it('one kind: the select holds it, and the line names it with the way back (T-17)', async () => {
    await show([entry(1, { event_type: 'role.deleted' })], { filter: DELETED_ROLE });
    expect(select()).toHaveValue('role.deleted');
    const back = screen.getByRole('link', { name: 'Show everything' });
    expect(back).toHaveAttribute('href', '/admin/audit-log');
    expect(back.closest('p')!.textContent).toBe('Showing only: Deleted a role. Show everything');
  });

  it('one person: named from the first row, today’s name (T-17)', async () => {
    await show([entry(1, { actor_label: 'Ada Byron' })], { filter: BY_ADA });
    expect(select()).toHaveValue('');
    expect(screen.getByRole('link', { name: 'Show everything' }).closest('p')!.textContent).toBe("Showing only Ada Lovelace's account. Show everything");
  });

  it.each<[string, ListFilter, string, string]>([
    ['a kind', DELETED_ROLE, 'No events of this kind.', 'Showing only: Deleted a role. Show everything'],
    ['a person', BY_ADA, 'No events for this account.', "Showing only one person's account. Show everything"],
  ])('%s with no events says so, and still offers the way back (T-17)', async (_, filter, sentence, line) => {
    await show([], { filter, tenant_has_rows: true });
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.queryByText('Nothing has been recorded yet.')).toBeNull();
    expect(screen.getByRole('link', { name: 'Show everything' }).closest('p')!.textContent).toBe(line);
  });

  it('with no filter there is no line and no way back', async () => {
    await show([entry(1)]);
    expect(screen.queryByText(/^Showing only/)).toBeNull();
    expect(screen.queryByRole('link', { name: 'Show everything' })).toBeNull();
  });

  describe('focus (T-16)', () => {
    const heading = () => screen.getByRole('heading', { level: 1 });
    const view = async (key: string, filter: ListFilter, items: AuditLogEntry[] = [entry(1)]) => (
      <AuditLogView filterKey={key}>
        <AuditLogList initial={await loaded(items)} openable={ALL} filter={filter} />
      </AuditLogView>
    );
    const wrap = (el: React.ReactNode) => (
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          {el}
        </BffProvider>
      </TooltipProvider>
    );

    it('not on first render; on a new filter, the heading, with the new rows and the select on the new kind', async () => {
      const { rerender } = render(wrap(await view('all', EVERY)));
      expect(document.body).toHaveFocus();
      const button = screen.getByRole('button', { name: 'Show' });
      act(() => button.focus());
      // The same filter again (a refresh) keeps focus and the list.
      rerender(wrap(await view('all', EVERY)));
      expect(button).toHaveFocus();
      rerender(wrap(await view('event_type=role.deleted', DELETED_ROLE, [entry(2, { event_type: 'role.deleted' })])));
      expect(heading()).toHaveFocus();
      expect(cells(0)[1]!.textContent).toBe('Deleted a roleSupplier');
      expect(select()).toHaveValue('role.deleted');
    });

    it('from an address it can’t use back to everything, too', async () => {
      const { rerender } = render(
        wrap(
          <AuditLogView filterKey="invalid">
            <AuditLogUnknownFilter />
          </AuditLogView>,
        ),
      );
      expect(document.body).toHaveFocus();
      rerender(wrap(await view('all', EVERY)));
      expect(heading()).toHaveFocus();
    });
  });

  // vitest runs with `css: false`, so a class proves nothing about the rule: read the stylesheet.
  it('the select may be narrower than its longest option', () => {
    const css = readFileSync(path.resolve(__dirname, '../../src/app/(app)/admin/audit-log/AuditLog.module.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const name of ['filter', 'kind']) {
      expect(styles[name]).toBeTruthy();
      const body = css.match(new RegExp(`\\.${name} \\{([^}]*)\\}`))![1]!;
      expect(body, name).toMatch(/min-inline-size: 0;/);
      expect(body, name).toMatch(/max-inline-size: 100%;/);
    }
  });
});

describe('/admin/audit-log — accessibility (T-12; the denied state is in test/audit/audit-log-page.test.tsx)', () => {
  it.each<[string, () => Promise<AuditLogLoad>, ListFilter?]>([
    ['loaded', () => loaded([entry(1), entry(2, { actor_label: 'Ada Byron', event_type: 'something.new' }), entry(3, { event_type: 'auth.login.failure', actor_label: 'ada@example.test', subject_type: null, subject_id: null })], { next_cursor: 'n1' })],
    ['empty', () => loaded([])],
    ['failed', async () => ({ kind: 'unreachable' })],
    ['one kind', () => loaded([entry(1, { event_type: 'role.deleted' })]), DELETED_ROLE],
    ['one person, empty', () => loaded([], { tenant_has_rows: true }), BY_ADA],
  ])('%s: no violation', async (_, first, filter = EVERY) => {
    const { container } = renderWired(<AuditLogList initial={await first()} openable={ALL} filter={filter} />);
    const results = await axe.run(container, { rules: { region: { enabled: false } } });
    expect(results.violations).toEqual([]);
  });
});
