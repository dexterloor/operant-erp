'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, useTransition, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { NewOrderForm } from '@/components/purchasing/NewOrderForm';
import { ReorderLines, type ReorderLine } from '@/components/purchasing/ReorderLines';
import { PermissionDenied, RegionError } from '@/components/states/PageStates';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { NEW_PURCHASE_ORDER, REORDER_ORDER } from '@/copy/purchasing';
import type { ReorderSuggestion } from '@/lib/api/overview';
import { ACTION_DEADLINES_MS, startDeadline } from '@/lib/bff/deadline';
import { readOf } from '@/lib/bff/reads';
import { gateCode } from '@/lib/bff/surface';
import { loadReorderSuggestions } from '@/lib/overview/load';
import { isOrderable, orderGap, suggestionsFrom } from '@/lib/overview/orderable';
import type { REORDER_ORDER_GATES } from '@/lib/purchasing/gates';
import { loadDraftedItems, loadSupplierDrafts, type DraftReference, type SupplierChoice, type WarehouseChoicesLoad } from '@/lib/purchasing/load';
import { MAX_CREATE_LINES, type CreateOrderAction, type CreateOrderResult } from '@/lib/purchasing/results';
import { focusWasLost } from '../../ArchivableList';
import { useApiCaller } from '../../BffProvider';
import listStyles from '../../Lists.module.css';
import { useNewOrder } from './NewPurchaseOrderPage';

// `/purchase-orders/new?reorder_from={supplier id}`: a new order whose lines are one supplier's reorder suggestions. The address
// holds the supplier's id and nothing else; the server page reads the supplier and the suggestions.
//
// Drafts don't count as on order, so an item stays suggested after a draft was made for it. Whenever the form appears, on Back too,
// the browser therefore checks before anything is ticked: the supplier's drafts first, then those drafts' lines and the suggestions
// again, side by side. Drafts first, so an order approved in between is either still a draft here or already counted there.

/** What the server read: the order can be started, or why not. */
export type ReorderStart =
  | { readonly kind: 'ok'; readonly supplier: SupplierChoice; readonly rows: readonly ReorderSuggestion[] }
  | { readonly kind: 'archived'; readonly name: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'failed'; readonly unreachable: boolean };

export interface ReorderOrderPageProps {
  start: ReorderStart;
  warehouses: WarehouseChoicesLoad;
  canOpenItem: boolean;
  canEditLines: boolean;
}

const EMPTY_ORDER_HREF = '/purchase-orders/new';
const startEmpty = (
  <p>
    <Link href={EMPTY_ORDER_HREF}>{REORDER_ORDER.startEmpty}</Link>
  </p>
);

