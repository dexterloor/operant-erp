'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useTransition, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { RegionError, Skeleton } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { LiveRegion, useLiveRegion, useWaitStatus } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TableScroll } from '@/components/ui/TableScroll';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { PAGE_STATES } from '@/copy/shell';
import { STOCK_COUNT, STOCK_COUNT_ITEM_CHOICES, STOCK_COUNT_LOCATION_CHOICES, STOCK_LEVELS, STOCK_LOCATION_MARKER, STOCK_MOVE, STOCK_SCOPE } from '@/copy/stock';
import { quantitySpoken } from '@/copy/units';
import type { StockLevel } from '@/lib/api/stock';
import type { OnRecord } from '@/lib/stock/results';
import { readOf } from '@/lib/bff/reads';
import { quantityChange, renderEnteredQuantity, renderQuantity } from '@/lib/format/quantity';
import { loadMarkerInputs, type MarkerScope } from '@/lib/stock/levels';
import { loadStockItem, loadStockItemChoices, type StockItemChoice, type StockItemChoicesLoad } from '@/lib/stock/load';
import { liveLocationMarker, stockRowMarker, type Marker } from '@/lib/stock/marker';
import { stockCounts } from '@/lib/stock/wired';
import { focusWasLost } from '../ArchivableList';
import { useApiCaller } from '../BffProvider';
import listStyles from '../Lists.module.css';
import { CountDialog, type CountClosed } from './CountDialog';
import { CountItemChoices } from './CountItemChoices';
import { CountLocationChoices, type CountPlace, type LocationChoicePermissions } from './CountLocationChoices';
import { countSentence, useStockMove, type CountFacts, type CountSentence } from './StockMoveHost';
import styles from './Stock.module.css';

// Stock on hand's two views (stock-st2-plan.md §2.3, §2.4, §2.6, §3.5; UX `stock-st2-ux-copy.md` §B-3…§B-10). A client
// file. It receives rows that already carry their marker, computed on the server after the server decided the gate, so
// no row reaches the screen without one (MarkedRow; G-47). It computes no gate: it reaches no gate helper and no server
// file of this folder (Revision 12 R12-4). Its own reads are the marker Retry (`loadMarkerInputs`), which re-reads the
// location and warehouse facts only, never the rows, and (ST-3a-2) the item's unit for Count's form. A 403 on that Retry means the viewer lost a code: the view asks the
// server to decide again (`router.refresh()`) and shows the loading blocks in place of the rows until new props arrive.
// The page keys this view by its scope, so nothing here outlives its address (R12-3). After a Retry that resolves every
// Status unknown (rule R-F, stock-st2-ux-d4.md as corrected by stock-st2-ux-d4-red.md): the new markers are committed with
// flushSync, focus moves to this view's own <h1> only if it was lost (the removed Retry), then `markerChecked` is announced
// once (FE-D1's order, the ArchivableList precedent). A Retry blanks the status region when it starts, so a repeat failure
// is spoken again; a Retry whose rows were replaced meanwhile moves no focus and announces nothing.
//
// Stock ST-3a-2: Count on each row, for a viewer the server says may count (`canCount`), in `CountDialog`. The form takes the
// row's figure and version when it opens and never from a later read. The page is never read again while the form is open;
// when it closes, in this order: the close is committed with flushSync, focus goes back to the row's Count (or the <h1>), the
// outcome is announced in the one status region and shown as a plain line above the table, and then the server page reads the
// rows again. The counted figure shows in its row until new rows arrive. Every Count waits while that read, or a marker
// Retry, is running, so a form never opens on a row known to be old and never sits over a Retry's own refresh. One held key
// per item and location (`stockCounts`) lives as long as this view, so closing and reopening a row's form keeps it.
//
// Stock ST-3b (design §8): counting where no row exists yet. The one-location view offers Count another item in this location
// (Count an item… with no rows), the one-item view Count in another location (Count in a location… with no rows). Each opens a
// choice first (`CountItemChoices`, `CountLocationChoices`; read on open, never with the page), then the same form; Go back
// returns to the choice. The rows here are the whole set for the location or the item (the loaders refuse a partial answer),
// so a choice that has a row opens that row's count, with its figure, version and held key; one that has none sends version
// null against 0. A row that appeared meanwhile is the server's to say (stale, with its figure).
//
// Stock ST-3c-2 (stock-st3c-design.md Revision 1 §3; final RED L-4 and item 13): Move beside Count on each row, for a viewer the
// server says may move (`useStockMove().canMove`); it opens in the host (`StockMoveHost`), which owns the page's one refresh.
// Every read of the page goes through it (`refresh()`), and Count and Move wait while it runs (`refreshing`). Move is unusable,
// with its reason beside it, on an archived item, location or warehouse, and on a row with none on record. The count adopts
// M-A's two rules: after a press that couldn't reach the server, closing doesn't read the page again (the line offers Refresh
// figures), and the outcome is written to the tab before any read, so the host says it again once if this view goes away.
//
// By item only (`byItemOnly`): a viewer who can't list locations. The rows arrive marked from their own `place_status`, never
// Status unknown, so there is no Retry; a location is its code, not a link; and the page passes no Count and no host, so this
// view reads no location and no warehouse for them.

/** One item-scope row: its marker and its warehouse's code (known only where the warehouse's state loaded). */
export interface ItemRow {
  readonly row: StockLevel;
  readonly marker: Marker;
  readonly warehouseCode: string | null;
}

