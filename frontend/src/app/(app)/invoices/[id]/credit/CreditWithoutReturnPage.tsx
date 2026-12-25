'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CreditWithoutReturnDialog } from '@/components/sales/CreditWithoutReturnDialog';
import { CREDIT_REASON_FIRST_ID, creditFieldId, CreditWithoutReturnForm, type CreditRow } from '@/components/sales/CreditWithoutReturnForm';
import { Banner } from '@/components/ui/Banner';
import { DateTime } from '@/components/ui/DateTime';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, NOT_CREDITED, PERMISSION_NEEDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { CREDIT_WITHOUT_RETURN, creditReasonLabel, SALES_FORBIDDEN, SALES_FORBIDDEN_AGAIN, salesCustomerRef } from '@/copy/sales';
import type { Invoice, InvoiceLine } from '@/lib/api/sales';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf, type Read } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { formatList } from '@/lib/format/lists';
import { renderMoney } from '@/lib/format/money';
import { loadInvoiceCreditNotes, type InvoiceCreditNoteRow, type InvoiceCreditNotesLoad } from '@/lib/sales/creditNotes';
import { adjustmentCreditBody, creditedBetween, invoiceStatusKey, linesInParts, loadInvoiceLines, showsAmountDue, type AdjustmentCreditAction, type AdjustmentReason } from '@/lib/sales/invoices';
import { isAllZeros, isBlankQuantity, loadPendingReturns, RETURN_QUANTITY, returnsOnOrderLines, returnsOnShippedLines, type PendingReturn, type PendingReturnsLoad } from '@/lib/sales/returns';
import { adjustmentCreditIssue } from '@/lib/sales/wired';
import { leaveArrivalMessage } from '../../../arrivalMessage';
import { useApiCaller, useViewerTimeZone } from '../../../BffProvider';
import listStyles from '../../../Lists.module.css';

/** What the server read for the form. `returns` is null for a viewer who may not list them. */
export interface CreditFormReads {
  readonly lines: InvoiceLine[];
  /** The location code of each shipped line whose order line has several, by the shipped line's id. Null when it wasn't read. */
  readonly shippedFrom: Readonly<Record<string, string>> | null;
  readonly creditNotes: InvoiceCreditNotesLoad;
  readonly returns: PendingReturnsLoad | null;
}

export interface CreditWithoutReturnPageProps {
  /** GetInvoice on first render. */
  invoice: Invoice;
  /** Null when the invoice takes no credit: the page then says why, and has no form. */
  form: CreditFormReads | null;
  /** Each is decided on the server; what it names is a link only then. */
  canOpenCreditNote: boolean;
  canOpenShipment: boolean;
  canOpenReturn: boolean;
  /** May use ListSalesReturns: the shipment's returns are read again only then. */
  canListReturns: boolean;
}

/** The invoice's credit notes as last read. `complete` is false after a failed read or with a second page; `read` once one succeeded. */
interface Notes {
  readonly items: readonly InvoiceCreditNoteRow[];
  readonly complete: boolean;
  readonly read: boolean;
}
interface Returns {
  readonly items: readonly PendingReturn[];
  readonly complete: boolean;
}
interface Notice {
  readonly gen: number;
  readonly heading: string;
  readonly body: ReactNode;
}

const notesOf = (load: InvoiceCreditNotesLoad | null, before?: Notes): Notes =>
  load !== null && load.kind === 'ok' ? { items: load.items, complete: load.nextCursor === null, read: true } : { items: before?.items ?? [], complete: false, read: before?.read ?? false };
const returnsOf = (load: PendingReturnsLoad | null, before?: Returns): Returns => (load !== null && load.kind === 'ok' ? { items: load.items, complete: load.complete } : { items: before?.items ?? [], complete: false });
const orderLineOf = (l: InvoiceLine): string => l.fulfilment_line.sales_order_line.id;

/** Why the invoice takes no credit, or null when it does. */
function closedBecause(invoice: Invoice): string | null {
  if (showsAmountDue(invoice)) return null;
  const key = invoiceStatusKey(invoice);
  const number = invoice.invoice_number;
  if (key === 'paid') return CREDIT_WITHOUT_RETURN.paid(number);
  if (key === 'void') return CREDIT_WITHOUT_RETURN.voided(number);
  return key === 'credited' ? CREDIT_WITHOUT_RETURN.creditedInFull(number) : CREDIT_WITHOUT_RETURN.notOpen(number);
}