/** ST-4b for one of `REORDER_ORDER_GATES`, naming the first permission missing. The viewer may use the ordinary form, so it is offered. */
export function ReorderOrderDenied({ operation, code }: { operation: (typeof REORDER_ORDER_GATES)[number]; code: string | null }) {
  return (
    <PermissionDenied
      resourcePlural={REORDER_ORDER.denied[operation]}
      permissionName={(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''}
      renderLink={({ href, className, children }) => (
        <>
          <Link href={EMPTY_ORDER_HREF} className={className}>
            {REORDER_ORDER.startEmpty}
          </Link>
          <Link href={href} className={className}>
            {children}
          </Link>
        </>
      )}
    />
  );
}

export function ReorderOrderPage({ start, warehouses, canOpenItem, canEditLines }: ReorderOrderPageProps) {
  const router = useRouter();
  const region = useLiveRegion();
  const heading = useRef<HTMLHeadingElement>(null);
  const root = useRef<HTMLElement>(null);
  const failure = useRef<HTMLDivElement>(null);
  const [retrying, startRetry] = useTransition();
  // Counts the server's answers: a new one starts the form, and its check, afresh, and a repeat failure is a new region error.
  const [answer, setAnswer] = useState({ from: start, gen: 0 });
  // The suggestions couldn't be read again by the form's check: the form has given way to the region error, until a new answer.
  const [lost, setLost] = useState<{ readonly from: ReorderStart; readonly unreachable: boolean } | null>(null);
  if (answer.from !== start) setAnswer({ from: start, gen: answer.gen + 1 });

  // A new answer after Retry: its button may have gone with the focus.
  const gen = answer.gen;
  useLayoutEffect(() => {
    if (gen > 0 && focusWasLost()) heading.current?.focus();
  }, [gen]);

  const failed = start.kind === 'failed' ? start : lost !== null && lost.from === start ? lost : null;
  const { announce } = region;
  /** Commits what replaces something on the page. Focus moves only when it was in what went; true then. */
  const replace = useCallback((commit: () => void, focusTo: () => HTMLElement | null | undefined = () => heading.current) => {
    const inside = root.current?.contains(document.activeElement) ?? false;
    flushSync(commit);
    if (!inside || !focusWasLost()) return false;
    focusTo()?.focus();
    return true;
  }, []);
  const onLost = useCallback(
    (unreachable: boolean) => {
      const moved = replace(() => setLost({ from: start, unreachable }), () => failure.current?.querySelector('h2'));
      // Focus on the error's heading reads it.
      if (!moved) announce(`${unreachable ? COULD_NOT_REACH : WENT_WRONG} ${REORDER_ORDER.loadFailed}`);
    },
    [start, announce, replace],
  );

  return (
    <section ref={root} className={listStyles.page}>
      <LiveRegion message={region.message} visuallyHidden />
      <header className={listStyles.header}>
        <h1 ref={heading} tabIndex={-1}>
          {NEW_PURCHASE_ORDER.heading}
        </h1>
      </header>
      {failed !== null ? (
        <div ref={failure}>
          <RegionError
            key={gen}
            autoFocus={start.kind === 'failed' && gen > 0}
            heading={failed.unreachable ? COULD_NOT_REACH : WENT_WRONG}
            body={REORDER_ORDER.loadFailed}
            retrying={retrying}
            onRetry={() => {
              region.clear();
              startRetry(() => router.refresh());
            }}
          />
          {startEmpty}
        </div>
      ) : start.kind === 'ok' ? (
        <StartedOrder key={gen} supplier={start.supplier} served={start.rows} warehouses={warehouses} canOpenItem={canOpenItem} canEditLines={canEditLines} announce={announce} onLost={onLost} replace={replace} />
      ) : (
        <>
          <p>{start.kind === 'archived' ? REORDER_ORDER.archived(start.name) : REORDER_ORDER.notFound}</p>
          {startEmpty}
        </>
      )}
    </section>
  );
}

type LeftOutWhy = keyof typeof REORDER_ORDER.gap;
interface LeftOut {
  readonly itemId: string;
  readonly item: string;
  readonly why: LeftOutWhy;
}

/** This supplier's suggestions, split into the lines an order can have and the rest with why. Served order, both. */
function split(rows: readonly ReorderSuggestion[], supplier: SupplierChoice): { lines: ReorderLine[]; leftOut: LeftOut[] } {
  const lines: ReorderLine[] = [];
  const leftOut: LeftOut[] = [];
  for (const row of rows) {
    const { id: itemId, sku, name } = row.inventory_item;
    const leave = (why: LeftOutWhy) => leftOut.push({ itemId, item: REORDER_ORDER.itemCell(sku, name), why });
    if (!isOrderable(row)) leave(orderGap(row) === 'no-quantity' ? 'no-quantity' : 'not-in-catalogue');
    // The order is in the supplier's currency. A cost in another one can only be a change made between the two reads.
    else if (row.currency_code !== supplier.currency_code) leave('other-currency');
    else lines.push({ itemId, sku, name, unit: row.unit_of_measure_code, onHand: row.qty_on_hand_total, onOrder: row.qty_on_order, reorderPoint: row.reorder_point, suggested: row.suggested_quantity, unitCost: row.unit_cost, currency: row.currency_code });
  }
  return { lines, leftOut };
}

/** The first items that aren't on a draft, as many as one order can have. */
const firstFree = (lines: readonly ReorderLine[], onDrafts: ReadonlyMap<string, unknown>): string[] =>
  lines
    .filter((l) => !onDrafts.has(l.itemId))
    .slice(0, MAX_CREATE_LINES)
    .map((l) => l.itemId);

const NO_DRAFTS: ReadonlyMap<string, readonly DraftReference[]> = new Map();
const NO_ERRORS: ReadonlyMap<string, string> = new Map();
/** What the check couldn't see: some of the drafts, or whether there are any. */
type Missed = 'drafts' | 'list' | null;

interface StartedOrderProps {
  supplier: SupplierChoice;
  served: readonly ReorderSuggestion[];
  warehouses: WarehouseChoicesLoad;
  canOpenItem: boolean;
  canEditLines: boolean;
  announce: (text: string) => void;
  onLost: (unreachable: boolean) => void;
  replace: (commit: () => void) => boolean;
}

function StartedOrder({ supplier, served, warehouses, canOpenItem, canEditLines, announce, onLost, replace }: StartedOrderProps) {
  const caller = useApiCaller();
  const { create: send, reloadWarehouses, onCreated } = useNewOrder();
  const [rows, setRows] = useState(served);
  const { lines, leftOut } = useMemo(() => split(rows, supplier), [rows, supplier]);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(() => new Set());
  const [onDrafts, setOnDrafts] = useState(NO_DRAFTS);
  const [missed, setMissed] = useState<Missed>(null);
  // True from the first render: the check starts when the form does. Without a form there is nothing to check.
  const [checking, setChecking] = useState(lines.length > 0);
  const [sending, setSending] = useState(false);
  const [errors, setErrors] = useState(NO_ERRORS);
  const [problem, setProblem] = useState<{ sentence: string; itemId: string } | null>(null);
  const boxes = useRef(new Map<string, HTMLInputElement>());
  /** The check under way; leaving the form stops it. */
  const underWay = useRef<AbortController | null>(null);

  /** Runs `ask` as the one check under way, under one deadline. Null when the form was left meanwhile. */
  const check = async <T,>(ask: (signal: AbortSignal) => Promise<T>): Promise<T | null> => {
    const stop = new AbortController();
    underWay.current = stop;
    const deadline = startDeadline(ACTION_DEADLINES_MS.reread);
    deadline.signal.addEventListener('abort', () => stop.abort(), { once: true });
    try {
      const answer = await ask(stop.signal);
      return underWay.current === stop ? answer : null;
    } finally {
      deadline.cancel();
    }
  };

  /** The supplier's drafts, then the lines of the newest with `beside` next to them. A 401 is the caller's (the session-ended notice). */
  const readDrafts = async <T,>(signal: AbortSignal, beside: () => Promise<T>): Promise<{ onDrafts: ReadonlyMap<string, readonly DraftReference[]>; missed: Missed; beside: T } | 'session-ended'> => {
    const read = readOf(caller);
    const drafts = await loadSupplierDrafts(read, supplier.id, signal);
    if (drafts.kind === 'session-ended') return 'session-ended';
    const [items, other] = await Promise.all([loadDraftedItems(read, drafts.kind === 'ok' ? drafts.newest : [], signal), beside()]);
    if (items.kind === 'session-ended') return 'session-ended';
    return { onDrafts: items.onDrafts, missed: drafts.kind !== 'ok' ? 'list' : drafts.more || !items.complete ? 'drafts' : null, beside: other };
  };

  const firstCheck = useEffectEvent(async () => {
    if (lines.length === 0) return;
    const found = await check((signal) => readDrafts(signal, () => loadReorderSuggestions(readOf(caller), signal)));
    if (found === null || found === 'session-ended') return;
    const fresh = found.beside;
    if (fresh.kind === 'session-ended') return;
    if (fresh.kind !== 'ok') {
      onLost(fresh.kind === 'unreachable');
      return;
    }
    const freshRows = suggestionsFrom(fresh.rows, supplier.id);
    const now = split(freshRows, supplier).lines;
    const start = found.missed === null ? firstFree(now, found.onDrafts) : [];
    replace(() => {
      setRows(freshRows);
      setOnDrafts(found.onDrafts);
      setMissed(found.missed);
      setTicked(new Set(start));
      setChecking(false);
    });
    if (now.length === 0) {
      announce(freshRows.length === 0 ? `${REORDER_ORDER.nothing}.` : `${REORDER_ORDER.noneOrderable}.`);
      return;
    }
    announce(REORDER_ORDER.checked(start.length, now.length, now.filter((l) => found.onDrafts.has(l.itemId)).length, found.missed));
  });
  useEffect(() => {
    void firstCheck();
    return () => {
      const running = underWay.current;
      underWay.current = null;
      running?.abort();
    };
  }, []);

  /**
   * After a lost answer: the order may have been created. Only the drafts are read again. Items found on one are marked and unticked,
   * and no other tick changes. Finding nothing says nothing: the order may still be saving, and the form already says to look.
   */
  const checkAfterLostAnswer = async (sentTicks: ReadonlySet<string>) => {
    setChecking(true);
    // Emptied first, so a check that says the same as the last one is heard again.
    announce('');
    const found = await check((signal) => readDrafts(signal, async () => null));
    if (found === null || found === 'session-ended') return;
    setChecking(false);
    setMissed(found.missed);
    const marks = new Map([...onDrafts, ...found.onDrafts]);
    const left = [...sentTicks].filter((id) => !found.onDrafts.has(id));
    setOnDrafts(marks);
    setTicked(new Set(left));
    // A check that found nothing says nothing: the order may still be saving. One that couldn't look says so.
    if (left.length < sentTicks.size || found.missed !== null) announce(REORDER_ORDER.checked(left.length, lines.length, lines.filter((l) => marks.has(l.itemId)).length, found.missed));
  };

  const create: CreateOrderAction = async (values) => {
    // The lines as they are on screen now. Ticks can't change until the answer is in.
    const sent = lines.filter((l) => ticked.has(l.itemId));
    setSending(true);
    setErrors(NO_ERRORS);
    let r: CreateOrderResult;
    try {
      r = await send({ ...values, lines: sent.map((l) => ({ inventory_item_id: l.itemId, quantity: l.suggested, unit_cost: l.unitCost })) });
    } catch {
      r = { kind: 'unreachable' };
    }
    if (r.kind !== 'created') setSending(false);
    if (r.kind === 'invalid') setErrors(r.itemErrors ?? NO_ERRORS);
    if (r.kind === 'unreachable' || r.kind === 'server-error') void checkAfterLostAnswer(ticked);
    return r;
  };

  const tick = (itemId: string, next: boolean) => {
    const to = new Set(ticked);
    if (next) to.add(itemId);
    else to.delete(itemId);
    change(to);
  };
  /** A refusal belongs to the tick it was given for: a row whose tick changes loses its sentence. */
  const change = (to: ReadonlySet<string>) => {
    setTicked(to);
    setProblem(null);
    setErrors((cur) => new Map([...cur].filter(([id]) => ticked.has(id) === to.has(id))));
  };
  const tickAll = (to: ReadonlySet<string>) => {
    change(to);
    announce(REORDER_ORDER.itemsTicked(to.size, lines.length));
  };
  // An item on a draft is ticked only by its own checkbox; one ticked that way stays ticked.
  const selectAll = () => tickAll(new Set([...firstFree(lines, onDrafts), ...lines.filter((l) => onDrafts.has(l.itemId) && ticked.has(l.itemId)).map((l) => l.itemId)]));

  const refuse = (takeFocus: boolean): boolean => {
    const over = ticked.size - MAX_CREATE_LINES;
    const found = ticked.size === 0 ? { sentence: REORDER_ORDER.chooseOne, itemId: lines[0]!.itemId } : over > 0 ? { sentence: REORDER_ORDER.tooMany(MAX_CREATE_LINES, over), itemId: lines.find((l) => ticked.has(l.itemId))!.itemId } : null;
    // Before the focus move, so the sentence is read with the checkbox.
    flushSync(() => setProblem(found));
    if (found !== null && takeFocus) boxes.current.get(found.itemId)?.focus();
    return found !== null;
  };

  const rest = leftOut.length > 0 ? <LeftOutItems items={leftOut} canOpenItem={canOpenItem} /> : null;
  if (lines.length === 0) {
    return (
      <>
        <h2>{rows.length === 0 ? REORDER_ORDER.nothing : REORDER_ORDER.noneOrderable}</h2>
        {rows.length === 0 ? <p>{REORDER_ORDER.nothingBody}</p> : null}
        {startEmpty}
        {rest}
      </>
    );
  }
  const note: ReactNode =
    missed === null ? null : (
      <p>
        {missed === 'drafts' ? REORDER_ORDER.draftsNotChecked : REORDER_ORDER.draftListNotChecked} <Link href={`/purchase-orders?status=draft&supplier_id=${supplier.id}`}>{REORDER_ORDER.draftList(supplier.name)}</Link>
      </p>
    );
  return (
    <>
      <NewOrderForm
        create={create}
        createCode={gateCode('CreatePurchaseOrder')}
        warehouses={warehouses}
        warehousesViewCode={gateCode('ListWarehouses')}
        reloadWarehouses={reloadWarehouses}
        onCreated={onCreated}
        reorder={{
          supplier,
          checking,
          refuse,
          focusMarked: () => boxes.current.get(lines.find((l) => errors.has(l.itemId))?.itemId ?? '')?.focus(),
          lineIs: ({ number, itemId }) => {
            const l = lines.find((x) => x.itemId === itemId);
            return l === undefined ? null : REORDER_ORDER.lineIs(number, l.sku, l.name);
          },
          items: (
            <ReorderLines
              lines={lines}
              ticked={ticked}
              onTick={tick}
              onSelectAll={selectAll}
              onClearAll={() => tickAll(new Set())}
              locked={checking || sending}
              checking={checking}
              onDrafts={onDrafts}
              errors={errors}
              problem={problem}
              note={note}
              canEditLines={canEditLines}
              boxes={boxes}
            />
          ),
        }}
      />
      {rest}
    </>
  );
}

/** The suggestions that can't go on this order, each with why. The item's page is where most of them are put right. */
function LeftOutItems({ items, canOpenItem }: { items: readonly LeftOut[]; canOpenItem: boolean }) {
  return (
    <section>
      <h2>{REORDER_ORDER.leftOut}</h2>
      <ul>
        {items.map((l) => (
          <li key={l.itemId}>
            {canOpenItem ? <Link href={`/items/${l.itemId}`}>{l.item}</Link> : l.item}
            {'. '}
            {REORDER_ORDER.gap[l.why]}
          </li>
        ))}
      </ul>
    </section>
  );
}
