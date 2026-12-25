'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { documentHasArrived } from '@/components/shell/DocumentArrival';
import { Chip } from '@/components/ui/Chip';
import { DateTime } from '@/components/ui/DateTime';
import { PERSON } from '@/copy/people';
import { ROLE_PROPOSALS, WAITING } from '@/copy/roles';
import type { PageRequest, Read } from '@/lib/bff/reads';
import { formatDateTime } from '@/lib/format/dates';
import { loadOpenProposals, type OpenProposal, type OpenProposalsLoad } from '@/lib/roles/load';
import { ArchivableList, type ArchivableListHandle, type Column, type EmptyState, type PagedLoad, type Paging } from '../../../ArchivableList';
import { useViewerTimeZone } from '../../../BffProvider';
import listStyles from '../../../Lists.module.css';
import { RoleProposalsDenied } from './RoleProposalsStates';

export interface RoleProposalsListProps {
  /** The first page, read on the server. */
  initial: OpenProposalsLoad;
  viewerId: string;
  /** The viewer holds `GetUser`'s codes. */
  canOpenPerson: boolean;
  /** `managesRolesAsOwner`, worked out on the server. */
  isOwner: boolean;
}

const asPaged = (r: OpenProposalsLoad): PagedLoad<OpenProposal> => r;
const COPY = { heading: ROLE_PROPOSALS.heading, archived: '', loadFailed: ROLE_PROPOSALS.loadFailed, shown: ROLE_PROPOSALS.shown };
const EMPTY: EmptyState = () => ({ heading: ROLE_PROPOSALS.none, actions: <p className={listStyles.emptyBody}>{ROLE_PROPOSALS.noneBody}</p> });

/**
 * The open role proposals, newest first (role-requests-design.md Revision 1). It only lists them: every decision is made on the
 * person's page. Expired is the served `is_expired`; no clock is read. The viewer's own name isn't a link unless they are an
 * owner, since nobody else has anything to do about it on their own page.
 */
export function RoleProposalsList({ initial, viewerId, canOpenPerson, isOwner }: RoleProposalsListProps) {
  const timeZone = useViewerTimeZone();
  const list = useRef<ArchivableListHandle>(null);
  // Whether the page last read has rows: with none there is no person to open, so what to do there isn't said.
  const [hasRows, setHasRows] = useState(initial.kind === 'ok' && initial.items.length > 0);
  const load = useCallback(async (read: Read, _archived: boolean, page: PageRequest, signal: AbortSignal) => {
    const r = await loadOpenProposals(read, page, signal);
    if (r.kind === 'ok') setHasRows(r.items.length > 0);
    return asPaged(r);
  }, []);

  // Going back to this page may show the rows it held before a decision, so a visit from another page reads them once more. The
  // timer lets the list mount first, and a second run of this effect cancels the first one's read.
  useEffect(() => {
    if (!documentHasArrived()) return;
    const t = setTimeout(() => void list.current?.reread(), 0);
    return () => clearTimeout(t);
  }, []);

  const nameOf = (who: OpenProposal['user']) => (who.id === viewerId ? PERSON.ownName(who.display_name) : who.display_name);
  const columns: Column<OpenProposal>[] = [
    {
      header: ROLE_PROPOSALS.person,
      cell: (p) => {
        const own = p.user.id === viewerId;
        return (
          <>
            {canOpenPerson && (!own || isOwner) ? <Link href={`/admin/users/${p.user.id}`} prefetch={false}>{nameOf(p.user)}</Link> : nameOf(p.user)}
            {own && !p.is_expired ? (
              <>
                <br />
                <span className={listStyles.muted}>{ROLE_PROPOSALS.notYourself}</span>
              </>
            ) : null}
          </>
        );
      },
    },
    { header: ROLE_PROPOSALS.role, cell: (p) => p.role.name },
    { header: ROLE_PROPOSALS.proposedBy, cell: (p) => nameOf(p.proposed_by) },
    { header: ROLE_PROPOSALS.proposedOn, cell: (p) => <DateTime value={p.proposed_at} form="date" timeZone={timeZone} /> },
    {
      header: ROLE_PROPOSALS.expires,
      cell: (p) =>
        p.is_expired ? (
          <>
            <Chip tone="warning">{WAITING.expiredChip}</Chip>
            <br />
            {WAITING.expired}
            <DateTime value={p.expires_at} form="date-time" timeZone={timeZone} />
          </>
        ) : (
          <DateTime value={p.expires_at} form="date-time" timeZone={timeZone} />
        ),
    },
  ];
  const paging: Paging<OpenProposal> = {
    pager: () => ({ previous: WAITING.newer, next: WAITING.older }),
    // Never called with no rows.
    pageShown: (rows) => ROLE_PROPOSALS.pageShown(rows.length, formatDateTime(rows[0]!.proposed_at, timeZone), formatDateTime(rows[rows.length - 1]!.proposed_at, timeZone)),
    noMore: () => ROLE_PROPOSALS.noMore,
  };
  return (
    <ArchivableList
      controller={list}
      paging={paging}
      initial={asPaged(initial)}
      load={load}
      search={false}
      columns={() => columns}
      copy={COPY}
      empty={EMPTY}
      notice={() => (
        <>
          <p className={listStyles.muted}>{ROLE_PROPOSALS.noAccessYet}</p>
          {hasRows ? <p className={listStyles.muted}>{isOwner ? ROLE_PROPOSALS.ownerLine : ROLE_PROPOSALS.otherLine}</p> : null}
        </>
      )}
      denied={<RoleProposalsDenied />}
    />
  );
}
