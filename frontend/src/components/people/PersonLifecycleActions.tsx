'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { ArchiveRestore, CircleCheck, Trash2, UserCheck, UserX, X } from 'lucide-react';
import type { User } from '@/lib/api/users';
import type { DeletePersonAction, DeletePersonResult, DeleteTakeover, PersonActionFailure, RestorePersonAction, RestorePersonResult, SwitchPersonAction, SwitchPersonResult } from '@/lib/people/results';
import { COULD_NOT_REACH, NOT_DELETED, NOT_RESTORED, NOT_SWITCHED_OFF, NOT_SWITCHED_ON, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { DELETE_PERSON, INTERRUPTED, PERSON, PERSON_FORBIDDEN, RESTORE_PERSON, SWITCH_PERSON } from '@/copy/people';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { PAGE_STATES } from '@/copy/shell';
import { Button } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { ArchivedPersonBanner } from './ArchivedPersonBanner';
import { DeletePersonDialog, type PersonDialogNotice } from './DeletePersonDialog';
import { RestorePersonDialog } from './RestorePersonDialog';
import { SwitchPersonDialog } from './SwitchPersonDialog';
import styles from './People.module.css';

export interface PersonLifecycleActionsProps {
  /** The served person (`GetUser`); the branch on `archived_at`, the Restore body and the switch button's direction read it. */
  person: User;
  /** `GetCurrentUser`'s id: on your own page Delete person is aria-disabled with its reason (ST-4f row 11). */
  viewerId: string;
  /** Holds `app_user.delete` (ST-4c): without it, neither Delete nor Restore is rendered. */
  canDelete: boolean;
  /** Holds `role.assign` (ST-4c): only then does a restore's or a switch-on's after-message offer Give a role. */
  canAssign: boolean;
  deletePerson: DeletePersonAction;
  restorePerson: RestorePersonAction;
  onGiveRole?: () => void;
  /** The page's `<h1>`, owned by the route (RED M-7): focus target when the opener is gone, and after Dismiss message. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /**
   * The viewer's IANA zone, from the session (`tz`, captured at sign-in). Never read in render: a browser default would
   * differ from the server's HTML.
   */
  timeZone: string;
  /** Called once after a restore's message has been committed (the page refreshes its router cache then). */
  onRestored?: () => void;
  /** Called once after a delete's message has been committed (the page refreshes its router cache then). */
  onDeleted?: () => void;
  /**
   * A delete answered `pageTookOver` (FE-R1: R-14b, FE-D1b): called with that failure once the dialog's close has
   * committed, so the page shows what follows — its region error, ST-4b or ST-5 — and moves focus there itself,
   * synchronously. Only after it returns is the after-message written (and the refresh generation bumped); on a swap this
   * surface has unmounted by then, so it writes nothing. Required (fe-r1-red.md L-2): there is no fallback, so a consumer
   * cannot leave the takeover out and silently show a stale live page under a "was deleted" message.
   */
  onPageTookOver: (failure: DeleteTakeover) => void;
  /**
   * Switching the account off and on (person-switch-design.md Revision 1 C2-4), passed whenever the viewer may
   * (`UpdateUser`'s gate), for a deleted person too: a switch refused because the person was deleted turns the page to them,
   * and the open dialog must survive that to show the server's sentence. Absent: no button and no dialogs. `editCode` names
   * the permission in a 403; `onSwitched` is called once after a switch's message has been committed.
   */
  switchAccount?: { run: SwitchPersonAction; editCode: string | null; onSwitched?: () => void };
}

type Action = 'delete' | 'restore' | 'switch-off' | 'switch-on';

/** Each action's words for an answer that was not a success: the refusal heading, and the body when nobody can tell. */
const WORDS: Readonly<Record<Action, { refused: string; interrupted: (name: string) => string }>> = {
  delete: { refused: NOT_DELETED, interrupted: INTERRUPTED.deleteBody },
  restore: { refused: NOT_RESTORED, interrupted: INTERRUPTED.restoreBody },
  'switch-off': { refused: NOT_SWITCHED_OFF, interrupted: SWITCH_PERSON.off.interrupted },
  'switch-on': { refused: NOT_SWITCHED_ON, interrupted: SWITCH_PERSON.on.interrupted },
};

/**
 * The banner for a non-success answer, or null for a 401 (R1-4: no in-page copy; the caller's fetch wrapper navigates
 * to sign-in). A refusal's `message` is the server's sentence and is rendered as sent (ST-3, R1-7 step 4); no refusal
 * code is branched on. `permission` is the label a 403 names: the action's own permission.
 */
function noticeFor(action: Action, failure: PersonActionFailure, name: string, permission: string, id: number): PersonDialogNotice | null {
  const refusedHeading = WORDS[action].refused;
  const interruptedBody = WORDS[action].interrupted(name);
  switch (failure.kind) {
    case 'refused':
      return { id, heading: refusedHeading, body: failure.message !== '' ? failure.message : REFUSED_WITHOUT_MESSAGE };
    case 'not-found':
      return { id, heading: refusedHeading, body: PAGE_STATES.notFoundInline };
    case 'forbidden':
      return {
        id,
        heading: refusedHeading,
        body: (
          <>
            {PERSON_FORBIDDEN.before}
            <em>{permission}</em>
            {PERSON_FORBIDDEN.after}
          </>
        ),
      };
    case 'session-ended':
      return null;
    case 'unreachable':
      return { id, heading: COULD_NOT_REACH, body: interruptedBody };
    case 'server-error':
      return { id, heading: WENT_WRONG, body: interruptedBody };
  }
}

/**
 * Delete and restore a person (ux-copy-frontend.md §2.2–§2.3; round-6 §2d), and switch their account off and on
 * (person-switch-design.md Revision 1 C2-4), props only. The surface root renders the
 * after-message's live region ABOVE the branch on `archived_at` (R4-4 L-2, RED M-6): the region node is mounted, empty,
 * from first render and survives the delete → archived swap; only its text changes. Refusals are after the click and
 * render inside the open dialog (4b-4); nothing here compares a role, a permission code or a refusal code
 * (the switch's `editCode` is only looked up, for the name a 403 gives).
 *
 * On success (FE-D1) the close is committed with `flushSync`, then focus moves to the page's `<h1>`, then the
 * after-message is announced, then the refresh generation is bumped: a screen reader hears the message after focus has
 * landed, never before. This rests on React flushing a sync commit's passive effects at its end (Radix's trap teardown
 * and `hideOthers` cleanup run there), and on the dialog having NO exit animation: an exit animation would keep the
 * content mounted and the page `aria-hidden` while focus moves (see `Dialog.module.css`). `test/fe-d1-order.test.tsx`
 * guards the order. When the delete's re-read did not answer a person (`pageTookOver`), the page moves focus instead,
 * through `onPageTookOver`, and the message is written after it returns (FE-R1 FE-D1b).
 *
 * A switch speaks from the answer: the sentence and the name are the served person's, whichever button was pressed. Give a
 * role follows only when they are on and hold no role, and the page has not shown them deleted since.
 *
 * An after-message that says to give them a role goes, with its button, once the page shows them holding a role they did not
 * have when it was written, however they came by it (FE-R25). It is emptied, not cut to its first sentence: a shorter text
 * would be spoken again, over what the role picker has just said. Every press that sends a request empties the region first
 * (FE-R9), so the same sentence twice in a row is spoken twice.
 */
export function PersonLifecycleActions({
  person,
  viewerId,
  canDelete,
  canAssign,
  deletePerson,
  restorePerson,
  onGiveRole,
  fallbackFocusRef,
  timeZone,
  onRestored,
  onDeleted,
  onPageTookOver,
  switchAccount,
}: PersonLifecycleActionsProps) {
  const live = useLiveRegion();
  const [open, setOpen] = useState<Action | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<PersonDialogNotice | null>(null);
  // The ids of the roles they held when the message said to give them one; null when it did not say so.
  const [askedWith, setAskedWith] = useState<readonly string[] | null>(null);
  const messageBox = useRef<HTMLDivElement>(null);
  const [restoredGen, setRestoredGen] = useState(0);
  const [deletedGen, setDeletedGen] = useState(0);
  const [switchedGen, setSwitchedGen] = useState(0);
  const name = person.display_name;

  // After the commit that put the restore's message on screen (restore-role-design.md F-1 L-13, branch R; R-13).
  useEffect(() => {
    if (restoredGen > 0) onRestored?.();
    // Once per successful restore only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [restoredGen]);

  // The same after a delete's message is on screen (R-14: the live list was measured stale after Back).
  useEffect(() => {
    if (deletedGen > 0) onDeleted?.();
    // Once per successful delete only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deletedGen]);

  // The same after a switch's message is on screen: the lists show whether someone is switched off, and their roles.
  useEffect(() => {
    if (switchedGen > 0) switchAccount?.onSwitched?.();
    // Once per successful switch only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [switchedGen]);

  const roleGiven = askedWith !== null && person.roles.some((r) => !askedWith.includes(r.id));
  const clearMessage = live.clear;
  useLayoutEffect(() => {
    if (!roleGiven) return;
    if (messageBox.current?.contains(document.activeElement)) fallbackFocusRef.current?.focus();
    clearMessage();
  }, [roleGiven, clearMessage, fallbackFocusRef]);

  const openDialog = (action: Action) => {
    setNotice(null);
    setOpen(action);
  };
  const onOpenChange = (next: boolean) => {
    if (!next) {
      setOpen(null);
      setNotice(null);
    }
  };

  /** The permission a 403 names: the switch is `UpdateUser`'s, Delete and Restore have their own. */
  const permissionOf = (action: Action) => {
    if (action === 'delete' || action === 'restore') return PERSON_FORBIDDEN.label;
    const editCode = switchAccount?.editCode ?? null;
    return (editCode !== null ? PERMISSION_LABELS[editCode]?.label : undefined) ?? '';
  };

  const run = async (action: Action, send: () => Promise<DeletePersonResult | RestorePersonResult | SwitchPersonResult>) => {
    if (busy) return;
    live.clear();
    setAskedWith(null);
    setBusy(true);
    let result: DeletePersonResult | RestorePersonResult | SwitchPersonResult;
    try {
      result = await send();
    } catch {
      result = { kind: 'unreachable' };
    }
    setBusy(false);
    if (result.kind === 'deleted') {
      // Focus first, then speak (FE-D1): the close is committed synchronously, so the dialog, its focus trap and its
      // aria-hidden on the page are gone before focus moves; Dialog's pageTookFocus guard then keeps focus here.
      flushSync(() => {
        setOpen(null);
        setNotice(null);
      });
      // FE-D1b (fe-d1-ux-confirm.md): when the page takes over, focus moves ONCE, to where the page puts it, and the
      // message follows that move — never an <h1> stop with the message racing the region error's heading.
      if (result.pageTookOver !== undefined) onPageTookOver(result.pageTookOver);
      else fallbackFocusRef.current?.focus();
      // FE-R8 (fe-r8-s3-ux.md A.1): decided from the person the delete's re-read committed, never from this render's
      // prop, and named as that re-read names them (a rename in between; the I3 L-2 precedent). Live means someone
      // restored them in between (strict: a body without `archived_at` is never read as live). No re-read person (it
      // failed, or the session ended): the shipped sentence.
      const reread = result.person;
      live.announce(reread !== undefined && reread.archived_at === null ? DELETE_PERSON.afterRestored(reread.display_name) : DELETE_PERSON.after(reread?.display_name ?? name));
      setDeletedGen((g) => g + 1);
    } else if (result.kind === 'restored') {
      const active = result.person.is_active;
      // Focus first, then speak (FE-D1), as above.
      flushSync(() => {
        setOpen(null);
        setNotice(null);
        setAskedWith(active ? result.person.roles.map((r) => r.id) : null);
      });
      fallbackFocusRef.current?.focus();
      live.announce(active ? `${RESTORE_PERSON.after(name)} ${RESTORE_PERSON.afterActive}` : RESTORE_PERSON.after(name));
      setRestoredGen((g) => g + 1);
    } else if (result.kind === 'switched') {
      const after = result.person;
      const giveRole = result.person.is_active && result.person.roles.length === 0 && result.deletedSince !== true;
      // Focus first, then speak (FE-D1), as above.
      flushSync(() => {
        setOpen(null);
        setNotice(null);
        setAskedWith(giveRole ? [] : null);
      });
      fallbackFocusRef.current?.focus();
      const sentence = (after.is_active ? SWITCH_PERSON.on : SWITCH_PERSON.off).after(after.display_name);
      live.announce(giveRole ? `${sentence} ${RESTORE_PERSON.afterActive}` : sentence);
      setSwitchedGen((g) => g + 1);
    } else {
      // A 401 leaves the dialog as it is: the caller navigates away (R1-4).
      if (result.kind !== 'session-ended') setNotice((prev) => noticeFor(action, result, name, permissionOf(action), (prev?.id ?? 0) + 1));
    }
  };

  const dismiss = () => {
    live.clear();
    setAskedWith(null);
    fallbackFocusRef.current?.focus();
  };

  const hasMessage = live.message !== '';
  const own = person.id === viewerId;

  return (
    <div className={styles.surface}>
      <div ref={messageBox} className={hasMessage ? styles.after : styles.afterIdle}>
        {hasMessage ? <CircleCheck aria-hidden="true" width={16} height={16} strokeWidth={1.5} className={styles.afterIcon} /> : null}
        <div className={hasMessage ? styles.afterText : undefined}>
          <LiveRegion message={live.message} className={styles.afterMessage} />
          {hasMessage && askedWith !== null && canAssign && onGiveRole ? (
            <Button variant="primary" size="sm" onClick={onGiveRole}>
              {RESTORE_PERSON.giveRole}
            </Button>
          ) : null}
        </div>
        {hasMessage ? <IconButton label={PERSON.dismissMessage} size="sm" icon={<X aria-hidden="true" width={14} height={14} />} onClick={dismiss} /> : null}
      </div>

      {person.archived_at === null ? (
        canDelete || switchAccount ? (
          <div className={styles.actions}>
            {switchAccount ? (
              <Button
                icon={person.is_active ? <UserX aria-hidden="true" width={16} height={16} strokeWidth={1.5} /> : <UserCheck aria-hidden="true" width={16} height={16} strokeWidth={1.5} />}
                unavailableReason={own ? SWITCH_PERSON.ownPageReason : undefined}
                onClick={() => openDialog(person.is_active ? 'switch-off' : 'switch-on')}
              >
                {person.is_active ? SWITCH_PERSON.off.action : SWITCH_PERSON.on.action}
              </Button>
            ) : null}
            {canDelete ? (
              <Button
                variant="destructive-secondary"
                icon={<Trash2 aria-hidden="true" width={16} height={16} strokeWidth={1.5} />}
                unavailableReason={own ? DELETE_PERSON.ownPageReason : undefined}
                onClick={() => openDialog('delete')}
              >
                {DELETE_PERSON.action}
              </Button>
            ) : null}
          </div>
        ) : null
      ) : (
        <ArchivedPersonBanner
          archivedAt={person.archived_at}
          timeZone={timeZone}
          action={
            canDelete ? (
              <Button icon={<ArchiveRestore aria-hidden="true" width={16} height={16} strokeWidth={1.5} />} onClick={() => openDialog('restore')}>
                {RESTORE_PERSON.action}
              </Button>
            ) : null
          }
        />
      )}

      <DeletePersonDialog
        open={open === 'delete'}
        onOpenChange={onOpenChange}
        name={name}
        busy={busy}
        notice={open === 'delete' ? notice : null}
        onConfirm={() => void run('delete', deletePerson)}
        fallbackFocusRef={fallbackFocusRef}
      />
      <RestorePersonDialog
        open={open === 'restore'}
        onOpenChange={onOpenChange}
        name={name}
        isActive={person.is_active}
        busy={busy}
        notice={open === 'restore' ? notice : null}
        onConfirm={() => void run('restore', restorePerson)}
        fallbackFocusRef={fallbackFocusRef}
      />
      {/* Outside the branch on `archived_at`: a switch refused because the person was deleted turns the page to them, and the
          dialog stays open with the server's sentence. */}
      {switchAccount ? (
        <>
          <SwitchPersonDialog
            to="off"
            open={open === 'switch-off'}
            onOpenChange={onOpenChange}
            name={name}
            busy={busy}
            notice={open === 'switch-off' ? notice : null}
            onConfirm={() => void run('switch-off', () => switchAccount.run(false))}
            fallbackFocusRef={fallbackFocusRef}
          />
          <SwitchPersonDialog
            to="on"
            open={open === 'switch-on'}
            onOpenChange={onOpenChange}
            name={name}
            busy={busy}
            notice={open === 'switch-on' ? notice : null}
            onConfirm={() => void run('switch-on', () => switchAccount.run(true))}
            fallbackFocusRef={fallbackFocusRef}
          />
        </>
      ) : null}
    </div>
  );
}
