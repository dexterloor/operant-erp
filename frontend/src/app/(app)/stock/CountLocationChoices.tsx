'use client';

import { useEffect, useId, useRef, useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { SelectField } from '@/components/ui/SelectField';
import { LOCATION_KIND_LABELS } from '@/copy/kinds';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { STOCK_COUNT_LOCATION_CHOICES } from '@/copy/stock';
import { readOf } from '@/lib/bff/reads';
import { loadMarkerLocations, loadMarkerWarehouses, type MarkerLocation, type MarkerWarehouse } from '@/lib/stock/load';
import { useApiCaller } from '../BffProvider';
import styles from './Stock.module.css';

// Stock ST-3b (stock-st3-design.md §8; UX `stock-st3-ux-copy.md` §4.2): where one item was counted, for "Count in another
// location". A warehouse select (`loadMarkerWarehouses`, live), then a location select (`loadMarkerLocations`, live, with its
// kind). Both read on open, never with the page; a read answered after a newer choice is dropped. What is on record comes from
// the page's own rows, which are the whole set for the item.
//
// Stock ST-3c-2 (stock-st3c-design.md Revision 1 §5): Move's destination choice is this one, with optional props that default to
// the count's behaviour: `exclude` leaves the source out of the list (and says so); `words` is the copy set; `figuresKnown`
// false hides the on-record hints where the page's rows say nothing about other locations (the one-location view); `initial`
// opens on a warehouse (the source's) and, for Change the move, a location. Every live location is offered, with its served kind.

export interface CountPlace {
  readonly warehouse: MarkerWarehouse;
  readonly location: MarkerLocation;
}

type Loaded<T> = { readonly kind: 'loading' } | { readonly kind: 'failed' } | { readonly kind: 'forbidden' } | { readonly kind: 'ok'; readonly value: T };

/** UX §14.2: the permission codes of the two reads, for the lost-permission sentence when one answers 403; null when none is named. */
export interface LocationChoicePermissions {
  readonly warehouses: string | null;
  readonly locations: string | null;
}

/** The choice's words: the count's set, or Move's (which adds two sentences about the excluded source). */
export interface LocationChoiceWords {
  readonly warehouse: string;
  readonly warehousePrompt: string;
  readonly noWarehouses: string;
  readonly warehousesLoadFailed: string;
  readonly location: string;
  readonly locationPrompt: string;
  readonly locationWaiting: string;
  readonly locationOption: (code: string, kind: string) => string;
  readonly archivedNote: string;
  readonly noLocations: (warehouse: string) => string;
  readonly locationsLoadFailed: string;
  readonly alreadyHere: (n: string) => string;
  readonly notHere: string;
  readonly locationRequired: string;
  readonly next: string;
  readonly dismiss: string;
  /** UX §14.2: the house lost-permission sentence around a refusing read's permission label. */
  readonly forbidden: { readonly before: string; readonly after: string };
  readonly sourceNote?: (from: string) => string;
  readonly noOtherLocations?: (warehouse: string) => string;
}

export interface CountLocationChoicesProps {
  /** Each location with a row for the item, by id: its figure as rendered. */
  readonly onRecordHere: ReadonlyMap<string, string>;
  readonly onChoose: (place: CountPlace) => void;
  readonly onDismiss: () => void;
  /** Stock ST-3c-2: a location not to list (Move's source), with its code for the sentence that says so. */
  readonly exclude?: { readonly id: string; readonly code: string } | null | undefined;
  readonly words?: LocationChoiceWords | undefined;
  /** False where the page's rows say nothing about the listed locations: no on-record hint is shown. */
  readonly figuresKnown?: boolean | undefined;
  /** The warehouse (and location) the choice opens on. */
  readonly initial?: { readonly warehouseId: string; readonly locationId: string | null } | null | undefined;
  /** UX §14.2: ListWarehouses' and ListStorageLocations' permission codes, passed from the page. */
  readonly permissions?: LocationChoicePermissions | undefined;
}

const NO_PERMISSIONS: LocationChoicePermissions = { warehouses: null, locations: null };

export function CountLocationChoices({ onRecordHere, onChoose, onDismiss, exclude = null, words, figuresKnown = true, initial = null, permissions = NO_PERMISSIONS }: CountLocationChoicesProps) {
  const C: LocationChoiceWords = words ?? STOCK_COUNT_LOCATION_CHOICES;
  const caller = useApiCaller();
  const base = useId();
  const [warehouses, setWarehouses] = useState<Loaded<MarkerWarehouse[]>>({ kind: 'loading' });
  const [warehouseId, setWarehouseId] = useState('');
  const [locations, setLocations] = useState<Loaded<MarkerLocation[]> | null>(null);
  const [locationId, setLocationId] = useState('');
  const [error, setError] = useState<string | undefined>(undefined);
  const [served, setServed] = useState<MarkerLocation[]>([]);
  const reads = useRef(0);
  // The location to select once its warehouse's list arrives (Change the move), taken once.
  const presetLocation = useRef<string | null>(initial?.locationId ?? null);
  const opening = useRef(initial);

  const chooseWarehouse = (id: string) => {
    setWarehouseId(id);
    setLocationId('');
    setError(undefined);
    setServed([]);
    const mine = ++reads.current;
    if (id === '') {
      setLocations(null);
      return;
    }
    setLocations({ kind: 'loading' });
    void loadMarkerLocations(readOf(caller), id, false).then(
      (r) => {
        if (mine !== reads.current) return;
        setServed(r.kind === 'ok' ? r.locations : []);
        const listed = r.kind === 'ok' ? r.locations.filter((l) => l.id !== exclude?.id) : [];
        setLocations(r.kind === 'ok' ? { kind: 'ok', value: listed } : r.kind === 'forbidden' ? { kind: 'forbidden' } : { kind: 'failed' });
        const preset = presetLocation.current;
        presetLocation.current = null;
        if (preset !== null && listed.some((l) => l.id === preset)) setLocationId(preset);
      },
      () => {
        if (mine === reads.current) setLocations({ kind: 'failed' });
      },
    );
  };

  useEffect(() => {
    let live = true;
    void loadMarkerWarehouses(readOf(caller), false).then(
      (r) => {
        if (!live) return;
        setWarehouses(r.kind === 'ok' ? { kind: 'ok', value: r.warehouses } : r.kind === 'forbidden' ? { kind: 'forbidden' } : { kind: 'failed' });
        const start = opening.current?.warehouseId ?? null;
        if (r.kind === 'ok' && start !== null && r.warehouses.some((w) => w.id === start)) chooseWarehouse(start);
      },
      () => {
        if (live) setWarehouses({ kind: 'failed' });
      },
    );
    return () => {
      live = false;
    };
    // The choice reads its warehouses once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [caller]);


  const shownWarehouses = warehouses.kind === 'ok' ? warehouses.value : [];
  const shownLocations = locations !== null && locations.kind === 'ok' ? locations.value : [];
  const warehouse = shownWarehouses.find((w) => w.id === warehouseId) ?? null;
  const location = shownLocations.find((l) => l.id === locationId) ?? null;
  const kindOf = (kind: string) => LOCATION_KIND_LABELS[kind as keyof typeof LOCATION_KIND_LABELS]?.label ?? kind;

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (warehouse === null || location === null) {
      setError(C.locationRequired);
      return;
    }
    onChoose({ warehouse, location });
  };

  // Stock ST-3c-2: the source was in this warehouse's served list and is left out.
  const sourceLeftOut = exclude !== null && served.some((l) => l.id === exclude.id);
  const sourceNote = sourceLeftOut && C.sourceNote !== undefined ? [C.sourceNote(exclude.code)] : [];
  const locationHints =
    warehouse === null
      ? [C.locationWaiting]
      : locations === null || locations.kind === 'loading'
        ? []
        : locations.kind === 'failed' || locations.kind === 'forbidden'
          ? [C.locationsLoadFailed]
          : shownLocations.length === 0
            ? [sourceLeftOut && C.noOtherLocations !== undefined ? C.noOtherLocations(warehouse.name) : C.noLocations(warehouse.name)]
            : [C.archivedNote, ...sourceNote, ...(location !== null && figuresKnown ? [onRecordHere.has(location.id) ? C.alreadyHere(onRecordHere.get(location.id)!) : C.notHere] : [])];

  // UX §14.2: a read refused with 403 names its permission where its select would be; that select (and Next) is not rendered.
  const denied = (code: string | null) => (
    <p>
      {C.forbidden.before}
      <em>{(code !== null ? PERMISSION_LABELS[code]?.label : undefined) ?? ''}</em>
      {C.forbidden.after}
    </p>
  );
  const warehousesDenied = warehouses.kind === 'forbidden';
  const locationsDenied = locations !== null && locations.kind === 'forbidden';

  return (
    <form method="post" onSubmit={submit} noValidate className={styles.countForm}>
      {warehousesDenied ? (
        denied(permissions.warehouses)
      ) : (
      <SelectField
        id={`${base}-warehouse`}
        name="count-warehouse"
        label={C.warehouse}
        prompt={C.warehousePrompt}
        options={shownWarehouses.map((w) => w.id)}
        labelOf={(id) => {
          const w = shownWarehouses.find((x) => x.id === id);
          return w === undefined ? id : `${w.code} — ${w.name}`;
        }}
        value={warehouseId}
        onChange={chooseWarehouse}
        hints={warehouses.kind === 'failed' ? [C.warehousesLoadFailed] : warehouses.kind === 'ok' && shownWarehouses.length === 0 ? [C.noWarehouses] : []}
      />
      )}
      {warehousesDenied ? null : locationsDenied ? (
        denied(permissions.locations)
      ) : (
      <SelectField
        id={`${base}-location`}
        name="count-location"
        label={C.location}
        prompt={C.locationPrompt}
        options={shownLocations.map((l) => l.id)}
        labelOf={(id) => {
          const l = shownLocations.find((x) => x.id === id);
          return l === undefined ? id : C.locationOption(l.code, kindOf(l.kind));
        }}
        value={locationId}
        onChange={(id) => {
          setLocationId(id);
          setError(undefined);
        }}
        hints={locationHints}
        error={error}
        unavailable={warehouse === null}
      />
      )}
      <div className={styles.countActions}>
        {warehousesDenied || locationsDenied ? null : <Button type="submit">{C.next}</Button>}
        <Button variant="secondary" onClick={onDismiss}>
          {C.dismiss}
        </Button>
      </div>
    </form>
  );
}
