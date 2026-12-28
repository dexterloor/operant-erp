import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { cache, type ReactNode } from 'react';
import { STOCK_LEVELS, STOCK_SCOPE } from '@/copy/stock';
import { serverRead } from '@/lib/bff/server/reads';
import { gateCode, viewerMay } from '@/lib/bff/surface';
import { startDestination } from '@/lib/routes';
import { addressedStock, loadMarkerInputs, loadStockForItem, loadStockForLocation, type AddressedStock } from '@/lib/stock/levels';
import { loadMarkerLocations, loadMarkerWarehouse, loadMarkerWarehouses, loadStockItem, loadStockItemChoices, type StockItemLoad } from '@/lib/stock/load';
import { servedRowMarker, stockRowMarker } from '@/lib/stock/marker';
import { figureKey, type StockFigures } from '@/lib/stock/results';
import { missingMarkerCodes, stockByItemVisible, stockRowsVisible } from '@/lib/stock/visibility';
import { currentViewer, sessionEndedPath } from '../currentViewer';
import { StockItemStep } from './StockItemStep';
import { StockMoveHost } from './StockMoveHost';
import { StockLevelsView } from './StockLevelsView';
import { StockLocationStep, StockWarehouseStep } from './StockPicker';
import { StockDenied, StockFailed, StockUnknownItem, StockUnknownLocation, StockUnknownWarehouse, StockWithheld } from './StockStates';

// `/stock`, Stock on hand (stock-st2-plan.md §2, §3; UX `stock-st2-ux-copy.md` §B-1, Part C; G-47 re-put, g47-ruling.md
// R-3). A SERVER page: it decides, in this order and before any read (UX §B-1, RED L-3),
//   1. the stock read's gate (`stockByItemVisible`, ListStockLevels' own) → else ST-4b, nothing read (S-14);
//   2. both marker codes (`stockRowsVisible`) → else stock by item only (`byItem`, below), never a location or warehouse read;
//   3. the address names one place (`addressedStock`) → else step 1 with `badAddress` (S-11);
//   4. then the scope's reads: step 1 the live warehouses; step 2 the warehouse and its live locations; one location the
//      warehouse and both location lists, then, only when the location is found, its rows; one item its rows, then both
//      warehouse lists and each named warehouse's two location lists (2N + 3), then the item when the viewer may read it.
// Every row is marked here (`stockRowMarker`; by item only, `servedRowMarker`) before it reaches the client view, which is keyed by its scope (R12-3).
// 401 → the session-ended notice keeping the address (S-16); a 403 on a marker read → the withheld page naming the gates
// of the reads that answered 403 (S-15). By item only: an item address reads its rows and, when allowed, the item
// (`itemOnlyScope`), and any other address shows the items to choose from, or, without ListItems' code, the withheld page. A
// location or warehouse read there would be refused, and each refusal is recorded against the viewer. `generateMetadata` applies steps 1–3 the same way and reads only through the
// same per-request `cache()` loaders (React's per-request cache, never a cross-viewer one; primitive arguments only).
// No cross-viewer cache on this page or anything it reaches (Revision 12 R12-6); network access is G-1's two homes.
//
// Stock ST-3c-2 (stock-st3c-design.md Revision 1 §3, §7; final RED L-2): Move is decided here (`CreateStockTransfer`) and
// passed down. Every branch after the two gates, but none of stock by item only, is put inside the one `StockMoveHost` (for a viewer who may count or move), so
// the host outlives a refresh whose child changes and a switch of scope. A render that read rows mints a `rowsReadId` and hands
// the host those rows' figures, each with its marker computed here as for the rows; any other render passes null and none.
export const dynamic = 'force-dynamic';

type Query = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Query> };

const sessionRead = async (ended: string) => {
  const { session } = await currentViewer(ended);
  return serverRead(session);
};
const gatesOf = (operations: readonly string[]) => [...new Set(operations.map(gateCode).filter((c): c is string => c !== null))];

