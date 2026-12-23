import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { StrictMode, useRef, useState } from 'react';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PersonLifecycleActions } from '@/components/people/PersonLifecycleActions';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { FORGOT_LINK } from '@/copy/password';
import { DELETE_PERSON, RESTORE_PERSON, SWITCH_PERSON } from '@/copy/people';
import type { User } from '@/lib/api/users';
import type { DeletePersonResult, RestorePersonResult, SwitchPersonResult } from '@/lib/people/results';
import {
  DELETE_REFUSALS,
  PERSON_ACTIVE,
  PERSON_DELETED_ACTIVE,
  PERSON_DELETED_SWITCHED_OFF,
  PERSON_SELF,
  PERSON_SWITCHED_OFF,
  RESTORE_REFUSALS,
  SWITCH_REFUSALS,
  VIEWER_ID,
} from '@/components/preview/fixtures/people';

// Behaviour of ux-copy-frontend.md §2.2–§2.3 (+ round-6 §2d, R4-1, R4-4 L-2/L-6, 4b-4, RED M-6/M-7) and the converged
// b4-owed-copy.md Revision 2 > 1 (R1-1, R1-3, R1-4, R1-5, R1-7). Copy is asserted as literal text, word for word.

type Answer<R> = R | (() => R | Promise<R>) | 'throw';

interface HarnessProps {
  initial: User;
  canDelete?: boolean;
  canAssign?: boolean;
  onGiveRole?: () => void;
  deleteAnswer?: Answer<DeletePersonResult>;
  restoreAnswer?: Answer<RestorePersonResult>;
  onPageTookOver?: (failure: string) => void;
  /** Passes `switchAccount` (person-switch-design.md C2-4); without it the surface has no switch control at all. */
  canSwitch?: boolean;
  switchAnswer?: Answer<SwitchPersonResult>;
  onSend?: (isActive: boolean) => void;
  onSwitched?: () => void;
}

/** A route-shaped wrapper: owns the <h1> and the person prop, and re-reads (replaces the prop) on success. */
function Harness({ initial, canDelete = true, canAssign = true, onGiveRole = () => undefined, deleteAnswer = { kind: 'deleted' }, restoreAnswer, onPageTookOver = () => undefined, canSwitch = false, switchAnswer, onSend, onSwitched }: HarnessProps) {
  const h1 = useRef<HTMLHeadingElement>(null);
  const [person, setPerson] = useState(initial);
  const resolve = async <R,>(a: Answer<R>): Promise<R> => {
    if (a === 'throw') throw new Error('network');
    return typeof a === 'function' ? await (a as () => R | Promise<R>)() : a;
  };
  return (
    <TooltipProvider delayDuration={0}>
      <main>
        <h1 ref={h1} tabIndex={-1}>
          {person.id === VIEWER_ID ? `${person.display_name} (you)` : person.display_name}
        </h1>
        <PersonLifecycleActions
          person={person}
          viewerId={VIEWER_ID}
          canDelete={canDelete}
          canAssign={canAssign}
          onGiveRole={onGiveRole}
          onPageTookOver={onPageTookOver}
          fallbackFocusRef={h1}
          timeZone="UTC"
          deletePerson={async () => {
            const r = await resolve(deleteAnswer);
            // FE-R8 (s3-fer8-red.md M-3): the re-read person when the result carries one, as the page does. With none,
            // the harness still archives the prop, which the page does not do (it keeps the old props and shows its
            // region error). Those cases assert only the after-message and focus.
            if (r.kind === 'deleted') setPerson((p) => r.person ?? { ...p, archived_at: '2026-10-27T03:00:00Z', roles: [] });
            return r;
          }}
          restorePerson={async () => {
            const fallback: RestorePersonResult = { kind: 'restored', person: { ...person, archived_at: null } };
            const r = await resolve(restoreAnswer ?? fallback);
            if (r.kind === 'restored') setPerson(r.person);
            return r;
          }}
          switchAccount={
            canSwitch
              ? {
                  editCode: 'app_user.edit',
                  onSwitched,
                  run: async (isActive) => {
                    onSend?.(isActive);
                    const fallback: SwitchPersonResult = { kind: 'switched', person: { ...person, is_active: isActive, roles: isActive ? person.roles : [] }, sentAsOf: 0 };
                    const r = await resolve(switchAnswer ?? fallback);
                    if (r.kind === 'switched' && r.deletedSince !== true) setPerson(r.person);
                    return r;
                  },
                }
              : undefined
          }
        />
      </main>
    </TooltipProvider>
  );
}

const DELETE_BODY_1 =
  'Sample Person will be signed out everywhere and won\'t be able to sign in. Every role they have will be taken away, and any role proposals for them or made by them will end.';
const DELETE_BODY_2 =
  "They'll move to the archived people. If you restore them later, no roles come back: someone will have to give them their roles again.";
const DELETE_BODY_3 =
  `Once they're restored and switched on, they can sign in with their password, if they have one. If they haven't got one yet, deleting them ends their invitation, and restoring them won't bring it back. They can use "Forgot your password?" on the sign-in page instead, once restored and switched on: tell them the workspace sign-in name and their email.`;
const RESTORE_ACTIVE = (n: string) =>
  `${n} will be able to sign in with their password, if they have one. No roles come back, so they won't be able to do anything until someone gives them a role.`;
const RESTORE_NO_PASSWORD =
  `If they haven't got a password yet, their invitation no longer works. Tell them the workspace sign-in name and their email, and that they can use "Forgot your password?" on the sign-in page.`;
const RESTORE_OFF = (n: string) => `${n}'s account will come back switched off, so they still won't be able to sign in. No roles come back.`;

const status = () => screen.getByRole('status');

