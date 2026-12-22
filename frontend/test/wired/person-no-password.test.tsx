import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
import { PersonPage } from '@/app/(app)/admin/users/[id]/PersonPage';
import type { User } from '@/lib/api/users';
import { ID, VIEWER_ID, empty, json, renderWired, stubFetch, user } from './harness';

// T-B1 (add-person-design.md D-8, §9; Revision 1 R1-B3 as amended by add-person-final-red.md M-2): the person page's
// "hasn't got a password yet" notice. Every case sets `has_password` explicitly (add-person-a-commit-red.md Info-3: the
// harness default is `true`).

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockReset();
});

const ADDRESS = 'http://localhost:3000/login';
const WORKSPACE = 'Acme Trading';
const STOP = "and it stops working if they're deleted or switched off first.";
// live-check-2026-12-21-red.md M-1: what `body1Off` says in place of `body1` for a switched-off person.
const OFF = /^So they can't sign in yet\. While their account is switched off, no link to choose a password works/;
const OFF_TAIL = "Once it's switched on, tell them these three things:";
const NO_PASSWORD = user({ has_password: false });
const DELETED_NO_PASSWORD = user({ has_password: false, archived_at: '2026-10-28T10:00:00Z' });
const GATES = { delete: true, assign: false, view: false, confirm: false, edit: false };

function show({ person, viewerId = VIEWER_ID, address = ADDRESS, edit = false }: { person: User; viewerId?: string; address?: string | null; edit?: boolean }) {
  return renderWired(
    <PersonPage initial={{ person, access: null, catalogue: null }} viewerId={viewerId} gates={{ ...GATES, edit }} showAuditLog={false} workspaceSignInName={WORKSPACE} signInAddress={address} />,
  );
}

