'use client';

import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react';
import type { Permission } from '@/lib/api/permissions';
import type { Role } from '@/lib/api/roles';
import { plural } from '@/lib/format/plural';
import { changeCount, holdsChanges } from '@/lib/permissions/checklist';
import type { SaveRoleAction, SaveRoleResult } from '@/lib/permissions/results';
import { CHECKLIST, CHECKLIST_FORBIDDEN, CHECKLIST_INTERRUPTED } from '@/copy/permissionLabels';
import { COULD_NOT_REACH, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PAGE_STATES } from '@/copy/shell';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { typingInTextField } from '@/components/ui/TextField';
import { PermissionBoxes } from './PermissionBoxes';
import type { GroupMode } from './PermissionGroup';
import styles from './PermissionChecklist.module.css';

export interface PermissionChecklistProps {
  /** The served role (`GetRole`). Built-in read-only comes from its `is_system`, never from its name (RED M-9). */
  role: Role;
  /** `ListPermissions`' items, the whole catalogue (`role.view`). `{total}` is its length. */
  permissions: readonly Permission[];
  /** The viewer holds `role.edit` (ST-4c). False: no box is offered; the role's permissions are listed. */
  canEdit: boolean;
  save: SaveRoleAction;
  /** The page's `<h1>`, owned by the route: focus goes there when a save succeeds and the dirty bar goes. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /**
   * Called once per Save answered `saved`, after the saved message is on screen (R-15; restore-role-design.md F-1 L-13).
   * The page decides whether to refresh its router cache then (it knows whether the re-read was shown): cache invalidation
   * only, never the commit signal. Never after a refusal or a failure.
   */
  onSaved?: () => void;
}

interface Notice {
  id: number;
  heading: string;
  body: ReactNode;
}

interface RoleNotice extends Notice {
  /** The role it is about, and the permissions it was raised over. */
  roleId: string;
  key: string;
  /** What a Save whose answer was lost had sent; null on a refusal. */
  sent: ReadonlySet<string> | null;
  /** Other permissions were read since a lost answer. */
  changed: boolean;
  /** On a refusal: the lost answer before it, still open. It comes back when the refusal goes. */
  earlier: RoleNotice | null;
}

const NOTHING_LEFT_OUT: Record<string, string> = {};
const keyOf = (id: string, codes: Iterable<string>) => `${id}|${[...codes].sort().join(',')}`;

/**
 * The banner for a non-success answer, or null for a 401 (R1-4: no in-page copy; the caller navigates to sign-in). A
 * refusal's `message` is the server's sentence, rendered as sent (ST-3, R1-7 step 4); no refusal code is branched on.
 */
function noticeFor(result: Exclude<SaveRoleResult, { kind: 'saved' }>, id: number): Notice | null {
  switch (result.kind) {
    case 'refused':
      return { id, heading: NOT_SAVED, body: result.message !== '' ? result.message : REFUSED_WITHOUT_MESSAGE };
    case 'not-found':
      return { id, heading: NOT_SAVED, body: PAGE_STATES.notFoundInline };
    case 'forbidden':
      return {
        id,
        heading: NOT_SAVED,
        body: (
          <>
            {CHECKLIST_FORBIDDEN.before}
            <em>{CHECKLIST_FORBIDDEN.label}</em>
            {CHECKLIST_FORBIDDEN.after}
          </>
        ),
      };
    case 'session-ended':
      return null;
    case 'unreachable':
      return { id, heading: COULD_NOT_REACH, body: CHECKLIST_INTERRUPTED.body };
    case 'server-error':
      return { id, heading: WENT_WRONG, body: CHECKLIST_INTERRUPTED.body };
  }
}

/**
 * The permission checklist (§5.15; round-6 §2b), props only. The boxes are `PermissionBoxes` (shared with New role); this
 * component keeps the edit state, Save and Discard. Each box's refusal comes only from served `sod_rows` through `completesSplit` (principle 2 (b)). Nothing here
 * reads a role name or a permission-code literal: built-in is the served `is_system`, the margin banner is the served
 * `margin_exposure` of the role as last read or saved (R4-4 L-10), and companions, ceilings and the owner marker are
 * the server's to refuse after the click (banner **Not saved**, server text).
 *
 * State is the ticked set, keyed by the role it was edited from: a new role, or the same role with new codes (a re-read
 * after a save), drops it in render, for good (RED M-8's reset; FE-R71) — an unchanged re-read keeps the edits.
 */
