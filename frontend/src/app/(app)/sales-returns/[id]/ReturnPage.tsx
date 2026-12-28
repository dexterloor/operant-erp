'use client';

import { useId, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { IssueCreditNoteDialog } from '@/components/sales/IssueCreditNoteDialog';
import { RecordDecisionDialog } from '@/components/sales/RecordDecisionDialog';
import { UndoDecisionDialog } from '@/components/sales/UndoDecisionDialog';
import { Button } from '@/components/ui/Button';
import { StatusChip } from '@/components/ui/StatusChip';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { REFUSED_WITHOUT_MESSAGE } from '@/copy/headings';
import { decisionKindLabel, ISSUE_CREDIT_NOTE, RECORD_DECISION, RETURN_DECISIONS, returnCreditLabel, returnReasonLabel, SALES_RETURN_PAGE, salesCustomerRef, UNDO_DECISION } from '@/copy/sales';
import { quantitySpoken } from '@/copy/units';
import type { IssueCreditNoteInput, SalesReturn } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { formatDateTime } from '@/lib/format/dates';
import { renderQuantity } from '@/lib/format/quantity';
import { decisionBody, decisionIdsOn, decisionLanded, decisionRows, didNotLand, isCovered, issueState, loadCreditedReturns, loadReturnCreditNotes, loadSalesReturn, returnCreditKey, sameUndecided, undecidedRows, type AdjustmentDecisionResult, type DecisionChoice, type DecisionDialogResult, type DecisionRow, type IssueCreditDialogResult, type IssueState, type ReturnCreditKey, type ReturnCreditNotesLoad, type UndecidedRow } from '@/lib/sales/returns';
import { adjustmentDecisionSend, creditNoteIssue } from '@/lib/sales/wired';
import { statusChip } from '@/styles/tokens';
import { focusWasLost } from '../../ArchivableList';
import { leaveArrivalMessage, useArrivalMessage } from '../../arrivalMessage';
import { useApiCaller, useViewerTimeZone } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import styles from '../Returns.module.css';
import { ReturnCreditNotesSection } from './ReturnCreditNotesSection';

export interface ReturnPageProps {
  /** GetSalesReturn on first render. */
  salesReturn: SalesReturn;
  /** May use GetItem (computed on the server): the item is a link only then. Quantities show to everyone (R27-1). */
  canOpenItem: boolean;
  /** May use GetCustomer (computed on the server): the customer is a link only then. */
  canOpenCustomer?: boolean;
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
  /**
   * May use CreateAdjustmentDecision AND ListInvoices (computed on the server): Record decision and Undo decision are offered only
   * then. Whether this person is an owner is not known here: the dialogs say which choices only an owner can record.
   */
  canDecide?: boolean;
}

/** What the page says after Issue closes its dialog: the visible twin of the status region's sentence. */
type After = { readonly gen: number; readonly body: ReactNode };
type Closing = { readonly kind: 'issued' | 'meanwhile'; readonly id: string; readonly creditNoteNumber: string; readonly invoiceNumber: string };

/**
 * The return page (UX key 93; read-only: a return is never changed or deleted, which `readOnlyNote` says). The h1 is the return
 * number, its credit label beside it (key 91, text, never colour alone). Facts: Customer (left out when an older API didn't serve it) · Shipment · Invoice (the stamp, or `noInvoice`)
 * · Reason · Came back · Recorded · Recorded by · Credit. Then the credit note (FP-10), the lines, and (Credit family F-3c,
 * for a ListCreditNotes holder) the Credit notes section, number · reason · issued, never a total. No money anywhere (R17-3).
 * Goods that may be units already credited without a return: what is owed a decision sits in the credit note, what was decided in
 * the Decisions section, each shown only when the server sends it.
 */
export function ReturnPage({ salesReturn: served, canOpenItem, canOpenCustomer = false, canOpenShipment, canOpenInvoice, creditNotes = null, canOpenCreditNote = false, canIssueCredit = false, canDecide = false }: ReturnPageProps) {
  const timeZone = useViewerTimeZone();
  const caller = useApiCaller();
  const router = useRouter();
  const h1 = useRef<HTMLHeadingElement>(null);
  // F-3d: the return as last read; replaced only by the re-read after Issue closes (a stay, or a refusal that means it changed).
  const [r, setReturn] = useState<SalesReturn>(served);
  // Credit family F-3b (D-8 arrival): the sentence Record return left for this page (`RECORD_RETURN.recordedArrival`, number
  // only), announced once after `RouteFocus` has moved focus to the h1.
  const { message, announce, clear } = useLiveRegion();
  useArrivalMessage(`/sales-returns/${r.id}`, announce);
  const key = returnCreditKey(r);
  const shipment = r.fulfilment;
  // F-3d (commit RED M-2; the F-2b ShipmentPage shape): the Credit notes section, remounted with a lost answer's or a conflict's
  // notes re-read, so a sentence naming a new note never sits above a list that lacks it, and with the notes read again after a
  // refusal (FE-R31).
  const [section, setSection] = useState<{ gen: number; load: ReturnCreditNotesLoad | null }>({ gen: 0, load: creditNotes });
  const issue = useIssueCredit({ salesReturn: r, setReturn, setSection, creditNotes, canIssueCredit, canOpenCreditNote, canOpenInvoice, h1, announce, router, caller });
  const decide = useDecisions({ h1, salesReturn: r, setReturn, caller, say: issue.say, clear: () => {
      issue.started();
      // Emptied, so the same sentence said again for the next decision is a change, and is read out.
      clear();
    }, rereadIfReading: issue.rereadIfReading, abandonIssue: issue.abandon });
  const offer = issueState(r, canIssueCredit);
  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 ref={h1} tabIndex={-1}>
          {SALES_RETURN_PAGE.title(r.sales_return_number)}
        </h1>
        <StatusChip of={statusChip.sales_return} status={key}>{returnCreditLabel(key)}</StatusChip>
      </header>
      {/* Mounted from first render, empty, so it never arrives already speaking. */}
      <LiveRegion message={message} visuallyHidden />
      {issue.after !== null ? <p key={issue.after.gen}>{issue.after.body}</p> : null}
      <dl className={styles.fields}>
        {r.customer !== undefined ? (
          <>
            <dt>{SALES_RETURN_PAGE.customer}</dt>
            <dd>{canOpenCustomer ? <Link href={`/customers/${r.customer.id}`}>{salesCustomerRef(r.customer.code, r.customer.name)}</Link> : salesCustomerRef(r.customer.code, r.customer.name)}</dd>
          </>
        ) : null}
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
        <CreditNote salesReturn={r} creditKey={key} offer={offer} onIssue={issue.open} canDecide={canDecide} onDecide={decide.openRecord} />
      </div>
      <ReturnLinesSection salesReturn={r} canOpenItem={canOpenItem} />
      <DecisionsSection salesReturn={r} canOpenCreditNote={canOpenCreditNote} canDecide={canDecide} onUndo={decide.openUndo} />
      {section.load !== null ? <ReturnCreditNotesSection key={section.gen} salesReturnId={r.id} initial={section.load} canOpenCreditNote={canOpenCreditNote} /> : null}
      {issue.issuing && offer.kind === 'ready' ? (
        <IssueCreditNoteDialog
          returnNumber={r.sales_return_number}
          invoiceNumber={offer.invoice.invoice_number}
          lines={offer.lines}
          run={() => issue.run(offer, decide.dropReading())}
          issueCode={gateCode('IssueCreditNote')}
          onClose={issue.close}
          fallbackFocusRef={h1}
          onIssueStarted={issue.started}
        />
      ) : null}
      {decide.recording !== null ? (
        <RecordDecisionDialog returnNumber={r.sales_return_number} row={decide.recording} run={decide.record} decideCode={gateCode('CreateAdjustmentDecision')} onClose={decide.close} fallbackFocusRef={h1} />
      ) : null}
      {decide.undoing !== null ? (
        <UndoDecisionDialog
          returnNumber={r.sales_return_number}
          row={decide.undoing}
          timeZone={timeZone}
          hasCreditTarget={r.credit_target !== null}
          run={decide.undo}
          decideCode={gateCode('CreateAdjustmentDecision')}
          onClose={decide.close}
          fallbackFocusRef={h1}
        />
      ) : null}
    </section>
  );
}

