'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IssueCreditNoteDialog } from '@/components/sales/IssueCreditNoteDialog';
import { RegionError } from '@/components/states/PageStates';
import { Button } from '@/components/ui/Button';
import { Chip } from '@/components/ui/Chip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { COULD_NOT_REACH, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { ISSUE_CREDIT_NOTE, returnCreditLabel, returnReasonLabel, SALES_RETURN_PAGE } from '@/copy/sales';
import type { IssueCreditNoteInput, SalesReturn } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import type { ItemUnits } from '@/lib/sales/load';
import { didNotLand, issueState, loadReturnCreditNotes, loadReturnUnits, loadSalesReturn, returnCreditKey, type IssueCreditDialogResult, type IssueState, type ReturnCreditKey, type ReturnCreditNotesLoad, type ReturnUnitsLoad } from '@/lib/sales/returns';
import { creditNoteIssue } from '@/lib/sales/wired';
import { focusWasLost } from '../../ArchivableList';
import { leaveArrivalMessage, useArrivalMessage } from '../../arrivalMessage';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../Returns.module.css';
import { ReturnCreditNotesSection } from './ReturnCreditNotesSection';

export interface ReturnPageProps {
  /** GetSalesReturn on first render. */
  salesReturn: SalesReturn;
  /** For a GetItem holder, each item's unit (read on the server), or the lines part's own failure; null units otherwise. */
  units: ReturnUnitsLoad;
  /** May use GetItem (computed on the server): quantities show (with their unit) only then, and the item is a link. */
  canReadUnits: boolean;
  /** Passes SHIPMENT_GATES: the shipment number is a link only then (plain for finance). */
  canOpenShipment: boolean;
  /** Passes INVOICE_GATES: the stamp invoice number is a link only then (plain for the warehouse operator). */
  canOpenInvoice: boolean;
  /**
   * Credit family F-3c (R-7): for a ListCreditNotes holder, the Credit notes section's first page (read on the server, cut to
   * `{id, number, reason, issuedAt}`); null (no section, no read) for anyone else.
   */
  creditNotes?: ReturnCreditNotesLoad | null;
  /** Passes CREDIT_NOTE_GATES: each credit note number in the section is a link only then, and Issue's 201 goes to the new note. */
  canOpenCreditNote?: boolean;
  /**
   * Credit family F-3d (FP-12): may use IssueCreditNote AND ListInvoices (the invoice.view proxy: the body needs the served
   * `quantity_creditable`). Issue credit note is rendered only then; otherwise a Credit owed return adds `noteOwedPassive` (BN-2).
   */
  canIssueCredit?: boolean;
}

/** What the page says after Issue closes its dialog: the visible twin of the status region's sentence. */
type After = { readonly gen: number; readonly body: ReactNode };
type Closing = { readonly kind: 'issued' | 'meanwhile'; readonly id: string; readonly creditNoteNumber: string; readonly invoiceNumber: string };

/**
 * The return page (UX key 93; read-only: a return is never changed or deleted, which `readOnlyNote` says). The h1 is the return
 * number, its credit label beside it (key 91, text, never colour alone). Facts: Shipment · Invoice (the stamp, or `noInvoice`)
 * · Reason · Came back · Recorded · Recorded by · Credit. Then the credit note (FP-10), the lines, and (Credit family F-3c,
 * for a ListCreditNotes holder) the Credit notes section, number · reason · issued, never a total. No money anywhere (R17-3);
 * `quantity_covered_by_adjustment` and `adjustment_decisions` are never rendered (F3-R1), even when served.
 */