export function PermissionChecklist({ role, permissions, canEdit, save, fallbackFocusRef, onSaved }: PermissionChecklistProps) {
  const [saved, setSaved] = useState<{ for: Role; role: Role } | null>(null);
  // The role as last read or saved. A save's 200 counts until the caller passes a re-read role.
  const current = saved && saved.for === role ? saved.role : role;
  const savedCodes = current.permission_codes;
  const key = keyOf(current.id, savedCodes);

  const [edit, setEdit] = useState<{ key: string; ticked: Set<string> } | null>(null);
  const [leftOut, setLeftOut] = useState<{ key: string; byModule: Record<string, string> }>({ key: '', byModule: {} });
  // Ticks belong to the permissions they were made over. Once others are on screen they are forgotten, not only hidden: if the
  // earlier permissions come back, the ticks must not return with them and undo a colleague's change unnoticed.
  if (edit !== null && edit.key !== key) setEdit(null);
  if (leftOut.key !== '' && leftOut.key !== key) setLeftOut({ key: '', byModule: {} });
  // Read mode always lists the served permissions, never ticks left from editing.
  const ticked = useMemo(() => (canEdit && edit && edit.key === key ? edit.ticked : new Set(savedCodes)), [canEdit, edit, key, savedCodes]);
  const [busy, setBusy] = useState(false);
  // A refusal is about the permissions it was raised over (`key`) and goes with them. A lost answer keeps what was `sent`: it ends
  // when those codes are read, because the save is then known to have worked; once any others are on screen (`changed`) it can only
  // say that we can't tell, for good. A notice that comes back keeps the `id` on screen, so it doesn't take the focus.
  const [notice, setNotice] = useState<RoleNotice | null>(null);
  if (notice !== null && (notice.roleId !== current.id || (notice.sent !== null && keyOf(current.id, notice.sent) === key))) setNotice(null);
  else if (notice !== null && !notice.changed && notice.key !== key) {
    const lost = notice.sent === null ? notice.earlier : notice;
    setNotice(lost === null ? null : { ...lost, id: notice.id, changed: true });
  }
  // Said in place of "They're still here" as soon as that is no longer so.
  const unsure = notice === null || notice.sent === null ? null : notice.changed ? CHECKLIST_INTERRUPTED.changedSince : holdsChanges(savedCodes, notice.sent, ticked) ? null : CHECKLIST_INTERRUPTED.notHeld;
  const noticeBody = unsure ?? notice?.body ?? null;
  const keyNow = useRef(key);
  useLayoutEffect(() => {
    keyNow.current = key;
  }, [key]);
  const noticeHeading = useRef<HTMLParagraphElement>(null);
  // ux-confirm-b4.md §2.6: the after-save line. Written after the h1 focus, in a layout effect gated on a generation.
  const savedStatus = useLiveRegion();
  const [savedNote, setSavedNote] = useState<{ gen: number; withMargin: boolean } | null>(null);
  const [changedGen, setChangedGen] = useState(0);
  // Scoped by useId (b4-final-red L-4): two checklists on one page never share an id.
  const uid = useId();
  const builtInLineId = `${uid}-role-${role.id}-built-in`;

  // Layout effect: focus moves in the commit that shows the banner, never a task later (b4-step3-progress.md "Flake").
  const noticeId = notice?.id ?? null;
  useLayoutEffect(() => {
    if (noticeId !== null) noticeHeading.current?.focus();
  }, [noticeId]);
  // Focus is on the heading, or somewhere else by now, so a change of the notice's words is said once, in a region of its own.
  // Not while a save is out: one that works reads the role again before it answers, and "we can't tell" would be said first.
  const noticeStatus = useLiveRegion();
  const { announce: sayNotice } = noticeStatus;
  useLayoutEffect(() => {
    sayNotice(busy ? '' : (unsure ?? ''));
  }, [busy, unsure, noticeId, sayNotice]);
  const savedGen = savedNote?.gen ?? null;
  useLayoutEffect(() => {
    if (savedGen === null || !savedNote) return;
    if (!typingInTextField()) fallbackFocusRef.current?.focus();
    savedStatus.announce(CHECKLIST.savedAnnouncement(savedNote.withMargin));
    // After the announcement, so the report's effect runs in the commit that shows it (F-1 L-13, T-21; R-15 §2.1).
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setChangedGen((g) => g + 1);
    // Runs once per successful save only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedGen]);

  // R-15: after the commit that put the saved message on screen; the page decides whether to refresh its router cache.
  useEffect(() => {
    if (changedGen > 0) onSaved?.();
    // Once per successful save only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [changedGen]);

  const mode: GroupMode = !canEdit ? 'read' : current.is_system ? 'built-in' : 'edit';
  const editable = mode === 'edit';
  const inCatalogue = permissions.filter((p) => ticked.has(p.code)).length;
  const changes = changeCount(savedCodes, ticked);
  const dirty = editable && changes > 0;

  const write = (next: Set<string>, byModule: Record<string, string> = {}) => {
    setEdit({ key, ticked: next });
    setLeftOut({ key, byModule });
    // §2.6 (M-4): the saved sentence never stays beside a dirty bar or after Discard.
    savedStatus.clear();
    // With nothing left to save, a refusal is over; a lost answer before it isn't.
    if (changeCount(savedCodes, next) === 0) setNotice((n) => (n?.earlier ? { ...n.earlier, id: n.id } : n));
  };
  const discard = () => {
    write(new Set(savedCodes));
    // A lost answer stays open whatever happens to the ticks here: the server may hold them.
    setNotice((n) => (n?.sent ? n : null));
  };
  const onSave = async () => {
    if (busy) return;
    // §2.6 (M-4): empty at save start, so a second save in a row is announced too.
    savedStatus.clear();
    const marginBefore = current.margin_exposure;
    setBusy(true);
    let result: SaveRoleResult;
    try {
      result = await save([...ticked].sort());
    } catch {
      result = { kind: 'unreachable' };
    }
    setBusy(false);
    if (result.kind === 'saved') {
      setSaved({ for: role, role: result.role });
      setNotice(null);
      setLeftOut({ key: '', byModule: {} });
      setSavedNote((cur) => ({ gen: (cur?.gen ?? 0) + 1, withMargin: !marginBefore && result.role.margin_exposure }));
      return;
    }
    const next = noticeFor(result, (notice?.id ?? 0) + 1);
    // A lost answer is about the ticks that were sent; a refusal is news whatever was read meanwhile.
    const lost = result.kind === 'unreachable' || result.kind === 'server-error';
    if (!next) return;
    const about = { ...next, roleId: current.id, key: lost ? key : keyNow.current, sent: lost ? new Set(ticked) : null, changed: false };
    setNotice((n) => ({ ...about, earlier: lost ? null : n?.sent ? n : (n?.earlier ?? null) }));
  };

  return (
    <div className={styles.checklist}>
      <div className={styles.header}>
        {current.is_system ? (
          <>
            <Chip tone="neutral">{CHECKLIST.builtInChip}</Chip>
            <p id={builtInLineId} className={styles.builtInLine}>
              {CHECKLIST.builtInLine}
            </p>
          </>
        ) : null}
        <span className={styles.total}>{CHECKLIST.headerCount(inCatalogue, permissions.length)}</span>
      </div>

      {notice && noticeBody !== null ? (
        <Banner tone="danger" live="none" heading={notice.heading} ref={noticeHeading}>
          <p>{noticeBody}</p>
        </Banner>
      ) : null}
      {current.margin_exposure ? <Banner tone="warning" live="none" heading={CHECKLIST.margin} /> : null}

      <PermissionBoxes
        permissions={permissions}
        ticked={ticked}
        mode={mode}
        busy={busy}
        builtInLineId={builtInLineId}
        leftOut={leftOut.key === key ? leftOut.byModule : NOTHING_LEFT_OUT}
        onChange={write}
      />

      {dirty ? (
        <div className={styles.dirtyBar}>
          <span className={styles.changeCount}>{plural(changes, CHECKLIST.changes)}</span>
          <Button onClick={discard}>{CHECKLIST.discard}</Button>
          <Button variant="primary" loading={busy} onClick={() => void onSave()}>
            {CHECKLIST.save}
          </Button>
        </div>
      ) : null}
      {/* Always mounted (restore-role-design.md R1 M-5): a restore turns a read-only list editable without a new node. */}
      <LiveRegion message={savedStatus.message} className={styles.status} />
      <LiveRegion message={noticeStatus.message} visuallyHidden />
    </div>
  );
}