/**
 * The credit-state note (R-3; FP-10; RA-1). Decision owed: what is to be decided, one row per credit that may already cover the
 * goods, each with Record decision for a `canDecide` viewer; an older API, or a viewer without `invoice.view`, gets
 * `decisionOwedReason` alone. `noteBlockedUndecided` sits beneath it when the invoice is also paid: that doesn't stop a decision. Invoice already paid: `noteBlocked`, which names no invoice and links none (RA-1, RA-2: the stamp need not be
 * the paid live invoice). Credit owed: `noteOwed` on `credit_target`. Set against the bill: `noteDeducts`. Otherwise
 * `noteNone`. Credit owed adds Issue credit note where it is offered (`issueState`; aria-disabled with UX's reason when nothing is
 * left to credit), else `noteOwedPassive` (BN-2); decision owed adds the aria-disabled Issue described by the note (FP-10).
 */
function CreditNote({ salesReturn: r, creditKey, offer, onIssue, canDecide, onDecide }: { salesReturn: SalesReturn; creditKey: ReturnCreditKey; offer: IssueState; onIssue: () => void; canDecide: boolean; onDecide: (row: UndecidedRow) => void }) {
  const decisionId = useId();
  const reasonId = useId();
  if (creditKey === 'decisionOwed') {
    const rows = undecidedRows(r);
    return (
      <>
        <p id={decisionId} data-credit-note="">
          {rows === null ? SALES_RETURN_PAGE.decisionOwedReason(r.sales_return_number) : RETURN_DECISIONS.owed(r.sales_return_number)}
        </p>
        {rows !== null && rows.length === 0 ? <p>{RETURN_DECISIONS.reload}</p> : null}
        {rows !== null && rows.length > 0 ? (
          <ul data-undecided="">
            {rows.map((row) => {
              const cn = row.entry.credit_note.credit_note_number;
              const from = creditFrom(row.location.id, row.entry.shipped_from);
              return (
                <li key={`${row.lineId}:${row.entry.id}`}>
                  <p>{RETURN_DECISIONS.row(row.lineNumber, SALES_RETURN_PAGE.itemCell(row.sku, row.name), row.location.code, cn, from)}</p>
                  {canDecide ? (
                    <Button aria-label={RETURN_DECISIONS.recordName(row.lineNumber, row.location.code, cn, from)} onClick={() => onDecide(row)}>
                      {RETURN_DECISIONS.record}
                    </Button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : null}
        {rows !== null && rows.length > 0 && !canDecide ? <p>{RETURN_DECISIONS.passive}</p> : null}
        {r.credit_blocked_by_payment === true ? <p data-credit-note="">{SALES_RETURN_PAGE.noteBlockedUndecided}</p> : null}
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
    // BN-2: noteOwed, then Issue where it is offered; noteOwedPassive where it isn't.
    const reason = offer.kind === 'nothing-to-credit' ? ISSUE_CREDIT_NOTE.nothingToCredit(r.sales_return_number) : null;
    return (
      <>
        <p data-credit-note="">{SALES_RETURN_PAGE.noteOwed(r.credit_target.invoice_number)}</p>
        {offer.kind === 'hidden' ? <p data-credit-note="">{SALES_RETURN_PAGE.noteOwedPassive}</p> : null}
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
  return (
    <>
      <p data-credit-note="">{SALES_RETURN_PAGE.noteNone}</p>
      {r.credit_target === null && r.lines.some(isCovered) ? <p data-credit-note="">{SALES_RETURN_PAGE.coveredNote}</p> : null}
    </>
  );
}

/** Where the credited units shipped from when that isn't where the returned goods did; null otherwise, or when it isn't served. */
const creditFrom = (locationId: string, shippedFrom: { id: string; code: string } | undefined): string | null => (shippedFrom === undefined || shippedFrom.id === locationId ? null : shippedFrom.code);

/**
 * The lines (D-5), drawn from the return itself, never from a copy, so a re-read replaces quantities and units together: Order
 * line · Item (`{sku} — {name}`, a link for a GetItem holder, text otherwise) · Came back and Credited (each the served decimal
 * with the line's own unit, spoken; R27-1) · Already credited without a return, only when some line has any · Put back into (the bin
 * code, plain text: no bin page exists).
 */
function ReturnLinesSection({ salesReturn, canOpenItem }: { salesReturn: SalesReturn; canOpenItem: boolean }) {
  const headingId = useId();
  const covered = salesReturn.lines.some(isCovered);
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId}>{SALES_RETURN_PAGE.linesHeading}</h2>
      <TableScroll labelledBy={headingId}>
        <table className={listStyles.table} aria-labelledby={headingId}>
          <thead>
            <tr>
              <th scope="col">{SALES_RETURN_PAGE.orderLine}</th>
              <th scope="col">{SALES_RETURN_PAGE.item}</th>
              <th scope="col" data-number>{SALES_RETURN_PAGE.quantity}</th>
              <th scope="col" data-number>{SALES_RETURN_PAGE.credited}</th>
              {covered ? <th scope="col" data-number>{SALES_RETURN_PAGE.covered}</th> : null}
              <th scope="col">{SALES_RETURN_PAGE.putBackInto}</th>
            </tr>
          </thead>
          <tbody>
            {salesReturn.lines.map((l) => {
              const item = SALES_RETURN_PAGE.itemCell(l.inventory_item.sku, l.inventory_item.name);
              return (
                <tr key={l.id}>
                  <td>{l.fulfilment_line.sales_order_line.line_number}</td>
                  <td>{canOpenItem ? <Link href={`/items/${l.inventory_item.id}`}>{item}</Link> : item}</td>
                  <td data-number>
                    <SpokenQuantity served={l.quantity} unit={l.unit_of_measure_code} />
                  </td>
                  <td data-number>
                    <SpokenQuantity served={l.quantity_credited} unit={l.unit_of_measure_code} />
                  </td>
                  {covered ? <td data-number>{l.quantity_covered_by_adjustment !== undefined ? <SpokenQuantity served={l.quantity_covered_by_adjustment} unit={l.unit_of_measure_code} /> : null}</td> : null}
                  <td>{l.storage_location.code}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}

/**
 * What was decided about each line, in the order it was recorded; no section when nothing was. Undo decision is offered on a
 * decision that isn't an undoing and that nothing has undone, for a `canDecide` viewer. What was undone, and by which row, is said
 * in words to everyone.
 */
function DecisionsSection({ salesReturn, canOpenCreditNote, canDecide, onUndo }: { salesReturn: SalesReturn; canOpenCreditNote: boolean; canDecide: boolean; onUndo: (row: DecisionRow) => void }) {
  const headingId = useId();
  const timeZone = useViewerTimeZone();
  const rows = decisionRows(salesReturn);
  if (rows.length === 0) return null;
  const mayUndo = canDecide && rows.some((x) => x.undoable);
  return (
    <section aria-labelledby={headingId} data-decisions="">
      <h2 id={headingId}>{RETURN_DECISIONS.heading}</h2>
      {mayUndo ? <p>{RETURN_DECISIONS.onlyOwnerUndoes}</p> : null}
      <TableScroll labelledBy={headingId}>
        <table className={listStyles.table} aria-labelledby={headingId}>
          <thead>
            <tr>
              <th scope="col">{RETURN_DECISIONS.orderLine}</th>
              <th scope="col">{RETURN_DECISIONS.what}</th>
              <th scope="col" data-number>{RETURN_DECISIONS.quantity}</th>
              <th scope="col">{RETURN_DECISIONS.creditNote}</th>
              <th scope="col">{RETURN_DECISIONS.shippedFrom}</th>
              <th scope="col">{RETURN_DECISIONS.recordedBy}</th>
              <th scope="col">{RETURN_DECISIONS.recordedAt}</th>
              {mayUndo ? <th scope="col">{RETURN_DECISIONS.undoColumn}</th> : null}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const { decision: d } = row;
              const cn = d.credit_note.credit_note_number;
              const what = decisionKindLabel(d.kind);
              const from = creditFrom(row.location.id, d.shipped_from);
              return (
                <tr key={d.id}>
                  <td>{row.lineNumber}</td>
                  <td>
                    <DecisionWords row={row} timeZone={timeZone} />
                  </td>
                  <td data-number>{d.quantity !== null ? <SpokenQuantity served={d.quantity} unit={row.unit} /> : null}</td>
                  <td>{canOpenCreditNote ? <Link href={`/credit-notes/${d.credit_note.id}`}>{cn}</Link> : cn}</td>
                  <td>{from === null ? row.location.code : RETURN_DECISIONS.shippedFromBoth(row.location.code, from)}</td>
                  <td>{d.recorded_by.display_name}</td>
                  <td>
                    <DateTime value={d.recorded_at} form="date-time" timeZone={timeZone} />
                  </td>
                  {mayUndo ? (
                    <td>
                      {row.undoable ? (
                        <Button
                          size="sm"
                          aria-label={RETURN_DECISIONS.undoName(row.lineNumber, row.location.code, what, d.quantity !== null ? quantitySpoken(renderQuantity(d.quantity), row.unit) : null, cn, from, formatDateTime(d.recorded_at, timeZone))}
                          onClick={() => onUndo(row)}
                        >
                          {RETURN_DECISIONS.undo}
                        </Button>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      </TableScroll>
    </section>
  );
}

/** What was decided: "(undone)" after a decision that no longer stands; for an undoing, the decision it undid and when that was recorded. */
function DecisionWords({ row, timeZone }: { row: DecisionRow; timeZone: string }) {
  const { undoes } = row;
  const what = decisionKindLabel(row.decision.kind);
  if (undoes === null) return <>{row.undone ? RETURN_DECISIONS.undone(what) : what}</>;
  return (
    <>
      {RETURN_DECISIONS.undidBefore}
      {decisionKindLabel(undoes.kind)}
      {undoes.quantity !== null ? (
        <>
          {', '}
          <SpokenQuantity served={undoes.quantity} unit={row.unit} />
        </>
      ) : null}
      {RETURN_DECISIONS.undidAt}
      <DateTime value={undoes.recorded_at} form="date-time" timeZone={timeZone} />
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
  canIssueCredit: boolean;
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
   * A reading that arrived while the dialog was open left nothing to issue, and the dialog went with the offer: it is closed for
   * good, or it would open by itself once there is something to issue again.
   */
  const abandon = (next: SalesReturn) => {
    if (issueState(next, w.canIssueCredit).kind !== 'ready') setIssuing(false);
  };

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
      if (again?.kind === 'ok') {
        w.setReturn(again.salesReturn);
        abandon(again.salesReturn);
      }
      if (notes !== null) w.setSection((cur) => ({ gen: cur.gen + 1, load: notes }));
    });
    if (focusWasLost()) w.h1.current?.focus();
  };

  /** `dropped`: a decision's reading was on its way and has just been dropped, so the page reads again at Close. */
  const run = async (offer: Extract<IssueState, { kind: 'ready' }>, dropped: boolean): Promise<IssueCreditDialogResult> => {
    if (dropped) rereadOnClose.current = true;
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

  /** Says a sentence twice: under the heading, which takes focus, and in the status region. */
  const say = (text: string) => {
    w.h1.current?.focus();
    setAfter((cur) => ({ gen: (cur?.gen ?? 0) + 1, body: text }));
    w.announce(text);
  };
  /** A re-read sent before a decision landed would put the old return back: drop it and read again. */
  const rereadIfReading = () => {
    if (reading.current !== 0) void reread(true);
  };

  return { issuing, after, open: () => setIssuing(true), run, close, started, say, rereadIfReading, abandon };
}

/** Answers that say nothing about an earlier press with the same key: the server may not have looked for it. */
const SETTLES_NOTHING: readonly AdjustmentDecisionResult['kind'][] = ['unreachable', 'server-error', 'forbidden', 'session-ended', 'served', 'refused', 'quantity', 'not-credited', 'voided', 'changed'];

/**
 * Record decision's and Undo decision's page half. Each has its own action, so its own key: a lost Undo pressed again never sends
 * the Decide key. A 200 brings the return as it now reads, which replaces the one on screen. A refusal that means the return
 * changed, and a lost answer, read it again while the dialog is still open; the dialog then shows the new figures.
 */
function useDecisions(w: { h1: React.RefObject<HTMLHeadingElement | null>; salesReturn: SalesReturn; setReturn: (r: SalesReturn) => void; caller: ReturnType<typeof useApiCaller>; say: (text: string) => void; clear: () => void; rereadIfReading: () => void; abandonIssue: (next: SalesReturn) => void }) {
  const r = w.salesReturn;
  const [recordAction] = useState(() => adjustmentDecisionSend(w.caller, r.id));
  const [undoAction] = useState(() => adjustmentDecisionSend(w.caller, r.id));
  const [recording, setRecording] = useState<UndecidedRow | null>(null);
  const [undoing, setUndoing] = useState<DecisionRow | null>(null);
  /** The decisions on the line when Record decision opened: a lost answer looks for one that isn't here. */
  const before = useRef<readonly string[]>([]);
  const closing = useRef<string | null>(null);
  const number = r.sales_return_number;

  // The newest reading or answer; an older reading that lands after it is dropped.
  const turn = useRef(0);
  /** The turn of the reading on its way; null when none is. */
  const reading = useRef<number | null>(null);
  /** The page may be out of date (the last reading failed, or an answer never arrived): read once more when the dialog closes. */
  const unread = useRef(false);
  /**
   * FE-R42, as on the invoice page: the row or decision pressed when an answer never arrived and no reading showed it done. Kept
   * for each action until one of its answers settles it.
   */
  const lostRecord = useRef(new Set<string>());
  const lostUndo = useRef(new Set<string>());

  const show = (next: SalesReturn) => {
    turn.current += 1;
    unread.current = false;
    flushSync(() => {
      w.setReturn(next);
      w.abandonIssue(next);
    });
    w.rereadIfReading();
  };
  /** The return as it now reads, shown on the page; null when it couldn't be read. */
  const readAgain = async (): Promise<SalesReturn | null> => {
    const mine = ++turn.current;
    reading.current = mine;
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    const again = await loadSalesReturn(readOf(w.caller), r.id, d.signal).catch(() => null);
    d.cancel();
    if (turn.current !== mine) return null;
    reading.current = null;
    if (again?.kind !== 'ok') {
      unread.current = true;
      return null;
    }
    show(again.salesReturn);
    return again.salesReturn;
  };
  /** Issue is being pressed: a reading landing now could close its dialog under it. Says whether there was one to drop. */
  const dropReading = (): boolean => {
    if (reading.current === null || reading.current !== turn.current) return false;
    turn.current += 1;
    reading.current = null;
    return true;
  };
  const done = (text: string): DecisionDialogResult => {
    closing.current = text;
    return { kind: 'done' };
  };
  const refused = (message: string, final: boolean): DecisionDialogResult => ({ kind: 'refused', message, final });

  /** The answers both dialogs treat alike. */
  const shared = async (x: Exclude<AdjustmentDecisionResult, { kind: 'recorded' }>, unknown: boolean): Promise<DecisionDialogResult> => {
    switch (x.kind) {
      case 'earlier-recorded':
        await readAgain();
        return done(RECORD_DECISION.earlierRecorded);
      case 'not-credited':
        await readAgain();
        return refused(RECORD_DECISION.notCredited(number), true);
      case 'voided':
        await readAgain();
        return refused(RECORD_DECISION.voided(number), true);
      case 'changed':
        await readAgain();
        return refused(RECORD_DECISION.changed(number), true);
      case 'served':
        return refused(x.message, false);
      case 'forbidden':
        if (unknown) unread.current = true;
        return { kind: 'forbidden', unknown };
      case 'session-ended':
        return { kind: 'session-ended' };
      default:
        return refused(REFUSED_WITHOUT_MESSAGE, false);
    }
  };

  const record = async (choice: DecisionChoice): Promise<DecisionDialogResult> => {
    const row = recording;
    if (row === null) return refused(REFUSED_WITHOUT_MESSAGE, false);
    const cn = row.entry.credit_note.credit_note_number;
    /** Reads again and gives the dialog the row's new figures. `gone`: nothing is left to decide on it. */
    const rowAgain = async (): Promise<UndecidedRow | 'gone' | 'unread'> => {
      const now = await readAgain();
      // Without the list (`invoice.view` was lost meanwhile) nothing says that the row is gone.
      if (now === null || undecidedRows(now) === null) return 'unread';
      const again = sameUndecided(now, row);
      if (again === undefined) return 'gone';
      setRecording(again);
      return again;
    };
    const key = `${row.lineId}:${row.entry.id}`;
    const x = await recordAction(decisionBody(row, choice));
    if (!SETTLES_NOTHING.includes(x.kind)) lostRecord.current.clear();
    switch (x.kind) {
      case 'recorded': {
        show(x.salesReturn);
        const served = x.salesReturn.lines.find((l) => l.id === row.lineId)?.adjustment_decisions;
        // Without the list (`invoice.view` was lost meanwhile) nothing tells a new decision from a replayed one: both are recorded.
        if (served === undefined) return done(RECORD_DECISION.recordedMeanwhile(row.lineNumber));
        // A press after a lost one that did land is answered with the first decision: nothing new was recorded.
        return done(decisionLanded(x.salesReturn, row, choice.kind, before.current) ? RECORD_DECISION.recorded(row.lineNumber) : RECORD_DECISION.earlierRecorded);
      }
      case 'quantity':
        return { kind: 'quantity' };
      case 'over': {
        const again = await rowAgain();
        if (again === 'unread') return refused(RECORD_DECISION.overUnread, true);
        if (again === 'gone') return refused(RECORD_DECISION.nothingToDecide(cn), true);
        return { kind: 'over', atMost: again.entry.quantity_at_most };
      }
      case 'distinct-owner':
        return refused(RECORD_DECISION.distinctOwner(number), false);
      case 'distinct-impossible':
        // Settled meanwhile: there is nothing left to record first.
        return (await rowAgain()) === 'gone' ? refused(RECORD_DECISION.nothingToDecide(cn), true) : refused(RECORD_DECISION.distinctImpossible, false);
      case 'already-decided':
        await readAgain();
        return refused(RECORD_DECISION.alreadyDecided(cn), true);
      case 'nothing-to-decide':
        await readAgain();
        return refused(RECORD_DECISION.nothingToDecide(cn), true);
      case 'unreachable':
      case 'server-error': {
        const now = await readAgain();
        lostRecord.current.delete(key);
        if (now !== null && decisionLanded(now, row, choice.kind, before.current)) return done(RECORD_DECISION.recordedMeanwhile(row.lineNumber));
        lostRecord.current.add(key);
        // The press may still land after that reading.
        unread.current = true;
        return { kind: 'lost', cause: x.kind, message: RECORD_DECISION.cantTell };
      }
      default:
        return shared(x, lostRecord.current.has(key));
    }
  };

  const undo = async (confirmed: readonly string[]): Promise<DecisionDialogResult> => {
    const row = undoing;
    if (row === null) return refused(REFUSED_WITHOUT_MESSAGE, false);
    const x = await undoAction({ kind: 'reversal', reverses_decision_id: row.decision.id, acknowledged_return_ids: [...confirmed] });
    if (!SETTLES_NOTHING.includes(x.kind)) lostUndo.current.clear();
    switch (x.kind) {
      case 'recorded':
        show(x.salesReturn);
        return done(UNDO_DECISION.undone);
      case 'credited-since': {
        const d = startDeadline(ACTION_DEADLINES_MS.reread);
        const load = await loadCreditedReturns(readOf(w.caller), r, row, d.signal).catch(() => null);
        d.cancel();
        if (load?.kind === 'session-ended') return { kind: 'session-ended' };
        return load?.kind === 'ok' && load.items.length > 0 ? { kind: 'confirm', returns: load.items } : { kind: 'unlisted' };
      }
      case 'undo-owner':
        return refused(UNDO_DECISION.owner(number), true);
      case 'already-undone':
        await readAgain();
        return refused(UNDO_DECISION.already, true);
      case 'distinct-impossible':
        await readAgain();
        return refused(UNDO_DECISION.impossible, true);
      case 'unreachable':
      case 'server-error': {
        const now = await readAgain();
        lostUndo.current.delete(row.decision.id);
        if (now !== null && decisionRows(now).some((y) => y.decision.id === row.decision.id && !y.undoable)) return done(UNDO_DECISION.undoneMeanwhile);
        lostUndo.current.add(row.decision.id);
        unread.current = true;
        return { kind: 'lost', cause: x.kind, message: UNDO_DECISION.cantTell };
      }
      default:
        return shared(x, lostUndo.current.has(row.decision.id));
    }
  };

  // The close is committed first, then focus moves, then the page speaks.
  const close = ({ done: finished }: { done: boolean }) => {
    flushSync(() => {
      setRecording(null);
      setUndoing(null);
    });
    const text = closing.current;
    closing.current = null;
    if (finished && text !== null) w.say(text);
    if (unread.current) {
      unread.current = false;
      // The button that has focus may go with the old return: keep focus on the page.
      void readAgain().then(() => {
        if (focusWasLost()) w.h1.current?.focus();
      });
    }
  };
  const openRecord = (row: UndecidedRow) => {
    w.clear();
    before.current = decisionIdsOn(r, row.lineId);
    setRecording(row);
  };
  const openUndo = (row: DecisionRow) => {
    w.clear();
    setUndoing(row);
  };

  return { recording, undoing, record, undo, openRecord, openUndo, close, dropReading };
}
