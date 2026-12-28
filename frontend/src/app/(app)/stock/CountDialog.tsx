'use client';

import Link from 'next/link';
import { useId, useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, NOT_RECORDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { PAGE_STATES } from '@/copy/shell';
import { STOCK_COUNT, STOCK_LEVELS } from '@/copy/stock';
import { unitSuffixSpoken } from '@/copy/units';
import { quantityChange, renderEnteredQuantity, renderQuantity, renderSignedQuantity } from '@/lib/format/quantity';
import type { Marker } from '@/lib/stock/marker';
import type { CountedError, NoteError, OnRecord, StockCountAction, StockCountResult } from '@/lib/stock/results';
import styles from './Stock.module.css';

/** How the form closed. `recorded` and `matches` come only from such an answer, never from a lost one. */
export type CountClosed =
  | { readonly kind: 'recorded'; readonly counted: string; readonly was: string; readonly change: string; readonly afterUnanswered: boolean }
  | { readonly kind: 'matches'; readonly counted: string; readonly afterUnanswered: boolean }
  /**
   * Closed by the person. `unsure`: it can't be told whether a count was recorded. `reread`: what is on the page may be out
   * of date. `lostAccess`: the permission is gone, so the Count buttons go with the next read. `unreachable` (Stock ST-3c-2,
   * item 13; M-A): the last press couldn't reach the server, so the page is not read again on close (in this Next version a
   * read with no connection reloads the page); the page offers Refresh figures instead.
   */
  | { readonly kind: 'closed'; readonly unsure: boolean; readonly reread: boolean; readonly lostAccess: boolean; readonly unreachable: boolean };

export interface CountDialogProps {
  item: { readonly sku: string; readonly name: string };
  /** The location's code, and its badges as the page shows them. */
  location: { readonly code: string; readonly badges: ReactNode };
  /** `code` is null where the warehouse's state didn't load. */
  warehouse: { readonly code: string | null; readonly name: string };
  marker: Marker;
  /** The page shows some of this item in quarantine: only an owner can count it up. False where the page can't tell. */
  itemHeld: boolean;
  /** The row's figure and version, both from the one row the form was opened on. Read once: a later read of the page never changes them. */
  opened: OnRecord;
  /** The item's unit code, or null while (or if) it isn't known. It may arrive while the form is being filled in. */
  unit: string | null;
  /** The item's own read says it is archived. The server still decides. */
  itemArchived: boolean;
  /** Record count for this item and location, under its held key. */
  count: StockCountAction;
  /** The permission a count needs, for the lost-permission sentence's label (null when the contract names none). */
  permission: string | null;
  /** Where the item's movements are listed; null when the viewer may not open them. */
  changesHref: string | null;
  /** True from a press until its answer. */
  onSending: (sending: boolean) => void;
  onClose: (closed: CountClosed) => void;
  /**
   * Stock ST-3b: the form was opened from a choice of item or location, and Go back returns to it. Offered only until the
   * first press is sent, on every path after it (no answer, a refusal, Count again), so a press is never left behind
   * without its outcome: after a press the form ends only through Cancel or Close (or Escape), or a recorded answer.
   */
  onBack?: (() => void) | undefined;
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

interface Notice {
  readonly gen: number;
  readonly heading: string;
  readonly body: ReactNode;
  readonly stale: boolean;
  /**
   * The record moved: what the body is built from, during render, so a unit read answered after the stale answer still
   * reaches the two figures (stock-st3a2-commit-red L-3).
   */
  readonly moved?: { readonly now: OnRecord | null; readonly typed: string };
}

/**
 * What the form is doing: being filled in; `refused` for good (the entries stay readable, Close only); `moved` with the new
 * figure (Count again takes it); `moved` without one, which includes an earlier press having been recorded (Close only).
 */
type Stage = { readonly kind: 'form' } | { readonly kind: 'refused' } | { readonly kind: 'moved'; readonly now: OnRecord | null };

/** A figure with its unit when known, shown as the code and read as the word. */
const Figure = ({ served, unit }: { served: string; unit: string | null }) => (unit === null ? <>{renderQuantity(served)}</> : <SpokenQuantity served={served} unit={unit} />);

/**
 * Stock ST-3a-2: Count on one row of `/stock` (copy `STOCK_COUNT`). Props only: it reads nothing, knows no gate and sends
 * through `count`, whose answers are a closed set. Opens on Counted quantity, empty, with the facts in the description.
 *
 * Nothing here asks the page to read again: the page does that after the form has closed, so a failed read can never take the
 * form, the entries or its sentence away. While a count is being sent the form can be neither sent again nor closed.
 *
 * A refusal another entry can pass keeps the entries and Record count. One that nothing can pass leaves the entries readable
 * and Close. A lost answer keeps Record count, which can't count twice. After a lost answer, a refusal that doesn't rule the
 * earlier press out is never headed Not recorded. When the record moved, Count again takes the figure and version the answer
 * carried, empties Counted and keeps the note; with no figure in the answer there is only Close.
 */
export function CountDialog({ item, location, warehouse, marker, itemHeld, opened, unit, itemArchived, count, permission, changesHref, onSending, onClose, onBack, fallbackFocusRef }: CountDialogProps) {
  const [onRecord, setOnRecord] = useState(opened);
  const [counted, setCounted] = useState('');
  const [note, setNote] = useState('');
  const [errors, setErrors] = useState<{ readonly counted: CountedError | null; readonly note: NoteError | null }>({ counted: null, note: null });
  const [notice, setNotice] = useState<Notice | null>(null);
  const [stage, setStage] = useState<Stage>({ kind: 'form' });
  const [busy, setBusy] = useState(false);
  // Stock ST-3b: set by the first press that sends, and never cleared, so Go back can't drop a press's outcome.
  const [pressed, setPressed] = useState(false);
  const countedRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const previewId = useId();
  // One request at a time, held outside the render so a second press in the same moment sees it.
  const sending = useRef(false);
  const closing = useRef({ unsure: false, reread: false, lostAccess: false, unreachable: false });
  const gen = useRef(0);
  // Focus moves only after the commit that renders the field (and links its error), so it is read with what is wrong.
  const [focusTarget, setFocusTarget] = useState<{ readonly gen: number; readonly to: 'counted' | 'note' } | null>(null);
  useLayoutEffect(() => {
    if (focusTarget === null) return;
    (focusTarget.to === 'counted' ? countedRef : noteRef).current?.focus();
  }, [focusTarget]);
  const focusField = (to: 'counted' | 'note') => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  const show = (heading: string, body: ReactNode, stale = false, moved?: Notice['moved']) => {
    setErrors({ counted: null, note: null });
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body, stale, ...(moved !== undefined ? { moved } : {}) });
  };
  /** A refusal nothing in the form can pass. The page may be out of date, so closing reads it again. */
  const end = (heading: string, body: ReactNode) => {
    closing.current.reread = true;
    setStage({ kind: 'refused' });
    show(heading, body);
  };

  const settle = (r: StockCountResult, typed: string) => {
    // Item 13: only the last answer decides whether closing may read the page again.
    closing.current.unreachable = r.kind === 'unreachable';
    switch (r.kind) {
      case 'recorded':
        onClose({ kind: 'recorded', counted: typed, was: onRecord.figure, change: r.change, afterUnanswered: r.afterUnanswered });
        return;
      case 'matches':
        onClose({ kind: 'matches', counted: typed, afterUnanswered: r.afterUnanswered });
        return;
      case 'invalid':
        closing.current.unsure = r.afterUnanswered;
        setNotice(null);
        setErrors({ counted: r.counted, note: r.note });
        focusField(r.counted !== null ? 'counted' : 'note');
        return;
      case 'served':
        closing.current.unsure = false;
        show(NOT_RECORDED, <p>{r.message}</p>);
        return;
      case 'archived':
        closing.current.unsure = false;
        end(NOT_RECORDED, <p>{r.message}</p>);
        return;
      case 'unknown-record':
        closing.current.unsure = false;
        end(NOT_RECORDED, <p>{PAGE_STATES.notFoundInline}</p>);
        return;
      case 'refused':
        closing.current.unsure = r.afterUnanswered;
        if (r.afterUnanswered) end(STOCK_COUNT.unsure(item.sku, location.code), <p>{STOCK_COUNT.unsureNext}</p>);
        else end(NOT_RECORDED, <p>{REFUSED_WITHOUT_MESSAGE}</p>);
        return;
      case 'forbidden': {
        closing.current.unsure = r.afterUnanswered;
        closing.current.lostAccess = true;
        const label = (permission !== null ? PERMISSION_LABELS[permission]?.label : undefined) ?? '';
        end(
          r.afterUnanswered ? STOCK_COUNT.unsure(item.sku, location.code) : NOT_RECORDED,
          <p>
            {STOCK_COUNT.forbidden.before}
            <em>{label}</em>
            {STOCK_COUNT.forbidden.after}
          </p>,
        );
        return;
      }
      case 'earlier-recorded':
        closing.current = { ...closing.current, unsure: false, reread: true };
        setStage({ kind: 'moved', now: null });
        show(NOT_RECORDED, <p>{STOCK_COUNT.earlierRecorded}</p>);
        return;
      case 'stale':
        closing.current = { ...closing.current, unsure: false, reread: true };
        setStage({ kind: 'moved', now: r.now });
        show(STOCK_COUNT.staleHeading, null, true, { now: r.now, typed });
        return;
      case 'unreachable':
      case 'server-error':
        closing.current = { ...closing.current, unsure: true, reread: true };
        show(r.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG, <p>{STOCK_COUNT.interrupted}</p>);
        return;
      case 'session-ended':
        // The sign-in notice takes over.
        return;
    }
  };

  const staleBody = (now: OnRecord | null, typed: string) => (
    <>
      {now === null ? (
        <p>{STOCK_COUNT.staleBodyUnknown(typed)}</p>
      ) : quantityChange(onRecord.figure, now.figure) === '0' ? (
        <p>
          {STOCK_COUNT.staleBodySame.now}
          <Figure served={now.figure} unit={unit} />
          {STOCK_COUNT.staleBodySame.counted(typed)}
        </p>
      ) : (
        <p>
          {STOCK_COUNT.staleBody.was}
          <Figure served={onRecord.figure} unit={unit} />
          {STOCK_COUNT.staleBody.now}
          <Figure served={now.figure} unit={unit} />
          {STOCK_COUNT.staleBody.counted(typed)}
        </p>
      )}
      <p>{now === null ? STOCK_COUNT.staleUnknownNext : STOCK_COUNT.staleNext}</p>
      {changesHref !== null ? (
        <p>
          <Link href={changesHref}>{STOCK_COUNT.seeChanges}</Link>
        </p>
      ) : null}
    </>
  );

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (sending.current || stage.kind !== 'form') return;
    const typed = counted.trim();
    if (typed === '') {
      setNotice(null);
      setErrors({ counted: 'empty', note: null });
      focusField('counted');
      return;
    }
    sending.current = true;
    setPressed(true);
    setBusy(true);
    onSending(true);
    let r: StockCountResult;
    try {
      r = await count({ counted, note, onRecord });
    } catch {
      r = { kind: 'unreachable' };
    }
    sending.current = false;
    setBusy(false);
    onSending(false);
    settle(r, typed);
  };

  const dismiss = () => {
    if (!sending.current) onClose({ kind: 'closed', ...closing.current });
  };

  const countAgain = (now: OnRecord) => {
    setOnRecord(now);
    setCounted('');
    setNotice(null);
    setStage({ kind: 'form' });
    focusField('counted');
  };

  const entered = counted.trim();
  const change = stage.kind === 'form' ? quantityChange(onRecord.figure, entered) : null;
  const hint = [unit === null ? STOCK_COUNT.quantityHintNoUnit : STOCK_COUNT.countedHint, marker.quarantine ? STOCK_COUNT.quarantineHint : marker.unknown ? STOCK_COUNT.quarantineUnknownHint : itemHeld ? STOCK_COUNT.heldHint : null]
    .filter((h) => h !== null)
    .join(' ');
  const moved = stage.kind === 'moved';

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) dismiss();
      }}
      title={STOCK_COUNT.title(item.sku, location.code)}
      description={
        <dl className={styles.facts}>
          <dt>{STOCK_LEVELS.item}</dt>
          <dd>{STOCK_LEVELS.itemCell(item.sku, item.name)}</dd>
          <dt>{STOCK_LEVELS.location}</dt>
          <dd>
            {location.code}
            {location.badges}
          </dd>
          <dt>{STOCK_LEVELS.warehouse}</dt>
          <dd>{warehouse.code !== null ? STOCK_LEVELS.warehouseCell(warehouse.code, warehouse.name) : warehouse.name}</dd>
          {moved ? null : (
            <>
              <dt>{STOCK_COUNT.onRecord}</dt>
              <dd>
                <Figure served={onRecord.figure} unit={unit} />
                {/* Stock ST-3b: no row yet (version null, figure 0), its own hint in place of the usual one. */}
                <p className={styles.hint}>{onRecord.version === null ? STOCK_COUNT.onRecordNoneHint : STOCK_COUNT.onRecordHint}</p>
              </dd>
            </>
          )}
        </dl>
      }
      initialFocusRef={countedRef}
      fallbackFocusRef={fallbackFocusRef}
      busy={busy}
      refusal={
        notice
          ? {
              id: String(notice.gen),
              headingRef: bannerRef,
              content: (
                <Banner tone={notice.stale ? 'warning' : 'danger'} live="none" heading={notice.heading} ref={bannerRef}>
                  {notice.moved !== undefined ? staleBody(notice.moved.now, notice.moved.typed) : notice.body}
                </Banner>
              ),
            }
          : null
      }
    >
      {moved ? (
        <>
          <Button onClick={dismiss}>{stage.now === null ? STOCK_COUNT.close : STOCK_COUNT.cancel}</Button>
          {stage.now === null ? null : (
            <Button variant="primary" onClick={() => countAgain(stage.now!)}>
              {STOCK_COUNT.countAgain}
            </Button>
          )}
        </>
      ) : (
        <form method="post" noValidate className={styles.countForm} onSubmit={(e) => void onSubmit(e)}>
          {itemArchived && stage.kind === 'form' ? <p className={styles.notice}>{STOCK_COUNT.archivedItem(item.sku)}</p> : null}
          <TextField
            ref={countedRef}
            id="count-counted"
            name="counted"
            label={STOCK_COUNT.counted}
            hint={hint}
            // Always given, empty while the unit isn't known: the box must not be made anew when the unit arrives mid-typing.
            suffix={{ shown: unit ?? '', spoken: unit === null ? '' : unitSuffixSpoken(unit) }}
            error={errors.counted !== null ? STOCK_COUNT.countedErrors[errors.counted] : undefined}
            value={counted}
            onChange={(e) => setCounted(e.target.value)}
            readOnly={stage.kind === 'refused'}
            inputMode="decimal"
            autoComplete="off"
          />
          {change !== null ? (
            <p id={previewId} className={styles.hint}>
              {change === '0' ? (
                STOCK_COUNT.previewSame
              ) : (
                <>
                  {STOCK_COUNT.preview.change(renderSignedQuantity(change))}
                  <Figure served={onRecord.figure} unit={unit} />
                  {STOCK_COUNT.preview.to}
                  <Figure served={renderEnteredQuantity(entered)} unit={unit} />
                  {STOCK_COUNT.preview.end}
                </>
              )}
            </p>
          ) : null}
          <TextField
            ref={noteRef}
            id="count-note"
            name="note"
            label={STOCK_COUNT.note}
            hint={STOCK_COUNT.noteHint}
            error={errors.note !== null ? STOCK_COUNT.noteErrors[errors.note] : undefined}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            readOnly={stage.kind === 'refused'}
            autoComplete="off"
          />
          {stage.kind === 'refused' ? null : <p className={styles.hint}>{STOCK_COUNT.finalNote}</p>}
          <div className={styles.countActions}>
            {busy ? null : <Button onClick={dismiss}>{stage.kind === 'refused' ? STOCK_COUNT.close : STOCK_COUNT.cancel}</Button>}
            {onBack !== undefined && !pressed && !busy && stage.kind === 'form' ? <Button onClick={onBack}>{STOCK_COUNT.back}</Button> : null}
            {stage.kind === 'refused' ? null : (
              <Button type="submit" variant="primary" loading={busy} aria-describedby={change !== null ? previewId : undefined}>
                {STOCK_COUNT.submit}
              </Button>
            )}
          </div>
        </form>
      )}
    </Dialog>
  );
}
