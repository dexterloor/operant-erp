'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useLayoutEffect, useRef, useState, useTransition, type MouseEvent, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { RegionError, Skeleton } from '@/components/states/PageStates';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { LiveRegion, useLiveRegion, useWaitStatus } from '@/components/ui/LiveRegion';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { COULD_NOT_REACH, WENT_WRONG } from '@/copy/headings';
import { PAGE_STATES } from '@/copy/shell';
import { STOCK_COUNT, STOCK_LEVELS, STOCK_LOCATION_MARKER, STOCK_SCOPE, type AroundFigure } from '@/copy/stock';
import { quantitySpoken } from '@/copy/units';
import type { StockLevel } from '@/lib/api/stock';
import { readOf } from '@/lib/bff/reads';
import { renderEnteredQuantity, renderQuantity, renderSignedQuantity } from '@/lib/format/quantity';
import { loadMarkerInputs, type MarkerScope } from '@/lib/stock/levels';
import { loadStockItem } from '@/lib/stock/load';
import { stockRowMarker, type Marker } from '@/lib/stock/marker';
import { stockCounts } from '@/lib/stock/wired';
import { focusWasLost } from '../ArchivableList';
import { useApiCaller } from '../BffProvider';
import listStyles from '../Lists.module.css';
import { CountDialog, type CountClosed } from './CountDialog';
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
  /** The permission code a count needs, for the sentence shown when it was lost meanwhile; null when the contract names none. */
  readonly countPermission: string | null;
  /** Holds ListStockMovements' codes: `itemMovementsLink` (item scope), and `seeChanges` in Count's form. */
  readonly canListMovements: boolean;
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
}