/**
 * The injected action has answered and its result is rendered: the sending button's `aria-busy` (set synchronously by
 * the click) is gone. Await this after every click that sends, before asserting on the result — the answer may land
 * in a later task than the click (b4-step3-progress.md "Flake").
 */
const settled = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());


async function openDelete() {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Delete person' }));
  return { user, dialog: await screen.findByRole('dialog', { name: 'Delete Sample Person?' }) };
}
async function openRestore(name: string) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: 'Restore person' }));
  return { user, dialog: await screen.findByRole('dialog', { name: `Restore ${name}?` }) };
}

describe('§2.2 Delete — rendering', () => {
  it('is not rendered without app_user.delete (ST-4c); the live region still exists, empty', () => {
    render(<Harness initial={PERSON_ACTIVE} canDelete={false} />);
    expect(screen.queryByRole('button', { name: 'Delete person' })).toBeNull();
    expect(status()).toHaveTextContent('');
  });

  it('on your own page: aria-disabled with the visible reason, tied by aria-describedby, and no dialog opens', async () => {
    render(<Harness initial={PERSON_SELF} />);
    const button = screen.getByRole('button', { name: 'Delete person' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription("You can't delete your own account. Ask someone else who manages people.");
    expect(screen.getByText("You can't delete your own account. Ask someone else who manages people.")).toBeVisible();
    await userEvent.setup().click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('the dialog: title, all three body paragraphs as its description, Delete person (danger) · Cancel; initial focus Cancel', async () => {
    render(<Harness initial={PERSON_ACTIVE} />);
    const { dialog } = await openDelete();
    expect(dialog).toHaveAccessibleDescription(`${DELETE_BODY_1} ${DELETE_BODY_2} ${DELETE_BODY_3}`);
    const buttons = within(dialog).getAllByRole('button').map((b) => b.textContent);
    expect(buttons).toEqual(['Cancel', 'Delete person']);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });
});

describe('§2.2 Delete — outcomes', () => {
  it('success: the after-message speaks, the page swaps to the archived banner, focus goes to the <h1> (opener gone)', async () => {
    render(<Harness initial={PERSON_ACTIVE} />);
    const regionBefore = status();
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(status()).toBe(regionBefore);
    expect(status()).toHaveTextContent("Sample Person was deleted. They're now in the archived people.");
    expect(screen.getByText(/This person was deleted on/)).toHaveTextContent('This person was deleted on 27 Oct 2026.');
    expect(screen.queryByRole('button', { name: 'Delete person' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  for (const refusal of DELETE_REFUSALS) {
    it(`refusal ${refusal.rule}: "Not deleted" inside the open dialog, body = the server's sentence, focus on its heading`, async () => {
      render(<Harness initial={PERSON_ACTIVE} deleteAnswer={refusal} />);
      const { user, dialog } = await openDelete();
      await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
      await settled();
      expect(screen.getByRole('dialog')).toBe(dialog);
      await waitFor(() => expect(within(dialog).getByText('Not deleted')).toHaveFocus());
      expect(within(dialog).getByText(refusal.message)).toBeInTheDocument();
      expect(status()).toHaveTextContent('');
      // Focus stays trapped in the dialog.
      await user.tab();
      expect(dialog.contains(document.activeElement)).toBe(true);
    });
  }

  it('renders whatever sentence the server sends (never a stored copy)', async () => {
    const message = 'A sentence the client has never seen, 7f3a.';
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={{ kind: 'refused', rule: 'app_user.new_rule', message }} />);
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    expect(within(dialog).getByText(message)).toBeInTheDocument();
  });

  it('404: ST-5 RULED sentences under "Not deleted"', async () => {
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={{ kind: 'not-found' }} />);
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    await waitFor(() => expect(within(dialog).getByText('Not deleted')).toHaveFocus());
    expect(within(dialog).getByText("We couldn't find that. It may have been deleted, or you may not have access.")).toBeInTheDocument();
  });

  it('a repeated refusal moves focus to its heading again', async () => {
    const refusal = DELETE_REFUSALS[0]!;
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={refusal} />);
    const { user, dialog } = await openDelete();
    const confirm = within(dialog).getByRole('button', { name: 'Delete person' });
    await user.click(confirm);
    await settled();
    await user.click(confirm);
    await settled();
    await waitFor(() => expect(within(dialog).getByText('Not deleted')).toHaveFocus());
  });
});

describe('§2.3 Restore — rendering', () => {
  it('archived page: the banner with the DT-1 date, Restore person; no Delete person', () => {
    render(<Harness initial={PERSON_DELETED_ACTIVE} />);
    expect(screen.getByText(/This person was deleted on/)).toHaveTextContent('This person was deleted on 22 Oct 2026.');
    expect(screen.getByRole('button', { name: 'Restore person' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Delete person' })).toBeNull();
  });

  it('without app_user.delete: the banner stays (the page\'s explanation), Restore person is not rendered', () => {
    render(<Harness initial={PERSON_DELETED_ACTIVE} canDelete={false} />);
    expect(screen.getByText(/This person was deleted on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restore person' })).toBeNull();
  });

  it('served is_active true: the "sign in" body and the no-password paragraph, never the switched-off body', async () => {
    render(<Harness initial={PERSON_DELETED_ACTIVE} />);
    const { dialog } = await openRestore('Sample Deleted');
    expect(dialog).toHaveAccessibleDescription(`${RESTORE_ACTIVE('Sample Deleted')} ${RESTORE_NO_PASSWORD}`);
    expect(within(dialog).queryByText(RESTORE_OFF('Sample Deleted'))).toBeNull();
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Restore person']);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });

  it('served is_active false: the "switched off" body only', async () => {
    render(<Harness initial={PERSON_DELETED_SWITCHED_OFF} />);
    const { dialog } = await openRestore('Sample Switched Off');
    expect(dialog).toHaveAccessibleDescription(RESTORE_OFF('Sample Switched Off'));
    expect(within(dialog).queryByText(RESTORE_ACTIVE('Sample Switched Off'))).toBeNull();
    expect(within(dialog).queryByText(RESTORE_NO_PASSWORD)).toBeNull();
  });
});

describe('§2.2–§2.3 copy guards (person-dialog-copy-fix-red.md H-1, L-2)', () => {
  it('the typed "Forgot your password?" label matches the sign-in link\'s label', () => {
    // copy/people.ts may not import copy/password.ts (copy imports only lib/api/*), so the label is typed there; this ties the copies.
    expect(DELETE_PERSON.body3).toContain(`"${FORGOT_LINK.label}"`);
    expect(RESTORE_PERSON.bodyNoPassword).toContain(`"${FORGOT_LINK.label}"`);
    expect(SWITCH_PERSON.off.body3).toContain(`"${FORGOT_LINK.label}"`); // T2-16
  });

  it('T2-16: the switch-on dialog says what Restore says, word for word (C-7, C-8)', () => {
    expect(SWITCH_PERSON.on.body1('Ann Lee')).toBe(RESTORE_PERSON.bodyActive('Ann Lee'));
    expect(SWITCH_PERSON.on.body2).toBe(RESTORE_PERSON.bodyNoPassword);
  });

  it('no person copy says "old password"', () => {
    // Read as source text, so template functions are covered too. Limit: it guards src/copy/people.ts only.
    const source = readFileSync(path.resolve(__dirname, '../../src/copy/people.ts'), 'utf8');
    expect(source).not.toMatch(/old password/i);
  });
});

describe('§2.3 Restore — outcomes', () => {
  it('active: "{name} was restored. Give them a role so they can work." + Give a role (with role.assign); focus to <h1>', async () => {
    const onGiveRole = vi.fn();
    render(<Harness initial={PERSON_DELETED_ACTIVE} onGiveRole={onGiveRole} />);
    const regionBefore = status();
    const { user, dialog } = await openRestore('Sample Deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    await settled();
    expect(status()).toBe(regionBefore);
    expect(status()).toHaveTextContent('Sample Deleted was restored. Give them a role so they can work.');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    await user.click(screen.getByRole('button', { name: 'Give a role' }));
    expect(onGiveRole).toHaveBeenCalledOnce();
    expect(screen.getByRole('button', { name: 'Delete person' })).toBeInTheDocument();
  });

  it('active without role.assign: the sentence, but no Give a role', async () => {
    render(<Harness initial={PERSON_DELETED_ACTIVE} canAssign={false} />);
    const { user, dialog } = await openRestore('Sample Deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    await settled();
    expect(status()).toHaveTextContent('Sample Deleted was restored. Give them a role so they can work.');
    expect(screen.queryByRole('button', { name: 'Give a role' })).toBeNull();
  });

  it('switched off: only "{name} was restored." — no second sentence, no Give a role even with role.assign', async () => {
    render(<Harness initial={PERSON_DELETED_SWITCHED_OFF} />);
    const { user, dialog } = await openRestore('Sample Switched Off');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    await settled();
    expect(status().textContent).toBe('Sample Switched Off was restored.');
    expect(screen.queryByRole('button', { name: 'Give a role' })).toBeNull();
  });

  it('Dismiss message empties the region (same node) and sends focus to the <h1>', async () => {
    render(<Harness initial={PERSON_DELETED_SWITCHED_OFF} />);
    const regionBefore = status();
    const { user, dialog } = await openRestore('Sample Switched Off');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    await settled();
    await user.click(screen.getByRole('button', { name: 'Dismiss message' }));
    expect(status()).toBe(regionBefore);
    expect(status()).toHaveTextContent('');
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });

  for (const refusal of RESTORE_REFUSALS) {
    it(`refusal ${refusal.rule}: "Not restored" inside the dialog, the server's sentence, focus on its heading`, async () => {
      render(<Harness initial={PERSON_DELETED_ACTIVE} restoreAnswer={refusal} />);
      const { user, dialog } = await openRestore('Sample Deleted');
      await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
      await settled();
      await waitFor(() => expect(within(dialog).getByText('Not restored')).toHaveFocus());
      expect(within(dialog).getByText(refusal.message)).toBeInTheDocument();
    });
  }
});

describe('interrupted and fallback answers (b4-owed-copy.md Revision 2 > 1)', () => {
  const cases: { label: string; answer: Answer<DeletePersonResult>; heading: string; body: string }[] = [
    { label: 'unreachable', answer: { kind: 'unreachable' }, heading: "We couldn't reach the server.", body: "We can't tell whether Sample Person was deleted. Press Delete person to try again." },
    { label: 'a thrown action (= unreachable)', answer: 'throw', heading: "We couldn't reach the server.", body: "We can't tell whether Sample Person was deleted. Press Delete person to try again." },
    { label: '5xx', answer: { kind: 'server-error' }, heading: 'Something went wrong on our side.', body: "We can't tell whether Sample Person was deleted. Press Delete person to try again." },
    { label: '403', answer: { kind: 'forbidden' }, heading: 'Not deleted', body: 'This needs the Delete and restore people permission, which you no longer have. Your workspace administrator can grant it.' },
    { label: 'a refusal without a message', answer: { kind: 'refused', rule: 'x', message: '' }, heading: 'Not deleted', body: "This change wasn't made. Reload the page to see where things stand, then try again." },
  ];
  for (const c of cases) {
    it(`delete, ${c.label}: R1 heading + body inside the dialog, focused, no live role`, async () => {
      render(<Harness initial={PERSON_ACTIVE} deleteAnswer={c.answer} />);
      const { user, dialog } = await openDelete();
      await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
      await settled();
      const heading = within(dialog).getByText(c.heading);
      await waitFor(() => expect(heading).toHaveFocus());
      expect(heading.parentElement).toHaveTextContent(c.body);
      expect(within(dialog).queryByRole('alert')).toBeNull();
      expect(within(dialog).queryByRole('status')).toBeNull();
    });
  }

  it('403 names the permission in italics (R1-5)', async () => {
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={{ kind: 'forbidden' }} />);
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    expect(within(dialog).getByText('Delete and restore people').tagName).toBe('EM');
  });

  it('restore, unreachable and 5xx: the restore body', async () => {
    render(<Harness initial={PERSON_DELETED_ACTIVE} restoreAnswer={{ kind: 'server-error' }} />);
    const { user, dialog } = await openRestore('Sample Deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    await settled();
    await waitFor(() => expect(within(dialog).getByText('Something went wrong on our side.')).toHaveFocus());
    expect(within(dialog).getByText("We can't tell whether Sample Deleted was restored. Press Restore person to try again.")).toBeInTheDocument();
  });

  it('401: no in-page copy (R1-4) — the dialog is left as it is for the caller to navigate', async () => {
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={{ kind: 'session-ended' }} />);
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(dialog.querySelector('[tabindex="-1"]')).toBeNull();
    expect(status()).toHaveTextContent('');
  });
});

/** A pending answer the test resolves by hand (M-1: a request still in flight). */
function deferred<R>() {
  let resolve!: (r: R) => void;
  const promise = new Promise<R>((r) => (resolve = r));
  return { promise, resolve };
}
/** A pointer-down outside the dialog's content (Radix listens on the document; userEvent refuses under pointer-events: none). */
const pointerDownOutside = () => fireEvent.pointerDown(document.body);

describe('a request in flight keeps the dialog open (b4-final-red M-1, spar R-2)', () => {
  it('control: with nothing in flight, a pointer-down outside closes the dialog (so the busy case below can fail)', async () => {
    render(<Harness initial={PERSON_ACTIVE} />);
    await openDelete();
    pointerDownOutside();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('delete: no Cancel while pending; Escape and a pointer-down outside are ignored; unreachable → R1-1 banner, focused, Cancel back', async () => {
    const d = deferred<DeletePersonResult>();
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={() => d.promise} />);
    const { user, dialog } = await openDelete();
    const send = within(dialog).getByRole('button', { name: 'Delete person' });
    await user.click(send);
    expect(send).toHaveAttribute('aria-busy', 'true');
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await user.keyboard('{Escape}');
    pointerDownOutside();
    expect(screen.getByRole('dialog')).toBe(dialog);
    expect(send).toHaveFocus();
    d.resolve({ kind: 'unreachable' });
    await settled();
    expect(screen.getByRole('dialog')).toBe(dialog);
    await waitFor(() => expect(within(dialog).getByText("We couldn't reach the server.")).toHaveFocus());
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    expect(dialog.querySelector('[disabled]')).toBeNull();
  });

  it('a click that does not focus the button (made by assistive technology or a script): Cancel goes from under focus, which stays inside the dialog (L-D1)', async () => {
    const d = deferred<DeletePersonResult>();
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={() => d.promise} />);
    const { dialog } = await openDelete();
    const cancel = within(dialog).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await waitFor(() => expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull());
    expect(cancel.isConnected).toBe(false);
    await waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));
    expect(document.activeElement).not.toBe(document.body);
    d.resolve({ kind: 'unreachable' });
    await settled();
    await waitFor(() => expect(within(dialog).getByText("We couldn't reach the server.")).toHaveFocus());
  });

  it('restore: the same while pending; the answer lands inside the open dialog', async () => {
    const d = deferred<RestorePersonResult>();
    render(<Harness initial={PERSON_DELETED_ACTIVE} restoreAnswer={() => d.promise} />);
    const { user, dialog } = await openRestore('Sample Deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await user.keyboard('{Escape}');
    pointerDownOutside();
    expect(screen.getByRole('dialog')).toBe(dialog);
    d.resolve({ kind: 'unreachable' });
    await settled();
    await waitFor(() => expect(within(dialog).getByText("We couldn't reach the server.")).toHaveFocus());
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
  });
});

describe('focus rules (R4-4 L-6, 4b-4, RED M-7)', () => {
  it('Esc closes and returns focus to the opener', async () => {
    render(<Harness initial={PERSON_ACTIVE} />);
    const opener = screen.getByRole('button', { name: 'Delete person' });
    const { user } = await openDelete();
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(opener).toHaveFocus());
  });

  it('Cancel after a refusal closes, clears the banner, and the next open starts clean on Cancel', async () => {
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={DELETE_REFUSALS[0]!} />);
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    const again = await openDelete();
    expect(within(again.dialog).queryByText('Not deleted')).toBeNull();
    await waitFor(() => expect(within(again.dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });

  it('StrictMode: one announcement, focus rules unchanged', async () => {
    render(
      <StrictMode>
        <Harness initial={PERSON_ACTIVE} />
      </StrictMode>,
    );
    const { user, dialog } = await openDelete();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    expect(screen.getAllByRole('status')).toHaveLength(1);
    expect(status()).toHaveTextContent("Sample Person was deleted. They're now in the archived people.");
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
  });
});

// Switching a person's account off and on (person-switch-design.md Revision 1 C2; T2-1, T2-2, T2-3, T2-5, T2-6, T2-8).
const SWITCH_OFF_BODY = [
  "Sample Person will be signed out everywhere and won't be able to sign in. Any roles they have will be taken away, and any role proposals for them or made by them will end.",
  'Their account can be switched on again later, but no roles come back: someone will have to give them their roles again.',
  `If they haven't got a password yet, switching them off ends their invitation, and switching them on again won't bring it back. Once they're switched on, they can use "Forgot your password?" on the sign-in page instead: tell them the workspace sign-in name and their email.`,
].join(' ');
const EDIT_LABEL = 'Rename people and switch their accounts off and on (switching off takes away all their roles)';
const OFF_NAME = PERSON_SWITCHED_OFF.display_name;

/** Both directions, as a viewer meets them: who is on screen, the button and dialog, and the words for a refused or lost press. */
const DIRECTIONS = [
  {
    to: 'off',
    sends: false,
    initial: PERSON_ACTIVE,
    button: 'Switch off account',
    title: "Switch off Sample Person's account?",
    refused: 'Not switched off',
    interrupted: "We can't tell whether Sample Person's account was switched off. Press Switch off account to try again.",
  },
  {
    to: 'on',
    sends: true,
    initial: PERSON_SWITCHED_OFF,
    button: 'Switch on account',
    title: `Switch on ${OFF_NAME}'s account?`,
    refused: 'Not switched on',
    interrupted: `We can't tell whether ${OFF_NAME}'s account was switched on. Press Switch on account to try again.`,
  },
] as const;
type Direction = (typeof DIRECTIONS)[number];
const [OFF, ON] = DIRECTIONS;

async function openSwitch(d: Direction) {
  const user = userEvent.setup();
  await user.click(screen.getByRole('button', { name: d.button }));
  return { user, dialog: await screen.findByRole('dialog', { name: d.title }) };
}
async function pressSwitch(d: Direction) {
  const { user, dialog } = await openSwitch(d);
  await user.click(within(dialog).getByRole('button', { name: d.button }));
  await settled();
  return { user, dialog };
}

describe('Switch an account off and on — rendering (T2-1, T2-2, T2-3)', () => {
  const offButton = () => screen.queryByRole('button', { name: 'Switch off account' });
  const onButton = () => screen.queryByRole('button', { name: 'Switch on account' });

  it('T2-1: without the prop there is no switch control, on or off; Delete person is still shown', () => {
    const v = render(<Harness initial={PERSON_ACTIVE} />);
    expect([offButton(), onButton()]).toEqual([null, null]);
    expect(screen.getByRole('button', { name: 'Delete person' })).toBeInTheDocument();
    v.unmount();
    render(<Harness initial={PERSON_SWITCHED_OFF} />);
    expect([offButton(), onButton()]).toEqual([null, null]);
  });

  it('T2-1: on → Switch off account, before Delete person; off → Switch on account; deleted → neither', () => {
    const v = render(<Harness initial={PERSON_ACTIVE} canSwitch />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Switch off account', 'Delete person']);
    v.unmount();
    const w = render(<Harness initial={PERSON_SWITCHED_OFF} canSwitch />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Switch on account', 'Delete person']);
    w.unmount();
    for (const person of [PERSON_DELETED_ACTIVE, PERSON_DELETED_SWITCHED_OFF]) {
      const x = render(<Harness initial={person} canSwitch />);
      expect([offButton(), onButton()]).toEqual([null, null]);
      x.unmount();
    }
  });

  it('T2-1: shown without app_user.delete, and then alone', () => {
    render(<Harness initial={PERSON_ACTIVE} canSwitch canDelete={false} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Switch off account']);
  });

  it('T2-2: on your own page: aria-disabled with the visible reason, tied by aria-describedby, and no dialog opens', async () => {
    const REASON = "You can't switch off your own account. Ask someone else who manages people.";
    render(<Harness initial={PERSON_SELF} canSwitch />);
    const button = screen.getByRole('button', { name: 'Switch off account' });
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).toHaveAccessibleDescription(REASON);
    expect(screen.getByText(REASON)).toBeVisible();
    await userEvent.setup().click(button);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('T2-3: the off dialog: title, all three paragraphs as its description, Cancel · Switch off account; initial focus Cancel', async () => {
    render(<Harness initial={PERSON_ACTIVE} canSwitch />);
    const { dialog } = await openSwitch(OFF);
    expect(dialog).toHaveAccessibleDescription(SWITCH_OFF_BODY);
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Switch off account']);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });

  it('T2-3: the on dialog: title, both paragraphs (the same as Restore’s), Cancel · Switch on account; initial focus Cancel', async () => {
    render(<Harness initial={PERSON_SWITCHED_OFF} canSwitch />);
    const { dialog } = await openSwitch(ON);
    expect(dialog).toHaveAccessibleDescription(`${RESTORE_ACTIVE(OFF_NAME)} ${RESTORE_NO_PASSWORD}`);
    expect(within(dialog).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', 'Switch on account']);
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus());
  });
});

describe('Switch an account off and on — success (T2-5)', () => {
  const GIVE = 'Give them a role so they can work.';
  const giveRole = () => screen.queryByRole('button', { name: 'Give a role' });

  it.each(DIRECTIONS)('switch $to sends is_active $sends once, closes, and calls onSwitched once', async (d) => {
    const sent: boolean[] = [];
    const onSwitched = vi.fn();
    render(<Harness initial={d.initial} canSwitch onSend={(v) => sent.push(v)} onSwitched={onSwitched} />);
    await pressSwitch(d);
    expect(sent).toEqual([d.sends]);
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(onSwitched).toHaveBeenCalledOnce());
  });

  it('off: one sentence in the same region node, written after the <h1> has focus; no Give a role', async () => {
    render(<Harness initial={PERSON_ACTIVE} canSwitch />);
    const regionBefore = status();
    const { user, dialog } = await openSwitch(OFF);
    const atH1: string[] = [];
    const onFocusIn = (e: FocusEvent) => {
      if ((e.target as HTMLElement).tagName === 'H1') atH1.push(status().textContent ?? '');
    };
    document.addEventListener('focusin', onFocusIn);
    await user.click(within(dialog).getByRole('button', { name: 'Switch off account' }));
    await settled();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    document.removeEventListener('focusin', onFocusIn);
    expect(atH1).toEqual(['']);
    expect(status()).toBe(regionBefore);
    expect(status().textContent).toBe("Sample Person's account is switched off.");
    expect(giveRole()).toBeNull();
    expect(screen.getByRole('button', { name: 'Switch on account' })).toBeInTheDocument();
  });

  it('the sentence, the name and Give a role come from the answer, never from the button pressed', async () => {
    const answered: User = { ...PERSON_ACTIVE, display_name: 'Renamed Person', roles: [] };
    const v = render(<Harness initial={PERSON_ACTIVE} canSwitch switchAnswer={{ kind: 'switched', person: { ...answered, is_active: true }, sentAsOf: 0 }} />);
    await pressSwitch(OFF);
    expect(status().textContent).toBe(`Renamed Person's account is switched on. ${GIVE}`);
    expect(giveRole()).toBeInTheDocument();
    v.unmount();
    render(<Harness initial={PERSON_SWITCHED_OFF} canSwitch switchAnswer={{ kind: 'switched', person: { ...answered, is_active: false }, sentAsOf: 0 }} />);
    await pressSwitch(ON);
    expect(status().textContent).toBe("Renamed Person's account is switched off.");
    expect(giveRole()).toBeNull();
  });

  it('on, with no roles: Give a role is offered and works', async () => {
    const onGiveRole = vi.fn();
    render(<Harness initial={PERSON_SWITCHED_OFF} canSwitch onGiveRole={onGiveRole} />);
    const { user } = await pressSwitch(ON);
    expect(status().textContent).toBe(`${OFF_NAME}'s account is switched on. ${GIVE}`);
    await user.click(giveRole()!);
    expect(onGiveRole).toHaveBeenCalledOnce();
  });

  it('on, with no roles, without role.assign: the sentence, but no Give a role', async () => {
    render(<Harness initial={PERSON_SWITCHED_OFF} canSwitch canAssign={false} />);
    await pressSwitch(ON);
    expect(status().textContent).toBe(`${OFF_NAME}'s account is switched on. ${GIVE}`);
    expect(giveRole()).toBeNull();
  });

  it('on, but the answer already holds a role, or the person was deleted since: the first sentence only, no Give a role', async () => {
    const on: User = { ...PERSON_SWITCHED_OFF, is_active: true };
    for (const answer of [
      { kind: 'switched', person: { ...on, roles: PERSON_ACTIVE.roles }, sentAsOf: 0 },
      { kind: 'switched', person: on, sentAsOf: 0, deletedSince: true },
    ] as const) {
      const v = render(<Harness initial={PERSON_SWITCHED_OFF} canSwitch switchAnswer={answer} />);
      await pressSwitch(ON);
      expect(status().textContent).toBe(`${OFF_NAME}'s account is switched on.`);
      expect(giveRole()).toBeNull();
      v.unmount();
    }
  });
});

describe('Switch an account off and on — refused, lost and busy (T2-6, T2-8)', () => {
  for (const d of DIRECTIONS) {
    for (const refusal of SWITCH_REFUSALS) {
      it(`switch ${d.to}, ${refusal.rule}: "${d.refused}" inside the open dialog, the server's sentence, focus on the heading, nothing said as done`, async () => {
        const onSwitched = vi.fn();
        render(<Harness initial={d.initial} canSwitch switchAnswer={refusal} onSwitched={onSwitched} />);
        const { dialog } = await pressSwitch(d);
        expect(screen.getByRole('dialog')).toBe(dialog);
        await waitFor(() => expect(within(dialog).getByText(d.refused)).toHaveFocus());
        expect(within(dialog).getByText(refusal.message)).toBeInTheDocument();
        expect(status().textContent).toBe('');
        expect(onSwitched).not.toHaveBeenCalled();
      });
    }

    const others: { label: string; answer: Answer<SwitchPersonResult>; heading: string; body: string }[] = [
      { label: '403', answer: { kind: 'forbidden' }, heading: d.refused, body: `This needs the ${EDIT_LABEL} permission, which you no longer have. Your workspace administrator can grant it.` },
      { label: '404', answer: { kind: 'not-found' }, heading: d.refused, body: "We couldn't find that. It may have been deleted, or you may not have access." },
      { label: 'a refusal without a message', answer: { kind: 'refused', rule: 'x', message: '' }, heading: d.refused, body: "This change wasn't made. Reload the page to see where things stand, then try again." },
      { label: 'unreachable', answer: { kind: 'unreachable' }, heading: "We couldn't reach the server.", body: d.interrupted },
      { label: 'a thrown action (= unreachable)', answer: 'throw', heading: "We couldn't reach the server.", body: d.interrupted },
      { label: '5xx', answer: { kind: 'server-error' }, heading: 'Something went wrong on our side.', body: d.interrupted },
    ];
    for (const c of others) {
      it(`switch ${d.to}, ${c.label}: heading + body inside the dialog, focused, nothing said as done`, async () => {
        render(<Harness initial={d.initial} canSwitch switchAnswer={c.answer} />);
        const { dialog } = await pressSwitch(d);
        const heading = within(dialog).getByText(c.heading);
        await waitFor(() => expect(heading).toHaveFocus());
        expect(heading.parentElement).toHaveTextContent(c.body);
        expect(status().textContent).toBe('');
      });
    }

    it(`switch ${d.to}, 403 names the edit permission in italics, not Delete and restore people`, async () => {
      render(<Harness initial={d.initial} canSwitch switchAnswer={{ kind: 'forbidden' }} />);
      const { dialog } = await pressSwitch(d);
      expect(within(dialog).getByText(EDIT_LABEL).tagName).toBe('EM');
      expect(within(dialog).queryByText('Delete and restore people')).toBeNull();
    });

    it(`switch ${d.to}, 401: the dialog is left as it is for the caller to navigate`, async () => {
      render(<Harness initial={d.initial} canSwitch switchAnswer={{ kind: 'session-ended' }} />);
      const { dialog } = await pressSwitch(d);
      expect(screen.getByRole('dialog')).toBe(dialog);
      expect(dialog.querySelector('[tabindex="-1"]')).toBeNull();
      expect(status().textContent).toBe('');
    });

    it(`T2-8 switch ${d.to}, busy: no Cancel, Escape and a pointer-down outside ignored, a second press sends nothing`, async () => {
      const pending = deferred<SwitchPersonResult>();
      const sent: boolean[] = [];
      render(<Harness initial={d.initial} canSwitch switchAnswer={() => pending.promise} onSend={(v) => sent.push(v)} />);
      const { user, dialog } = await openSwitch(d);
      const send = within(dialog).getByRole('button', { name: d.button });
      await user.click(send);
      expect(send).toHaveAttribute('aria-busy', 'true');
      expect(within(dialog).queryByRole('button', { name: 'Cancel' })).toBeNull();
      await user.keyboard('{Escape}');
      pointerDownOutside();
      fireEvent.click(send);
      expect(screen.getByRole('dialog')).toBe(dialog);
      expect(sent).toEqual([d.sends]);
      pending.resolve({ kind: 'unreachable' });
      await settled();
      await waitFor(() => expect(within(dialog).getByText("We couldn't reach the server.")).toHaveFocus());
      expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeInTheDocument();
    });
  }
});

describe('no server sentence is stored in client code (ST-3, review L-6)', () => {
  it('none of the shipped refusal sentences appears in src/copy or src/components/people', () => {
    const root = path.resolve(__dirname, '../..');
    const sources = ['src/copy', 'src/components/people'].flatMap((d) =>
      readdirSync(path.join(root, d))
        .filter((f) => /\.tsx?$/.test(f))
        .map((f) => readFileSync(path.join(root, d, f), 'utf8')),
    );
    expect(sources.length).toBeGreaterThan(4);
    // One sentence is shared by design: the server's own-account delete refusal (`app_user.actor_is_subject` on delete)
    // adopted UX's own-page reason word for word (ux-copy-frontend.md §2.2, backend 01cbb2e). The client renders its own
    // copy for the disabled button and the server's message for a stale page, so neither is a stored server sentence.
    // Typed here so the exemption cannot widen: exactly this rule with exactly this sentence, and it must still be served.
    const SHARED_BY_DESIGN = { rule: 'app_user.actor_is_subject', message: "You can't delete your own account. Ask someone else who manages people." };
    const all = [...DELETE_REFUSALS, ...RESTORE_REFUSALS, ...SWITCH_REFUSALS];
    expect(all.filter((r) => r.rule === SHARED_BY_DESIGN.rule && r.message === SHARED_BY_DESIGN.message)).toHaveLength(1);
    const messages = all.filter((r) => !(r.rule === SHARED_BY_DESIGN.rule && r.message === SHARED_BY_DESIGN.message)).map((r) => r.message);
    // Compare with typographic quotes and escapes flattened, so a re-quoted copy is still caught.
    const norm = (s: string) => s.replace(/\\'/g, "'").replace(/[‘’]/g, "'");
    const leaked = messages.filter((m) => sources.some((src) => norm(src).includes(norm(m))));
    expect(leaked).toEqual([]);
  });
});

// FE-R8, person half (s3-fer8-red.md apply list; fe-r8-s3-ux.md A.1): the sentence follows the person the delete's
// re-read committed, and names them as that re-read does.
describe('§2.2 Delete — the sentence follows the re-read person (FE-R8)', () => {
  const deleteAndRecord = async () => {
    const atFirstText: string[] = [];
    const obs = new MutationObserver(() => {
      if ((status().textContent ?? '') !== '' && atFirstText.length === 0) atFirstText.push(document.activeElement?.tagName ?? '');
    });
    obs.observe(status(), { childList: true, characterData: true, subtree: true });
    const { user, dialog } = await openDelete();
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    obs.disconnect();
    return atFirstText;
  };

  it('T-P2: the re-read reads the person live (restored in between), renamed: "{re-read name} was deleted, and has since been restored.", the <h1> focused when it is written', async () => {
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={{ kind: 'deleted', person: { ...PERSON_ACTIVE, display_name: 'Renamed Person', archived_at: null, roles: [] } }} />);
    const atFirstText = await deleteAndRecord();
    expect(status().textContent).toBe('Renamed Person was deleted, and has since been restored.');
    expect(status()).not.toHaveTextContent('archived people');
    expect(atFirstText).toEqual(['H1']);
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('T-P3: the re-read reads the person archived, renamed: the shipped sentence with the committed name', async () => {
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={{ kind: 'deleted', person: { ...PERSON_ACTIVE, display_name: 'Renamed Person', archived_at: '2026-10-27T03:00:00Z', roles: [] } }} />);
    await deleteAndRecord();
    expect(status().textContent).toBe("Renamed Person was deleted. They're now in the archived people.");
  });

  it('T-P4: no re-read person (the re-read failed, the page took over): the shipped sentence with the name on screen when Delete was pressed', async () => {
    render(<Harness initial={PERSON_ACTIVE} deleteAnswer={{ kind: 'deleted', pageTookOver: 'server-error' }} />);
    await deleteAndRecord();
    expect(status().textContent).toBe("Sample Person was deleted. They're now in the archived people.");
  });
});

// FE-R1 L-2 (fe-r1-red.md): a delete whose re-read did not answer a person carries the failure in its result, and the
// component hands it to the page — the one required callback, no fallback stop on the <h1> — before it speaks.
describe('§2.2 Delete — the page takes over (FE-R1 FE-D1b / R-14b)', () => {
  it.each(['server-error', 'unreachable', 'forbidden', 'not-found'] as const)('pageTookOver %s: the page is called once with it, no <h1> stop, the message after the call', async (failure) => {
    const MESSAGE = "Sample Person was deleted. They're now in the archived people.";
    const calls: { failure: string; statusAtCall: string }[] = [];
    // Stands in for the page's region error / swap heading: the page moves focus there itself, inside the call.
    const target = document.createElement('h2');
    target.tabIndex = -1;
    target.textContent = 'page target';
    document.body.appendChild(target);
    render(
      <Harness
        initial={PERSON_ACTIVE}
        deleteAnswer={{ kind: 'deleted', pageTookOver: failure }}
        onPageTookOver={(f) => {
          calls.push({ failure: f, statusAtCall: screen.getByRole('status').textContent ?? '' });
          target.focus();
        }}
      />,
    );
    const { user, dialog } = await openDelete();
    const focusSeq: string[] = [];
    const onFocusIn = (e: FocusEvent) => focusSeq.push((e.target as HTMLElement).tagName);
    document.addEventListener('focusin', onFocusIn);
    await user.click(within(dialog).getByRole('button', { name: 'Delete person' }));
    await settled();
    await new Promise((r) => setTimeout(r, 50));
    document.removeEventListener('focusin', onFocusIn);
    expect(calls).toEqual([{ failure, statusAtCall: '' }]);
    expect(focusSeq).toEqual(['BUTTON', 'H2']);
    expect(target).toHaveFocus();
    expect(status()).toHaveTextContent(MESSAGE);
    target.remove();
  });
});

// FE-R25 and FE-R9 (v): the message goes once what it asks for is done, and a repeated sentence is written again.
describe('the after-message, once the page shows something newer', () => {
  const SALES = { id: '10000000-0000-4000-8000-000000000006', name: 'sales_rep' };
  const VIEWER = { id: '10000000-0000-4000-8000-000000000009', name: 'viewer' };
  const LIVE: User = { ...PERSON_DELETED_ACTIVE, archived_at: null };
  const RESTORED = 'Sample Deleted was restored. Give them a role so they can work.';

  /** The person is the page's to change here, as after a role save's re-read. */
  function Page({ person, answer }: { person: User; answer: RestorePersonResult }) {
    const h1 = useRef<HTMLHeadingElement>(null);
    return (
      <TooltipProvider delayDuration={0}>
        <h1 ref={h1} tabIndex={-1}>{person.display_name}</h1>
        <PersonLifecycleActions person={person} viewerId={VIEWER_ID} canDelete canAssign onGiveRole={() => undefined} onPageTookOver={() => undefined} fallbackFocusRef={h1} timeZone="UTC" deletePerson={async () => ({ kind: 'unreachable' })} restorePerson={async () => answer} />
      </TooltipProvider>
    );
  }
  const restoreTo = async (after: User) => {
    const answer: RestorePersonResult = { kind: 'restored', person: after };
    const v = render(<Page person={PERSON_DELETED_ACTIVE} answer={answer} />);
    const { user, dialog } = await openRestore('Sample Deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    await settled();
    v.rerender(<Page person={after} answer={answer} />);
    expect(status().textContent).toBe(RESTORED);
    return { user, now: (person: User) => v.rerender(<Page person={person} answer={answer} />) };
  };
  const giveRole = () => screen.queryByRole('button', { name: 'Give a role' });

  it('a role given: the message, Give a role and Dismiss go; the region stays, and focus elsewhere is left alone', async () => {
    const { now } = await restoreTo(LIVE);
    const region = status();
    const elsewhere = screen.getByRole('button', { name: 'Delete person' });
    elsewhere.focus();
    now({ ...LIVE, roles: [SALES] });
    expect(status()).toBe(region);
    expect(region.textContent).toBe('');
    expect(giveRole()).toBeNull();
    expect(screen.queryByRole('button', { name: 'Dismiss message' })).toBeNull();
    expect(elsewhere).toHaveFocus();
    // Done is done: the role taken away again does not bring an old message back.
    now(LIVE);
    expect(region.textContent).toBe('');
  });

  it('focus on the message\'s own button when it goes: moved to the <h1>, never lost', async () => {
    const { now } = await restoreTo(LIVE);
    giveRole()!.focus();
    now({ ...LIVE, roles: [SALES] });
    expect(screen.getByRole('heading', { level: 1 })).toHaveFocus();
  });

  it('restored, then deleted: the delete\'s message offers no Give a role', async () => {
    render(<Harness initial={PERSON_DELETED_ACTIVE} />);
    const { user, dialog } = await openRestore('Sample Deleted');
    await user.click(within(dialog).getByRole('button', { name: 'Restore person' }));
    await settled();
    expect(giveRole()).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Delete person' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete person' }));
    await settled();
    expect(status().textContent).toBe("Sample Deleted was deleted. They're now in the archived people.");
    expect(giveRole()).toBeNull();
  });

  it('any other change of the person (a rename, a role they already held) leaves it', async () => {
    const { now } = await restoreTo({ ...LIVE, roles: [SALES] });
    now({ ...LIVE, roles: [SALES], email: 'other@example.com' });
    expect(status().textContent).toBe(RESTORED);
    now({ ...LIVE, roles: [SALES, VIEWER] });
    expect(status().textContent).toBe('');
  });

  it('restored, archived elsewhere, restored again: the region is emptied at the press, so the same sentence is spoken twice', async () => {
    const { user, now } = await restoreTo(LIVE);
    now(PERSON_DELETED_ACTIVE);
    const texts: string[] = [];
    const seen = new MutationObserver(() => texts.push(status().textContent ?? ''));
    seen.observe(status(), { childList: true, characterData: true, subtree: true });
    await user.click(screen.getByRole('button', { name: 'Restore person' }));
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore person' }));
    await settled();
    await waitFor(() => expect(status().textContent).toBe(RESTORED));
    seen.disconnect();
    expect(texts).toEqual(['', RESTORED]);
  });
});