export function ReturnPage({ salesReturn: served, units, canReadUnits, canOpenShipment, canOpenInvoice, creditNotes = null, canOpenCreditNote = false, canIssueCredit = false }: ReturnPageProps) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const router = useRouter();
  const h1 = useRef<HTMLHeadingElement>(null);
  // F-3d: the return as last read; replaced only by the re-read after Issue closes (a stay, or a refusal that means it changed).
  const [r, setReturn] = useState<SalesReturn>(served);
  // Credit family F-3b (D-8 arrival): the sentence Record return left for this page (`RECORD_RETURN.recordedArrival`, number
  // only), announced once after `RouteFocus` has moved focus to the h1.
  const { message, announce } = useLiveRegion();
  useArrivalMessage(`/sales-returns/${r.id}`, announce);
  const key = returnCreditKey(r);
  const shipment = r.fulfilment;
  // F-3d (commit RED M-2; the F-2b ShipmentPage shape): the Credit notes section, remounted with a lost answer's or a conflict's
  // notes re-read, so a sentence naming a new note never sits above a list that lacks it, and with the notes read again after a
  // refusal (FE-R31).
  const [section, setSection] = useState<{ gen: number; load: ReturnCreditNotesLoad | null }>({ gen: 0, load: creditNotes });
  const issue = useIssueCredit({ salesReturn: r, setReturn, setSection, creditNotes, canOpenCreditNote, canOpenInvoice, h1, announce, router, caller });
  const offer = issueState(r, canIssueCredit);
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {SALES_RETURN_PAGE.title(r.sales_return_number)}
        </h1>
        <Chip>{returnCreditLabel(key)}</Chip>
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {issue.after !== null ? <p key={issue.after.gen}>{issue.after.body}</p> : null}
      <dl className={styles.fields}>
        <dt>{SALES_RETURN_PAGE.shipment}</dt>
        <dd>{canOpenShipment ? <Link href={`/fulfilments/${shipment.id}`}>{shipment.fulfilment_number}</Link> : shipment.fulfilment_number}</dd>
        <dt>{SALES_RETURN_PAGE.invoice}</dt>
        <dd>{r.invoice === null ? SALES_RETURN_PAGE.noInvoice : canOpenInvoice ? <Link href={`/invoices/${r.invoice.id}`}>{r.invoice.invoice_number}</Link> : r.invoice.invoice_number}</dd>
        <dt>{SALES_RETURN_PAGE.reason}</dt>
        <dd>{returnReasonLabel(r.reason)}</dd>
        <dt>{SALES_RETURN_PAGE.cameBack}</dt>
        <dd>
          <DateTime value={r.returned_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{SALES_RETURN_PAGE.recorded}</dt>
        <dd>
          <DateTime value={r.created_at} form="date-time" timeZone={timeZone} />
        </dd>
        <dt>{SALES_RETURN_PAGE.recordedBy}</dt>
        <dd>{r.recorded_by.display_name}</dd>
        <dt>{SALES_RETURN_PAGE.credit}</dt>
        <dd>{returnCreditLabel(key)}</dd>
      </dl>
      <div className={styles.notes}>
        <p>{SALES_RETURN_PAGE.readOnlyNote}</p>
        <CreditNote salesReturn={r} creditKey={key} canIssueCredit={canIssueCredit} offer={offer} onIssue={issue.open} />
      </div>
      <ReturnLinesSection salesReturn={r} initial={units} canReadUnits={canReadUnits} />
      {section.load !== null ? <ReturnCreditNotesSection key={section.gen} salesReturnId={r.id} initial={section.load} canOpenCreditNote={canOpenCreditNote} /> : null}
      {issue.issuing && offer.kind === 'ready' ? (
        <IssueCreditNoteDialog
          returnNumber={r.sales_return_number}
          invoiceNumber={offer.invoice.invoice_number}
          lines={offer.lines}
          run={() => issue.run(offer)}
          issueCode={gateCode('IssueCreditNote')}
          onClose={issue.close}
          fallbackFocusRef={h1}
          onIssueStarted={issue.started}
        />
      ) : null}
    </section>
  );
}

/**
 * The credit-state note (R-3; FP-10; RA-1). Decision owed: `decisionOwedReason`, and `noteBlocked` beneath it when the invoice
 * is also paid. Invoice already paid: `noteBlocked`, which names no invoice and links none (RA-1, RA-2: the stamp need not be
 * the paid live invoice). Credit owed: `noteOwed` on `credit_target`. Set against the bill: `noteDeducts`. Otherwise
 * `noteNone`. Credit owed adds Issue credit note for a `canIssueCredit` viewer (aria-disabled with UX's reason on the defensive
 * arms), else `noteOwedPassive` (BN-2); decision owed adds the aria-disabled Issue described by the note (FP-10).
 */
