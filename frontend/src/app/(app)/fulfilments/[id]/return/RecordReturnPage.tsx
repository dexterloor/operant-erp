'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { RecordReturnForm, RETURN_REASON_FIRST_ID, returnFieldId, type EarlierAttempt, type ReturnRowErrors } from '@/components/sales/RecordReturnForm';
import { Banner } from '@/components/ui/Banner';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, NOT_RECORDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { RECORD_RETURN, SALES_FORBIDDEN } from '@/copy/sales';
import type { CreateSalesReturnInput, Fulfilment, ReturnBin } from '@/lib/api/sales';
import { gateCode } from '@/lib/bff/surface';
import { isAllZeros, isBlankQuantity, RETURN_QUANTITY, returnBody, type RecordReturnAction, type RecordReturnResult, type ReturnEntry } from '@/lib/sales/returns';
import { salesReturnCreate } from '@/lib/sales/wired';
import { leaveArrivalMessage } from '../../../arrivalMessage';
import { useApiCaller } from '../../../BffProvider';
import listStyles from '../../../Lists.module.css';

/** What the server found for the select (AC-8, AC-9, AC-13): the shipping warehouse's live locations, or the fallback and why. */
export type ReturnLocations = { readonly kind: 'select'; readonly bins: readonly ReturnBin[] } | { readonly kind: 'fallback'; readonly why: 'load-failed' | 'no-warehouse' | 'not-permitted' };

export interface RecordReturnPageProps {
  /** GetFulfilment on first render. */
  fulfilment: Fulfilment;
  locations: ReturnLocations;
  /** Passes RETURN_GATES (decided on the server): the 201 goes to the new return's page only then. */
  canOpenReturn: boolean;
  /** May use ListSalesReturns: after an earlier press was recorded, the shipment's newest return is read and named. */
  canListReturns: boolean;
}

/** `says`: what this notice already tells about an earlier attempt, so the page never says it twice. */
type Notice = { gen: number; heading: string; body: ReactNode; says: EarlierAttempt };
type Focus = { gen: number; to: 'banner' } | { gen: number; to: 'reason' } | { gen: number; to: 'field'; lineId: string; field: keyof ReturnEntry };

/**
 * The Record return page's island (Credit family F-3b). The action is made ONCE per page instance in a `useState` initializer
 * (R17-5), so one Idempotency-Key is held across presses and edits until a well-formed 201 or a key conflict. Checks run
 * before any request: a reason, at least one filled line, each filled quantity in the server's own shape and not all zeros
 * (a pattern, never a comparison with what was shipped), and a location chosen on every filled line whose select starts empty
 * (FS-1). Every answer is mapped here by kind; the form stays editable after every answer, and keeps its entries.
 *
 * A return is permanent, so Record return first checks the form and opens a box; only the box sends, and it sends the body that
 * was checked. Once an answer was lost, the page and the box say so until it is known what happened: `earlier` is kept apart
 * from the notice, and nothing but another answer about that attempt changes it. Opening or leaving the box, a failed check, an
 * edit and any other refusal leave it, and the held key, alone.
 */
