'use client';

import Link from 'next/link';
import { useId, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { SpokenQuantity } from '@/components/ui/SpokenQuantity';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, NOT_MOVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { PAGE_STATES } from '@/copy/shell';
import { STOCK_LOCATION_MARKER, STOCK_MOVE, STOCK_MOVE_DESTINATION, type AroundFigure } from '@/copy/stock';
import { unitSuffixSpoken } from '@/copy/units';
import { quantityChange, quantitySum, renderEnteredQuantity } from '@/lib/format/quantity';
import { liveLocationMarker, type Marker } from '@/lib/stock/marker';
import { figureKey, type MoveDestination, type PendingMove, type StockFigures, type StockMoveAction, type StockMoveResult } from '@/lib/stock/results';
import { CountLocationChoices, type ChoiceInitial, type CountPlace, type LocationChoicePermissions } from './CountLocationChoices';
import styles from './Stock.module.css';

// Stock ST-3c-2 (stock-st3c-design.md Revision 1 §4, §5, §6, as fixed by stock-st3c-final-red.md H-A, M-A, M-B, L-1; UX
// `stock-st3c-ux-copy.md` FINAL): Move on one row of `/stock`. Props only (R12-4): it reads nothing but the destination choice's
// two lists, knows no gate, and sends through `move`, whose answers are a closed set. Two steps: the destination choice, then
// the form; Go back returns to the choice until the first press is sent. After a press, only Change the move goes back.
//
// What the form opens on is decided by the move's pending entry (`move.pending()`), which outlives this dialog:
// - none, `idle` or `dropped`: the empty choice;
// - `unanswered`: the unknown state, listing every body sent under the key, with Send again (the last send, exactly as stored),
//   Change the move and Close;
// - `answered`: the last refusal (its served sentence when this document saw it), with Change the move, Don't make this move
//   and Close.
// A refusal's heading reads `afterUnanswered` (an earlier press got no answer, so it may still be recorded): never "Not moved"
// then. Close after a press that couldn't reach the server does not read the page again (M-A); the host offers Refresh figures.


/** The badge words after a figure in a sentence, when its marker is not all-false (UX §0, L-2): " (Quarantine, Archived)". */
export function badgeWords(marker: Marker): string {
  const words = [marker.quarantine ? STOCK_LOCATION_MARKER.quarantine : null, marker.locationArchived || marker.warehouseArchived ? STOCK_LOCATION_MARKER.archived : null, marker.unknown ? STOCK_LOCATION_MARKER.unknown : null].filter((w) => w !== null);
  return words.length === 0 ? '' : ` (${words.join(', ')})`;
}

/** The row Move was pressed on (or the pending entry Check this move opened), taken once. */
export interface MoveSource {
  readonly item: { readonly id: string; readonly sku: string; readonly name: string | null };
  readonly source: { readonly id: string; readonly code: string; readonly warehouseId: string | null; readonly warehouseCode: string | null; readonly warehouseName: string };
  readonly marker: Marker;
  readonly figureAtOpen: string;
  readonly unit: string | null;
}

/** How the dialog closed. */
export type MoveClosed =
  | { readonly kind: 'moved' }
  | { readonly kind: 'dropped' }
  /** `refresh`: something was answered, so the page may be out of date. `unreachable`: the last press couldn't reach the server (M-A). */
  | { readonly kind: 'closed'; readonly refresh: boolean; readonly unreachable: boolean; readonly lostAccess: boolean };

export interface MoveDialogProps {
  readonly target: MoveSource;
  readonly move: StockMoveAction;
  /** The page's figures on this render (`figuresKnown` false: they say nothing about other locations). */
  readonly figures: StockFigures;
  readonly figuresKnown: boolean;
  /** The render the dialog opened on, and the current one (`null`: that render read no rows). */
  readonly openedRowsReadId: string | null;
  readonly rowsReadId: string | null;
  /** True when a pending move survives a reload of this tab. */
  readonly kept: boolean;
  /** The note typed for this pair in this document, if any (never stored). */
  readonly rememberedNote: string | null;
  readonly rememberNote: (note: string) => void;
  /** The last refusal's served sentence for this pair, seen in this document. */
  readonly lastRefusal: string | null;
  readonly rememberRefusal: (message: string | null) => void;
  /** Said in the form when a recorded move of this item isn't yet in the figures (Revision 1 §7 step 6). */
  readonly recordedNotShown: ReactNode;
  readonly permission: string | null;
  /** UX §14.2: the destination choice's two reads' permission codes. */
  readonly choicePermissions: LocationChoicePermissions;
  readonly changesHref: string | null;
  readonly onSending: (sending: boolean) => void;
  readonly onClose: (closed: MoveClosed) => void;
  readonly fallbackFocusRef: RefObject<HTMLElement | null>;
}

/** A served figure with its unit when known, shown as the code and read as the word. */
const Figure = ({ served, unit }: { served: string; unit: string | null }) => (unit === null ? <>{renderEnteredQuantity(served)}</> : <SpokenQuantity served={served} unit={unit} />);
const Around = ({ words, served, unit, badge = '' }: { words: AroundFigure; served: string; unit: string | null; badge?: string }) => (
  <>
    {words.before}
    <Figure served={served} unit={unit} />
    {badge}
    {words.after}
  </>
);

type Mode =
  /** The destination choice; `initial` presets it (the source's warehouse, or the last send's destination). */
  | { readonly kind: 'choose'; readonly initial: ChoiceInitial | null }
  /** The form. `ended`: nothing here can pass (entries readable). `conflict`: an earlier attempt was recorded. */
  | { readonly kind: 'form'; readonly destination: MoveDestination; readonly ended: boolean; readonly conflict: boolean; readonly submitOffered: boolean; readonly changeOffered: boolean }
  /** No answer: `cause` as this document saw it (null after a reload). */
  /** `gen`: one per press with no answer, so the state's banner takes focus and is said again each time (commit RED M-2). */
  | { readonly kind: 'unknown'; readonly cause: 'unreachable' | 'server-error' | null; readonly gen: number }
  /** Opened on an answered entry with no live refusal. */
  | { readonly kind: 'answered' };

interface Notice {
  readonly gen: number;
  readonly heading: string;
  readonly body: ReactNode;
  readonly tone: 'danger' | 'warning';
}

type FieldErrors = { readonly destination: string | null; readonly quantity: string | null; readonly note: string | null };
const NO_ERRORS: FieldErrors = { destination: null, quantity: null, note: null };
const QUANTITY_WORDS = { empty: STOCK_MOVE.quantityRequired, 'not-a-number': STOCK_MOVE.quantityNotANumber, 'too-large': STOCK_MOVE.quantityNotANumber, 'not-positive': STOCK_MOVE.quantityNotPositive } as const;

function lastSendOf(entry: PendingMove | null) {
  return entry === null || entry.sends.length === 0 ? null : entry.sends[entry.sends.length - 1]!;
}

/** ST3-R3: Move's opening default, the source's warehouse: the person never chose it, so it never speaks (`kept: false`). */
function sourceWarehouse(source: MoveSource['source']): ChoiceInitial | null {
  return source.warehouseId === null ? null : { warehouse: { id: source.warehouseId, name: source.warehouseName }, location: null, kept: false };
}

export function MoveDialog(props: MoveDialogProps) {
  const { target, move, figures, figuresKnown } = props;
  const { item, source, unit } = target;
  const opening = move.pending();
  const startMode = (): Mode => {
    if (opening === null || opening.sends.length === 0 || opening.state === 'idle' || opening.state === 'dropped') return { kind: 'choose', initial: sourceWarehouse(source) };
    if (opening.state === 'unanswered') return { kind: 'unknown', cause: null, gen: 0 };
    return { kind: 'answered' };
  };
  // The last move can be forgotten while the window is open (an earlier attempt was recorded); its figures are still not shown.
  const [openedNotShown] = useState(props.recordedNotShown);
  const recordedNotShown = props.recordedNotShown ?? (props.rowsReadId === null || props.rowsReadId === props.openedRowsReadId ? openedNotShown : null);
  const [mode, setMode] = useState<Mode>(startMode);
  const [quantity, setQuantity] = useState('');
  const [note, setNote] = useState('');
  // The chosen warehouse's code, for the To line. A stored move doesn't hold it, so after a reload it may not be known.
  const [chosenWarehouse, setChosenWarehouse] = useState<{ readonly id: string; readonly code: string } | null>(null);
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [beforeLookup, setBeforeLookup] = useState(false);
  // Set by the first press that sends (or when the dialog opens on a sent move), never cleared: Go back can't drop a press.
  const [pressed, setPressed] = useState(opening !== null && opening.sends.length > 0 && opening.state !== 'dropped' && opening.state !== 'idle');
  const sending = useRef(false);
  const outcome = useRef({ answered: false, unreachable: false, lostAccess: false });
  const gen = useRef(0);
  const quantityRef = useRef<HTMLInputElement>(null);
  const noteRef = useRef<HTMLInputElement>(null);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const choiceRef = useRef<HTMLDivElement>(null);
  const previewId = useId();
  // The choice's first control: Warehouse, or what stands in its place.
  const choiceFocus = useMemo<RefObject<HTMLElement | null>>(
    () => ({
      get current() {
        return choiceRef.current?.querySelector<HTMLElement>('select, button') ?? null;
      },
    }),
    [],
  );
  // ST3-R6: `choice` when the window goes back to the choice. The window stays open, so nothing else moves focus there.
  const [focusTarget, setFocusTarget] = useState<{ readonly gen: number; readonly to: 'quantity' | 'note' | 'choice' } | null>(null);
  useLayoutEffect(() => {
    if (focusTarget !== null) (focusTarget.to === 'quantity' ? quantityRef : focusTarget.to === 'note' ? noteRef : choiceFocus).current?.focus();
  }, [focusTarget, choiceFocus]);
  const focusField = (to: 'quantity' | 'note' | 'choice') => setFocusTarget({ gen: (gen.current += 1), to });
  const show = (heading: string, body: ReactNode, tone: Notice['tone'] = 'danger') => {
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body, tone });
  };
  /**
   * A refusal's heading and its first line: after a lost answer, never "Not moved" (M-B). `fields`: the reasons are beside that
   * many marked fields, so the line says so instead of promising a sentence after a colon (UX §14.1; commit RED L-4).
   */
  const refusal = (afterUnanswered: boolean, body: ReactNode, fields = 0) =>
    show(
      afterUnanswered ? STOCK_MOVE.afterUnansweredHeading(item.sku, source.code) : NOT_MOVED,
      <>
        {afterUnanswered ? <p>{fields > 0 ? STOCK_MOVE.thisAttemptRefusedField(fields) : STOCK_MOVE.thisAttemptRefused}</p> : null}
        {body}
      </>,
    );

  const entry = move.pending();
  const last = lastSendOf(entry);
  // One figure per run of sends (roles final RED M-1 F-1(b)): while a send is listed, the figure is the one the move was started
  // with (kept in the entry), never this opening's; with none listed, a new run starts from what this opening shows.
  const runFigure = entry !== null && entry.sends.length > 0 ? entry.figureAtOpen : target.figureAtOpen;
  // F-2: a browser that isn't keeping the move, after an attempt got no answer: a reload would lose the key.
  const notKeptAfterLost = !props.kept && entry !== null && entry.unansweredEver;
  const formDestination = mode.kind === 'form' ? mode.destination : null;

  const settle = (r: StockMoveResult, destination: MoveDestination) => {
    // ST-3c-2 commit RED L-3: a refusal before the key lookup (403, a shape 422, a 422 naming no field we mark — owed-commit RED L-1)
    // offers only what its UX row offers.
    setBeforeLookup(r.kind === 'forbidden' || r.kind === 'invalid' || (r.kind === 'refused' && r.beforeLookup));
    outcome.current.unreachable = r.kind === 'unreachable';
    // Guard commit RED L-1a: a refusal before the key lookup answered nothing about the move, as `invalid` doesn't.
    if (r.kind !== 'invalid' && r.kind !== 'session-ended' && !(r.kind === 'refused' && r.beforeLookup)) outcome.current.answered = true;
    const form = (over: Partial<Extract<Mode, { kind: 'form' }>> = {}) => setMode({ kind: 'form', destination, ended: false, conflict: false, submitOffered: true, changeOffered: false, ...over });
    switch (r.kind) {
      case 'moved':
        props.rememberRefusal(null);
        props.onClose({ kind: 'moved' });
        return;
      case 'earlier-recorded':
        props.rememberRefusal(null);
        form({ ended: true, conflict: true, submitOffered: false });
        show(NOT_MOVED, <p>{STOCK_MOVE.earlierRecorded(item.sku, source.code)}</p>);
        return;
      case 'served':
        props.rememberRefusal(r.message);
        setErrors(NO_ERRORS);
        form({ changeOffered: true });
        refusal(r.afterUnanswered, <p>{r.message}</p>);
        return;
      case 'item-archived':
        props.rememberRefusal(r.message);
        form({ ended: true, submitOffered: false });
        refusal(r.afterUnanswered, <p>{r.message}</p>);
        return;
      case 'place-archived':
        props.rememberRefusal(r.message);
        form({ ended: true, submitOffered: false, changeOffered: true });
        refusal(r.afterUnanswered, <p>{r.message}</p>);
        return;
      case 'unknown-record':
        props.rememberRefusal(PAGE_STATES.notFoundInline);
        form({ ended: true, submitOffered: false });
        refusal(r.afterUnanswered, <p>{PAGE_STATES.notFoundInline}</p>);
        return;
      case 'refused':
        props.rememberRefusal(REFUSED_WITHOUT_MESSAGE);
        form({ ended: true, submitOffered: false });
        refusal(r.afterUnanswered, <p>{REFUSED_WITHOUT_MESSAGE}</p>);
        return;
      case 'destination-unknown':
        form({ submitOffered: false, changeOffered: true });
        setErrors({ ...NO_ERRORS, destination: STOCK_MOVE.destinationNotFound });
        if (r.afterUnanswered) refusal(true, null, 1);
        else setNotice(null);
        return;
      case 'invalid': {
        // ST-3c-2 commit RED L-2: a destination refused as the source offers Change the move (UX §5.1).
        form({ changeOffered: r.destination === 'same-as-source' });
        setErrors({
          destination: r.destination === 'same-as-source' ? STOCK_MOVE.sameAsSource : null,
          quantity: r.quantity === null ? null : QUANTITY_WORDS[r.quantity],
          note: r.note === null ? null : STOCK_MOVE.noteErrors[r.note],
        });
        if (r.afterUnanswered) refusal(true, null, [r.destination, r.quantity, r.note].filter((x) => x !== null).length);
        else setNotice(null);
        if (r.quantity !== null) focusField('quantity');
        else if (r.note !== null) focusField('note');
        return;
      }
      case 'forbidden': {
        outcome.current.lostAccess = true;
        const label = (props.permission !== null ? PERMISSION_LABELS[props.permission]?.label : undefined) ?? '';
        form({ ended: true, submitOffered: false });
        refusal(
          r.afterUnanswered,
          <p>
            {STOCK_MOVE.forbidden.before}
            <em>{label}</em>
            {STOCK_MOVE.forbidden.after}
          </p>,
        );
        return;
      }
      case 'unreachable':
      case 'server-error':
        setNotice(null);
        gen.current += 1;
        setMode({ kind: 'unknown', cause: r.kind, gen: gen.current });
        return;
      case 'session-ended':
        // The sign-in notice takes over.
        return;
    }
  };

  const send = async (destination: MoveDestination, typedQuantity: string, typedNote: string) => {
    if (sending.current) return;
    if (typedQuantity.trim() === '') {
      setErrors({ ...NO_ERRORS, quantity: STOCK_MOVE.quantityRequired });
      focusField('quantity');
      return;
    }
    sending.current = true;
    setPressed(true);
    setBusy(true);
    props.onSending(true);
    props.rememberNote(typedNote);
    let r: StockMoveResult;
    try {
      r = await move.send({
        destination,
        quantity: typedQuantity,
        note: typedNote,
        shown: { sku: item.sku, sourceCode: source.code, sourceWarehouse: source.warehouseName, unit, figureAtOpen: runFigure },
        rowsReadId: props.rowsReadId,
      });
    } finally {
      // Commit RED L-1: a throw is a programming error (the tab could not hold the move, so nothing was sent); it is never
      // shown as a lost answer. The form stops waiting and the error goes on.
      sending.current = false;
      setBusy(false);
      props.onSending(false);
    }
    settle(r, destination);
  };

  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (formDestination === null || mode.kind !== 'form' || !mode.submitOffered) return;
    void send(formDestination, quantity, note);
  };

  const sendAgain = () => {
    if (last === null) return;
    const remembered = last.noteSent ? props.rememberedNote : null;
    void send(last.destination, last.quantity, remembered ?? '');
  };

  const close = () => {
    if (sending.current) return;
    const o = outcome.current;
    props.onClose({ kind: 'closed', refresh: o.answered && !o.unreachable, unreachable: o.unreachable, lostAccess: o.lostAccess });
  };

  const changeMove = () => {
    const d = last?.destination ?? formDestination;
    setNotice(null);
    setErrors(NO_ERRORS);
    if (last !== null) {
      setQuantity(last.quantity);
      setNote(last.noteSent ? (props.rememberedNote ?? '') : '');
    }
    // ST3-R3: Go back / Change the move keeps the place the person chose, so a value no longer listed is said (st3-r3-red M-3).
    setMode({ kind: 'choose', initial: d === null ? sourceWarehouse(source) : { warehouse: { id: d.warehouseId, name: d.warehouseName }, location: { id: d.id, code: d.code }, kept: true } });
    focusField('choice');
  };

  const startNew = () => {
    setNotice(null);
    setErrors(NO_ERRORS);
    setQuantity('');
    setNote('');
    setPressed(false);
    outcome.current = { ...outcome.current, unreachable: false };
    setMode({ kind: 'choose', initial: sourceWarehouse(source) });
    focusField('choice');
  };

  const dontMake = () => {
    move.drop();
    props.onClose({ kind: 'dropped' });
  };

  const choose = (place: CountPlace) => {
    setChosenWarehouse(place.warehouse);
    const destination: MoveDestination = { id: place.location.id, code: place.location.code, warehouseId: place.warehouse.id, warehouseName: place.warehouse.name, kind: place.location.kind };
    setErrors(NO_ERRORS);
    setMode({ kind: 'form', destination, ended: false, conflict: false, submitOffered: true, changeOffered: pressed });
    focusField('quantity');
  };

  // The choice step: its own dialog, as the count's (a choice, then the form).
  if (mode.kind === 'choose') {
    const onRecordHere = new Map<string, string>();
    if (figuresKnown) for (const [k, f] of Object.entries(figures)) if (k.startsWith(`${item.id}:`)) onRecordHere.set(k.slice(item.id.length + 1), renderEnteredQuantity(f.qty));
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={STOCK_MOVE_DESTINATION.title(item.sku, source.code)}
        description={null}
        initialFocusRef={choiceFocus}
        fallbackFocusRef={props.fallbackFocusRef}
      >
        <div ref={choiceRef} className={styles.choiceArea}>
          <CountLocationChoices
            onRecordHere={onRecordHere}
            onChoose={choose}
            onDismiss={close}
            exclude={{ id: source.id, code: source.code }}
            words={STOCK_MOVE_DESTINATION}
            figuresKnown={figuresKnown}
            initial={mode.initial}
            permissions={props.choicePermissions}
          />
        </div>
      </Dialog>
    );
  }

  // ST3-R7: From and To in one form, each with its warehouse's code where it is known. A stored move doesn't hold To's, and only
  // the code tells two warehouses of one name apart: To then says it is another one.
  const toPlace = (d: MoveDestination) => {
    const known = d.warehouseId === chosenWarehouse?.id ? chosenWarehouse.code : d.warehouseId === source.warehouseId ? source.warehouseCode : null;
    const another = known === null && source.warehouseId !== null && d.warehouseId !== source.warehouseId && d.warehouseName === source.warehouseName;
    return another ? STOCK_MOVE.placeInAnother(d.code, d.warehouseName) : STOCK_MOVE.place(d.code, known, d.warehouseName);
  };
  const destMarker = formDestination !== null ? liveLocationMarker(formDestination.kind) : null;
  const sourceBadge = badgeWords(target.marker);
  const facts = (
    <dl className={styles.facts}>
      <dt>{STOCK_MOVE.item}</dt>
      <dd>{item.name === null ? item.sku : STOCK_MOVE.itemValue(item.sku, item.name)}</dd>
      <dt>{STOCK_MOVE.fromLabel}</dt>
      <dd>
        {STOCK_MOVE.place(source.code, source.warehouseCode, source.warehouseName)}
        {sourceBadge}
      </dd>
      {formDestination !== null ? (
        <>
          <dt>{STOCK_MOVE.toLabel}</dt>
          <dd>
            {toPlace(formDestination)}
            {destMarker !== null && destMarker.quarantine && !destMarker.unknown ? ` (${STOCK_LOCATION_MARKER.quarantine})` : ''}
            {errors.destination !== null ? (
              <span className={styles.reason} role="alert">
                {' '}
                {errors.destination}
              </span>
            ) : null}
          </dd>
        </>
      ) : null}
      {/* F-1(b): "on record" only while no send is listed; during a run, the body or the preview says the run's figure. */}
      {entry === null || entry.sends.length === 0 ? (
        <>
          <dt>{STOCK_MOVE.onRecordFrom(source.code)}</dt>
          <dd>
            <Figure served={target.figureAtOpen} unit={unit} />
            <p className={styles.hint}>{STOCK_MOVE.onRecordHint}</p>
          </dd>
        </>
      ) : null}
    </dl>
  );

  const offerDrop = entry !== null && entry.state === 'answered' && !beforeLookup;
  const dropButton = offerDrop ? (
    <>
      {entry.unansweredEver ? <p className={styles.hint}>{props.kept ? STOCK_MOVE.dontMakeHint : STOCK_MOVE.dontMakeHintNotKept}</p> : null}
      <Button onClick={dontMake}>{STOCK_MOVE.dontMakeThisMove}</Button>
    </>
  ) : null;

  // The unknown state: every body sent under the key, and what can be done.
  if (mode.kind === 'unknown' || mode.kind === 'answered') {
    const sends = entry?.sends ?? [];
    const showFigureNow = figures[figureKey(item.id, source.id)] !== undefined && props.rowsReadId !== null && props.rowsReadId !== props.openedRowsReadId;
    const now = figures[figureKey(item.id, source.id)];
    const unknownBody = (
      <>
        {mode.kind === 'unknown' && mode.cause !== null ? <p>{mode.cause === 'unreachable' ? COULD_NOT_REACH : WENT_WRONG}</p> : null}
        <p>{sends.length === 1 ? STOCK_MOVE.sentOne : STOCK_MOVE.sentMany}</p>
        <ol>
          {sends.map((s, n) => (
            <li key={n}>{STOCK_MOVE.sendLine(s.quantity, unit, item.sku, source.code, s.destination.code)}</li>
          ))}
        </ol>
        <p>{STOCK_MOVE.unknownSafe}</p>
        <p>
          <Around words={STOCK_MOVE.figureAtOpen(source.code)} served={runFigure} unit={unit} />
        </p>
        {showFigureNow && now !== undefined ? (
          <p>
            <Around words={STOCK_MOVE.figureNow(source.code)} served={now.qty} unit={unit} badge={badgeWords(now.marker)} />
          </p>
        ) : null}
        <p>{STOCK_MOVE.figuresNote}</p>
        {last !== null && last.noteSent && props.rememberedNote === null ? <p>{STOCK_MOVE.noteNotKept}</p> : null}
        {!props.kept ? <p>{STOCK_MOVE.dontReload}</p> : null}
        {props.changesHref !== null ? (
          <p>
            <Link href={props.changesHref}>{STOCK_MOVE.seeChanges(source.code)}</Link>
          </p>
        ) : null}
      </>
    );
    const answeredLine = last === null ? null : (entry?.unansweredEver ? STOCK_MOVE.refusedAfterLostNotice : STOCK_MOVE.refusedNotice)(last.quantity, unit, item.sku, source.code, last.destination.code);
    const heading = mode.kind === 'unknown' ? STOCK_MOVE.unknownHeading : entry?.unansweredEver ? STOCK_MOVE.afterUnansweredHeading(item.sku, source.code) : NOT_MOVED;
    const body =
      mode.kind === 'unknown' ? (
        unknownBody
      ) : (
        <>
          {entry?.unansweredEver ? <p>{STOCK_MOVE.thisAttemptRefused}</p> : null}
          <p>{props.lastRefusal ?? answeredLine}</p>
          {/* F-2(a): in the answered body too, with the same condition as the hint beside Don't make this move. */}
          {notKeptAfterLost ? <p>{STOCK_MOVE.dontReload}</p> : null}
        </>
      );
    return (
      <Dialog
        open
        onOpenChange={(open) => {
          if (!open) close();
        }}
        title={STOCK_MOVE.title(item.sku, source.code)}
        description={facts}
        initialFocusRef={bannerRef}
        fallbackFocusRef={props.fallbackFocusRef}
        busy={busy}
        refusal={{
          id: mode.kind === 'unknown' ? `unknown-${mode.gen}` : `answered-${sends.length}`,
          headingRef: bannerRef,
          content: (
            <Banner tone="warning" live={mode.kind === 'unknown' ? 'alert' : 'none'} heading={heading} ref={bannerRef}>
              {body}
            </Banner>
          ),
        }}
      >
        <div className={styles.countActions}>
          {busy ? null : <Button onClick={close}>{STOCK_MOVE.close}</Button>}
          {busy ? null : <Button onClick={changeMove}>{STOCK_MOVE.changeMove}</Button>}
          {mode.kind === 'answered' && !busy ? dropButton : null}
          {mode.kind === 'unknown' ? (
            <Button variant="primary" loading={busy} onClick={sendAgain}>
              {STOCK_MOVE.sendAgain}
            </Button>
          ) : null}
        </div>
      </Dialog>
    );
  }

  // The form.
  const entered = quantity.trim();
  const fromAfter = entered === '' ? null : quantityChange(entered, runFigure);
  const toFigure = formDestination !== null && figuresKnown ? (figures[figureKey(item.id, formDestination.id)]?.qty ?? '0') : null;
  const toAfter = entered === '' || toFigure === null ? null : quantitySum(toFigure, entered);
  const preview =
    fromAfter === null || mode.ended ? null : (
      <div id={previewId} className={styles.hint}>
        <p>
          {fromAfter.startsWith('-') ? <Around words={STOCK_MOVE.moreThanHeld(source.code)} served={runFigure} unit={unit} /> : <Around words={STOCK_MOVE.previewFrom(source.code)} served={fromAfter} unit={unit} />}
        </p>
        {toAfter !== null && formDestination !== null ? (
          <p>
            <Around words={STOCK_MOVE.previewTo(formDestination.code)} served={toAfter} unit={unit} />
          </p>
        ) : null}
        <p>{STOCK_MOVE.previewNote}</p>
      </div>
    );
  // L-1: only a source known not to be quarantine, moving to a location served as quarantine.
  const holdHint = formDestination !== null && destMarker !== null && !target.marker.unknown && !target.marker.quarantine && destMarker.quarantine && !destMarker.unknown ? STOCK_MOVE.holdHint(formDestination.code) : null;
  const readOnly = mode.ended;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
      title={STOCK_MOVE.title(item.sku, source.code)}
      description={facts}
      initialFocusRef={quantityRef}
      fallbackFocusRef={props.fallbackFocusRef}
      busy={busy}
      refusal={
        notice
          ? {
              id: String(notice.gen),
              headingRef: bannerRef,
              content: (
                <Banner tone={notice.tone} live="none" heading={notice.heading} ref={bannerRef}>
                  {notice.body}
                </Banner>
              ),
            }
          : null
      }
    >
      <form method="post" noValidate className={styles.countForm} onSubmit={onSubmit}>
        {recordedNotShown !== null ? <p className={styles.notice}>{recordedNotShown}</p> : null}
        {/* F-2(c): the form after a drop (or a refusal) of a run whose answer was lost, in a browser not keeping the move. */}
        {notKeptAfterLost ? <p className={styles.notice}>{STOCK_MOVE.dontReload}</p> : null}
        {holdHint !== null ? <p className={styles.notice}>{holdHint}</p> : null}
        <TextField
          ref={quantityRef}
          id="move-quantity"
          name="quantity"
          label={STOCK_MOVE.quantity}
          hint={unit === null ? STOCK_MOVE.quantityHintNoUnit : STOCK_MOVE.quantityHint}
          suffix={{ shown: unit ?? '', spoken: unit === null ? '' : unitSuffixSpoken(unit) }}
          error={errors.quantity ?? undefined}
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          readOnly={readOnly}
          inputMode="decimal"
          autoComplete="off"
        />
        {preview}
        <TextField
          ref={noteRef}
          id="move-note"
          name="note"
          label={STOCK_MOVE.note}
          hint={STOCK_MOVE.noteHint}
          error={errors.note ?? undefined}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          readOnly={readOnly}
          autoComplete="off"
        />
        {readOnly ? null : <p className={styles.hint}>{STOCK_MOVE.finalNote}</p>}
        <div className={styles.countActions}>
          {busy ? null : <Button onClick={close}>{pressed ? STOCK_MOVE.close : STOCK_MOVE.cancel}</Button>}
          {!pressed && !busy ? <Button onClick={changeMove}>{STOCK_MOVE.back}</Button> : null}
          {mode.changeOffered && !busy ? <Button onClick={changeMove}>{STOCK_MOVE.changeMove}</Button> : null}
          {!busy ? dropButton : null}
          {mode.conflict && !busy ? (
            <Button variant="primary" onClick={startNew}>
              {STOCK_MOVE.startNewMove}
            </Button>
          ) : null}
          {mode.submitOffered ? (
            <Button type="submit" variant="primary" loading={busy} aria-describedby={preview !== null ? previewId : undefined}>
              {STOCK_MOVE.submit}
            </Button>
          ) : null}
        </div>
      </form>
    </Dialog>
  );
}