function CreditNote({ salesReturn: r, creditKey, canIssueCredit, offer, onIssue }: { salesReturn: SalesReturn; creditKey: ReturnCreditKey; canIssueCredit: boolean; offer: IssueState; onIssue: () => void }) {
  const decisionId = useId();
  const reasonId = useId();
  if (creditKey === 'decisionOwed') {
    return (
      <>
        <p id={decisionId} data-credit-note="">
          {SALES_RETURN_PAGE.decisionOwedReason(r.sales_return_number)}
        </p>
        {r.credit_blocked_by_payment === true ? <p data-credit-note="">{SALES_RETURN_PAGE.noteBlocked}</p> : null}
        {/* FP-10: rendered (credit_target set) but aria-disabled, pointing at the note above. */}
        {offer.kind === 'decision-owed' ? (
          <Button onClick={onIssue} unavailableReasonId={decisionId}>
            {ISSUE_CREDIT_NOTE.action}
          </Button>
        ) : null}
      </>
    );
  }
  if (creditKey === 'blockedByPayment') return <p data-credit-note="">{SALES_RETURN_PAGE.noteBlocked}</p>;
  if (creditKey === 'toCredit' && r.credit_target !== null) {
    // BN-2: noteOwed, then Issue for a viewer passing canIssueCredit; noteOwedPassive for anyone else.
    const reason = offer.kind === 'unit-missing' ? ISSUE_CREDIT_NOTE.unitMissing(r.sales_return_number) : offer.kind === 'nothing-to-credit' ? ISSUE_CREDIT_NOTE.nothingToCredit(r.sales_return_number) : null;
    return (
      <>
        <p data-credit-note="">{SALES_RETURN_PAGE.noteOwed(r.credit_target.invoice_number)}</p>
        {!canIssueCredit ? <p data-credit-note="">{SALES_RETURN_PAGE.noteOwedPassive}</p> : null}
        {offer.kind === 'ready' ? <Button onClick={onIssue}>{ISSUE_CREDIT_NOTE.action}</Button> : null}
        {reason !== null ? (
          <>
            <Button onClick={onIssue} unavailableReasonId={reasonId}>
              {ISSUE_CREDIT_NOTE.action}
            </Button>
            <p id={reasonId}>{reason}</p>
          </>
        ) : null}
      </>
    );
  }
  if (creditKey === 'deducted') return <p data-credit-note="">{SALES_RETURN_PAGE.noteDeducts}</p>;
  return <p data-credit-note="">{SALES_RETURN_PAGE.noteNone}</p>;
}

/**
 * The lines (D-5). For a GetItem holder: Order line · Item (`{sku} — {name}`, a link) · Came back and Credited (each the served
 * decimal with the item's unit, spoken) · Put back into (the bin code, plain text: no bin page exists). Without GetItem: no
 * quantity columns at all, the item as text, and `noUnitsNote`. A failed units read is this section's own region error with
 * Retry (the facts above stay); after Retry, focus moves to the Lines heading if the button took it (FE-D1).
 */
function ReturnLinesSection({ salesReturn, initial, canReadUnits }: { salesReturn: SalesReturn; initial: ReturnUnitsLoad; canReadUnits: boolean }) {
  const caller = useApiCaller();
  const heading = useId();
  const [load, setLoad] = useState<{ gen: number; value: ReturnUnitsLoad }>({ gen: 0, value: initial });
  const [retrying, setRetrying] = useState(false);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const retry = async () => {
    if (retrying) return;
    setRetrying(true);
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const r = await loadReturnUnits(readOf(caller), salesReturn, canReadUnits, d.signal).catch((): ReturnUnitsLoad => ({ kind: 'server-error' }));
    d.cancel();
    setRetrying(false);
    if (r.kind === 'session-ended') return;
    flushSync(() => setLoad((cur) => ({ gen: cur.gen + 1, value: r })));
    if (focusWasLost()) headingRef.current?.focus();
  };
  const v = load.value;
  return (
    <section aria-labelledby={heading}>
      <h2 id={heading} ref={headingRef} tabIndex={-1}>
        {SALES_RETURN_PAGE.linesHeading}
      </h2>
      {v.kind !== 'ok' ? (
        <RegionError key={`lines-${load.gen}`} heading={v.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG} body={SALES_RETURN_PAGE.unitsLoadFailed} retrying={retrying} onRetry={() => void retry()} autoFocus={load.gen > 0} />
      ) : (
        <LinesTable headingId={heading} salesReturn={salesReturn} units={canReadUnits ? v.units : null} />
      )}
    </section>
  );
}

