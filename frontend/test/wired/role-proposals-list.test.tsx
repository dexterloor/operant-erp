import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { StrictMode, useEffect } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BffProvider } from '@/app/(app)/BffProvider';
import { RoleProposalsList } from '@/app/(app)/admin/users/role-proposals/RoleProposalsList';
import { DocumentArrival, resetDocumentArrivalForTest } from '@/components/shell/DocumentArrival';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { formatDate, formatDateTime } from '@/lib/format/dates';
import { loadOpenProposals } from '@/lib/roles/load';
import { ID, ROLE_A, ROLE_B, SID, TZ, VIEWER_ID, json, page, problem, proposal, renderWired, stubFetch } from './harness';

// The workspace's open role proposals (role-requests-design.md Revision 1 as fixed by role-requests-final-red.md). The first page
// goes through the real loader, so a row here is what the server's answer becomes. Sentences are typed here, not imported.

afterEach(() => {
  vi.unstubAllGlobals();
  resetDocumentArrivalForTest();
});

const LIST_URL = '/bff/api/role-grant-proposals?status=pending';
const OTHER_ID = '9c1d2e3f-4a5b-4c6d-8e7f-8091a2b3c4d5';
const NOTE = "You can't confirm a role for yourself.";
const OWNER = "To confirm or reject a proposal, open the person's page and look under Waiting for an owner. If you proposed it, you can only withdraw it.";
const OTHER = "Only an owner can confirm or reject a proposal. To withdraw one you proposed, open the person's page.";
const CHIP = "Expired — can't be confirmed";
const rowId = (n: number) => `5a216e4d-8f9e-4b3d-8c7a-0fb3c4d56e0${n}`;

// Each person also carries an email the contract doesn't serve today: it must never get through.
const ADA = { id: ID, display_name: 'Ada Lovelace', email: 'ada@example.test' };
const GRACE = { id: OTHER_ID, display_name: 'Grace Hopper', email: 'grace@example.test' };
const ME = { id: VIEWER_ID, display_name: 'Me Myself', email: 'me@example.test' };

/** Ada's, proposed by Grace, still open, unless told otherwise. */
const row = (n: number, over: Record<string, unknown> = {}) => proposal(rowId(n), ROLE_A, 'Finance', { user: ADA, proposed_by: GRACE, permission_codes: ['invoice.pay'], ...over });
const answer = (body: unknown) => loadOpenProposals(async () => ({ kind: 'ok', body }), { q: '', cursor: null });

interface Shown {
  readonly isOwner?: boolean;
  readonly canOpenPerson?: boolean;
  readonly cursors?: Record<string, unknown>;
}
const show = async (rows: ReturnType<typeof row>[], { isOwner = true, canOpenPerson = true, cursors = {} }: Shown = {}) =>
  renderWired(<RoleProposalsList initial={await answer(page(rows, cursors))} viewerId={VIEWER_ID} isOwner={isOwner} canOpenPerson={canOpenPerson} />);

const h1 = () => screen.getByRole('heading', { level: 1 });
const bodyRows = () => screen.getAllByRole('row').slice(1);
const cells = (n: number) => within(bodyRows()[n]!).getAllByRole('cell');
const region = () => h1().closest('section')!.querySelector<HTMLElement>(':scope > [role="status"]')!;
const pause = (ms = 40) => act(async () => void (await new Promise((r) => setTimeout(r, ms))));

