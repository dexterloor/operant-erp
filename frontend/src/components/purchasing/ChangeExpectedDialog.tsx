'use client';

import { useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { COULD_NOT_REACH, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CHANGE_EXPECTED, EXPECTED_DATE, PURCHASE_ORDER_PAGE, PURCHASING_FORBIDDEN } from '@/copy/purchasing';
import { PAGE_STATES } from '@/copy/shell';
import type { PurchaseOrder } from '@/lib/api/purchasing';
import { dayOf, formatDay, instantOfDay, isWorkingDay } from '@/lib/format/dates';
import { isAwaitingDelivery, type ChangeExpectedResult } from '@/lib/purchasing/results';
import { ExpectedDateField } from './ExpectedDate';
import styles from './Purchasing.module.css';

export interface ChangeExpectedDialogProps {
  /** The order as the page shows it when the dialog opens. A later one from the page is ignored. */
  order: PurchaseOrder;
  /** Sends the day and the version it was chosen against. A throw is `unreachable`. */
  run: (expectedAt: string | null, version: number) => Promise<ChangeExpectedResult>;
  /** `gateCode('ChangePurchaseOrderExpectedDate')`, for the permission's name on a 403. */
  changeCode: string | null;
  /** Called once: with `saved` after a success; otherwise after Go back, Close or Escape. `reread`: something was answered or lost. */
  onClose: (o: { saved: PurchaseOrder | null; reread: boolean }) => void;
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called before each request. */
  onChangeStarted?: () => void;
}

/** What the person read: every word here and the version sent come from one order, and are only ever replaced together. */
interface Snapshot {
  number: string;
  supplier: string;
  /** '' for no day. */
  day: string;
  version: number;
}

const snapshotOf = (o: PurchaseOrder): Snapshot => ({ number: o.order_number, supplier: o.supplier.name, day: o.expected_at === null ? '' : dayOf(o.expected_at), version: o.version });

interface Notice {
  gen: number;
  tone: 'danger' | 'warning';
  heading: string;
  body: ReactNode;
}

/**
 * Changes or clears the day an approved or partly received order is expected (docs/session13/supplier-delay-design.md §14). The
 * page may read the order again behind it; nothing here follows. When the server says that the order changed, the whole snapshot
 * is replaced by the order just read and the chosen day stays, so the next Save names what is now on screen. An order that is no
 * longer awaiting goods leaves Close only, with the day it holds: an earlier press whose answer was lost may have saved it, so
 * nothing here says that it didn't. From a lost answer until the order is read again (`lost`), no answer is headed "Not saved", the
 * day is said to be the one from before the press, and choosing that day again is sent: the earlier press may have moved it. Pressing Save again after a lost answer is safe: the server answers a day the order already
 * holds with the order. Props only; branches on `kind`, never on a code.
 */
export function ChangeExpectedDialog({ order, run, changeCode, onClose, fallbackFocusRef, onChangeStarted }: ChangeExpectedDialogProps) {
  const dateRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const gen = useRef(0);
  const [opened, setOpened] = useState(() => snapshotOf(order));
  const [day, setDay] = useState(opened.day);
  const [half, setHalf] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [lost, setLost] = useState(false);
  /** Only Close is left. `read`: the order was read when that was learned, so what is said of it is current. */
  const [final, setFinal] = useState<'read' | 'unread' | null>(null);
  const [answered, setAnswered] = useState(false);

  const show = (heading: string, body: ReactNode, tone: Notice['tone'] = 'danger') => {
    gen.current += 1;
    setNotice({ gen: gen.current, tone, heading, body });
  };
  const refuse = (sentence: string) => {
    // The error is on the field before the focus is.
    flushSync(() => {
      if (!lost) setNotice(null);
      setError(sentence);
    });
    dateRef.current?.focus();
  };

  const save = async () => {
    if (busy || final !== null) return;
    // Read again here: half a date sends no change event.
    if (half || dateRef.current?.validity.badInput === true) return refuse(EXPECTED_DATE.notWhole);
    if (day === opened.day && !lost) return refuse(day === '' ? CHANGE_EXPECTED.chooseDay : CHANGE_EXPECTED.chooseDifferent);
    if (day !== '' && !isWorkingDay(day)) return refuse(EXPECTED_DATE.year);
    onChangeStarted?.();
    setBusy(true);
    let r: ChangeExpectedResult;
    try {
      r = await run(day === '' ? null : instantOfDay(day), opened.version);
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    setAnswered(true);
    const notSaved = lost ? CHANGE_EXPECTED.earlierUnknown : NOT_SAVED;
    switch (r.kind) {
      case 'saved':
        onClose({ saved: r.order, reread: true });
        return;
      case 'stale': {
        const now = snapshotOf(r.order);
        const held = now.day === '' ? null : formatDay(now.day);
        setOpened(now);
        setLost(false);
        if (isAwaitingDelivery(r.order)) show(CHANGE_EXPECTED.movedOn, CHANGE_EXPECTED.changedMeanwhile(r.order.status, held), 'warning');
        else {
          setFinal('read');
          show(CHANGE_EXPECTED.movedOn, CHANGE_EXPECTED.closedMeanwhile(r.order.status, held), 'warning');
        }
        return;
      }
      case 'changed-since-loaded':
        setFinal('unread');
        show(notSaved, lost ? CHANGE_EXPECTED.reload : PURCHASE_ORDER_PAGE.changedSinceLoaded(opened.number));
        return;
      case 'contention':
        show(notSaved, lost ? CHANGE_EXPECTED.busyThisPress : r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'refused':
        setFinal('unread');
        show(notSaved, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (changeCode !== null ? PERMISSION_LABELS[changeCode]?.label : undefined) ?? '';
        show(
          notSaved,
          <>
            {PURCHASING_FORBIDDEN.before}
            <em>{label}</em>
            {PURCHASING_FORBIDDEN.after}
          </>,
        );
        return;
      }
      case 'not-found':
        setFinal('unread');
        show(notSaved, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        setLost(true);
        show(COULD_NOT_REACH, CHANGE_EXPECTED.interrupted);
        return;
      case 'server-error':
        setLost(true);
        show(WENT_WRONG, CHANGE_EXPECTED.interrupted);
        return;
      case 'session-ended':
        return;
    }
  };

  const held = opened.day === '' ? null : formatDay(opened.day);
  const dismiss = () => onClose({ saved: null, reread: answered });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) dismiss();
      }}
      title={CHANGE_EXPECTED.title(opened.number)}
      description={
        <>
          {final === 'unread' ? null : <p>{lost ? CHANGE_EXPECTED.before(held) : CHANGE_EXPECTED.now(held)}</p>}
          {final === null ? <p>{CHANGE_EXPECTED.tellThem(opened.supplier)}</p> : null}
        </>
      }
      initialFocusRef={dateRef}
      fallbackFocusRef={fallbackFocusRef}
      busy={busy}
      refusal={
        notice
          ? {
              id: String(notice.gen),
              headingRef: bannerRef,
              content: (
                <Banner tone={notice.tone} live="none" heading={notice.heading} ref={bannerRef}>
                  <p>{notice.body}</p>
                </Banner>
              ),
            }
          : null
      }
    >
      {final !== null ? null : (
        <div className={styles.dialogField}>
          <ExpectedDateField
            ref={dateRef}
            day={day}
            half={half}
            served={opened.day}
            hint={CHANGE_EXPECTED.hint}
            error={error}
            readOnly={busy}
            onRead={(d, h) => {
              if (d === day && h === half) return;
              setDay(d);
              setHalf(h);
              setError(undefined);
            }}
          />
        </div>
      )}
      {busy ? null : <Button onClick={dismiss}>{final !== null ? CHANGE_EXPECTED.close : CHANGE_EXPECTED.dismiss}</Button>}
      {final !== null ? null : (
        <Button variant="primary" loading={busy} onClick={() => void save()}>
          {CHANGE_EXPECTED.save}
        </Button>
      )}
    </Dialog>
  );
}