function LinesTable({ headingId, salesReturn, units }: { headingId: string; salesReturn: SalesReturn; units: ItemUnits | null }) {
  const withUnits = units !== null;
  return (
    <>
      <TableScroll labelledBy={headingId}>
        <table className={listStyles.table}>
          <thead>
            <tr>
              <th scope="col">{SALES_RETURN_PAGE.orderLine}</th>
              <th scope="col">{SALES_RETURN_PAGE.item}</th>
              {withUnits ? <th scope="col">{SALES_RETURN_PAGE.quantity}</th> : null}
              {withUnits ? <th scope="col">{SALES_RETURN_PAGE.credited}</th> : null}
              <th scope="col">{SALES_RETURN_PAGE.putBackInto}</th>
            </tr>
          </thead>
          <tbody>
            {salesReturn.lines.map((l) => {
              const item = SALES_RETURN_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
              const unit = withUnits ? (units[l.inventory_item.id] ?? '') : '';
              return (
                <tr key={l.id}>
                  <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                  <td>{withUnits ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                  {withUnits ? (
                    <td>
                      <SpokenQuantity served={l.quantity} unit={unit} />
                    </td>
                  ) : null}
                  {withUnits ? (
                    <td>
                      <SpokenQuantity served={l.quantity_credited} unit={unit} />
                    </td>
                  ) : null}
                  <td>{l.storage_location.code}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
      {withUnits ? null : <p className={listStyles.muted}>{SALES_RETURN_PAGE.noUnitsNote}</p>}
    </>
  );
}

/**
 * Issue credit note's page half (Credit family F-3d; R-6, R17-4, R17-5): one held-key action per page instance; the dialog's
 * results from the action's; and what the page does after the dialog closes. A 201 goes to the new credit note's page for a
 * CREDIT_NOTE_GATES holder (its arrival sentence carries numbers only); anyone else stays, is told the number, and the return is
 * re-read. A lost answer tells a new note from the ones the section had already listed, never "you credited it" (43). A refusal
 * that means the return changed, or a lost answer, re-reads the return AND its credit notes when the dialog closes (FE-R31), so
 * the page never says no credit note exists above a return that has just been credited. The key is the action's alone. The
 * quantities sent are those of the return on screen, so after a re-read the next press sends the new ones under the same key: the
 * server replays the first note, refuses the key, or issues what is left.
 */
function useIssueCredit(w: {
  salesReturn: SalesReturn;
  setReturn: (r: SalesReturn) => void;
  setSection: (f: (cur: { gen: number; load: ReturnCreditNotesLoad | null }) => { gen: number; load: ReturnCreditNotesLoad | null }) => void;
  creditNotes: ReturnCreditNotesLoad | null;
  canOpenCreditNote: boolean;
  canOpenInvoice: boolean;
  h1: React.RefObject<HTMLHeadingElement | null>;
  announce: (text: string) => void;
  router: { push: (href: string) => void };
  caller: ReturnType<typeof useApiCaller>;
}) {
  const r = w.salesReturn;
  const [action] = useState(() => creditNoteIssue(w.caller, r.id, w.creditNotes !== null));
  const [firstKnown] = useState<ReadonlySet<string> | null>(() => (w.creditNotes?.kind === 'ok' ? new Set(w.creditNotes.items.map((n) => n.id)) : null));
  // The credit notes this page has listed (null: none ever loaded), so a lost answer names only a NEW one. Grows with the lists
  // read here, always AFTER the "is it new?" check.
  const known = useRef(firstKnown);
  const learn = (notes: ReturnCreditNotesLoad | null) => {
    if (notes?.kind === 'ok') known.current = new Set([...(known.current ?? []), ...notes.items.map((n) => n.id)]);
  };
  // What the oldest press without an answer sent: a new note may be this person's own, so a re-read must not mark it as known.
  const unresolved = useRef<IssueCreditNoteInput | null>(null);
  const turn = useRef(0);
  const reading = useRef(0); // The re-read in flight; 0 when none.
  const [issuing, setIssuing] = useState(false);
  const [after, setAfter] = useState<After | null>(null);
  const closing = useRef<Closing | null>(null);
  const rereadOnClose = useRef(false);
  const number = r.sales_return_number;

  /**
   * Reads the return, and with `withNotes` its first page of credit notes, and shows both in one render once both have answered.
   * Notes that were read always show; a notes failure shows (the section's own error, never the old list) only with a good
   * return. A new list over an old return is safe: a partly credited return looks like that.
   */
  const reread = async (withNotes: boolean) => {
    const mine = ++turn.current;
    reading.current = mine;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const [again, notes] = await Promise.all([
      loadSalesReturn(readOf(w.caller), r.id, d.signal).catch(() => null),
      withNotes && w.creditNotes !== null ? loadReturnCreditNotes(readOf(w.caller), r.id, { q: '', cursor: null }, d.signal).catch((): ReturnCreditNotesLoad => ({ kind: 'server-error' })) : null,
    ]);
    d.cancel();
    if (reading.current !== mine) return; // Issue was pressed meanwhile (or a newer re-read started).
    reading.current = 0;
    if (again?.kind === 'session-ended' || notes?.kind === 'session-ended') return;
    if (again?.kind !== 'ok' && notes?.kind !== 'ok') return;
    if (unresolved.current !== null && again?.kind === 'ok' && didNotLand(unresolved.current, again.salesReturn)) unresolved.current = null;
    if (unresolved.current === null) learn(notes);
    // Commit RED M-1: the re-read can remove the focused Issue button (paid, changed, decision owed); keep focus on the page.
    flushSync(() => {
      if (again?.kind === 'ok') w.setReturn(again.salesReturn);
      if (notes !== null) w.setSection((cur) => ({ gen: cur.gen + 1, load: notes }));
    });
    if (focusWasLost()) w.h1.current?.focus();
  };

  const run = async (offer: Extract<IssueState, { kind: 'ready' }>): Promise<IssueCreditDialogResult> => {
    // A re-read landing during this press could list the press's own note as already known, or close the dialog under it: drop
    // it, and read again at Close.
    if (reading.current !== 0) {
      reading.current = 0;
      rereadOnClose.current = true;
    }
    const invoiceNumber = offer.invoice.invoice_number;
    const x = await action(offer.invoice.id, offer.body);
    // The server looks for the key before any rule this screen can meet, so these five settle an earlier press that got no answer.
    if (x.kind === 'issued' || x.kind === 'earlier-issued' || x.kind === 'paid' || x.kind === 'changed' || x.kind === 'decision-owed') unresolved.current = null;
    if ((x.kind === 'earlier-issued' || x.kind === 'unreachable' || x.kind === 'server-error') && x.notes?.kind === 'ok') {
      const load = x.notes;
      w.setSection((cur) => ({ gen: cur.gen + 1, load }));
    }
    switch (x.kind) {
      case 'issued':
        closing.current = { kind: 'issued', id: x.id, creditNoteNumber: x.creditNoteNumber, invoiceNumber };
        return { kind: 'done' };
      case 'earlier-issued': {
        // D-3's rule, here too: name only a note the page had not already listed (the newest when the section never loaded).
        const newest = x.notes?.kind === 'ok' ? x.notes.items.find((n) => known.current === null || !known.current.has(n.id)) : undefined;
        learn(x.notes);
        if (newest !== undefined) {
          closing.current = { kind: 'meanwhile', id: newest.id, creditNoteNumber: newest.number, invoiceNumber };
          return { kind: 'done' };
        }
        rereadOnClose.current = true;
        return { kind: 'refused', message: ISSUE_CREDIT_NOTE.changedSinceLoaded(number), final: true };
      }
      case 'unreachable':
      case 'server-error': {
        const before = known.current;
        const fresh = x.notes?.kind === 'ok' && before !== null ? x.notes.items.find((n) => !before.has(n.id)) : undefined;
        // With nothing listed before, the list may hold this person's own note: learning it would turn the next lost answer from
        // "We can't tell" into "none yet".
        if (before !== null) learn(x.notes);
        if (fresh !== undefined) {
          closing.current = { kind: 'meanwhile', id: fresh.id, creditNoteNumber: fresh.number, invoiceNumber };
          return { kind: 'done' };
        }
        // FE-R31: the server may have issued it, and the read inside the action shares its deadline, so read both again at Close.
        unresolved.current ??= offer.body;
        rereadOnClose.current = true;
        return { kind: 'lost', cause: x.kind, message: x.notes?.kind === 'ok' && before !== null ? ISSUE_CREDIT_NOTE.noneYetAfterLoss : ISSUE_CREDIT_NOTE.unknownAfterLoss };
      }
      case 'paid':
        rereadOnClose.current = true;
        return { kind: 'refused', message: ISSUE_CREDIT_NOTE.paidNoCredit(invoiceNumber), final: true, ...(w.canOpenInvoice ? { link: { text: ISSUE_CREDIT_NOTE.goToInvoice(invoiceNumber), href: `/invoices/${offer.invoice.id}` } } : {}) };
      case 'changed':
      case 'not-found':
        rereadOnClose.current = true;
        return { kind: 'refused', message: ISSUE_CREDIT_NOTE.changedSinceLoaded(number), final: true };
      case 'decision-owed':
        rereadOnClose.current = true;
        return { kind: 'refused', message: ISSUE_CREDIT_NOTE.decisionOwed(number), final: true };
      case 'served':
        return { kind: 'refused', message: x.message, final: x.final };
      case 'refused':
        return { kind: 'refused', message: REFUSED_WITHOUT_MESSAGE, final: false };
      case 'forbidden':
        return { kind: 'forbidden' };
      case 'session-ended':
        return { kind: 'session-ended' };
    }
  };

  const started = () => setAfter(null);

  // FE-D1: commit the close, then focus, then speak or leave. The `issuedStayed` arm is unreachable for any seat today: every
  // `canIssueCredit` seat holds invoice.view, which is GetCreditNote's whole gate, so it navigates (commit RED Info-1); kept,
  // correct, for a future gate split.
  const close = ({ done }: { done: boolean }) => {
    flushSync(() => setIssuing(false));
    const c = closing.current;
    closing.current = null;
    const again = rereadOnClose.current;
    rereadOnClose.current = false;
    if (!done || c === null) {
      if (again) void reread(true);
      return;
    }
    if (c.kind === 'issued' && w.canOpenCreditNote) {
      const href = `/credit-notes/${c.id}`;
      leaveArrivalMessage(href, ISSUE_CREDIT_NOTE.issuedArrival(c.creditNoteNumber, c.invoiceNumber));
      w.router.push(href);
      return;
    }
    w.h1.current?.focus();
    const text = c.kind === 'issued' ? ISSUE_CREDIT_NOTE.issuedStayed(c.creditNoteNumber) : ISSUE_CREDIT_NOTE.issuedMeanwhile(c.creditNoteNumber);
    const body: ReactNode =
      c.kind === 'meanwhile' && w.canOpenCreditNote ? (
        <>
          <Link href={`/credit-notes/${c.id}`}>{c.creditNoteNumber}</Link>
          {text.slice(c.creditNoteNumber.length)}
        </>
      ) : (
        text
      );
    setAfter((cur) => ({ gen: (cur?.gen ?? 0) + 1, body }));
    w.announce(text);
    // `meanwhile` has just loaded a good list, which a failed second read must not replace; a 201 loaded none.
    void reread(c.kind === 'issued');
  };

  return { issuing, after, open: () => setIssuing(true), run, close, started };
}
