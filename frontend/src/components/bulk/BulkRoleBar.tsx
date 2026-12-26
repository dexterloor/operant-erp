'use client';

import { useState } from 'react';
import { flushSync } from 'react-dom';
import { UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { BULK, BULK_ALREADY_SENT, BULK_ROLE } from '@/copy/bulk';
import type { BulkRoleRun, RolesGiven } from '@/lib/bulk/roles';
import { isOverCap } from '@/lib/bulk/selection';
import { askOrder, eligible, type Candidate } from '@/lib/roles/bulkOffer';
import { BulkRoleDialog, type BulkRoleDialogProps, type RoleRequest } from './BulkRoleDialog';
import type { BulkBarView } from './useBulkSelection';
import styles from './Bulk.module.css';

export interface BulkRoleBarProps extends BulkBarView<Candidate> {
  viewerId: string;
  /** The most people one request may name, as served. */
  maxMembers: number;
  /** A run for one dialog (`bulkRoleRun`): called at each press, never kept for the next. */
  newRun: () => BulkRoleRun;
  loadRoles: BulkRoleDialogProps['loadRoles'];
  /** Somebody was given the role, or may have been: what the server rendered of the page is out of date. */
  onMayHaveChanged: () => void;
}

/**
 * The Users list's bar: "{n} selected" · **Give a role** · **Clear selection**. The dialog it opens is rendered whatever is
 * ticked, because the list can be read again behind it. After a result, and after Cancel when a try had no answer, the order is
 * the bulk bar's: close, focus the list's heading, speak, then read the list again.
 */
export function BulkRoleBar({ bulk, items, listBusy, onReread, fallbackFocusRef, viewerId, maxMembers, newRun, loadRoles, onMayHaveChanged }: BulkRoleBarProps) {
  const [asked, setAsked] = useState<RoleRequest | null>(null);
  const count = bulk.count;
  const ticked = items.filter((p) => bulk.isSelected(p.id));
  const reason = isOverCap(count, maxMembers) ? BULK_ROLE.capReason(maxMembers) : eligible(ticked, viewerId).length === 0 ? BULK_ROLE.nobodyEligible : undefined;

  const open = () => {
    bulk.clearNotice();
    // Emptied before a new message can be the same one, so it is announced again.
    bulk.live.clear();
    setAsked({ ids: bulk.selected, people: ticked, viewerId, askAbout: askOrder(items, viewerId), run: newRun() });
  };
  /** The dialog is modal, so no tick is newer than the ones it was opened with. */
  const close = () => {
    flushSync(() => {
      setAsked(null);
      bulk.clear();
    });
    fallbackFocusRef.current?.focus();
  };

  const given = ({ requested, applied, marginExposure }: RolesGiven, role: string) => {
    close();
    bulk.live.announce(
      [BULK_ROLE.given(applied, requested, role), applied < requested ? BULK_ROLE.remainder : '', marginExposure && applied > 0 ? BULK_ROLE.marginAfter : ''].filter((s) => s !== '').join(' '),
    );
    onReread();
    if (applied > 0) onMayHaveChanged();
  };
  const alreadySent = () => {
    close();
    bulk.showNotice({ heading: BULK_ALREADY_SENT.heading, body: BULK_ALREADY_SENT.body, focus: false, tone: 'info', scopeKey: null });
    onReread();
    onMayHaveChanged();
  };
  const cancelled: BulkRoleDialogProps['onCancel'] = (unsure) => {
    if (unsure === null) {
      setAsked(null);
      return;
    }
    close();
    bulk.showNotice({ heading: unsure.heading, body: BULK_ROLE.cancelledUnsure(unsure.role), focus: false, tone: 'danger', scopeKey: null });
    onReread();
    onMayHaveChanged();
  };

  return (
    <>
      {count > 0 ? (
        <section role="region" aria-label={BULK.barRegion} className={styles.bar}>
          <span className={styles.count}>{BULK.selected(count)}</span>
          <Button size="sm" icon={<UserPlus aria-hidden="true" width={16} height={16} strokeWidth={1.5} />} unavailableReason={reason} loading={listBusy} onClick={open}>
            {BULK_ROLE.action}
          </Button>
          <Button
            size="sm"
            variant="tertiary"
            onClick={() => {
              bulk.clear();
              bulk.clearNotice();
              fallbackFocusRef.current?.focus();
            }}
          >
            {BULK.clearSelection}
          </Button>
        </section>
      ) : null}
      {asked !== null ? <BulkRoleDialog request={asked} loadRoles={loadRoles} onGiven={given} onAlreadySent={alreadySent} onCancel={cancelled} fallbackFocusRef={fallbackFocusRef} /> : null}
    </>
  );
}