/** Step 1: the live warehouses. */
const warehouseStep = cache(async (ended: string) => loadMarkerWarehouses(await sessionRead(ended), false));

/** Step 2: the warehouse and its live locations, together. */
const locationStep = cache(async (ended: string, w: string) => {
  const read = await sessionRead(ended);
  return Promise.all([loadMarkerWarehouse(read, w), loadMarkerLocations(read, w, false)]);
});

/** One location: the marker facts, then (only when the location is found) its rows. */
const locationScope = cache(async (ended: string, w: string, l: string) => {
  const read = await sessionRead(ended);
  const facts = await loadMarkerInputs(read, { kind: 'location', warehouseId: w });
  if (facts.kind !== 'ok') return { facts, location: null, stock: null } as const;
  const lists = facts.lists.get(w)!;
  const hits = [...(lists.live.kind === 'ok' ? lists.live.locations : []), ...(lists.archived.kind === 'ok' ? lists.archived.locations : [])].filter((x) => x.id === l);
  if (facts.warehouse === null || facts.warehouse.kind !== 'ok' || hits.length === 0) return { facts, location: null, stock: null } as const;
  return { facts, location: hits[0]!, stock: await loadStockForLocation(read, w, l) } as const;
});

/** One item: its rows, then the marker facts for every warehouse they name, then the item (when allowed and needed). */
const itemScope = cache(async (ended: string, i: string, mayReadItem: boolean) => {
  const read = await sessionRead(ended);
  const stock = await loadStockForItem(read, i);
  if (stock.kind !== 'ok') return { stock, facts: null, item: null } as const;
  const facts = await loadMarkerInputs(read, { kind: 'item', warehouseIds: stock.rows.map((r) => r.warehouse.id) });
  if (facts.kind !== 'ok') return { stock, facts, item: null } as const;
  const item = mayReadItem && (stock.rows.length > 0 || stock.tenantHasRows) ? await loadStockItem(read, i) : null;
  return { stock, facts, item } as const;
});

/** By item only, no item named: the first page of live items to choose from. */
const itemStep = cache(async (ended: string) => loadStockItemChoices(await sessionRead(ended), { q: '', cursor: null }));

/** One item, by item only: its rows, which carry their own marks, then the item (when allowed and needed). No other read. */
const itemOnlyScope = cache(async (ended: string, i: string, mayReadItem: boolean) => {
  const read = await sessionRead(ended);
  const stock = await loadStockForItem(read, i);
  const item = stock.kind === 'ok' && mayReadItem && (stock.rows.length > 0 || stock.tenantHasRows) ? await loadStockItem(read, i) : null;
  return { stock, item } as const;
});

/** The item as the view takes it: null when it wasn't read or didn't answer. */
const shownItem = (item: StockItemLoad | null) => (item !== null && item.kind === 'ok' ? { sku: item.item.sku, name: item.item.name, unit: item.item.unit_of_measure_code, archived: item.item.archived_at !== null } : null);

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const query = await searchParams;
  const { viewer } = await currentViewer(sessionEndedPath('/stock', query));
  const ended = sessionEndedPath('/stock', query);
  const codes = viewer.permissionCodes;
  const heading = { title: STOCK_LEVELS.heading };
  if (!stockByItemVisible(codes)) return heading;
  const addressed = addressedStock(query);
  if (!stockRowsVisible(codes)) {
    if (addressed.kind !== 'item') return heading;
    const s = await itemOnlyScope(ended, addressed.itemId, viewerMay('GetItem', codes));
    const sku = shownItem(s.item)?.sku ?? (s.stock.kind === 'ok' ? s.stock.rows[0]?.inventory_item.sku : undefined);
    return sku !== undefined ? { title: STOCK_LEVELS.titleItem(sku) } : heading;
  }
  if (addressed.kind === 'location') {
    const s = await locationScope(ended, addressed.warehouseId, addressed.locationId);
    if (s.facts.kind === 'ok' && s.facts.warehouse !== null && s.facts.warehouse.kind === 'ok' && s.location !== null) {
      return { title: STOCK_LEVELS.titleLocation(s.location.code, s.facts.warehouse.warehouse.name) };
    }
  }
  if (addressed.kind === 'item') {
    const s = await itemScope(ended, addressed.itemId, viewerMay('GetItem', codes));
    // The title names the item only when the page will show its rows: never on the withheld page (commit RED L-2).
    if (s.facts === null || s.facts.kind !== 'ok') return heading;
    const sku = s.item !== null && s.item.kind === 'ok' ? s.item.item.sku : s.stock.kind === 'ok' ? s.stock.rows[0]?.inventory_item.sku : undefined;
    if (sku !== undefined) return { title: STOCK_LEVELS.titleItem(sku) };
  }
  return heading;
}