describe('role proposals: the read', () => {
  it('keeps only what the page shows, rebuilt field by field', async () => {
    const r = await answer(page([row(1)], { next_cursor: 'n1' }));
    expect(r).toEqual({
      kind: 'ok',
      items: [
        {
          id: rowId(1),
          user: { id: ID, display_name: 'Ada Lovelace' },
          role: { id: ROLE_A, name: 'Finance' },
          proposed_by: { id: OTHER_ID, display_name: 'Grace Hopper' },
          proposed_at: '2026-10-27T10:00:00Z',
          expires_at: '2026-11-10T10:00:00Z',
          is_expired: false,
        },
      ],
      nextCursor: 'n1',
      previousCursor: null,
      tenantHasRows: true,
    });
  });

  it.each([
    ['no id', { id: undefined }],
    ['no proposed date', { proposed_at: null }],
    ['no expiry', { expires_at: undefined }],
    ['is_expired not a boolean', { is_expired: 'false' }],
    ['no person', { user: null }],
    ['a person with no name', { user: { id: ID } }],
    ['no proposer', { proposed_by: null }],
    ['a role with no name', { role: { id: ROLE_A } }],
  ])('one malformed row fails the page: %s', async (_what, over) => {
    expect(await answer(page([row(1), row(2, over)]))).toEqual({ kind: 'server-error' });
  });

  it.each([
    ['no items', { next_cursor: null, previous_cursor: null, tenant_has_rows: false }],
    ['a cursor that is not text', page([row(1)], { next_cursor: 4 })],
    ['tenant_has_rows missing', page([row(1)], { tenant_has_rows: undefined })],
  ])('a malformed answer fails: %s', async (_what, body) => {
    expect(await answer(body)).toEqual({ kind: 'server-error' });
  });
});

describe('role proposals: the rows', () => {
  it('names the person, the role, the proposer and both dates; the link goes to the person the role is for', async () => {
    await show([row(1), row(2, { user: GRACE, proposed_by: ADA, role: { id: ROLE_B, name: 'Buyer' } })]);
    expect(h1()).toHaveTextContent(/^Role proposals$/);
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual(['Person', 'Role', 'Proposed by', 'Proposed on', 'Expires']);
    expect(cells(0).map((c) => c.textContent)).toEqual(['Ada Lovelace', 'Finance', 'Grace Hopper', formatDate('2026-10-27T10:00:00Z', TZ), formatDateTime('2026-11-10T10:00:00Z', TZ)]);
    expect(screen.getAllByRole('link').map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Ada Lovelace', `/admin/users/${ID}`],
      ['Grace Hopper', `/admin/users/${OTHER_ID}`],
    ]);
  });

  it('names are plain text for a viewer who may not open a person', async () => {
    await show([row(1)], { canOpenPerson: false });
    expect(cells(0)[0]).toHaveTextContent(/^Ada Lovelace$/);
    expect(screen.queryAllByRole('link')).toEqual([]);
  });

  it('expired follows the served is_expired, whatever the date says', async () => {
    const past = '2001-01-01T10:00:00Z';
    const future = '2099-01-01T10:00:00Z';
    await show([row(1, { is_expired: true, expires_at: future }), row(2, { is_expired: false, expires_at: past })]);
    expect(cells(0)[4]).toHaveTextContent(`${CHIP}Expired ${formatDateTime(future, TZ)}`);
    expect(cells(1)[4]!.textContent).toBe(formatDateTime(past, TZ));
  });

  it.each([
    ['an owner', true, false],
    ['an owner', true, true],
    ['someone who manages roles', false, false],
    ['someone who manages roles', false, true],
  ])('about the viewer, %s (owner %s, expired %s): the note only while it can be confirmed, the link only for an owner', async (_who, isOwner, expired) => {
    await show([row(1, { user: ME, is_expired: expired })], { isOwner });
    const person = cells(0)[0]!;
    expect(person.textContent).toBe(expired ? 'Me Myself (you)' : `Me Myself (you)${NOTE}`);
    const link = within(person).queryByRole('link');
    if (isOwner) expect(link).toHaveAttribute('href', `/admin/users/${VIEWER_ID}`);
    else expect(link).toBeNull();
  });

  it.each([true, false])('proposed by the viewer (owner %s): "(you)" after the proposer, no note, and the person stays a link', async (isOwner) => {
    await show([row(1, { proposed_by: ME })], { isOwner });
    expect(cells(0)[0]!.textContent).toBe('Ada Lovelace');
    expect(cells(0)[2]!.textContent).toBe('Me Myself (you)');
    expect(screen.queryByText(NOTE)).toBeNull();
    expect(within(cells(0)[0]!).getByRole('link')).toHaveAttribute('href', `/admin/users/${ID}`);
  });

  it('nothing here decides a proposal, and no email, code or id is in the text', async () => {
    await show([row(1), row(2, { user: ME }), row(3, { is_expired: true }), row(4, { proposed_by: ME })]);
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(document.querySelector('[aria-disabled]')).toBeNull();
    const text = document.body.textContent!;
    for (const hidden of ['@example.test', 'invoice.pay', ID, OTHER_ID, VIEWER_ID, ROLE_A, rowId(1)]) expect(text).not.toContain(hidden);
  });

  it('says what each viewer can do', async () => {
    const first = await show([row(1)], { isOwner: true });
    expect(screen.getByText('A proposed role gives no access unless an owner confirms it.')).toBeInTheDocument();
    expect(screen.getByText(OWNER)).toBeInTheDocument();
    expect(screen.queryByText(OTHER)).toBeNull();
    first.unmount();
    await show([row(1)], { isOwner: false });
    expect(screen.getByText('A proposed role gives no access unless an owner confirms it.')).toBeInTheDocument();
    expect(screen.getByText(OTHER)).toBeInTheDocument();
    expect(screen.queryByText(OWNER)).toBeNull();
  });
});