/** What both views need for Count, decided on the server. */
interface CountProps {
  /** Holds the codes Record count needs: without them there is no Count and no word about it. */
  readonly canCount: boolean;
  /**
   * Stock ST-3b: may count where no row exists yet, decided on the server (the location view also needs ListItems' codes).
   * Absent = no such entry.
   */
  readonly canCountNew?: boolean | undefined;
  /** The permission code a count needs, for the sentence shown when it was lost meanwhile; null when the contract names none. */
  readonly countPermission: string | null;
  /** Holds ListStockMovements' codes: `itemMovementsLink` (item scope), and `seeChanges` in Count's form. */
  readonly canListMovements: boolean;
  /** UX §14.2: the location choice's two reads' permission codes, for its lost-permission sentence. Absent = none named. */
  readonly locationChoicePermissions: LocationChoicePermissions;
}

export interface LocationViewProps extends CountProps {
  readonly scope: 'location';
  readonly warehouse: { readonly id: string; readonly code: string; readonly name: string };
  readonly location: { readonly id: string; readonly code: string };
  /** The one location's marker, computed on the server. */
  readonly marker: Marker;
  readonly rows: readonly StockLevel[];
  readonly tenantHasRows: boolean;
  /** Holds GetItem's codes: each row's item is a link to its page, and Count's form reads the item's unit, only then. */
  readonly canOpenItem: boolean;
  /** Holds ListPurchaseOrders' codes: `noneYetLink` only then. */
  readonly canListOrders: boolean;
  /** ListItems' permission code, for the item choice's lost-permission sentence (Stock ST-3b); null when none is named. */
  readonly itemsPermission?: string | null | undefined;
}

export interface ItemViewProps extends CountProps {
  readonly scope: 'item';
  readonly itemId: string;
  /** The item's own read (GetItem), when the viewer holds it and it answered; else null (the rows name the item). Count's and Move's forms read `unit` here; the Unit column reads each row's own unit. */
  readonly item: { readonly sku: string; readonly name: string; readonly unit: string; readonly archived: boolean } | null;
  readonly rows: readonly ItemRow[];
  readonly tenantHasRows: boolean;
  /** `backToItem`: holds GetItem's codes, and `GetItem` did not answer 404 or 403. */
  readonly canOpenItem: boolean;
  readonly canListOrders: boolean;
  /** Set for a viewer who can't list locations. `canChooseItem`: `/stock` has items to offer them. */
  readonly byItemOnly?: { readonly canChooseItem: boolean } | undefined;
}

export type StockLevelsViewProps = LocationViewProps | ItemViewProps;

/** Code-unit order, the same on the server render and in the browser (no locale; plan §3.4). */
const byCodeUnits = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** A badge: its own text element after the code it qualifies; colour, if any, only on top (§B-5 rule 3). */
const Badge = ({ children }: { children: ReactNode }) => (
  <>
    {' '}
    <span className={styles.badge}>{children}</span>
  </>
);

/** A location's badges, in the pinned display order: Quarantine, Archived, Status unknown. */
const LocationBadges = ({ marker }: { marker: Marker }) => (
  <>
    {marker.quarantine ? <Badge>{STOCK_LOCATION_MARKER.quarantine}</Badge> : null}
    {marker.locationArchived ? <Badge>{STOCK_LOCATION_MARKER.archived}</Badge> : null}
    {marker.unknown ? <Badge>{STOCK_LOCATION_MARKER.unknown}</Badge> : null}
  </>
);

/** A warehouse's badge: Archived. */
const WarehouseBadge = ({ marker }: { marker: Marker }) => (marker.warehouseArchived ? <Badge>{STOCK_LOCATION_MARKER.archived}</Badge> : null);

/**
 * The item and location Count was pressed for, taken once at the press; only the unit and the item's archived state may
 * arrive later. `rowId` is null where no row exists yet (Stock ST-3b): the form opens on 0 with no version. `back` is the
 * choice it was opened from, if any.
 */
interface CountTarget {
  readonly gen: number;
  readonly item: { readonly id: string; readonly sku: string; readonly name: string };
  readonly location: { readonly id: string; readonly code: string };
  readonly warehouseName: string;
  readonly opened: OnRecord;
  readonly rowId: string | null;
  readonly marker: Marker;
  readonly warehouseCode: string | null;
  readonly unit: string | null;
  readonly itemArchived: boolean;
  readonly back: Choosing | null;
}

/** Stock ST-3b: the choice open before the form, with the first page of items for the location view. */
// ST3-R3 (st3-r3-red M-4): the location choice remembers the place chosen from it, so Go back reopens on it.
type Choosing = { readonly gen: number; readonly kind: 'item'; readonly load: StockItemChoicesLoad } | { readonly gen: number; readonly kind: 'location'; readonly place: CountPlace | null };

/** What is said once Count's form has closed (the shared renderer's sentence). */
interface CountOutcome extends CountSentence {
  /** Item 13: the last press couldn't reach the server, so the page wasn't read again. */
  readonly unreachable?: boolean;
  /** Commit RED (ST-3c-2) M-1: the rows on screen when it was said; "may be out of date" holds only while they are. */
  readonly forRows?: unknown;
}

/**
 * The facts of a closed form's outcome, or null when nothing needs saying. A count is called recorded only by its own answer.
 * Raw figures (the typed count, the served on-record figure and change), so the tab keeps no sentence (roles review item 6).
 */