export function RecordReturnPage({ fulfilment, locations, canOpenReturn, canListReturns }: RecordReturnPageProps) {
  const caller = useApiCaller();
  const router = useRouter();
  const [record] = useState<RecordReturnAction>(() => salesReturnCreate(caller, fulfilment.id, canListReturns));
  const bins = locations.kind === 'select' ? locations.bins : null;
  const shipment = fulfilment.fulfilment_number;
  const lines = fulfilment.lines;
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | undefined>(undefined);
  const [entries, setEntries] = useState<ReadonlyMap<string, ReturnEntry>>(
    () => new Map(lines.map((l) => [l.id, { quantity: '', location: bins !== null && bins.some((b) => b.id === l.storage_location.id) ? l.storage_location.id : '' }])),
  );
  const [errors, setErrors] = useState<ReadonlyMap<string, ReturnRowErrors>>(new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [earlier, setEarlier] = useState<EarlierAttempt>('none');
  const [confirming, setConfirming] = useState<CreateSalesReturnInput | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // commit RED H-1 (gr-2-red.md L-8): a 201 that answers after the person left this page leaves its sentence but pulls nobody back.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const gen = useRef(0);
  const [focus, setFocus] = useState<Focus | null>(null);
  const bannerRef = useRef<HTMLParagraphElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  const { message: announced, clear: clearAnnounced } = useLiveRegion();

  useLayoutEffect(() => {
    if (focus === null) return;
    if (focus.to === 'banner') bannerRef.current?.focus();
    else if (focus.to === 'reason') document.getElementById(RETURN_REASON_FIRST_ID)?.focus();
    else document.getElementById(returnFieldId(focus.lineId, focus.field))?.focus();
  }, [focus]);

  const focusTo = (f: { to: 'banner' } | { to: 'reason' } | { to: 'field'; lineId: string; field: keyof ReturnEntry }) => {
    gen.current += 1;
    setFocus({ gen: gen.current, ...f });
  };
  const show = (heading: string, body: ReactNode, says: EarlierAttempt = 'none') => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body, says });
    focusTo({ to: 'banner' });
  };
  const type = (lineId: string, field: keyof ReturnEntry, value: string) => {
    setEntries((cur) => new Map(cur).set(lineId, { ...(cur.get(lineId) ?? { quantity: '', location: '' }), [field]: value }));
    setErrors((cur) => {
      const e = cur.get(lineId);
      if (e === undefined) return cur;
      const rest = { ...e };
      delete rest[field];
      return new Map(cur).set(lineId, rest);
    });
  };

  const settle = (sentIds: readonly string[], r: RecordReturnResult) => {
    switch (r.kind) {
      case 'recorded': {
        const href = canOpenReturn ? `/sales-returns/${r.id}` : `/fulfilments/${fulfilment.id}`;
        leaveArrivalMessage(href, canOpenReturn ? RECORD_RETURN.recordedArrival(r.number) : RECORD_RETURN.recordedStayed(r.number));
        if (mounted.current) router.push(href);
        return;
      }
      case 'earlier-recorded':
        setEarlier('recorded');
        show(
          NOT_RECORDED,
          r.newest === null ? (
            RECORD_RETURN.earlierRecordedNoNumber
          ) : (
            <>
              {RECORD_RETURN.earlierRecordedBefore}
              {canOpenReturn ? <Link href={`/sales-returns/${r.newest.id}`}>{r.newest.number}</Link> : r.newest.number}
              {RECORD_RETURN.earlierRecordedAfter}
            </>
          ),
          'recorded',
        );
        return;
      case 'quantity-over':
        show(NOT_RECORDED, RECORD_RETURN.quantityOver);
        return;
      case 'in-error-invoiced':
        show(NOT_RECORDED, RECORD_RETURN.inErrorInvoiced(shipment));
        return;
      case 'error-returns-to-origin':
        show(NOT_RECORDED, RECORD_RETURN.errorReturnsToOrigin);
        return;
      case 'served':
        show(NOT_RECORDED, r.message);
        return;
      case 'lines-refused': {
        if (r.unknownLine) {
          show(NOT_RECORDED, RECORD_RETURN.changedSinceLoaded(shipment));
          return;
        }
        const next = new Map<string, ReturnRowErrors>();
        // Each 422 index names a row in the SENT order (blank lines were never sent), matched as text, never as a number.
        const sentAt = new Map(sentIds.map((id, i) => [String(i), id]));
        const byIndex = (index: string) => sentAt.get(index);
        const put = (index: string, field: keyof ReturnRowErrors, text: (lineId: string) => string) => {
          const lineId = byIndex(index);
          if (lineId === undefined) return;
          next.set(lineId, { ...(next.get(lineId) ?? {}), [field]: text(lineId) });
        };
        for (const i of r.location) put(i, 'location', (lineId) => (bins !== null ? RECORD_RETURN.locationRefused : RECORD_RETURN.locationRefusedFallback(lines.find((l) => l.id === lineId)?.storage_location.code ?? '')));
        for (const i of r.quantity) put(i, 'quantity', () => RECORD_RETURN.quantityInvalid);
        for (const i of r.quantityFits) put(i, 'quantity', () => RECORD_RETURN.quantityFits);
        setErrors(next);
        if (r.reason) setReasonError(RECORD_RETURN.reasonRequired);
        if (r.noLines || next.size === 0) {
          show(NOT_RECORDED, r.noLines ? RECORD_RETURN.noLines : REFUSED_WITHOUT_MESSAGE);
          return;
        }
        const firstId = sentIds.find((id) => next.has(id))!;
        focusTo({ to: 'field', lineId: firstId, field: next.get(firstId)!.quantity !== undefined ? 'quantity' : 'location' });
        return;
      }
      case 'refused':
        show(NOT_RECORDED, REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const code = gateCode('CreateSalesReturn');
        const label = (code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? '';
        show(
          NOT_RECORDED,
          <>
            {SALES_FORBIDDEN.before}
            <em>{label}</em>
            {SALES_FORBIDDEN.after}
          </>,
        );
        return;
      }
      case 'not-found':
        show(NOT_RECORDED, RECORD_RETURN.changedSinceLoaded(shipment));
        return;
      case 'unreachable':
        setEarlier('unsure');
        show(COULD_NOT_REACH, RECORD_RETURN.lostAnswer, 'unsure');
        return;
      case 'server-error':
        setEarlier('unsure');
        show(WENT_WRONG, RECORD_RETURN.lostAnswer, 'unsure');
        return;
      case 'session-ended':
        return;
    }
  };

  /** Record return on the form: checks only. An old refusal goes; a notice about an earlier attempt stays. */
  const check = () => {
    if (busyRef.current) return;
    setNotice((cur) => (cur !== null && cur.says === 'none' ? null : cur));
    const next = new Map<string, ReturnRowErrors>();
    let filled = 0;
    for (const l of lines) {
      const e = entries.get(l.id) ?? { quantity: '', location: '' };
      if (isBlankQuantity(e.quantity)) continue;
      filled += 1;
      const q = e.quantity.trim();
      const err: ReturnRowErrors = {};
      if (!RETURN_QUANTITY.test(q)) err.quantity = RECORD_RETURN.quantityInvalid;
      else if (isAllZeros(q)) err.quantity = RECORD_RETURN.quantityZero;
      if (bins !== null && e.location === '') err.location = RECORD_RETURN.locationRequired(l.sales_order_line.line_number);
      if (err.quantity !== undefined || err.location !== undefined) next.set(l.id, err);
    }
    const noReason = reason === '';
    setReasonError(noReason ? RECORD_RETURN.reasonRequired : undefined);
    setErrors(next);
    if (noReason) {
      focusTo({ to: 'reason' });
      return;
    }
    if (next.size > 0) {
      const firstId = lines.find((l) => next.has(l.id))!.id;
      focusTo({ to: 'field', lineId: firstId, field: next.get(firstId)!.quantity !== undefined ? 'quantity' : 'location' });
      return;
    }
    if (filled === 0) {
      show(NOT_RECORDED, RECORD_RETURN.noLines);
      return;
    }
    setConfirming(returnBody(reason, lines, entries, bins !== null));
  };

  /** Record return in the box: the only place a return is sent from. */
  const send = async () => {
    if (busyRef.current || confirming === null) return;
    const body = confirming;
    const sentIds = body.lines.map((l) => l.fulfilment_line_id);
    busyRef.current = true;
    setBusy(true);
    clearAnnounced();
    setNotice(null);
    let r: RecordReturnResult;
    try {
      r = await record(body);
    } catch {
      r = { kind: 'unreachable' };
    }
    // The box closes first: the answer's notice, its focus and the way to the return belong to the page.
    setConfirming(null);
    if (r.kind === 'recorded') {
      // A 201 keeps the form busy: the page is navigating to the return, and another press would record a second return.
      settle(sentIds, r);
      return;
    }
    busyRef.current = false;
    setBusy(false);
    settle(sentIds, r);
  };

  return (
    <section className={listStyles.page}>
      <header className={listStyles.header}>
        <h1 id="record-return-heading" tabIndex={-1}>{RECORD_RETURN.title(shipment)}</h1>
      </header>
      <LiveRegion message={announced} />
      {notice ? (
        <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
          <p>{notice.body}</p>
        </Banner>
      ) : null}
      {earlier !== 'none' && notice?.says !== earlier ? <p data-earlier-attempt="">{earlier === 'unsure' ? RECORD_RETURN.lostAnswer : RECORD_RETURN.earlierStands}</p> : null}
      <p>{RECORD_RETURN.intro}</p>
      <p>{bins !== null ? RECORD_RETURN.bodyStock : RECORD_RETURN.bodyStockFallback}</p>
      {locations.kind === 'fallback' ? <p data-locations-note="">{locations.why === 'no-warehouse' ? RECORD_RETURN.locationsNoWarehouse : locations.why === 'not-permitted' ? RECORD_RETURN.locationsNotPermitted : RECORD_RETURN.locationsLoadFailed}</p> : null}
      <p>{RECORD_RETURN.bodyCredit}</p>
      <p>{RECORD_RETURN.cameBackNow}</p>
      <p>{RECORD_RETURN.bodyFinal}</p>
      <RecordReturnForm
        headingId="record-return-heading"
        lines={lines}
        bins={bins}
        reason={reason}
        reasonError={reasonError}
        onReason={(v) => {
          setReason(v);
          setReasonError(undefined);
        }}
        entries={entries}
        errors={errors}
        onType={type}
        onSubmit={check}
        busy={busy}
        cancel={<Link href={`/fulfilments/${fulfilment.id}`}>{RECORD_RETURN.cancel}</Link>}
        submitRef={submitRef}
        confirming={confirming === null ? null : confirming.lines.length}
        earlier={earlier}
        onConfirm={() => void send()}
        onDismiss={() => setConfirming(null)}
        backRef={backRef}
      />
    </section>
  );
}