/** Stock on hand by item only, for a viewer who may read stock but not both the locations and the warehouses. No Count, no Move. */
async function byItem(ended: string, addressed: AddressedStock, codes: readonly string[]) {
  const canChooseItem = viewerMay('ListItems', codes);
  if (addressed.kind !== 'item') {
    if (!canChooseItem) return <StockWithheld missing={gatesOf(['ListItems'])} toChooseItem canGoToStart={startDestination(codes) !== '/stock'} />;
    const items = await itemStep(ended);
    if (items.kind === 'session-ended') redirect(ended);
    if (items.kind === 'forbidden') return <StockWithheld missing={gatesOf(['ListItems'])} toChooseItem />;
    const missing = addressed.kind === 'locations' || addressed.kind === 'location' ? missingMarkerCodes(codes) : [];
    return <StockItemStep initial={items} badAddress={addressed.kind === 'bad'} missing={missing} permission={gateCode('ListItems')} />;
  }
  const i = addressed.itemId;
  const { stock, item } = await itemOnlyScope(ended, i, viewerMay('GetItem', codes));
  if (stock.kind === 'session-ended' || item?.kind === 'session-ended') redirect(ended);
  if (stock.kind === 'forbidden') return <StockDenied />;
  if (stock.kind !== 'ok') return <StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.loadFailed} unreachable={stock.kind === 'unreachable'} />;
  if (item?.kind === 'not-found' && stock.rows.length === 0) return <StockUnknownItem byItemOnly />;
  return (
    <StockLevelsView
      key={`item:${i}`}
      scope="item"
      itemId={i}
      item={shownItem(item)}
      rows={stock.rows.map((row) => ({ row, marker: servedRowMarker(row), warehouseCode: null }))}
      tenantHasRows={stock.tenantHasRows}
      canOpenItem={viewerMay('GetItem', codes) && item?.kind !== 'not-found' && item?.kind !== 'forbidden'}
      canListOrders={viewerMay('ListPurchaseOrders', codes)}
      canListMovements={viewerMay('ListStockMovements', codes)}
      byItemOnly={{ canChooseItem }}
      // Counting and moving choose a location, which this viewer can't, whatever else they hold.
      canCount={false}
      canCountNew={false}
      countPermission={null}
      locationChoicePermissions={{ warehouses: null, locations: null }}
    />
  );
}

