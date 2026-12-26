'use client';

import { useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { BulkRoleBar } from '@/components/bulk/BulkRoleBar';
import { ExportButton } from '@/components/exports/ExportButton';
import { DateTime } from '@/components/ui/DateTime';
import { PERSON, USERS_LIST } from '@/copy/people';
import { ROLE_PROPOSALS } from '@/copy/roles';
import type { User } from '@/lib/api/users';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type Read } from '@/lib/bff/reads';
import { bulkMaxIds } from '@/lib/bff/surface';
import { bulkRoleRun } from '@/lib/bulk/roles';
import { formatList } from '@/lib/format/lists';
import { loadUsers, usersQuery, type UsersLoad } from '@/lib/people/load';
import { loadOffered } from '@/lib/roles/bulkOffer';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import { ArchivableList, ArchivedToggle, searchEmptyStates, type Column, type HeaderView, type ListLoad } from '../../ArchivableList';
import { useArchivedAddress } from '../../useArchivedAddress';
import styles from '../../Lists.module.css';
import { PeopleDenied } from './PeopleStates';

export { SEARCH_SETTLE_MS } from '../../ArchivableList';

/** C5-1: the live view has no empty state (the viewer is always a live row). */
export const EMPTY = searchEmptyStates({ ...USERS_LIST, noneLive: null });
const ARCHIVED_VIEW = { order: 'newest-deleted-first', caption: USERS_LIST.archivedOrder, rows: 'plain' } as const;

/** The server's `q` is a case-insensitive prefix of the email (UserReader.php); the client lower-cases the same way. */
const matches = (u: User, lowerQ: string) => u.email.toLowerCase().startsWith(lowerQ);
const asList = (r: UsersLoad): ListLoad<User> => (r.kind === 'ok' ? { kind: 'ok', items: r.users } : r);
const load = async (read: Read, archived: boolean, signal: AbortSignal) => asList(await loadUsers(read, archived, signal));

/**
 * Add person (add-person-design.md D-2): with the create's codes, the live view's header shows **Add person**, a link to
 * `/admin/users/new`, before **Archived** (the `CustomersList` precedent). The Archived view shows the same toggle the list
 * shows by default, pressed. With the proposals list's codes, **Role proposals** follows it (role-requests-design.md Revision 1),
 * with no number. Without either the list keeps its default header.
 */
export const headerFor = (canCreate: boolean, canSeeProposals: boolean) =>
  function header({ archived, busy, switchTo, viewControlRef }: HeaderView) {
    const toggle = <ArchivedToggle ref={viewControlRef} archived={archived} busy={busy} onClick={() => switchTo(!archived)} label={USERS_LIST.archived} />;
    return (canCreate || canSeeProposals) && !archived ? (
      <>
        {canCreate ? <Link href="/admin/users/new">{USERS_LIST.addPerson}</Link> : null}
        {canSeeProposals ? <Link href="/admin/users/role-proposals">{ROLE_PROPOSALS.heading}</Link> : null}
        {toggle}
      </>
    ) : (
      toggle
    );
  };

export interface UsersListProps {
  /** The first render's ListUsers answer (the view `initialArchived` names). A 401 and a 403 never reach here: the server page handles them. */
  initial: UsersLoad;
  /** The view `initial` holds, from the address (b3b-followup C-4). */
  initialArchived?: boolean;
  viewerId: string;
  /** The viewer holds the create's codes (read by the server page from the contract): the live view offers Add person. */
  canCreate?: boolean;
  /** The viewer holds the proposals list's codes: the live view links to it. */
  canSeeProposals?: boolean;
  /** The viewer may give one role to several people: the live view has checkboxes and their bar. */
  canGiveRoles?: boolean;
}

/**
 * `/admin/users` (ux-copy-b3b.md C5-1): Name · Email · Roles · Status live; Name · Email · Deleted on archived (a deleted
 * person holds no roles, E-15g). The live view has no empty state: the viewer is always a live row. With `canGiveRoles`, people
 * ticked in the live view can be given one role together (`BulkRoleBar`).
 */
export function UsersList({ initial, initialArchived = false, viewerId, canCreate = false, canSeeProposals = false, canGiveRoles = false }: UsersListProps) {
  const header = useMemo(() => (canCreate || canSeeProposals ? headerFor(canCreate, canSeeProposals) : undefined), [canCreate, canSeeProposals]);
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const router = useRouter();
  const loadRoles = async (personId: string) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.reread);
    try {
      return await loadOffered(readOf(caller), personId, deadline.signal);
    } finally {
      deadline.cancel();
    }
  };
  const onViewLoaded = useArchivedAddress();
  const columns = (archived: boolean): Column<User>[] => [
    { header: USERS_LIST.name, cell: (u) => <Link href={`/admin/users/${u.id}`} prefetch={false}>{u.id === viewerId ? PERSON.ownName(u.display_name) : u.display_name}</Link> },
    { header: USERS_LIST.email, cell: (u) => u.email },
    ...(archived
      ? [{ header: PERSON.deletedOnColumn, cell: (u: User) => (u.archived_at !== null ? <DateTime value={u.archived_at} form="date" timeZone={timeZone} /> : null) }]
      : [
          { header: USERS_LIST.roles, cell: (u: User) => (u.roles.length > 0 ? formatList(u.roles.map((r) => r.name)) : USERS_LIST.noRoles) },
          {
            header: USERS_LIST.status,
            // add-person-design.md D-8: a second line only where the served value is exactly false (absent claims nothing).
            cell: (u: User) => (
              <>
                {u.is_active ? USERS_LIST.active : USERS_LIST.switchedOff}
                {u.has_password === false ? (
                  <>
                    <br />
                    <span className={styles.muted}>{USERS_LIST.noPasswordYet}</span>
                  </>
                ) : null}
              </>
            ),
          },
        ]),
  ];
  return (
    <ArchivableList
      initial={asList(initial)}
      initialArchived={initialArchived}
      onViewLoaded={onViewLoaded}
      load={load}
      matches={matches}
      columns={columns}
      copy={USERS_LIST}
      header={header}
      tools={({ ready, archived, q }) => <ExportButton caller={caller} list="ListUsers" query={usersQuery(archived, q)} ready={ready} />}
      empty={EMPTY}
      archivedView={ARCHIVED_VIEW}
      denied={<PeopleDenied />}
      bulk={{
        offered: canGiveRoles,
        // Names repeat, so the email goes with it.
        firstColumn: (u) => `${u.display_name}, ${u.email}`,
        // The refresh is for the page as the server last rendered it, which Back would show again with the old roles.
        bar: (v) => <BulkRoleBar {...v} viewerId={viewerId} maxMembers={bulkMaxIds()} newRun={() => bulkRoleRun(caller)} loadRoles={loadRoles} onMayHaveChanged={() => router.refresh()} />,
      }}
    />
  );
}