const notice = () => screen.queryByRole('note', { name: /hasn't got a password yet$/ });

/** Every paragraph that states the 72 hours also says when the link stops working (final RED M-2's literal check). */
function lifetimeWithoutStop(): string[] {
  return [...document.querySelectorAll('p')].map((p) => p.textContent ?? '').filter((t) => t.includes('works for 72 hours') && !t.includes(STOP));
}

describe('T-B1 — the no-password notice on the person page', () => {
  it('a live person who is not you, with has_password exactly false: the notice, with the served email, the typed workspace and the address', () => {
    show({ person: NO_PASSWORD });
    const n = notice();
    expect(n).not.toBeNull();
    const w = within(n!);
    expect(w.getByText("Ada Lovelace hasn't got a password yet")).toBeInTheDocument();
    expect(w.getByText(/^So they can't sign in yet\./)).toHaveTextContent(STOP);
    expect(w.getByText(`the sign-in address: ${ADDRESS}`)).toBeInTheDocument();
    expect(w.getByText(`the workspace sign-in name: ${WORKSPACE}`)).toBeInTheDocument();
    expect(w.getByText('their email: ada@example.test')).toBeInTheDocument();
    expect(w.getByText(/^Once their account is switched on/)).toHaveTextContent('Each link works for 30 minutes, and we send at most three links to one person in 24 hours.');
    // Plain text, never a link.
    expect(w.queryAllByRole('link')).toEqual([]);
    expect(lifetimeWithoutStop()).toEqual([]);
  });

  it('is a note, not a live region: nothing is spoken on load', () => {
    show({ person: NO_PASSWORD });
    const n = notice()!;
    expect(n.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    expect(n.querySelector('[aria-live], [role="status"], [role="alert"]')).toBeNull();
    // The page's own status region exists and holds nothing about the password.
    for (const s of screen.queryAllByRole('status')) expect(s.textContent ?? '').not.toMatch(/password/);
  });

  it('sits under the email line, above the name form', () => {
    show({ person: NO_PASSWORD, edit: true });
    const email = screen.getByText('ada@example.test', { selector: 'header p' });
    const field = screen.getByRole('textbox', { name: 'Name' });
    const n = notice()!;
    expect(email.compareDocumentPosition(n) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(n.compareDocumentPosition(field) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it.each([
    ['has_password true', () => user({ has_password: true }), VIEWER_ID],
    ['has_password absent (claims nothing)', () => {
      const u: Partial<User> = user({ has_password: false });
      delete u.has_password;
      return u as User;
    }, VIEWER_ID],
    ['a deleted person (the Restore dialog says it)', () => DELETED_NO_PASSWORD, VIEWER_ID],
    ['your own page', () => NO_PASSWORD, ID],
  ] as const)('absent: %s', (_case, person, viewerId) => {
    show({ person: person(), viewerId });
    expect(notice()).toBeNull();
    expect(screen.queryByText(/hasn't got a password yet/)).toBeNull();
  });

  it('no configured address: the first item says "the web address you use to sign in", never "null" or "undefined"', () => {
    show({ person: NO_PASSWORD, address: null });
    const n = notice()!;
    expect(within(n).getByText('the web address you use to sign in')).toBeInTheDocument();
    expect(within(n).queryByText(/the sign-in address:/)).toBeNull();
    expect(n.textContent).not.toMatch(/null|undefined/);
  });

  it('a restored person (deleted → live, still no password): the notice comes back with its stop clause (final RED M-2)', async () => {
    stubFetch([json(200, NO_PASSWORD)]);
    const u = userEvent.setup();
    show({ person: DELETED_NO_PASSWORD });
    expect(notice()).toBeNull();
    await u.click(screen.getByRole('button', { name: 'Restore person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    expect(await screen.findByText('Ada Lovelace was restored. Give them a role so they can work.')).toBeInTheDocument();
    const n = notice();
    expect(n).not.toBeNull();
    expect(within(n!).getByText(/^So they can't sign in yet\./)).toHaveTextContent(STOP);
    expect(lifetimeWithoutStop()).toEqual([]);
  });

  it('a delete whose re-read reads the person deleted: the notice goes', async () => {
    stubFetch([empty(204), json(200, DELETED_NO_PASSWORD)]);
    const u = userEvent.setup();
    show({ person: NO_PASSWORD });
    expect(notice()).not.toBeNull();
    await u.click(screen.getByRole('button', { name: 'Delete person' }));
    await u.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete person' }));
    expect(await screen.findByText("Ada Lovelace was deleted. They're now in the archived people.")).toBeInTheDocument();
    expect(notice()).toBeNull();
  });

  it('a rename: the notice follows the served person (new name in its heading)', async () => {
    stubFetch([json(200, user({ has_password: false, display_name: 'Ada King' }))]);
    const u = userEvent.setup();
    show({ person: NO_PASSWORD, edit: true });
    const field = screen.getByRole('textbox', { name: 'Name' });
    await u.clear(field);
    await u.type(field, 'Ada King');
    await u.click(screen.getByRole('button', { name: 'Save name' }));
    expect(await screen.findByRole('note', { name: "Ada King hasn't got a password yet" })).toBeInTheDocument();
    expect(screen.queryByRole('note', { name: "Ada Lovelace hasn't got a password yet" })).toBeNull();
  });

  it('a switched-off person: the note says no link works while off and tells them the three things for after the switch-on (live-check-2026-12-21 F-8, red M-1)', () => {
    show({ person: user({ has_password: false, is_active: false }) });
    const n = notice();
    expect(n).not.toBeNull();
    const w = within(n!);
    expect(w.getByText(OFF)).toHaveTextContent(OFF_TAIL);
    // Never the sentence that reads as if the link sent when they were added might still work.
    expect(n!.textContent).not.toMatch(/If they haven't used it/);
    expect(n!.textContent).not.toContain(STOP);
    expect(w.getByText(`the sign-in address: ${ADDRESS}`)).toBeInTheDocument();
    expect(w.getByText(`the workspace sign-in name: ${WORKSPACE}`)).toBeInTheDocument();
    expect(w.getByText('their email: ada@example.test')).toBeInTheDocument();
    expect(w.getByText(/^Once their account is switched on/)).toHaveTextContent('Each link works for 30 minutes, and we send at most three links to one person in 24 hours.');
    expect(lifetimeWithoutStop()).toEqual([]);
  });

  it('the note follows a switch on the page: off → the switched-off sentence, on again → body1 (live-check-2026-12-21-red.md L-1)', async () => {
    const calls = stubFetch([json(200, user({ has_password: false, is_active: false })), json(200, user({ has_password: false, is_active: true }))]);
    const u = userEvent.setup();
    show({ person: NO_PASSWORD, edit: true });
    expect(within(notice()!).getByText(/^So they can't sign in yet\./)).toHaveTextContent(STOP);

    await u.click(screen.getByRole('button', { name: 'Switch off account' }));
    await u.click(within(screen.getByRole('dialog', { name: "Switch off Ada Lovelace's account?" })).getByRole('button', { name: 'Switch off account' }));
    await waitFor(() => expect(within(notice()!).getByText(OFF)).toHaveTextContent(OFF_TAIL));
    expect(notice()!.textContent).not.toMatch(/If they haven't used it/);

    await u.click(screen.getByRole('button', { name: 'Switch on account' }));
    await u.click(within(screen.getByRole('dialog', { name: "Switch on Ada Lovelace's account?" })).getByRole('button', { name: 'Switch on account' }));
    await waitFor(() => expect(within(notice()!).getByText(/^So they can't sign in yet\./)).toHaveTextContent(STOP));
    expect(within(notice()!).queryByText(OFF)).toBeNull();
    expect(calls.map((c) => `${c.method} ${c.url}`)).toEqual([`PATCH /bff/api/users/${ID}`, `PATCH /bff/api/users/${ID}`]);
  });
});
