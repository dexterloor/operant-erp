'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { useRouter } from 'next/navigation';
import { PermissionChecklist } from '@/components/permissions/PermissionChecklist';
import { RoleDetailsForm } from '@/components/permissions/RoleDetailsForm';
import { RoleRestoreActions } from '@/components/permissions/RoleRestoreActions';
import { DeleteDialog } from '@/components/records/DeleteDialog';
import { RegionError } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { typingInTextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { DELETE_ROLE, ROLE_PAGE } from '@/copy/roles';
import type { Permission } from '@/lib/api/permissions';
import type { Role } from '@/lib/api/roles';
import type { RestoreRoleAction, SaveRoleAction, SaveRoleDetailsAction } from '@/lib/permissions/results';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type ReadFailure } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadRole } from '@/lib/permissions/load';
import { roleDelete, roleDetailsSave, roleRestore, roleSave } from '@/lib/permissions/wired';
import { useArrivalMessage } from '../../../arrivalMessage';
import { useApiCaller, useViewerTimeZone } from '../../../BffProvider';
import { useCommittedState } from '../../../useCommittedState';
import { RoleNotFound, RolesDenied } from '../RoleStates';
import styles from '../../../Lists.module.css';

export interface RolePageProps {
  /** GetRole + ListPermissions on first render. */
  initial: { role: Role; permissions: Permission[] };
  /** Holds UpdateRole's codes (from the contract): ST-4c. */
  canEdit: boolean;
  /** Holds RestoreRole's codes (from the contract): ST-4c. Without it a deleted role shows its banner and no button. */
  canRestore: boolean;
  /** Holds DeleteRole's codes (from the contract): **Delete role** on a live custom role. */
  canDelete?: boolean;
}

type Cause = 'unreachable' | 'server-error';
const headingFor = (cause: Cause) => (cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG);

/** The answer to a save pressed while the other one is out: nothing was sent. */
const OTHER_SAVE_OUT = { kind: 'refused', rule: '', message: ROLE_PAGE.otherSaveOut } as const;

/**
 * The role page's container (b3b-design.md §9.4, §10; ux-copy-b3b.md C7-2). It holds the role in state and passes the
 * re-read role to the checklist without a remount. A failed re-read → the region error (focus on its heading); 403 →
 * ST-4b; 404 → ST-5. The checklist renders nothing for `session-ended`.
 *
 * A deleted role (`archived_at` set) is read-only whatever the viewer holds — the API refuses its update (409
 * `role.is_archived`) — so the checklist shows its read-only list, under a persistent banner with the deletion date
 * (b3b-followup C-7, D-28; no live role: it is page content, not an announcement). The banner and its **Restore role**
 * action are `RoleRestoreActions` (restore-role-design.md Revision 2 F-2): a restore sets the served role here, so the
 * checklist turns live without a remount. After a restore's message is on screen the router cache is refreshed once
 * (F-1 L-13, branch R: the Archived list was measured stale after Back); `useCommittedState` stays the commit signal.
 * The same once after a Save's message is on screen, when the save's re-read was shown (R-15: the Roles list's
 * Permissions count). A save whose re-read failed owes it to the Retry that shows the role; any refresh issued clears
 * what is owed. When a save's re-read was taken over by a 403/404 swap, the checklist unmounts without reporting, so the
 * page refreshes once itself, after the swap commits (FE-R1 R-15a); the refresh re-renders the route on the server, which
 * returns the same ST-4b/ST-5 page as a new element (remount, same heading, focus again — r14-gap-red.md M-1; accepted).
 * A save whose re-read failed and is never retried still owes its refresh (R-15's rule: only after a shown re-read).
 *
 * **Delete role** (roles-create-design.md §4 as corrected by roles-create-red.md) is offered on a live custom role to a
 * `DeleteRole` holder, whatever `holder_count` says: the server decides (M-4). After the 204 the page stays: the role is
 * deleted, not gone. What it says goes in the page's own region, the LAST child of the section: the restore's region is
 * the first one, and stays so (H-3).
 */