/** `/invoices/[id]/credit`. Without its reads the page only says why the invoice takes no credit. */
export function CreditWithoutReturnPage({ invoice, form, ...may }: CreditWithoutReturnPageProps) {
  if (form !== null) return <CreditForm invoice={invoice} form={form} {...may} />;
  return (
    <section className={listStyles.page}>
      <PageHeading number={invoice.invoice_number} />
      <p>{closedBecause(invoice) ?? CREDIT_WITHOUT_RETURN.notOpen(invoice.invoice_number)}</p>
      <p>
        <Link href={`/invoices/${invoice.id}`}>{CREDIT_WITHOUT_RETURN.goToInvoice(invoice.invoice_number)}</Link>
      </p>
    </section>
  );
}

const HEADING_ID = 'credit-without-return-heading';
function PageHeading({ number }: { number: string }) {
  return (
    <header className={listStyles.header}>
      <h1 id={HEADING_ID} tabIndex={-1}>
        {CREDIT_WITHOUT_RETURN.title(number)}
      </h1>
    </header>
  );
}

/**
 * The form and its confirm. One action per page instance, so one Idempotency-Key is held until an answer uses it up.
 *
 * **Every final press reads the lines again first,** a retry included, and sends nothing when a credited figure moved or the read failed.
 * That never touches the key. So after a lost answer that did land, the first retry is stopped and shows the new figures, and the next one
 * sends the same key and body, which the server answers with the credit note it already issued.
 *
 * Quantities are checked by their shape and compared as served text; nothing is added up, and no total is shown. Every answer is said by
 * the refusal's rule. The entries stay whatever happens. A tick goes only when its return leaves the list.
 */