export default async function Page({ searchParams }: Props) {
  const query = await searchParams;
  const { viewer } = await currentViewer(sessionEndedPath('/stock', query));
  const ended = sessionEndedPath('/stock', query);
  const codes = viewer.permissionCodes;
  if (!stockByItemVisible(codes)) return <StockDenied />;
  const addressed = addressedStock(query);
  if (!stockRowsVisible(codes)) return byItem(ended, addressed, codes);
  const unreachable = (kind: string) => kind === 'unreachable';
  // Count on a row (Stock ST-3a-2): decided here and passed down; the view computes no gate.
  // UX §14.2: the location choice's two reads, named in its sentence if one answers 403 mid-session.
  const locationChoicePermissions = { warehouses: gateCode('ListWarehouses'), locations: gateCode('ListStorageLocations') };
  const count = { canCount: viewerMay('CreateStockAdjustment', codes), countPermission: gateCode('CreateStockAdjustment'), canListMovements: viewerMay('ListStockMovements', codes), locationChoicePermissions };
  // Move on a row (Stock ST-3c-2): decided here; the host and the view compute no gate.
  const move = { viewerId: viewer.id, canMove: viewerMay('CreateStockTransfer', codes), movePermission: gateCode('CreateStockTransfer'), canListMovements: count.canListMovements, locationChoicePermissions };
  const hosted = (node: ReactNode, rowsReadId: string | null = null, figures: StockFigures = {}) =>
    move.canMove || count.canCount ? (
      <StockMoveHost {...move} rowsReadId={rowsReadId} figures={figures}>
        {node}
      </StockMoveHost>
    ) : (
      node
    );

  if (addressed.kind === 'warehouses' || addressed.kind === 'bad') {
    const w = await warehouseStep(ended);
    if (w.kind === 'session-ended') redirect(ended);
    if (w.kind === 'forbidden') return hosted(<StockWithheld missing={gatesOf(['ListWarehouses'])} />);
    if (w.kind !== 'ok') return hosted(<StockFailed heading={STOCK_LEVELS.heading} body={STOCK_SCOPE.pickerLoadFailed.warehouses} unreachable={unreachable(w.kind)} />);
    return hosted(<StockWarehouseStep warehouses={w.warehouses} tenantHasRows={w.tenantHasRows} badAddress={addressed.kind === 'bad'} />);
  }

  if (addressed.kind === 'locations') {
    const [warehouse, locations] = await locationStep(ended, addressed.warehouseId);
    if (warehouse.kind === 'session-ended' || locations.kind === 'session-ended') redirect(ended);
    const forbidden = [...(warehouse.kind === 'forbidden' ? ['GetWarehouse'] : []), ...(locations.kind === 'forbidden' ? ['ListStorageLocations'] : [])];
    if (forbidden.length > 0) return hosted(<StockWithheld missing={gatesOf(forbidden)} />);
    if (warehouse.kind === 'not-found') return hosted(<StockUnknownWarehouse />);
    if (warehouse.kind !== 'ok') return hosted(<StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.warehouseLoadFailed} unreachable={unreachable(warehouse.kind)} />);
    if (locations.kind !== 'ok') return hosted(<StockFailed heading={STOCK_LEVELS.heading} body={STOCK_SCOPE.pickerLoadFailed.locations} unreachable={unreachable(locations.kind)} />);
    return hosted(<StockLocationStep warehouse={warehouse.warehouse} locations={locations.locations} />);
  }

  if (addressed.kind === 'location') {
    const { warehouseId: w, locationId: l } = addressed;
    const s = await locationScope(ended, w, l);
    if (s.facts.kind === 'session-ended') redirect(ended);
    if (s.facts.kind === 'forbidden') return hosted(<StockWithheld missing={gatesOf(s.facts.operations)} />);
    const { warehouse, lists } = { warehouse: s.facts.warehouse!, lists: s.facts.lists.get(w)! };
    if (warehouse.kind === 'not-found') return hosted(<StockUnknownWarehouse />);
    if (warehouse.kind !== 'ok') return hosted(<StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.warehouseLoadFailed} unreachable={unreachable(warehouse.kind)} />);
    if (s.location === null) {
      if (lists.live.kind === 'ok' && lists.archived.kind === 'ok') return hosted(<StockUnknownLocation warehouseId={w} warehouse={warehouse.warehouse.name} />);
      const failed = lists.live.kind !== 'ok' ? lists.live.kind : lists.archived.kind;
      return hosted(<StockFailed heading={STOCK_LEVELS.heading} body={STOCK_SCOPE.pickerLoadFailed.locations} unreachable={unreachable(failed)} />);
    }
    const stock = s.stock!;
    if (stock.kind === 'session-ended') redirect(ended);
    if (stock.kind === 'forbidden') return hosted(<StockDenied />);
    if (stock.kind !== 'ok') return hosted(<StockFailed heading={STOCK_LEVELS.titleLocation(s.location.code, warehouse.warehouse.name)} body={STOCK_LEVELS.loadFailed} unreachable={unreachable(stock.kind)} />);
    const marker = stockRowMarker({ warehouse: { id: w }, storage_location: { id: l } }, s.facts.inputs);
    const locationFigures: StockFigures = Object.fromEntries(stock.rows.map((r) => [figureKey(r.inventory_item.id, l), { qty: r.qty_on_hand, marker }]));
    return hosted(
      <StockLevelsView
        key={`location:${w}:${l}`}
        scope="location"
        warehouse={{ id: w, code: warehouse.warehouse.code, name: warehouse.warehouse.name }}
        location={{ id: l, code: s.location.code }}
        marker={marker}
        rows={stock.rows}
        tenantHasRows={stock.tenantHasRows}
        canOpenItem={viewerMay('GetItem', codes)}
        canListOrders={viewerMay('ListPurchaseOrders', codes)}
        // Stock ST-3b: Count another item in this location needs ListItems' codes too.
        canCountNew={count.canCount && viewerMay('ListItems', codes)}
        itemsPermission={gateCode('ListItems')}
        {...count}
      />,
      crypto.randomUUID(),
      locationFigures,
    );
  }

  const i = addressed.itemId;
  const s = await itemScope(ended, i, viewerMay('GetItem', codes));
  if (s.stock.kind === 'session-ended') redirect(ended);
  if (s.stock.kind === 'forbidden') return hosted(<StockDenied />);
  if (s.stock.kind !== 'ok') return hosted(<StockFailed heading={STOCK_LEVELS.heading} body={STOCK_LEVELS.loadFailed} unreachable={unreachable(s.stock.kind)} />);
  if (s.facts === null || s.facts.kind === 'session-ended') redirect(ended);
  if (s.facts.kind === 'forbidden') return hosted(<StockWithheld missing={gatesOf(s.facts.operations)} />);
  if (s.item !== null && s.item.kind === 'session-ended') redirect(ended);
  if (s.item !== null && s.item.kind === 'not-found' && s.stock.rows.length === 0) return hosted(<StockUnknownItem />);
  const facts = s.facts;
  const rows = s.stock.rows.map((row) => ({ row, marker: stockRowMarker(row, facts.inputs), warehouseCode: facts.warehouseCodes.get(row.warehouse.id) ?? null }));
  const item = shownItem(s.item);
  const itemFigures: StockFigures = Object.fromEntries(rows.map((r) => [figureKey(i, r.row.storage_location.id), { qty: r.row.qty_on_hand, marker: r.marker }]));
  return hosted(
    <StockLevelsView
      key={`item:${i}`}
      scope="item"
      itemId={i}
      item={item}
      rows={rows}
      tenantHasRows={s.stock.tenantHasRows}
      // UX D-4 option (a) (stock-st2-ux-d4.md, as corrected by stock-st2-ux-d4-red.md; copy doc Rev 1c): rows beside an
      // item read that answered 404 or 403 show under the fallback, without `backToItem` (no link known to fail).
      canOpenItem={viewerMay('GetItem', codes) && !(s.item !== null && (s.item.kind === 'not-found' || s.item.kind === 'forbidden'))}
      canListOrders={viewerMay('ListPurchaseOrders', codes)}
      // Stock ST-3b: Count in another location needs no code beyond the count's only because the page gate `stockRowsVisible`
      // (above) already requires ListWarehouses' and ListStorageLocations' codes, the two lists its choice reads. Loosen that gate
      // and this must name them.
      canCountNew={count.canCount}
      {...count}
    />,
    crypto.randomUUID(),
    itemFigures,
  );
}