export function RolePage({ initial, canEdit, canRestore, canDelete = false }: RolePageProps) {
  const caller = useApiCaller();
  const router = useRouter();
  const timeZone = useViewerTimeZone();
  const { message: regionMessage, announce, clear: clearRegion } = useLiveRegion();
  const [role, setCommitted] = useCommittedState(initial.role);
  const [swap, setSwap] = useState<'forbidden' | 'not-found' | null>(null);
  const [rereadError, setRereadError] = useState<{ gen: number; cause: Cause; typing: boolean } | null>(null);
  const [retrying, setRetrying] = useState(false);
  const h1 = useRef<HTMLHeadingElement>(null);
  const errorBox = useRef<HTMLDivElement>(null);
  const id = initial.role.id;
  // New role's message: spoken in the page's region; the part about another role that may exist too is also shown (RED H-4).
  const [unsure, setUnsure] = useState<string | null>(null);
  const onArrival = useCallback(
    (text: string, shown?: string) => {
      announce(text);
      setUnsure(shown ?? null);
    },
    [announce],
  );
  useArrivalMessage(`/admin/roles/${id}`, onArrival);
  // R-15: set when the current save's re-read did not show the role; a refresh owed to the Retry that does.
  const saveRereadFailed = useRef(false);
  const refreshOwed = useRef(false);
  // The same for the current Save details: the checklist reports its save after the other one may have started.
  const detailsRereadFailed = useRef(false);
  // Save details' sentence, when its own re-read failed: the region error that follows must not replace it unheard.
  const justSaid = useRef('');
  // The region's text now, and what it was given for the region error: that goes with the error, anything else stays.
  const regionNow = useRef(regionMessage);
  useLayoutEffect(() => {
    regionNow.current = regionMessage;
  }, [regionMessage]);
  const saidForError = useRef('');
  const dropRereadError = useCallback(() => {
    setRereadError(null);
    if (saidForError.current !== '' && regionNow.current === saidForError.current) clearRegion();
    saidForError.current = '';
  }, [clearRegion]);
  // FE-R1 R-15a: a refresh the page owes because a save's re-read swapped.
  const [takeoverRefreshGen, setTakeoverRefreshGen] = useState(0);

  const [deleting, setDeleting] = useState(false);
  // A 204 here outranks an older reading: if the re-read after it fails, the role is still treated as deleted (no Delete
  // role, a read-only list) until a reading that is not dropped says otherwise.
  const [deletedHere, setDeletedHere] = useState(false);
  // Two keys (H-1), each raised when the role turns from live to deleted, never on a restore (a restore turns the list
  // editable without a remount). `restoreKey` empties an earlier "was restored.", so saved details raise it too; `listKey` drops unsaved ticks, which the
  // read-only list would show as the deleted role's permissions. The turn is the 204 itself (H-2), or a reading that
  // finds the role deleted. `listKey` is not raised when that reading is the checklist's own Save's: its ticks are the
  // saved codes, and it must stay mounted to say so and to report `onSaved`.
  const [restoreKey, setRestoreKey] = useState(0);
  const [listKey, setListKey] = useState(0);
  // The stamp rule (WarehousePage has it in full): a reading carries the stamp taken when it was asked for, and one older
  // than what is on screen is dropped. A 204 raises what is on screen to the delete's re-read stamp, even when that re-read
  // fails (the 204 floor). A Save or Restore sent before the 204 is also silenced after it (`sentAsOf` against the floor).
  // Unlike there, a commit does not clear the region error (its Retry may still owe a refresh, R-15).
  const stamps = useRef(0);
  const committedAsOf = useRef(0);
  const deletedAsOf = useRef(0);
  // The stamps of the reading on screen (never a floor) and of the last failure the region error stands for.
  const shownAsOf = useRef(0);
  const erroredAsOf = useRef(0);
  // What was last committed, for the delete's sentence: never the render the dialog was opened in.
  const committedName = useRef(initial.role.name);
  const committedArchived = useRef(initial.role.archived_at !== null);
  const stamp = useCallback(() => ++stamps.current, []);
  const commitRole = useCallback(
    async (r: Role, asOf: number, o: { sentAsOf?: number; ownSave?: boolean } = {}) => {
      if (asOf < committedAsOf.current) return;
      if (o.sentAsOf !== undefined && o.sentAsOf < deletedAsOf.current) return;
      const turnedDeleted = r.archived_at !== null && !committedArchived.current;
      committedAsOf.current = asOf;
      shownAsOf.current = asOf;
      committedName.current = r.name;
      committedArchived.current = r.archived_at !== null;
      setDeletedHere(false);
      if (turnedDeleted) {
        setRestoreKey((k) => k + 1);
        if (!o.ownSave) setListKey((k) => k + 1);
      }
      await setCommitted(r);
    },
    [setCommitted],
  );

  /** False when the failure was dropped: something newer is on screen, or the write was sent before the person's own Delete. */
  const failed = useCallback((f: ReadFailure, asOf: number, sentAsOf?: number): boolean => {
    if (asOf < committedAsOf.current) return false;
    if (f === 'session-ended') return true;
    if (f === 'forbidden' || f === 'not-found') {
      setSwap(f);
      return true;
    }
    if (sentAsOf !== undefined && sentAsOf < deletedAsOf.current) return false;
    erroredAsOf.current = asOf;
    // After the checklist's own after-save focus, so the region error's heading takes it. Not from someone typing: the page's
    // region says the heading then, after what Save details has just said there.
    setTimeout(() => {
      const typing = typingInTextField();
      setRereadError((cur) => ({ gen: (cur?.gen ?? 0) + 1, cause: f, typing }));
      // Only when it's said here: after an earlier failure the region may still hold that one's words.
      if (typing) {
        saidForError.current = [justSaid.current, headingFor(f)].filter(Boolean).join(' ');
        announce(saidForError.current);
      }
      justSaid.current = '';
    }, 0);
    return true;
  }, [announce]);

  // R-15: a save's re-read that did not show the role. Synchronous, before the action returns `saved` (wired.ts), so
  // `onSaved` reads it set.
  const saveRereadDidNotShow = useCallback(
    (rereadFailed: { current: boolean }, f: ReadFailure, asOf: number, sentAsOf?: number) => {
      // Dropped: a newer reading, which holds this save, is on screen, so nothing is owed.
      if (!failed(f, asOf, sentAsOf)) return;
      // The save is in: a reading sent before its re-read is older than it, and must not replace it.
      committedAsOf.current = Math.max(committedAsOf.current, asOf);
      rereadFailed.current = true;
      // The UpdateRole 200 changed the Roles list (wired.ts calls this only after it): refresh after the swap commits.
      if (f === 'forbidden' || f === 'not-found') setTakeoverRefreshGen((g) => g + 1);
    },
    [failed],
  );
  // One role save is out at a time, so neither one's reading can put back what the other changed. A second press is refused
  // with a sentence: nothing waits unseen, and the typing, the ticks and the button stay. Delete role is not held back.
  const saving = useRef(false);
  const alone = useCallback(async <T,>(send: () => Promise<T>): Promise<T | typeof OTHER_SAVE_OUT> => {
    if (saving.current) return OTHER_SAVE_OUT;
    saving.current = true;
    try {
      return await send();
    } finally {
      saving.current = false;
    }
  }, []);
  // The wiring is built when an action runs, not during render: it reads and writes the stamp refs (react-hooks/refs).
  // Each action first empties the page's region, so "… was deleted." never stays beside what the next one says.
  const save = useCallback<SaveRoleAction>(
    (codes) => {
      return alone(() => {
        saveRereadFailed.current = false;
        clearRegion();
        return roleSave({ caller, id, stamp, setRole: (r, asOf = 0) => commitRole(r, asOf, { ownSave: true }), onRereadFailed: (f, asOf = 0, sentAsOf) => saveRereadDidNotShow(saveRereadFailed, f, asOf, sentAsOf) })(codes);
      });
    },
    [caller, id, stamp, commitRole, saveRereadDidNotShow, clearRegion, alone],
  );
  const saveDetails = useCallback<SaveRoleDetailsAction>(
    (changes) => {
      return alone(() => {
        detailsRereadFailed.current = false;
        clearRegion();
        return roleDetailsSave({ caller, id, stamp, setRole: (r, asOf = 0, sentAsOf) => commitRole(r, asOf, { sentAsOf }), onRereadFailed: (f, asOf = 0, sentAsOf) => saveRereadDidNotShow(detailsRereadFailed, f, asOf, sentAsOf) })(changes);
      });
    },
    [caller, id, stamp, commitRole, saveRereadDidNotShow, clearRegion, alone],
  );
  const restoreRole = useCallback<RestoreRoleAction>(() => {
    clearRegion();
    return roleRestore({ caller, id, stamp, setRole: (r, asOf = 0, sentAsOf) => commitRole(r, asOf, { sentAsOf }), onRereadFailed: (f, asOf = 0, sentAsOf) => void failed(f, asOf, sentAsOf) })();
  }, [caller, id, stamp, commitRole, failed, clearRegion]);
  // On the 204, before the delete's re-read is sent (H-2): the floor, and both keys unless the role was read deleted already.
  const onDeleted = useCallback((s: number) => {
    committedAsOf.current = Math.max(committedAsOf.current, s);
    deletedAsOf.current = s;
    if (!committedArchived.current) {
      setRestoreKey((k) => k + 1);
      setListKey((k) => k + 1);
    }
    committedArchived.current = true;
    setDeletedHere(true);
  }, []);
  const remove = useCallback(
    () => {
      // This reading is the role as the page now shows it, so an earlier region error goes with it.
      const setRole = (r: Role, asOf = 0) => {
        dropRereadError();
        return commitRole(r, asOf);
      };
      return roleDelete({ caller, id, stamp, setRole, onRereadFailed: (f, asOf = 0) => void failed(f, asOf), onDeleted })();
    },
    [caller, id, stamp, commitRole, failed, onDeleted, dropRereadError],
  );
  // Cache invalidation only (never the commit signal): after Back, the Archived list must not show this role (restore)
  // and the Roles list must not show its old permissions count (save, R-15). One call per event; any call clears `owed`.
  const refreshRouterCache = useCallback(() => {
    refreshOwed.current = false;
    router.refresh();
  }, [router]);
  // R-15: the checklist's saved message is on screen. Refresh now if the re-read was shown, else owe it to Retry.
  const onSaved = useCallback(() => {
    if (saveRereadFailed.current) refreshOwed.current = true;
    else refreshRouterCache();
  }, [refreshRouterCache]);

  // Not while the person is typing in a text field: an answer that arrives then must not take the next keys.
  const focusHeading = useCallback(() => {
    if (!typingInTextField()) h1.current?.focus();
  }, []);
  // Save details answered `saved`: focus, then speak, then refresh the router cache (the list's name, the page title) under
  // R-15's rule. Nothing after the person's own Delete, whose sentence, focus and refresh stand.
  const onDetailsSaved = useCallback(
    (sentence: string, sentAsOf: number) => {
      if (sentAsOf < deletedAsOf.current) return;
      // An earlier "… was restored." may name the role as it was called before.
      setRestoreKey((k) => k + 1);
      focusHeading();
      announce(sentence);
      if (detailsRereadFailed.current) {
        refreshOwed.current = true;
        justSaid.current = sentence;
      } else refreshRouterCache();
    },
    [announce, refreshRouterCache, focusHeading],
  );

  // FE-R1 R-15a: after the commit that shows the swap page (above the swap returns: hook order).
  useEffect(() => {
    if (takeoverRefreshGen > 0) refreshRouterCache();
    // Once per takeover only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [takeoverRefreshGen]);

  // After a 204 `roleDelete` has already committed the re-read role, or told the page the re-read failed. FE-D1: commit the
  // close, focus the h1 (the opener is gone with the live state), speak, refresh the router cache once. The refresh is the
  // literal call the R10-8 check looks for, so what is owed is cleared here (M-2). Any other close after an answer re-reads
  // the role, so the page under the dialog is the server's: an interrupted press may have deleted it.
  const closeDelete = async ({ deleted, reread }: { deleted: boolean; reread: boolean }) => {
    flushSync(() => setDeleting(false));
    if (deleted) {
      h1.current?.focus();
      announce(committedArchived.current ? DELETE_ROLE.after(committedName.current) : DELETE_ROLE.afterRestored(committedName.current));
      refreshOwed.current = false;
      router.refresh();
      return;
    }
    if (!reread) return;
    const mine = stamp();
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadRole(readOf(caller), id, d.signal);
    d.cancel();
    if (committedAsOf.current > mine) return;
    if (r.kind === 'ok') {
      await commitRole(r.role, mine);
      dropRereadError();
      // The role was deleted after all: the button the dialog returned focus to is gone.
      if (r.role.archived_at !== null) h1.current?.focus();
      if (r.role.archived_at !== null || refreshOwed.current) refreshRouterCache();
    } else failed(r.kind, mine);
  };

  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const mine = stamp();
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadRole(readOf(caller), id, d.signal);
    d.cancel();
    setRetrying(false);
    if (committedAsOf.current > mine) {
      // Dropped. If that is for a newer reading, on screen (not a floor), and nothing has failed since, what is shown is up
      // to date and the error goes.
      if (shownAsOf.current === committedAsOf.current && erroredAsOf.current < shownAsOf.current) {
        // Focus only if it would be lost with the error: the error may be gone already, and the person elsewhere.
        const at = document.activeElement;
        if (at === null || at === document.body || errorBox.current?.contains(at)) h1.current?.focus();
        dropRereadError();
        if (refreshOwed.current) refreshRouterCache();
      }
      return;
    }
    if (r.kind === 'ok') {
      await commitRole(r.role, mine);
      // Live: "… was deleted." must not stay in the page's region beside it.
      if (r.role.archived_at === null) clearRegion();
      // Not when a re-read has failed since this one was asked for: that error is about something newer.
      if (erroredAsOf.current < mine) {
        dropRereadError();
        focusHeading();
      }
      if (refreshOwed.current) refreshRouterCache(); // R-15: after the commit that shows the re-read role.
    } else failed(r.kind, mine);
  };

  if (swap === 'forbidden') return <RolesDenied />;
  if (swap === 'not-found') return <RoleNotFound />;

  const showsDeleted = role.archived_at !== null || deletedHere;
  // The form shows the description, so the header does not repeat it.
  const editsDetails = canEdit && !role.is_system && !showsDeleted;
  return (
    <section className={styles.page}>
      <header className={styles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {role.name}
        </h1>
        {canDelete && !role.is_system && !showsDeleted ? (
          <Button variant="destructive" onClick={() => setDeleting(true)}>
            {DELETE_ROLE.action}
          </Button>
        ) : null}
        {!editsDetails && role.description.trim() !== '' ? <p className={styles.subtitle}>{role.description}</p> : null}
      </header>
      {unsure !== null ? <Banner tone="warning" heading={unsure} /> : null}
      {rereadError ? (
        <div ref={errorBox}>
          <RegionError key={rereadError.gen} heading={headingFor(rereadError.cause)} body={ROLE_PAGE.rereadFailed} autoFocus={!rereadError.typing} retrying={retrying} onRetry={() => void retry()} />
        </div>
      ) : null}
      <RoleRestoreActions key={`restore-${restoreKey}`} role={role} canRestore={canRestore} restoreRole={restoreRole} fallbackFocusRef={h1} timeZone={timeZone} onRestored={refreshRouterCache} />
      {editsDetails ? <RoleDetailsForm role={role} save={saveDetails} editCode={gateCode('UpdateRole')} onSaved={onDetailsSaved} /> : null}
      <PermissionChecklist key={`list-${listKey}`} role={role} permissions={initial.permissions} canEdit={canEdit && !showsDeleted} save={save} fallbackFocusRef={h1} onSaved={onSaved} />
      {deleting ? (
        <DeleteDialog
          copy={{ title: DELETE_ROLE.title(role.name), body: DELETE_ROLE.body, confirm: DELETE_ROLE.confirm, cancel: DELETE_ROLE.cancel, close: DELETE_ROLE.close, interrupted: DELETE_ROLE.interrupted(role.name), forbidden: DELETE_ROLE.forbidden }}
          run={remove}
          onDeleteStarted={clearRegion}
          deleteCode={gateCode('DeleteRole')}
          onClose={(o) => void closeDelete(o)}
          fallbackFocusRef={h1}
        />
      ) : null}
      {/* Mounted from first render, and last: the restore's region is the page's first (H-3). */}
      <LiveRegion message={regionMessage} visuallyHidden />
    </section>
  );
}