export interface ItemViewProps extends CountProps {
  readonly scope: 'item';
  readonly itemId: string;
  /** The item's own read (GetItem), when the viewer holds it and it answered; else null (the interim heading, no Unit). */
  readonly item: { readonly sku: string; readonly name: string; readonly unit: string; readonly archived: boolean } | null;
  readonly rows: readonly ItemRow[];
  readonly tenantHasRows: boolean;
  /** `backToItem`: holds GetItem's codes, and `GetItem` did not answer 404 or 403. */
  readonly canOpenItem: boolean;
  readonly canListOrders: boolean;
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

/** The row Count was pressed on, taken once at the press; only the unit and the item's archived state may arrive later. */
interface CountTarget {
  readonly gen: number;
  readonly row: StockLevel;
  readonly marker: Marker;
  readonly warehouseCode: string | null;
  readonly unit: string | null;
  readonly itemArchived: boolean;
}

/** What is said once Count's form has closed: a sentence around a figure, or (no figure) a plain one in `before`. */
interface CountOutcome extends AroundFigure {
  readonly figure: string | null;
  readonly unit: string | null;
}

/** The sentence for a closed form, or null when nothing needs saying. A count is called recorded only by its own answer. */
function outcomeOf(closed: CountClosed, { row, unit }: CountTarget): CountOutcome | null {
  const code = row.storage_location.code;
  const sku = row.inventory_item.sku;
  if (closed.kind === 'closed') return closed.unsure ? { before: `${STOCK_COUNT.unsure(sku, code)} ${STOCK_COUNT.unsureNext}`, after: '', figure: null, unit: null } : null;
  const figure = renderEnteredQuantity(closed.counted);
  if (closed.kind === 'matches') return { ...(closed.afterUnanswered ? STOCK_COUNT.matchesUnsure : STOCK_COUNT.matches)(code, sku), figure, unit };
  return { ...(closed.afterUnanswered ? STOCK_COUNT.recordedEarlier : STOCK_COUNT.recorded)(code, sku, renderQuantity(closed.was), renderSignedQuantity(closed.change)), figure, unit };
}

/** S-9a, S-12, S-13's shared error (its heading by cause), whose Retry re-runs the page on the server. */
export function StockLoadFailed({ body, unreachable }: { body: string; unreachable: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return <RegionError heading={unreachable ? COULD_NOT_REACH : WENT_WRONG} body={body} retrying={pending} autoFocus={false} onRetry={() => start(() => router.refresh())} />;
}

export function StockLevelsView(props: StockLevelsViewProps) {
  const router = useRouter();
  const caller = useApiCaller();
  const region = useLiveRegion();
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
  useLayoutEffect(() => {
    rowsRef.current = props.rows;
    targetRef.current = target;
  });
  const [outcome, setOutcome] = useState<CountOutcome | null>(null);
  // The counted figure of one row, only for the rows it was counted on: new rows always win.
  const [patch, setPatch] = useState<{ readonly forRows: unknown; readonly rowId: string; readonly figure: string } | null>(null);
  const [sending, setSending] = useState(false);
  const waiting = useWaitStatus(sending, PAGE_STATES.saving);
  const [rereading, startReread] = useTransition();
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
      router.refresh();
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

  const openCount = (e: MouseEvent<HTMLButtonElement>, row: StockLevel, marker: Marker, warehouseCode: string | null) => {
    const gen = (countGen.current += 1);
    openerRef.current = e.currentTarget;
    region.clear();
    setOutcome(null);
    const item = props.scope === 'item' ? props.item : null;
    setTarget({ gen, row, marker, warehouseCode, unit: item?.unit ?? null, itemArchived: item?.archived ?? false });
    if (props.scope === 'item' || !props.canOpenItem) return;
    // The row carries no unit. The form is usable without it, and an answer for a form closed meanwhile is dropped.
    void loadStockItem(readOf(caller), row.inventory_item.id).then(
      (r) => {
        if (r.kind === 'ok') setTarget((t) => (t !== null && t.gen === gen ? { ...t, unit: r.item.unit_of_measure_code, itemArchived: r.item.archived_at !== null } : t));
      },
      () => undefined,
    );
  };

  const closeCount = (closed: CountClosed) => {
    const counted = targetRef.current;
    if (counted === null) return;
    const said = outcomeOf(closed, counted);
    flushSync(() => {
      setTarget(null);
      setOutcome(said);
      // After an earlier press got no answer the row may hold another figure by now, so only the next read says what it is.
      if (closed.kind === 'recorded' && !closed.afterUnanswered) setPatch({ forRows: rowsRef.current, rowId: counted.row.id, figure: renderEnteredQuantity(closed.counted) });
    });
    const lostAccess = closed.kind === 'closed' && closed.lostAccess;
    const opener = openerRef.current;
    (opener !== null && opener.isConnected && !lostAccess ? opener : h1Ref.current)?.focus();
    if (said !== null) region.announce(`${said.before}${said.figure === null ? '' : quantitySpoken(said.figure, said.unit)}${said.after}`);
    if (closed.kind !== 'closed' || closed.unsure || closed.reread) startReread(() => router.refresh());
  };

  const onHandOf = (row: StockLevel) => (patch !== null && patch.forRows === props.rows && patch.rowId === row.id ? patch.figure : renderQuantity(row.qty_on_hand));
  /** One row's Count. `blocked` is the id of the visible reason it can't be used, if there is one. */
  const countButton = (row: StockLevel, marker: Marker, warehouseCode: string | null, name: string, blocked: string | undefined) => (
    <Button size="sm" aria-label={name} loading={rereading || busy} unavailableReasonId={blocked} onClick={(e) => openCount(e, row, marker, warehouseCode)}>
      {STOCK_COUNT.count}
    </Button>
  );
  const statusRegions = (
    <>
      <LiveRegion message={region.message} visuallyHidden />
      {props.canCount ? <LiveRegion message={waiting} visuallyHidden /> : null}
    </>
  );
  const outcomeLine =
    outcome !== null ? (
      <p className={styles.notice} data-count-outcome="">
        {outcome.before}
        {outcome.figure === null ? null : outcome.unit === null ? outcome.figure : <SpokenQuantity served={outcome.figure} unit={outcome.unit} />}
        {outcome.after}
      </p>
    ) : null;
  const countDialog =
    target !== null ? (
      <CountDialog
        key={target.gen}
        item={target.row.inventory_item}
        location={{ code: target.row.storage_location.code, badges: <LocationBadges marker={target.marker} /> }}
        warehouse={{ code: target.warehouseCode, name: target.row.warehouse.name }}
        marker={target.marker}
        opened={{ figure: target.row.qty_on_hand, version: target.row.version }}
        unit={target.unit}
        itemArchived={target.itemArchived}
        count={counts(target.row.inventory_item.id, target.row.storage_location.id)}
        permission={props.countPermission}
        changesHref={props.canListMovements ? `/stock-movements?inventory_item_id=${target.row.inventory_item.id}` : null}
        onSending={setSending}
        onClose={closeCount}
        fallbackFocusRef={h1Ref}
      />
    ) : null;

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
      {props.rows.length > 0 ? <p className={styles.hint}>{STOCK_LOCATION_MARKER.markerNote}</p> : null}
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
    const rows = [...props.rows].sort((a, b) => byCodeUnits(a.inventory_item.sku, b.inventory_item.sku) || byCodeUnits(a.id, b.id));
    return (
      <section className={listStyles.page}>
        {statusRegions}
        <header className={listStyles.header}>
          <h1 ref={h1Ref} tabIndex={-1}>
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
        {outcomeLine}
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
          <table className={`${listStyles.table} ${styles.stacked}`}>
            <caption>
              {STOCK_LEVELS.captionLocation.lead}
              {location.code}
              <LocationBadges marker={marker} />
              {STOCK_LEVELS.captionLocation.end}
            </caption>
            <thead>
              <tr>
                <th scope="col">{STOCK_LEVELS.item}</th>
                <th scope="col" aria-describedby={hintId}>
                  {STOCK_LEVELS.onHandInItemUnit}
                </th>
                {props.canCount ? <th scope="col">{STOCK_COUNT.actions}</th> : null}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const text = STOCK_LEVELS.itemCell(r.inventory_item.sku, r.inventory_item.name);
                return (
                  <tr key={r.id}>
                    <td data-label={STOCK_LEVELS.item}>{props.canOpenItem ? <Link href={`/items/${r.inventory_item.id}`}>{text}</Link> : text}</td>
                    <td data-label={STOCK_LEVELS.onHandInItemUnit}>{onHandOf(r)}</td>
                    {props.canCount ? (
                      <td data-label={STOCK_COUNT.actions}>{countButton(r, marker, warehouse.code, STOCK_COUNT.countNameItem(r.inventory_item.sku, r.inventory_item.name), blockedHere !== null ? reasonId : undefined)}</td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        {countDialog}
      </section>
    );
  }

  const { itemId, item } = props;
  const sku = item?.sku ?? props.rows[0]?.row.inventory_item.sku ?? null;
  const name = item?.name ?? props.rows[0]?.row.inventory_item.name ?? null;
  const shown = props.rows.map((r, n) => ({ row: r.row, marker: markers[n]!, code: fresh !== null ? (fresh.codes[n] ?? null) : r.warehouseCode }));
  shown.sort((a, b) => byCodeUnits(a.row.storage_location.code, b.row.storage_location.code) || byCodeUnits(a.code ?? '', b.code ?? '') || byCodeUnits(a.row.id, b.row.id));
  const itemBlocked = props.canCount && item !== null && item.archived ? STOCK_COUNT.archivedItem(item.sku) : null;
  const onHandHeading = item !== null ? STOCK_LEVELS.onHand : STOCK_LEVELS.onHandInItemUnit;
  return (
    <section className={listStyles.page}>
      {statusRegions}
      <header className={listStyles.header}>
        <h1 ref={h1Ref} tabIndex={-1}>
          {sku !== null ? STOCK_LEVELS.titleItem(sku) : STOCK_LEVELS.heading}
        </h1>
      </header>
      {sku !== null && name !== null ? <p>{STOCK_LEVELS.scopeItem(sku, name)}</p> : null}
      <p className={styles.links}>
        {props.canListMovements ? <Link href={`/stock-movements?inventory_item_id=${itemId}`}>{STOCK_LEVELS.itemMovementsLink}</Link> : null}
        {props.canOpenItem ? <Link href={`/items/${itemId}`}>{STOCK_LEVELS.backToItem}</Link> : null}
        <Link href="/stock">{STOCK_LEVELS.chooseLocationInstead}</Link>
      </p>
      {notes}
      {itemBlocked !== null && shown.length > 0 ? (
        <p id={reasonId} className={styles.hint}>
          {itemBlocked}
        </p>
      ) : null}
      {outcomeLine}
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
        <table className={`${listStyles.table} ${styles.stacked}`}>
          <caption>{STOCK_LEVELS.captionItem(sku!)}</caption>
          <thead>
            <tr>
              <th scope="col">{STOCK_LEVELS.warehouse}</th>
              <th scope="col">{STOCK_LEVELS.location}</th>
              <th scope="col" aria-describedby={hintId}>
                {onHandHeading}
              </th>
              {item !== null ? <th scope="col">{STOCK_LEVELS.unit}</th> : null}
              {props.canCount ? <th scope="col">{STOCK_COUNT.actions}</th> : null}
            </tr>
          </thead>
          <tbody>
            {shown.map(({ row, marker, code }) => {
              const blockedRow = !props.canCount || itemBlocked !== null ? null : marker.warehouseArchived ? STOCK_COUNT.archivedWarehouse(row.warehouse.name) : marker.locationArchived ? STOCK_COUNT.archivedLocation(row.storage_location.code) : null;
              const rowReasonId = `${reasonId}-${row.id}`;
              return (
                <tr key={row.id}>
                  <td data-label={STOCK_LEVELS.warehouse}>
                    {code !== null ? STOCK_LEVELS.warehouseCell(code, row.warehouse.name) : row.warehouse.name}
                    <WarehouseBadge marker={marker} />
                  </td>
                  <td data-label={STOCK_LEVELS.location}>
                    <Link href={`/stock?warehouse_id=${row.warehouse.id}&storage_location_id=${row.storage_location.id}`}>{row.storage_location.code}</Link>
                    <LocationBadges marker={marker} />
                  </td>
                  <td data-label={onHandHeading}>{onHandOf(row)}</td>
                  {item !== null ? <td data-label={STOCK_LEVELS.unit}>{item.unit}</td> : null}
                  {props.canCount ? (
                    <td data-label={STOCK_COUNT.actions}>
                      {countButton(row, marker, code, STOCK_COUNT.countNameLocation(row.storage_location.code, code, row.warehouse.name), itemBlocked !== null ? reasonId : blockedRow !== null ? rowReasonId : undefined)}
                      {blockedRow !== null ? (
                        <span id={rowReasonId} className={styles.reason}>
                          {blockedRow}
                        </span>
                      ) : null}
                    </td>
                  ) : null}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {countDialog}
    </section>
  );
}