function CreditForm({ invoice, form, canOpenCreditNote, canOpenShipment, canOpenReturn, canListReturns }: Omit<CreditWithoutReturnPageProps, 'form'> & { form: CreditFormReads }) {
  const caller = useApiCaller();
  const router = useRouter();
  const timeZone = useViewerTimeZone();
  const [send] = useState<AdjustmentCreditAction>(() => adjustmentCreditIssue(caller, invoice.id));
  const number = invoice.invoice_number;
  const [lines, setLines] = useState<readonly InvoiceLine[]>(form.lines);
  const [notes, setNotes] = useState<Notes>(() => notesOf(form.creditNotes));
  const [returns, setReturns] = useState<Returns>(() => returnsOf(form.returns));
  const [reason, setReason] = useState<AdjustmentReason | null>(null);
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const [entries, setEntries] = useState<ReadonlyMap<string, string>>(new Map());
  const [errors, setErrors] = useState<ReadonlyMap<string, string>>(new Map());
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  /** The invoice was paid or voided meanwhile: only the message and the way back stay. */
  const [closed, setClosed] = useState(false);
  const gen = useRef(0);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const { message: announced, announce, clear: clearAnnounced } = useLiveRegion();
  // An answer that arrives after the person left moves nobody.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  /** The credit notes known before the press whose answer was lost (or else the latest press), so a new one can be told apart; `unread`: none could be read. */
  const before = useRef<ReadonlySet<string> | 'unread' | null>(null);
  /** An earlier press lost its answer, so it may have been issued. Cleared once the server shows that it wasn't, or that it was. */
  const lost = useRef(false);

  const quantityOf = (l: InvoiceLine, from: ReadonlyMap<string, string> = entries) => from.get(l.id) ?? '';
  const typedLines = (from: ReadonlyMap<string, string>) => lines.filter((l) => !isBlankQuantity(quantityOf(l, from)));
  const listedIn = (all: readonly PendingReturn[], from: ReadonlyMap<string, string>) => returnsOnOrderLines(all, new Set(typedLines(from).map(orderLineOf)));
  const listed = listedIn(returns.items, entries);
  const tickedShown = listed.filter((r) => !r.inError && ticked.has(r.id));

  const rowsPerLine = new Map<string, InvoiceLine[]>();
  for (const l of lines) rowsPerLine.set(orderLineOf(l), [...(rowsPerLine.get(orderLineOf(l)) ?? []), l]);
  const codeOf = (l: InvoiceLine): string | undefined => form.shippedFrom?.[l.fulfilment_line.id];
  const lineCell = (l: InvoiceLine) => {
    const rows = rowsPerLine.get(orderLineOf(l)) ?? [l];
    const from = rows.every((x) => codeOf(x) !== undefined) ? (codeOf(l) ?? null) : null;
    return CREDIT_WITHOUT_RETURN.lineCell(l.fulfilment_line.sales_order_line.line_number, rows.length > 1 ? { from, row: rows.indexOf(l) + 1, of: rows.length } : null);
  };
  const itemCell = (l: InvoiceLine) => CREDIT_WITHOUT_RETURN.itemCell(l.inventory_item.sku, l.inventory_item.name);

  /** Drops the ticks of returns that are no longer listed. */
  const keepTicks = (now: readonly PendingReturn[]) => {
    const ids = new Set(now.map((r) => r.id));
    setTicked((cur) => new Set([...cur].filter((id) => ids.has(id))));
  };
  const type = (rowId: string, value: string) => {
    const next = new Map(entries).set(rowId, value);
    setEntries(next);
    setErrors((cur) => {
      if (!cur.has(rowId)) return cur;
      const rest = new Map(cur);
      rest.delete(rowId);
      return rest;
    });
    const now = listedIn(returns.items, next);
    keepTicks(now);
    if (now.some((r) => !listed.some((x) => x.id === r.id))) announce(CREDIT_WITHOUT_RETURN.returnsShown(formatList(now.map((r) => r.number))));
    else if (now.length === 0) clearAnnounced();
  };

  /** One read under its own deadline; null when it threw. */
  const reading = async <T,>(load: (read: Read, signal: AbortSignal) => Promise<T>): Promise<T | null> => {
    const d = startDeadline(ACTION_DEADLINES_MS.reread);
    try {
      return await load(readOf(caller), d.signal);
    } catch {
      return null;
    } finally {
      d.cancel();
    }
  };
  const readNotes = () => reading((read, signal) => loadInvoiceCreditNotes(read, invoice.id, { q: '', cursor: null }, signal));
  const readReturns = async (): Promise<PendingReturnsLoad | null> => (canListReturns ? reading((read, signal) => loadPendingReturns(read, invoice.fulfilment.id, signal)) : null);
  const showReturns = (load: PendingReturnsLoad | null) => {
    const now = returnsOf(load, returns);
    setReturns(now);
    keepTicks(listedIn(now.items, entries));
  };

  /** Closes the dialog, commits what was learned, then moves focus: the dialog must be gone before the page can take it. */
  const settle = (commit: () => void, focus: () => void) => {
    if (!mounted.current) return;
    busyRef.current = false;
    flushSync(() => {
      setConfirming(false);
      setBusy(false);
      commit();
    });
    focus();
  };
  const say = (heading: string, body: ReactNode) => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
  };
  const show = (heading: string, body: ReactNode, commit: () => void = () => undefined) =>
    settle(
      () => {
        commit();
        say(heading, body);
      },
      () => bannerRef.current?.focus(),
    );
  const noteLink = (n: InvoiceCreditNoteRow) => (canOpenCreditNote ? <Link href={`/credit-notes/${n.id}`}>{n.credit_note_number}</Link> : n.credit_note_number);
  /** The newest credit note without a return that wasn't there before the first press, or undefined. */
  const newNote = (load: InvoiceCreditNotesLoad | null): InvoiceCreditNoteRow | undefined => {
    const known = before.current;
    if (load === null || load.kind !== 'ok' || known === null || known === 'unread') return undefined;
    return load.items.find((n) => n.sales_return === null && !known.has(n.id));
  };

  /** Someone credited the invoice meanwhile: reads what else that may have changed, then says it over the new figures. */
  const showMoved = async (now: readonly InvoiceLine[], message: string) => {
    const [noteLoad, returnLoad] = await Promise.all([readNotes(), readReturns()]);
    show(NOT_CREDITED, message, () => {
      setLines(now);
      setNotes(notesOf(noteLoad, notes));
      showReturns(returnLoad);
    });
  };
  /** A waiting return that can't be named: who may list returns can look for it. */
  const unnamed = canListReturns ? CREDIT_WITHOUT_RETURN.returnNotLoaded : CREDIT_WITHOUT_RETURN.returnNotShown;

  const onSubmit = () => {
    if (busyRef.current) return;
    clearAnnounced();
    const wrong = new Map<string, string>();
    const filled = typedLines(entries);
    for (const l of filled) {
      const q = quantityOf(l).trim();
      if (!RETURN_QUANTITY.test(q) || isAllZeros(q)) wrong.set(l.id, CREDIT_WITHOUT_RETURN.quantityInvalid);
    }
    flushSync(() => {
      setNotice(null);
      setErrors(wrong);
      setReasonError(reason === null ? CREDIT_WITHOUT_RETURN.reasonRequired : undefined);
      if (reason !== null && filled.length === 0) say(NOT_CREDITED, CREDIT_WITHOUT_RETURN.noLines);
    });
    if (reason === null) return document.getElementById(CREDIT_REASON_FIRST_ID)?.focus();
    if (filled.length === 0) return bannerRef.current?.focus();
    const first = filled.find((l) => wrong.has(l.id));
    if (first !== undefined) return document.getElementById(creditFieldId(first.id))?.focus();
    setConfirming(true);
  };

  /** The dialog's button: check, then send, then say what happened. */
  const issue = async () => {
    if (busyRef.current || reason === null) return;
    busyRef.current = true;
    setBusy(true);
    const now = await reading((read, signal) => loadInvoiceLines(read, invoice.id, signal));
    if (now?.kind === 'session-ended') return;
    if (now === null || now.kind !== 'ok') {
      // An earlier press may have been issued, so "nothing was issued" can't be said.
      if (lost.current) return show(now === null || now.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG, CREDIT_WITHOUT_RETURN.cantTell(number));
      return show(NOT_CREDITED, CREDIT_WITHOUT_RETURN.checkFailed(number));
    }
    if (creditedBetween(lines, now.lines)) return showMoved(now.lines, CREDIT_WITHOUT_RETURN.creditedMeanwhile(number, lost.current));
    // After a lost answer the older list stays, because that press may be what issued a credit note missing from it.
    if (!lost.current) before.current = notes.read ? new Set(notes.items.map((n) => n.id)) : 'unread';
    const sent = typedLines(entries);
    const several = sent.some((l) => (rowsPerLine.get(orderLineOf(l)) ?? []).length > 1) ? ` ${CREDIT_WITHOUT_RETURN.severalRows}` : '';
    const r = await send(adjustmentCreditBody(reason, lines, entries, tickedShown.map((x) => x.id)));
    if (r.earlierNotIssued) lost.current = false;
    const close = (message: string) =>
      show(
        NOT_CREDITED,
        <>
          {message} <Link href={`/invoices/${invoice.id}`}>{CREDIT_WITHOUT_RETURN.goToInvoice(number)}</Link>
        </>,
        () => setClosed(true),
      );
    switch (r.kind) {
      case 'issued': {
        // The dialog stays busy: the page is going to the credit note, and another press would issue a second one.
        const href = canOpenCreditNote ? `/credit-notes/${r.id}` : `/invoices/${invoice.id}`;
        leaveArrivalMessage(href, CREDIT_WITHOUT_RETURN.issuedArrival(r.creditNoteNumber, number));
        if (mounted.current) router.push(href);
        return;
      }
      case 'earlier-issued': {
        // The list on the page then names it, with its link.
        const load = await readNotes();
        lost.current = false;
        return show(NOT_CREDITED, CREDIT_WITHOUT_RETURN.earlierIssued, () => setNotes(notesOf(load, notes)));
      }
      case 'unreachable':
      case 'server-error': {
        lost.current = true;
        // The figures stay as they are, so that the next press sees them move if this one was issued.
        const load = await readNotes();
        const found = newNote(load);
        return show(
          r.kind === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG,
          found === undefined ? (
            CREDIT_WITHOUT_RETURN.cantTell(number)
          ) : (
            <>
              {noteLink(found)}
              {CREDIT_WITHOUT_RETURN.landedAfter(number)}
            </>
          ),
          () => setNotes(notesOf(load, notes)),
        );
      }
      case 'paid':
        return close(CREDIT_WITHOUT_RETURN.paid(number));
      case 'voided':
        return close(CREDIT_WITHOUT_RETURN.voided(number));
      case 'payment-reversed':
        return show(NOT_CREDITED, CREDIT_WITHOUT_RETURN.paymentReversed(number));
      case 'over-billed': {
        const again = await reading((read, signal) => loadInvoiceLines(read, invoice.id, signal));
        const message = `${CREDIT_WITHOUT_RETURN.overBilled}${several}`;
        if (again === null || again.kind !== 'ok' || !creditedBetween(lines, again.lines)) return show(NOT_CREDITED, message);
        return showMoved(again.lines, `${message} ${CREDIT_WITHOUT_RETURN.overBilledSince(number)}`);
      }
      case 'free-line':
        return show(NOT_CREDITED, CREDIT_WITHOUT_RETURN.freeLine);
      case 'no-amount':
        return show(NOT_CREDITED, CREDIT_WITHOUT_RETURN.noAmount);
      case 'pending': {
        const load = await readReturns();
        // A line's room is counted on that shipped line alone, so only its own returns can be what takes it.
        const shippedLines = new Set(sent.map((l) => l.fulfilment_line.id));
        const waiting = load !== null && load.kind === 'ok' ? returnsOnShippedLines(load.items, shippedLines) : [];
        // Name only a return still owed a credit on one of these lines; only a decision about such a line can free room. The server also counts
        // units too few to come to any money. A return with only those isn't named, and the message stays general.
        // A settled one can still be listed. It is never named, because nothing done on it would help.
        const owed = waiting.filter((x) => x.lines.some((l) => l.demanded && shippedLines.has(l.shippedLineId)));
        const decide = owed.find((x) => x.lines.some((l) => l.undecided && shippedLines.has(l.shippedLineId)));
        const inError = owed.find((x) => x.inError);
        const first = owed[0];
        const text =
          decide !== undefined
            ? CREDIT_WITHOUT_RETURN.decideFirst(decide.number)
            : inError !== undefined
              ? CREDIT_WITHOUT_RETURN.returnInError(inError.number)
              : first !== undefined
                ? `${CREDIT_WITHOUT_RETURN.returnTakesRoom(first.number)}${several}`
                : unnamed;
        return show(NOT_CREDITED, text, () => showReturns(load));
      }
      case 'not-ticked': {
        const load = await readReturns();
        const waiting = load !== null && load.kind === 'ok' ? listedIn(load.items, entries) : [];
        const orderLines = new Set(sent.map(orderLineOf));
        // The server asks only about returns still owed a credit. The list also holds settled ones, which are never named.
        const owed = waiting.filter((x) => x.lines.some((l) => l.demanded && orderLines.has(l.orderLineId)));
        const inError = owed.find((x) => x.inError);
        const unticked = owed.find((x) => !x.inError && !ticked.has(x.id));
        const text = inError !== undefined ? CREDIT_WITHOUT_RETURN.returnInError(inError.number) : unticked !== undefined ? CREDIT_WITHOUT_RETURN.tickReturn(unticked.number) : unnamed;
        return show(NOT_CREDITED, text, () => showReturns(load));
      }
      case 'distinct-owner':
        return show(NOT_CREDITED, CREDIT_WITHOUT_RETURN.distinctOwner);
      case 'served':
        return show(NOT_CREDITED, r.message);
      case 'quantity': {
        // Each index is the line's place in the request, matched as text.
        const refused = sent.filter((_, i) => r.sentIndexes.includes(String(i)));
        if (refused[0] === undefined) return show(NOT_CREDITED, REFUSED_WITHOUT_MESSAGE);
        const first = refused[0].id;
        return settle(
          () => setErrors(new Map(refused.map((l) => [l.id, CREDIT_WITHOUT_RETURN.quantityInvalid]))),
          () => document.getElementById(creditFieldId(first))?.focus(),
        );
      }
      case 'changed':
        return show(
          NOT_CREDITED,
          <>
            {CREDIT_WITHOUT_RETURN.changed(number)} <a href={`/invoices/${invoice.id}/credit`}>{CREDIT_WITHOUT_RETURN.reload}</a>
          </>,
        );
      case 'refused':
        return show(NOT_CREDITED, REFUSED_WITHOUT_MESSAGE);
      case 'forbidden': {
        const code = gateCode('IssueAdjustmentCreditNote');
        const words = lost.current ? SALES_FORBIDDEN_AGAIN : SALES_FORBIDDEN;
        return show(
          lost.current ? PERMISSION_NEEDED : NOT_CREDITED,
          <>
            {lost.current ? CREDIT_WITHOUT_RETURN.cantTell(number) : null}
            {words.before}
            <em>{(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''}</em>
            {words.after}
          </>,
        );
      }
      case 'session-ended':
        return;
    }
  };

  const earlier = notes.items.filter((n) => n.sales_return === null);
  return (
    <section className={listStyles.page}>
      <PageHeading number={number} />
      <LiveRegion message={announced} visuallyHidden />
      {notice ? (
        <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef} describeBody>
          <p>{notice.body}</p>
        </Banner>
      ) : null}
      {closed ? null : (
        <>
          <p>
            {CREDIT_WITHOUT_RETURN.introBefore(number)}
            {canOpenShipment ? <Link href={`/fulfilments/${invoice.fulfilment.id}`}>{CREDIT_WITHOUT_RETURN.introShipment}</Link> : CREDIT_WITHOUT_RETURN.introShipment}
            {CREDIT_WITHOUT_RETURN.introAfter}
          </p>
          {earlier.length > 0 ? (
            <section aria-labelledby="credit-earlier-heading">
              <h2 id="credit-earlier-heading">{CREDIT_WITHOUT_RETURN.earlierHeading}</h2>
              <ul>
                {earlier.map((n) => (
                  <li key={n.id}>
                    {noteLink(n)}
                    {CREDIT_WITHOUT_RETURN.earlierRow(creditReasonLabel(n.reason))}
                    <DateTime value={n.issued_at} form="date" timeZone={timeZone} />
                  </li>
                ))}
              </ul>
              <p>{CREDIT_WITHOUT_RETURN.earlierNote}</p>
            </section>
          ) : null}
          {notes.complete ? null : <p data-credits-incomplete="">{CREDIT_WITHOUT_RETURN.earlierNotAllShown}</p>}
          <CreditWithoutReturnForm
            headingId={HEADING_ID}
            currency={invoice.currency_code}
            inParts={linesInParts(lines).length > 0}
            rows={lines.map((l): CreditRow => ({
              id: l.id,
              line: lineCell(l),
              item: itemCell(l),
              unit: l.unit_of_measure_code,
              unitPrice: renderMoney(l.unit_price, invoice.currency_code),
              shipped: l.fulfilment_line.quantity,
              billed: l.quantity_billed,
              credited: l.quantity_credited,
            }))}
            reason={reason}
            reasonError={reasonError}
            onReason={(r) => {
              setReason(r);
              setReasonError(undefined);
            }}
            entries={entries}
            errors={errors}
            onType={type}
            returns={listed}
            returnsComplete={returns.complete}
            ticked={ticked}
            onTick={(id, on) => setTicked((cur) => (on ? new Set([...cur, id]) : new Set([...cur].filter((x) => x !== id))))}
            canOpenReturn={canOpenReturn}
            onSubmit={onSubmit}
            cancel={<Link href={`/invoices/${invoice.id}`}>{CREDIT_WITHOUT_RETURN.cancel}</Link>}
            submitRef={submitRef}
          />
        </>
      )}
      {confirming && reason !== null ? (
        <CreditWithoutReturnDialog
          invoiceNumber={number}
          customer={salesCustomerRef(invoice.customer.code, invoice.customer.name)}
          reason={CREDIT_WITHOUT_RETURN.reasons[reason].label}
          lines={typedLines(entries).map((l) => ({ id: l.id, line: lineCell(l), item: itemCell(l), quantity: quantityOf(l).trim(), unit: l.unit_of_measure_code, unitPrice: renderMoney(l.unit_price, invoice.currency_code) }))}
          different={tickedShown.map((r) => r.number)}
          busy={busy}
          onIssue={() => void issue()}
          onClose={() => setConfirming(false)}
          fallbackFocusRef={submitRef}
        />
      ) : null}
    </section>
  );
}