function factsOf(closed: CountClosed, { item, location, unit }: CountTarget): CountFacts | null {
  const at = { sku: item.sku, locationCode: location.code, unit };
  if (closed.kind === 'closed') return closed.unsure ? { ...at, outcome: 'unsure', counted: null, was: null, change: null } : null;
  if (closed.kind === 'matches') return { ...at, outcome: closed.afterUnanswered ? 'matchesAfterUnanswered' : 'matches', counted: closed.counted, was: null, change: null };
  return { ...at, outcome: closed.afterUnanswered ? 'recordedAfterUnanswered' : 'recorded', counted: closed.counted, was: closed.was, change: closed.change };
}

/** S-9a, S-12, S-13's shared error (its heading by cause), whose Retry re-runs the page on the server. */
export function StockLoadFailed({ body, unreachable }: { body: string; unreachable: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  // Stock ST-3c-2 (final RED L-4): through the host's one refresh where there is one.
  const host = useStockMove();
  return (
    <RegionError
      heading={unreachable ? COULD_NOT_REACH : WENT_WRONG}
      body={body}
      retrying={pending || (host?.refreshing ?? false)}
      autoFocus={false}
      onRetry={() => (host !== null ? host.refresh() : start(() => router.refresh()))}
    />
  );
}

export function StockLevelsView(props: StockLevelsViewProps) {
  const router = useRouter();
  const caller = useApiCaller();
  const region = useLiveRegion();
  const titleId = useId();
  const hintId = useId();
  const reasonId = useId();
  const h1Ref = useRef<HTMLHeadingElement>(null);
  // The rows on screen now (not the click-time props), for the stale-result clause.
  const rowsRef = useRef<unknown>(props.rows);
  // Count: the open form's row (and, for the moment it closes, the newest copy of it: the unit may have arrived since).
  const [counts] = useState(() => stockCounts(caller));
  const [target, setTarget] = useState<CountTarget | null>(null);
  const targetRef = useRef<CountTarget | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const countGen = useRef(0);
  const [choosing, setChoosing] = useState<Choosing | null>(null);
  const [opening, setOpening] = useState(false);
  const choicesRef = useRef<HTMLDivElement>(null);
  const choicesHeadingId = useId();
  // The item choice opens on its search box (or, with no list, on its first button): the sales Add line precedent.
  const choicesFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        const c = choicesRef.current;
        return c?.querySelector<HTMLElement>('input[type="search"]') ?? c?.querySelector<HTMLElement>('select, button') ?? null;
      },
    }),
    [],
  );
  useLayoutEffect(() => {
    rowsRef.current = props.rows;
    targetRef.current = target;
  });
  const [outcome, setOutcome] = useState<CountOutcome | null>(null);
  const outcomeRef = useRef<HTMLParagraphElement>(null);
  // The counted figure of one row, only for the rows it was counted on: new rows always win.
  const [patch, setPatch] = useState<{ readonly forRows: unknown; readonly rowId: string; readonly figure: string } | null>(null);
  const [sending, setSending] = useState(false);
  const waiting = useWaitStatus(sending, PAGE_STATES.saving);
  const [ownRereading, startReread] = useTransition();
  const host = useStockMove();
  const rereading = ownRereading || (host?.refreshing ?? false);
  /** The page's one read (through the host where there is one; final RED L-4). */
  const reread = () => (host !== null ? host.refresh() : startReread(() => router.refresh()));
  const canMove = host?.canMove ?? false;
  // Item 13: the host says a count again only once the view that said it has gone.
  const viewId = useId();
  const attach = host?.attach;
  useEffect(() => {
    if (attach === undefined) return;
    attach(viewId);
    return () => attach(null);
  }, [attach, viewId]);
  // A Retry's result and a refresh in progress are tied to the rows they were made for: new rows (a refresh answered, or a
  // new address) make both stale by identity, so a refresh answered with rows shows them (plan L-12).
  const [retried, setRetried] = useState<{ readonly forRows: unknown; readonly markers: readonly Marker[]; readonly codes: readonly (string | null)[] } | null>(null);
  const [refreshingFor, setRefreshingFor] = useState<unknown>(null);
  const [busy, setBusy] = useState(false);
  const refreshing = refreshingFor !== null && refreshingFor === props.rows;
  const fresh = retried !== null && retried.forRows === props.rows ? retried : null;

  const scope: MarkerScope = props.scope === 'location' ? { kind: 'location', warehouseId: props.warehouse.id } : { kind: 'item', warehouseIds: props.rows.map((r) => r.row.warehouse.id) };
  const places = props.scope === 'location' ? [{ warehouse: { id: props.warehouse.id }, storage_location: { id: props.location.id } }] : props.rows.map((r) => r.row);
  const markers: readonly Marker[] = fresh !== null ? fresh.markers : props.scope === 'location' ? [props.marker] : props.rows.map((r) => r.marker);
  // The banner shows whenever a marker says Status unknown, rows or not (copy doc Rev 1c, RED R2-L1): in the item scope no
  // rows means no markers. Its heading and a failing Retry's announcement are one sentence, by scope (R2-M1).
  const anyUnknown = markers.some((m) => m.unknown);
  const bannerSentence = props.scope === 'location' ? STOCK_LOCATION_MARKER.unknownBannerLocation(props.location.code) : STOCK_LOCATION_MARKER.unknownBanner;

  const retry = async () => {
    const forRows = props.rows;
    region.clear();
    setOutcome(null);
    setBusy(true);
    const r = await loadMarkerInputs(readOf(caller), scope);
    setBusy(false);
    // The rows were replaced while the read was pending: nothing here is about them any more.
    if (rowsRef.current !== forRows) return;
    if (r.kind === 'forbidden') {
      setRefreshingFor(forRows);
      if (host !== null) host.refresh();
      else router.refresh();
      return;
    }
    // A 401: the caller's session hooks show the session-ended notice.
    if (r.kind === 'session-ended') return;
    const next = places.map((p) => stockRowMarker(p, r.inputs));
    const result = { forRows, markers: next, codes: places.map((p) => r.warehouseCodes.get(p.warehouse.id) ?? null) };
    if (next.some((m) => m.unknown)) {
      // Rule R-F 2: the banner stays and focus stays on its Retry.
      setRetried(result);
      region.announce(bannerSentence);
      return;
    }
    // Rule R-F 1: commit, then focus the h1 if focus was lost with the banner, then announce.
    flushSync(() => setRetried(result));
    if (focusWasLost()) h1Ref.current?.focus();
    region.announce(STOCK_LOCATION_MARKER.markerChecked);
  };

  /** Opens the form for one item and location: on its row when there is one, else on 0 with no version (Stock ST-3b). */
  const startCount = (t: Omit<CountTarget, 'gen'>) => {
    const gen = (countGen.current += 1);
    region.clear();
    setOutcome(null);
    setChoosing(null);
    setTarget({ ...t, gen });
    if (props.scope === 'item' || !props.canOpenItem || t.unit !== null) return;
    // The form takes its unit from GetItem (the row's own unit isn't used by the form yet). The form is usable without it, and an answer for a form closed meanwhile is dropped.
    void loadStockItem(readOf(caller), t.item.id).then(
      (r) => {
        if (r.kind === 'ok') setTarget((t) => (t !== null && t.gen === gen ? { ...t, unit: r.item.unit_of_measure_code, itemArchived: r.item.archived_at !== null } : t));
      },
      () => undefined,
    );
  };

  const fromRow = (row: StockLevel, marker: Marker, warehouseCode: string | null, back: Choosing | null): Omit<CountTarget, 'gen'> => {
    const item = props.scope === 'item' ? props.item : null;
    return {
      item: row.inventory_item,
      location: row.storage_location,
      warehouseName: row.warehouse.name,
      opened: { figure: row.qty_on_hand, version: row.version },
      rowId: row.id,
      marker,
      warehouseCode,
      unit: item?.unit ?? null,
      itemArchived: item?.archived ?? false,
      back,
    };
  };
  const openCount = (e: MouseEvent<HTMLButtonElement>, row: StockLevel, marker: Marker, warehouseCode: string | null) => {
    openerRef.current = e.currentTarget;
    startCount(fromRow(row, marker, warehouseCode, null));
  };

  /** Stock ST-3b: Count another item / Count in another location. The item choice reads its first page before it opens. */
  const openChoice = async (e: MouseEvent<HTMLButtonElement>) => {
    if (opening || choosing !== null) return;
    openerRef.current = e.currentTarget;
    region.clear();
    setOutcome(null);
    const gen = (countGen.current += 1);
    if (props.scope === 'item') {
      setChoosing({ gen, kind: 'location', place: null });
      return;
    }
    setOpening(true);
    let load: StockItemChoicesLoad;
    try {
      load = await loadStockItemChoices(readOf(caller), { q: '', cursor: null });
    } catch {
      load = { kind: 'unreachable' };
    }
    setOpening(false);
    if (gen !== countGen.current || load.kind === 'session-ended') return;
    setChoosing({ gen, kind: 'item', load });
  };
  const closeChoice = () => {
    setChoosing(null);
    const opener = openerRef.current;
    (opener !== null && opener.isConnected ? opener : h1Ref.current)?.focus();
  };
  const chooseItem = (chosen: StockItemChoice, back: Choosing) => {
    if (props.scope !== 'location') return;
    const row = props.rows.find((r) => r.inventory_item.id === chosen.id);
    const marker = markers[0]!;
    if (row !== undefined) {
      // The choice already carries the item's unit, so the form needn't wait for (or go without) GetItem.
      startCount({ ...fromRow(row, marker, props.warehouse.code, back), unit: chosen.unit_of_measure_code });
      return;
    }
    startCount({
      item: { id: chosen.id, sku: chosen.sku, name: chosen.name },
      location: props.location,
      warehouseName: props.warehouse.name,
      opened: { figure: '0', version: null },
      rowId: null,
      marker,
      warehouseCode: props.warehouse.code,
      unit: chosen.unit_of_measure_code,
      itemArchived: false,
      back,
    });
  };
  const choosePlace = (place: CountPlace, choice: Choosing) => {
    if (props.scope !== 'item') return;
    const back: Choosing = choice.kind === 'location' ? { ...choice, place } : choice;
    const at = props.rows.findIndex((r) => r.row.storage_location.id === place.location.id);
    if (at >= 0) {
      const r = props.rows[at]!;
      startCount(fromRow(r.row, markers[at]!, fresh !== null ? (fresh.codes[at] ?? null) : r.warehouseCode, back));
      return;
    }
    const known = props.item ?? props.rows[0]?.row.inventory_item ?? null;
    if (known === null) return;
    startCount({
      item: { id: props.itemId, sku: known.sku, name: known.name },
      location: { id: place.location.id, code: place.location.code },
      warehouseName: place.warehouse.name,
      opened: { figure: '0', version: null },
      rowId: null,
      // Live lists only: neither is archived; quarantine (or Status unknown) from the location's own kind, by the marker's rule.
      marker: liveLocationMarker(place.location.kind),
      warehouseCode: place.warehouse.code,
      unit: props.item?.unit ?? null,
      itemArchived: props.item?.archived ?? false,
      back,
    });
  };

  const closeCount = (closed: CountClosed) => {
    const counted = targetRef.current;
    if (counted === null) return;
    const facts = factsOf(closed, counted);
    const said = facts === null ? null : countSentence(facts);
    // Item 13 (M-A): after a press that couldn't reach the server the page isn't read again; Refresh figures does it.
    const unreachable = closed.kind === 'closed' && closed.unreachable;
    // Item 13: the outcome reaches the tab before any read, so it is said again if this view goes away.
    if (facts !== null && host !== null) host.recordCount({ ...facts, unreachable }, viewId);
    flushSync(() => {
      setTarget(null);
      setOutcome(said === null ? null : { ...said, unreachable, forRows: rowsRef.current });
      // After an earlier press got no answer the row may hold another figure by now, so only the next read says what it is.
      if (closed.kind === 'recorded' && !closed.afterUnanswered && counted.rowId !== null) setPatch({ forRows: rowsRef.current, rowId: counted.rowId, figure: renderEnteredQuantity(closed.counted) });
    });
    const lostAccess = closed.kind === 'closed' && closed.lostAccess;
    const opener = openerRef.current;
    (opener !== null && opener.isConnected && !lostAccess ? opener : h1Ref.current)?.focus();
    if (said !== null) region.announce(`${said.before}${said.figure === null ? '' : quantitySpoken(said.figure, said.unit)}${said.after}${unreachable ? ` ${STOCK_COUNT.mayBeOutOfDate}` : ''}`);
    // The line is above the table, so on a phone it can be off screen. Focus stays where it is. Only a count opened on its row
    // says its figure there; from a choice, focus is above the table and the row may be anywhere in it.
    const rowSaysIt = closed.kind === 'recorded' && !closed.afterUnanswered && counted.back === null;
    if (said !== null && !rowSaysIt) outcomeRef.current?.scrollIntoView({ block: 'nearest' });
    if (!unreachable && (closed.kind !== 'closed' || closed.unsure || closed.reread)) reread();
  };

  /**
   * Go back from the form to the choice it came from (only before a press). The item choice reopens on its first page as
   * first read; the location choice reads again. What is on record here is worked out from the rows again either way.
   */
  const backTo = (back: Choosing) => () => {
    setTarget(null);
    setChoosing({ ...back, gen: (countGen.current += 1) });
  };
  // What is on record here, for the choice: by item in the location view, by location in the item view (the whole set).
  const onRecordHere = new Map<string, string>(
    props.scope === 'location' ? props.rows.map((r) => [r.inventory_item.id, renderQuantity(r.qty_on_hand)]) : props.rows.map((r) => [r.row.storage_location.id, renderQuantity(r.row.qty_on_hand)]),
  );
  const entrySku = props.scope === 'item' ? (props.item?.sku ?? props.rows[0]?.row.inventory_item.sku ?? null) : null;
  /** The entry for counting where no row exists, worded by whether rows show. */
  const entry = (label: string) =>
    props.canCount && props.canCountNew === true ? (
      <p className={styles.links}>
        <Button size="sm" loading={rereading || busy || opening} onClick={(e) => void openChoice(e)}>
          {label}
        </Button>
      </p>
    ) : null;

  const onHandOf = (row: StockLevel) => (patch !== null && patch.forRows === props.rows && patch.rowId === row.id ? patch.figure : renderQuantity(row.qty_on_hand));
  /** One row's Count. `blocked` is the id of the visible reason it can't be used, if there is one. */
  const countButton = (row: StockLevel, marker: Marker, warehouseCode: string | null, name: string, blocked: string | undefined) => (
    <Button size="sm" className={styles.rowButton} aria-label={name} loading={rereading || busy} unavailableReasonId={blocked} onClick={(e) => openCount(e, row, marker, warehouseCode)}>
      {STOCK_COUNT.count}
    </Button>
  );
  /** Stock ST-3c-2: a row with none on record offers no move (ST-4f middle arm, a served fact). */
  const nothingOnRecord = (row: StockLevel) => quantityChange(row.qty_on_hand, '0') === '0';
  /** What a row holds as the page now shows it: the figure just counted, until the page has been read again. */
  const figureOf = (row: StockLevel) => (patch !== null && patch.forRows === props.rows && patch.rowId === row.id ? patch.figure : row.qty_on_hand);
  /**
   * Some of the item is in quarantine, by the figures and marks on screen now (a figure just counted and a Retry's marks included), as the server counts it:
   * a live quarantine location holding any, in an archived warehouse too. One location's rows don't say where else an item is.
   */
  const itemHeld = props.scope === 'item' && props.rows.some(({ row }, n) => markers[n]!.quarantine && !markers[n]!.locationArchived && quantityChange(figureOf(row), '0') !== '0');
  const nothingId = `${reasonId}-nothing`;
  /** One row's Move. `blocked` is the id of the visible reason it can't be used, if there is one. */
  const moveButton = (row: StockLevel, marker: Marker, warehouseCode: string | null, name: string, blocked: string | undefined) => (
    <Button
      size="sm"
      className={styles.rowButton}
      aria-label={name}
      loading={rereading || busy}
      unavailableReasonId={blocked ?? (nothingOnRecord(row) ? nothingId : undefined)}
      onClick={(e) =>
        host?.open(
          {
            item: { id: row.inventory_item.id, sku: row.inventory_item.sku, name: row.inventory_item.name },
            source: { id: row.storage_location.id, code: row.storage_location.code, warehouseId: row.warehouse.id, warehouseCode, warehouseName: row.warehouse.name },
            marker,
            figureAtOpen: row.qty_on_hand,
            unit: props.scope === 'item' ? (props.item?.unit ?? null) : null,
            canReadItem: props.scope === 'location' && props.canOpenItem,
            figuresKnown: props.scope === 'item',
          },
          e.currentTarget,
        )
      }
    >
      {STOCK_MOVE.move}
    </Button>
  );
  /** One sentence per table for the rows with none on record (UX §1). */
  const nothingNote = (rows: readonly StockLevel[]) =>
    canMove && rows.some(nothingOnRecord) ? (
      <p id={nothingId} className={styles.hint}>
        {STOCK_MOVE.nothingHere}
      </p>
    ) : null;
  const actions = props.canCount || canMove;
  const outOfDate = outcome !== null && outcome.unreachable === true && outcome.forRows === props.rows;
  const statusRegions = (
    <>
      {/* ST3-R7: emptied once the page is read again, as the visible words go; emptied, not shortened, so nothing is spoken again. */}
      <LiveRegion message={!outOfDate && region.message.includes(STOCK_COUNT.mayBeOutOfDate) ? '' : region.message} visuallyHidden />
      {props.canCount ? <LiveRegion message={waiting} visuallyHidden /> : null}
    </>
  );
  const outcomeLine =
    outcome !== null ? (
      <p ref={outcomeRef} className={`${styles.notice} ${styles.outcome}`} data-count-outcome="">
        {outcome.before}
        {outcome.figure === null ? null : outcome.unit === null ? outcome.figure : <SpokenQuantity served={outcome.figure} unit={outcome.unit} />}
        {outcome.after}
        {outOfDate ? (
          <>
            {' '}
            {STOCK_COUNT.mayBeOutOfDate}{' '}
            <Button size="sm" loading={rereading} onClick={() => {
              setOutcome({ ...outcome, unreachable: false });
              reread();
            }}>
              {STOCK_COUNT.refreshFigures}
            </Button>
          </>
        ) : null}
      </p>
    ) : null;
  const countDialog =
    target !== null ? (
      <CountDialog
        key={target.gen}
        item={target.item}
        location={{ code: target.location.code, badges: <LocationBadges marker={target.marker} /> }}
        warehouse={{ code: target.warehouseCode, name: target.warehouseName }}
        marker={target.marker}
        itemHeld={itemHeld}
        opened={target.opened}
        unit={target.unit}
        itemArchived={target.itemArchived}
        count={counts(target.item.id, target.location.id)}
        permission={props.countPermission}
        changesHref={props.canListMovements ? `/stock-movements?inventory_item_id=${target.item.id}` : null}
        onSending={setSending}
        onClose={closeCount}
        onBack={target.back === null ? undefined : backTo(target.back)}
        fallbackFocusRef={h1Ref}
      />
    ) : choosing !== null ? (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) closeChoice();
        }}
        title={choosing.kind === 'item' && props.scope === 'location' ? STOCK_COUNT_ITEM_CHOICES.title(props.location.code) : STOCK_COUNT_LOCATION_CHOICES.title(entrySku ?? '')}
        description={null}
        initialFocusRef={choicesFocus}
        fallbackFocusRef={h1Ref}
      >
        <div ref={choicesRef} className={styles.choiceArea}>
          {choosing.kind === 'item' ? (
            <>
              <CountItemChoices initial={choosing.load} onChoose={(i) => chooseItem(i, choosing)} headingId={choicesHeadingId} onRecordHere={onRecordHere} permission={props.scope === 'location' ? (props.itemsPermission ?? null) : null} />
              <Button onClick={closeChoice}>{STOCK_COUNT_ITEM_CHOICES.dismiss}</Button>
            </>
          ) : (
            <CountLocationChoices
              onRecordHere={onRecordHere}
              onChoose={(p) => choosePlace(p, choosing)}
              onDismiss={closeChoice}
              permissions={props.locationChoicePermissions}
              initial={choosing.place && { warehouse: { id: choosing.place.warehouse.id, name: choosing.place.warehouse.name }, location: { id: choosing.place.location.id, code: choosing.place.location.code }, kept: true }}
            />
          )}
        </div>
      </Dialog>
    ) : null;

  const byItemOnly = props.scope === 'item' ? props.byItemOnly : undefined;
  const banner = anyUnknown ? (
    <Banner
      tone="warning"
      live="none"
      heading={bannerSentence}
      action={
        <Button size="sm" variant="secondary" loading={busy} onClick={() => void retry()}>
          {PAGE_STATES.retry}
        </Button>
      }
    />
  ) : null;
  const notes = (
    <>
      <p id={hintId} className={styles.hint}>
        {STOCK_LEVELS.onHandHint}
      </p>
      {props.rows.length > 0 && byItemOnly === undefined ? <p className={styles.hint}>{STOCK_LOCATION_MARKER.markerNote}</p> : null}
      {banner}
    </>
  );
  const noneYet = (
    <div className={listStyles.empty}>
      <p className={listStyles.emptyHeading}>{STOCK_LEVELS.noneYet}</p>
      {props.canListOrders ? <Link href="/purchase-orders">{STOCK_LEVELS.noneYetLink}</Link> : null}
    </div>
  );

  if (props.scope === 'location') {
    const { warehouse, location } = props;
    const marker = markers[0]!;
    // One sentence for the whole table, the warehouse's first, as the server answers.
    const blockedHere = !props.canCount ? null : marker.warehouseArchived ? STOCK_COUNT.archivedWarehouse(warehouse.name) : marker.locationArchived ? STOCK_COUNT.archivedLocation(location.code) : null;
    const moveBlockedHere = !canMove ? null : marker.warehouseArchived ? STOCK_MOVE.archivedWarehouse(warehouse.name) : marker.locationArchived ? STOCK_MOVE.archivedLocation(location.code) : null;
    const moveReasonId = `${reasonId}-move`;
    const rows = [...props.rows].sort((a, b) => byCodeUnits(a.inventory_item.sku, b.inventory_item.sku) || byCodeUnits(a.id, b.id));
    return (
      <section className={listStyles.page}>
        {statusRegions}
        <header className={listStyles.header}>
          <h1 id={titleId} ref={h1Ref} tabIndex={-1}>
            {STOCK_LEVELS.titleLocation(location.code, warehouse.name)}
          </h1>
        </header>
        <p>
          {STOCK_LEVELS.scopeLocation.lead}
          {location.code}
          <LocationBadges marker={marker} />
          {STOCK_LEVELS.scopeLocation.in}
          {STOCK_LEVELS.scopeLocation.warehouse(warehouse.code, warehouse.name)}
          <WarehouseBadge marker={marker} />
          {STOCK_LEVELS.scopeLocation.end}
        </p>
        <p className={styles.links}>
          <Link href={`/stock?warehouse_id=${warehouse.id}`}>{STOCK_LEVELS.changeLocation}</Link>
          <Link href="/stock">{STOCK_SCOPE.changeWarehouse}</Link>
        </p>
        {notes}
        {blockedHere !== null && rows.length > 0 ? (
          <p id={reasonId} className={styles.hint}>
            {blockedHere}
          </p>
        ) : null}
        {moveBlockedHere !== null && rows.length > 0 ? (
          <p id={moveReasonId} className={styles.hint}>
            {moveBlockedHere}
          </p>
        ) : moveBlockedHere === null && rows.length > 0 ? (
          nothingNote(rows)
        ) : null}
        {outcomeLine}
        {/* Stock ST-3b: an archived location or warehouse offers no count; with no rows its reason stands in the entry's place. */}
        {blockedHere === null ? (
          entry(rows.length > 0 ? STOCK_COUNT.countAnother : STOCK_COUNT.countFirst)
        ) : rows.length === 0 && props.canCountNew === true ? (
          <p className={styles.hint}>{blockedHere}</p>
        ) : null}
        {refreshing ? (
          <Skeleton label={PAGE_STATES.loading} />
        ) : rows.length === 0 ? (
          props.tenantHasRows ? (
            <div className={listStyles.empty}>
              <p className={listStyles.emptyHeading}>{STOCK_LEVELS.noneInLocation(location.code)}</p>
            </div>
          ) : (
            noneYet
          )
        ) : (
          <TableScroll labelledBy={titleId} stack="phone">
            <table className={listStyles.table}>
              <caption>
                {STOCK_LEVELS.captionLocation.lead}
                {location.code}
                <LocationBadges marker={marker} />
                {STOCK_LEVELS.captionLocation.end}
              </caption>
              <thead>
                <tr>
                  <th scope="col">{STOCK_LEVELS.item}</th>
                  <th scope="col" aria-describedby={hintId} data-number>
                    {STOCK_LEVELS.onHand}
                  </th>
                  <th scope="col">{STOCK_LEVELS.unit}</th>
                  {actions ? <th scope="col">{STOCK_COUNT.actions}</th> : null}
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const text = STOCK_LEVELS.itemCell(r.inventory_item.sku, r.inventory_item.name);
                  return (
                    <tr key={r.id}>
                      <td data-label={STOCK_LEVELS.item}>{props.canOpenItem ? <Link href={`/items/${r.inventory_item.id}`}>{text}</Link> : text}</td>
                      <td data-number data-label={STOCK_LEVELS.onHand}>{onHandOf(r)}</td>
                      <td data-label={STOCK_LEVELS.unit}>{r.unit_of_measure_code}</td>
                      {actions ? (
                        <td data-label={STOCK_COUNT.actions}>
                          {props.canCount ? countButton(r, marker, warehouse.code, STOCK_COUNT.countNameItem(r.inventory_item.sku, r.inventory_item.name), blockedHere !== null ? reasonId : undefined) : null}
                          {canMove ? moveButton(r, marker, warehouse.code, STOCK_MOVE.moveNameItem(r.inventory_item.sku, r.inventory_item.name), moveBlockedHere !== null ? moveReasonId : undefined) : null}
                        </td>
                      ) : null}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableScroll>
        )}
        {countDialog}
      </section>
    );
  }

  const { itemId, item } = props;
  const sku = item?.sku ?? props.rows[0]?.row.inventory_item.sku ?? null;
  const name = item?.name ?? props.rows[0]?.row.inventory_item.name ?? null;
  const shown = props.rows.map((r, n) => ({ row: r.row, marker: markers[n]!, code: fresh !== null ? (fresh.codes[n] ?? null) : r.warehouseCode }));
  shown.sort((a, b) => byCodeUnits(a.row.storage_location.code, b.row.storage_location.code) || byCodeUnits(a.code ?? '', b.code ?? '') || byCodeUnits(a.row.warehouse.name, b.row.warehouse.name) || byCodeUnits(a.row.id, b.row.id));
  const itemBlocked = props.canCount && item !== null && item.archived ? STOCK_COUNT.archivedItem(item.sku) : null;
  const itemMoveBlocked = canMove && item !== null && item.archived ? STOCK_MOVE.archivedItem(item.sku) : null;
  const itemMoveReasonId = `${reasonId}-move`;
  return (
    <section className={listStyles.page}>
      {statusRegions}
      <header className={listStyles.header}>
        <h1 id={titleId} ref={h1Ref} tabIndex={-1}>
          {sku !== null ? STOCK_LEVELS.titleItem(sku) : STOCK_LEVELS.heading}
        </h1>
      </header>
      {sku !== null && name !== null ? <p>{STOCK_LEVELS.scopeItem(sku, name)}</p> : null}
      <p className={styles.links}>
        {props.canListMovements ? <Link href={`/stock-movements?inventory_item_id=${itemId}`}>{STOCK_LEVELS.itemMovementsLink}</Link> : null}
        {props.canOpenItem ? <Link href={`/items/${itemId}`}>{STOCK_LEVELS.backToItem}</Link> : null}
        {byItemOnly === undefined ? <Link href="/stock">{STOCK_LEVELS.chooseLocationInstead}</Link> : byItemOnly.canChooseItem ? <Link href="/stock">{STOCK_LEVELS.chooseItemInstead}</Link> : null}
      </p>
      {notes}
      {itemBlocked !== null && shown.length > 0 ? (
        <p id={reasonId} className={styles.hint}>
          {itemBlocked}
        </p>
      ) : null}
      {itemMoveBlocked !== null && shown.length > 0 ? (
        <p id={itemMoveReasonId} className={styles.hint}>
          {itemMoveBlocked}
        </p>
      ) : itemMoveBlocked === null ? (
        nothingNote(shown.map((x) => x.row))
      ) : null}
      {outcomeLine}
      {/* Stock ST-3b: not offered when neither the item nor any row gives its SKU, nor for an archived item, whose reason shows (with no rows, in the entry's place). */}
      {sku !== null && itemBlocked === null ? (
        entry(shown.length > 0 ? STOCK_COUNT.countElsewhere : STOCK_COUNT.countSomewhere)
      ) : itemBlocked !== null && shown.length === 0 && props.canCountNew === true ? (
        <p className={styles.hint}>{itemBlocked}</p>
      ) : null}
      {refreshing ? (
        <Skeleton label={PAGE_STATES.loading} />
      ) : shown.length === 0 ? (
        props.tenantHasRows ? (
          <div className={listStyles.empty}>
            <p className={listStyles.emptyHeading}>{item !== null ? STOCK_LEVELS.noneForItem(item.sku) : STOCK_LEVELS.noneForThisItem}</p>
          </div>
        ) : (
          noneYet
        )
      ) : (
        <TableScroll labelledBy={titleId} stack="phone">
          <table className={listStyles.table}>
            <caption>{STOCK_LEVELS.captionItem(sku!)}</caption>
            <thead>
              <tr>
                <th scope="col">{STOCK_LEVELS.warehouse}</th>
                <th scope="col">{STOCK_LEVELS.location}</th>
                <th scope="col" aria-describedby={hintId} data-number>
                  {STOCK_LEVELS.onHand}
                </th>
                <th scope="col">{STOCK_LEVELS.unit}</th>
                {actions ? <th scope="col">{STOCK_COUNT.actions}</th> : null}
              </tr>
            </thead>
            <tbody>
              {shown.map(({ row, marker, code }) => {
                const moveBlockedRow = !canMove || itemMoveBlocked !== null ? null : marker.warehouseArchived ? STOCK_MOVE.archivedWarehouse(row.warehouse.name) : marker.locationArchived ? STOCK_MOVE.archivedLocation(row.storage_location.code) : null;
                const moveRowReasonId = `${reasonId}-move-${row.id}`;
                const blockedRow = !props.canCount || itemBlocked !== null ? null : marker.warehouseArchived ? STOCK_COUNT.archivedWarehouse(row.warehouse.name) : marker.locationArchived ? STOCK_COUNT.archivedLocation(row.storage_location.code) : null;
                const rowReasonId = `${reasonId}-${row.id}`;
                return (
                  <tr key={row.id}>
                    <td data-label={STOCK_LEVELS.warehouse}>
                      {code !== null ? STOCK_LEVELS.warehouseCell(code, row.warehouse.name) : row.warehouse.name}
                      <WarehouseBadge marker={marker} />
                    </td>
                    <td data-label={STOCK_LEVELS.location}>
                      {byItemOnly === undefined ? <Link href={`/stock?warehouse_id=${row.warehouse.id}&storage_location_id=${row.storage_location.id}`}>{row.storage_location.code}</Link> : row.storage_location.code}
                      <LocationBadges marker={marker} />
                    </td>
                    <td data-number data-label={STOCK_LEVELS.onHand}>{onHandOf(row)}</td>
                    <td data-label={STOCK_LEVELS.unit}>{row.unit_of_measure_code}</td>
                    {actions ? (
                      <td data-label={STOCK_COUNT.actions}>
                        {props.canCount ? countButton(row, marker, code, STOCK_COUNT.countNameLocation(row.storage_location.code, code, row.warehouse.name), itemBlocked !== null ? reasonId : blockedRow !== null ? rowReasonId : undefined) : null}
                        {blockedRow !== null ? (
                          <span id={rowReasonId} className={styles.reason}>
                            {blockedRow}
                          </span>
                        ) : null}
                        {canMove ? moveButton(row, marker, code, STOCK_MOVE.moveNameLocation(row.storage_location.code, code, row.warehouse.name), itemMoveBlocked !== null ? itemMoveReasonId : moveBlockedRow !== null ? moveRowReasonId : undefined) : null}
                        {moveBlockedRow !== null ? (
                          <span id={moveRowReasonId} className={styles.reason}>
                            {moveBlockedRow}
                          </span>
                        ) : null}
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </TableScroll>
      )}
      {byItemOnly !== undefined && !refreshing && shown.length > 0 ? <p className={styles.hint}>{STOCK_LEVELS.shippingNote}</p> : null}
      {countDialog}
    </section>
  );
}