describe('role proposals: the pages', () => {
  it('status=pending on every page; the sentence after Older or Newer says which rows these are; no total anywhere', async () => {
    const older = [row(3, { proposed_at: '2026-10-20T08:00:00Z' }), row(4, { proposed_at: '2026-10-18T09:30:00Z' })];
    const calls = stubFetch([json(200, page(older, { previous_cursor: 'p1' })), json(200, page([row(1)], { next_cursor: 'n1' }))]);
    const u = userEvent.setup();
    await show([row(1), row(2)], { cursors: { next_cursor: 'n1' } });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(region()).toHaveTextContent(`2 role proposals shown, proposed from ${formatDateTime('2026-10-20T08:00:00Z', TZ)} back to ${formatDateTime('2026-10-18T09:30:00Z', TZ)}.`));
    expect(document.body.textContent).not.toMatch(/\(\d+\)|\bof \d+|\btotal\b/i);
    await u.click(screen.getByRole('button', { name: 'Newer' }));
    await waitFor(() => expect(region()).toHaveTextContent(`1 role proposal shown, proposed ${formatDateTime('2026-10-27T10:00:00Z', TZ)}.`));
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`GET ${LIST_URL}&after=n1`, `GET ${LIST_URL}&before=p1`]);
  });

  it('an empty page reached by Older says so and leads back to the first page', async () => {
    const calls = stubFetch([json(200, page([], { tenant_has_rows: true })), json(200, page([row(1)]))]);
    const u = userEvent.setup();
    await show([row(1)], { cursors: { next_cursor: 'n1' } });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    expect(await screen.findByText('The page you asked for came back empty.')).toBeInTheDocument();
    expect(screen.getByText('There are no more proposals here.', { selector: 'p[tabindex="-1"]' })).toHaveFocus();
    expect(screen.queryByText('No open role proposals')).toBeNull();
    expect(screen.queryByText(OWNER)).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Back to the first page' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(1));
    expect(screen.getByText(OWNER)).toBeInTheDocument();
    expect(calls[1]!.url).toBe(LIST_URL);
  });

  it.each([true, false])('with none open (owner %s): the heading and what would be listed here, and nothing about opening a person', async (isOwner) => {
    await show([], { isOwner });
    expect(screen.getByText('A proposed role gives no access unless an owner confirms it.')).toBeInTheDocument();
    expect(screen.queryByText(OWNER)).toBeNull();
    expect(screen.queryByText(OTHER)).toBeNull();
    expect(screen.getByText('No open role proposals')).toBeInTheDocument();
    expect(screen.getByText("When someone proposes a role for a person, the proposal is listed here while it's open.")).toBeInTheDocument();
    expect(screen.queryByRole('table')).toBeNull();
  });

  it('a first read that failed shows its own error; Retry reads the first page', async () => {
    const calls = stubFetch([json(200, page([row(1)]))]);
    const u = userEvent.setup();
    renderWired(<RoleProposalsList initial={{ kind: 'server-error' }} viewerId={VIEWER_ID} isOwner canOpenPerson />);
    expect(screen.getByText("The role proposals couldn't be loaded.")).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Retry' }));
    await waitFor(() => expect(bodyRows()).toHaveLength(1));
    expect(region()).toHaveTextContent(/^1 role proposal shown\.$/);
    expect(calls.map((c) => c.url)).toEqual([LIST_URL]);
  });

  it('a 403 on a later page replaces the list with the no-access page', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    await show([row(1)], { cursors: { next_cursor: 'n1' } });
    await u.click(screen.getByRole('button', { name: 'Older' }));
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to role proposals." })).toBeInTheDocument();
    expect(screen.getByText('Give and take away roles')).toBeInTheDocument();
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
  });
});

describe('role proposals: coming back to the page', () => {
  /** What the root layout does on the first document load. */
  const arrive = async () => {
    const first = render(<DocumentArrival />);
    await act(async () => {
      await Promise.resolve();
    });
    first.unmount();
  };

  it('a visit from another page reads the rows once more: a decided one goes, and focus stays on the heading', async () => {
    await arrive();
    const calls = stubFetch([json(200, page([row(2, { role: { id: ROLE_B, name: 'Buyer' } })]))]);
    await show([row(1), row(2, { role: { id: ROLE_B, name: 'Buyer' } })]);
    act(() => h1().focus());
    await waitFor(() => expect(bodyRows()).toHaveLength(1));
    expect(cells(0)[1]!.textContent).toBe('Buyer');
    expect(h1()).toHaveFocus();
    await pause();
    expect(calls.map((c) => c.url)).toEqual([LIST_URL]);
  });

  it('that read failing keeps the rows, says nothing and leaves focus on the heading', async () => {
    await arrive();
    const calls = stubFetch([json(500, {})]);
    await show([row(1)]);
    act(() => h1().focus());
    await waitFor(() => expect(calls).toHaveLength(1));
    await pause();
    expect(cells(0)[0]!.textContent).toBe('Ada Lovelace');
    expect(region().textContent).toBe('');
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(h1()).toHaveFocus();
  });

  it('that read refused shows the no-access page, with focus on its heading', async () => {
    await arrive();
    stubFetch([problem(403, 'permission-denied')]);
    await show([row(1)]);
    act(() => h1().focus());
    expect(await screen.findByRole('heading', { level: 1, name: "You don't have access to role proposals." })).toHaveFocus();
    expect(screen.queryByText('Ada Lovelace')).toBeNull();
  });

  it('effects running twice still send one read', async () => {
    await arrive();
    const calls = stubFetch([json(200, page([row(1)])), json(200, page([row(1)]))]);
    const initial = await answer(page([row(1)]));
    // React runs a first mount's effects twice only when StrictMode is outermost, so `renderWired` can't be used. The probe
    // proves that it did.
    const ran = vi.fn();
    function Probe() {
      useEffect(() => ran(), []);
      return null;
    }
    render(
      <StrictMode>
        <TooltipProvider>
          <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
            <RoleProposalsList initial={initial} viewerId={VIEWER_ID} isOwner canOpenPerson />
            <Probe />
          </BffProvider>
        </TooltipProvider>
      </StrictMode>,
    );
    expect(ran).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(calls).toHaveLength(1));
    await pause();
    expect(calls).toHaveLength(1);
  });

  it('on the document load nothing is read again and focus is not moved', async () => {
    const calls = stubFetch([]);
    const initial = await answer(page([row(1)]));
    renderWired(
      <>
        <RoleProposalsList initial={initial} viewerId={VIEWER_ID} isOwner canOpenPerson />
        <DocumentArrival />
      </>,
    );
    await pause();
    expect(calls).toEqual([]);
    expect(document.body).toHaveFocus();
  });
});
