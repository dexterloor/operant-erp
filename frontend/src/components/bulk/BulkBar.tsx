'use client';

import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { Archive, ArchiveRestore } from 'lucide-react';
import type { BulkMode, BulkResult, BulkRunAction } from '@/lib/bulk/results';
import { isOverCap } from '@/lib/bulk/selection';
import { plural } from '@/lib/format/plural';
import {
  BULK,
  BULK_AFTER,
  BULK_ALREADY_SENT,
  BULK_INTERRUPTED,
  bulkForbidden,
  type BulkNouns,
} from '@/copy/bulk';
import { COULD_NOT_REACH, NOT_DELETED, NOT_RESTORED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PAGE_STATES } from '@/copy/shell';
import { Button } from '@/components/ui/Button';
import { focusWasLost } from '@/components/ui/focusWasLost';
import { BulkArchiveDialog, type BulkDialogNotice } from './BulkArchiveDialog';
import type { BulkSelection } from './useBulkSelection';
import styles from './Bulk.module.css';

export type { BulkMode } from '@/lib/bulk/results';

export interface BulkBarProps {
  bulk: BulkSelection;
  /** `delete` on the live view, `restore` in the Archived view — the caller's view decides (round-6 §2c). */
  mode: BulkMode;
  /** The list's nouns, from the caller's copy. */
  nouns: BulkNouns;
  /** The Delete dialog's second paragraph, and a sentence after a restore that left some out (`BulkOption`). */
  deleteEffect?: string;
  restoreNote?: string;
  /** The list is reading: Delete and Restore wait, because the rows they'd act on are about to be replaced. */
  listBusy: boolean;
  /**
   * The served per-action cap (`BulkArchival::MAXIMUM_MEMBERS`, through the committed backend artefact once BK-5
   * exists) — a prop, never a literal in `src/` (round-6 §2c; RED H-5 item 2). Over it, the action is aria-disabled with
   * its reason visible.
   */
  maxMembers: number;
  /** `CreateBulkArchival` / `CreateBulkRestoration`, injected; called with the ids and the selection's key (C-1). */
  run: BulkRunAction;
  /**
   * CALLER CONTRACT (b4-architecture.md Revision 3 A-5): called once after a run answers `done` or `key-expired`. The
   * caller then re-reads the CURRENT page of the list; the re-read keeps the same segment, filters and search; the
   * cursor goes back to the first page if the current page is now empty. (The server never says which rows changed,
   * and the rows that did leave the view.) Not called when the person has since ticked rows in another scope: a re-read
   * makes a new scope and would clear them. Called too when a Restore's lost answer lands after its ticks are gone.
   */
  onReread: () => void;
  /** The list's `<h1>` (4b-4, R1-9): focus goes there when the bar goes. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

/**
 * One press, fixed when it is made: what it sends doesn't change if a page, a view or a search lands behind it. `run` is
 * part of it, because the caller's `run` follows the view.
 */
interface Pending {
  readonly mode: BulkMode;
  readonly run: BulkRunAction;
  readonly ids: readonly string[];
  readonly scopeKey: string;
  readonly key: string;
}

interface Failure {
  heading: string;
  body: ReactNode;
}

/** A non-success answer as heading + body, or null for a 401 (R1-4: no in-page copy; the fetch wrapper navigates). */
function failureFor(mode: BulkMode, result: Exclude<BulkResult, { kind: 'done' } | { kind: 'key-expired' }>, nouns: BulkNouns): Failure | null {
  const refused = mode === 'delete' ? NOT_DELETED : NOT_RESTORED;
  const interrupted = mode === 'delete' ? BULK_INTERRUPTED.deleteBody(nouns) : BULK_INTERRUPTED.restoreBody(nouns);
  switch (result.kind) {
    case 'refused':
      // R1-7 steps 3–5: no code is branched on; the server's sentence as sent (e.g. bulk.contention), else the generic.
      return { heading: refused, body: result.message !== '' ? result.message : REFUSED_WITHOUT_MESSAGE };
    case 'not-found':
      return { heading: refused, body: PAGE_STATES.notFoundInline };
    case 'forbidden':
      return { heading: refused, body: bulkForbidden(nouns) };
    case 'session-ended':
      return null;
    case 'unreachable':
      return { heading: COULD_NOT_REACH, body: interrupted };
    case 'server-error':
      return { heading: WENT_WRONG, body: interrupted };
  }
}

/**
 * The bulk bar (round-6 §2c; R4-1; b4-owed-copy.md R1-3/R1-5/R1-8/R1-9/R1-10): "{n} selected" · **Delete** (or
 * **Restore** in the Archived view) · **Clear selection**, shown while this scope has a selection. Delete asks first
 * (`BulkArchiveDialog`); Restore acts at once, as a single restore does.
 *
 * Selection after a run (R1-9): a finished run clears it (and the caller re-reads, A-5); `bulk.contention`, a lost
 * connection, a 5xx and a 403 keep it WITH ITS KEY, so pressing again replays rather than re-runs; `key-expired` clears
 * it (R1-8) and so mints no new key for the same selection. When the bar goes, focus goes to the list's `<h1>`, and
 * only then is the after-message (or the key-expired notice) written (FE-D1: the close is committed with `flushSync`
 * first; the dialog must have no exit animation, see `Dialog.module.css`). The after-message speaks through the
 * parent's `BulkResultMessage`; this component renders no live region.
 *
 * Nothing outside the bar is locked during a run, so an answer can land after the person has moved on. It then clears only
 * the ticks it was sent for, and a Restore takes focus only if focus was lost. A Restore that failed says so without
 * asking for a press that is no longer there. A Delete's answer always shows in its dialog, which stays open whatever lands
 * behind it. Known limits: ticks added in the same view during a run, or while the re-read after it is loading, are
 * cleared by that re-read; and when the re-read is skipped, rows already changed can stay on screen until the next load.
 */
export function BulkBar({ bulk, mode, nouns, deleteEffect, restoreNote, listBusy, maxMembers, run, onReread, fallbackFocusRef }: BulkBarProps) {
  /** The Delete the open dialog asks about; null while it's closed. */
  const [asked, setAsked] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);
  const [dialogNotice, setDialogNotice] = useState<BulkDialogNotice | null>(null);

  const root = useRef<HTMLElement>(null);
  /** Whether the list is reading now, for an answer that lands long after the press: its rows are then about to go. */
  const reading = useRef(listBusy);
  useLayoutEffect(() => {
    reading.current = listBusy;
  });

  if (!bulk.offered) return null;

  const count = bulk.count;
  const overCap = isOverCap(count, maxMembers);
  const capReason = mode === 'delete' ? BULK.deleteCapReason(maxMembers) : BULK.restoreCapReason(maxMembers);

  const pressed = (): Pending => ({ mode, run, ids: bulk.selected, scopeKey: bulk.scopeKey, key: bulk.submitKey() });

  // `p` holds the key: asking for it again here would mint another one for the same ids once a page has landed.
  const submit = async (p: Pending) => {
    if (busy || p.ids.length === 0) return;
    bulk.clearNotice();
    // b4-final-red M-3: a new run makes the old after-message stale, and emptying the region first means an identical
    // after-message is a real change of text, so it is announced again (R1-9's "stays until Dismiss" is between runs).
    bulk.live.clear();
    setBusy(true);
    let result: BulkResult;
    try {
      result = await p.run(p.ids, p.key);
    } catch {
      result = { kind: 'unreachable' };
    }
    setBusy(false);

    if (result.kind === 'done' || result.kind === 'key-expired') {
      // Focus first, then speak (FE-D1). The bar goes and, in delete mode, the dialog closes: commit that synchronously,
      // so the dialog, its focus trap and its aria-hidden on the page are gone, then move focus to the list's <h1>
      // (Dialog's pageTookFocus guard keeps it there), then announce. Restore mode has no dialog; the same order is kept
      // so both modes read alike. The re-read is still requested last, after the message.
      flushSync(() => {
        setAsked(null);
        setDialogNotice(null);
        bulk.clearIf(p.scopeKey, p.key);
      });
      // The Delete dialog is modal, so focus was in it. After a Restore it may be where the person went meanwhile.
      if (p.mode === 'delete' || focusWasLost()) fallbackFocusRef.current?.focus();
      if (result.kind === 'done') {
        const { applied, requested } = result;
        const head = p.mode === 'delete' ? BULK_AFTER.deleted(applied, requested) : BULK_AFTER.restored(applied, requested);
        const rest = requested - applied;
        const tail = rest > 0 ? plural(rest, p.mode === 'delete' ? BULK_AFTER.deleteRemainder : BULK_AFTER.restoreRemainder) : '';
        const note = rest > 0 && p.mode === 'restore' ? (restoreNote ?? '') : '';
        bulk.live.announce([head, tail, note].filter((s) => s !== '').join(' '));
      } else {
        bulk.showNotice({ heading: BULK_ALREADY_SENT.heading, body: BULK_ALREADY_SENT.body, focus: false, tone: 'info', scopeKey: null });
      }
      if (!bulk.hasTicksElsewhere(p.scopeKey)) onReread();
      return;
    }

    const failure = failureFor(p.mode, result, nouns);
    if (failure === null) return; // 401: the caller navigates; nothing changes here (R1-4).
    if (p.mode === 'delete') setDialogNotice((prev) => ({ id: (prev?.id ?? 0) + 1, ...failure }));
    else if (bulk.isCurrent(p.scopeKey, p.key) && !reading.current) {
      // Focus goes to the banner from the bar, where Restore was pressed, or when it was lost; never from where the person went.
      const focus = focusWasLost() || (root.current?.contains(document.activeElement) ?? false);
      bulk.showNotice({ ...failure, focus, tone: 'danger', scopeKey: p.scopeKey });
    } else {
      const lost = result.kind === 'unreachable' || result.kind === 'server-error';
      bulk.showNotice({ heading: failure.heading, body: lost ? BULK_INTERRUPTED.restoreMovedOn(nouns) : failure.body, focus: false, tone: 'danger', scopeKey: null });
      if (lost) onReread();
    }
  };

  const clearSelection = () => {
    bulk.clear();
    bulk.clearNotice();
    fallbackFocusRef.current?.focus();
  };

  return (
    <>
      {count > 0 ? (
        <section ref={root} role="region" aria-label={BULK.barRegion} className={styles.bar}>
          <span className={styles.count}>{BULK.selected(count)}</span>
          {mode === 'delete' ? (
            <Button
              size="sm"
              icon={<Archive aria-hidden="true" width={16} height={16} strokeWidth={1.5} />}
              unavailableReason={overCap ? capReason : undefined}
              loading={listBusy || busy}
              onClick={() => {
                setDialogNotice(null);
                setAsked(pressed());
              }}
            >
              {BULK.deleteAction}
            </Button>
          ) : (
            <Button
              size="sm"
              icon={<ArchiveRestore aria-hidden="true" width={16} height={16} strokeWidth={1.5} />}
              unavailableReason={overCap ? capReason : undefined}
              loading={listBusy || busy}
              onClick={() => void submit(pressed())}
            >
              {BULK.restoreAction}
            </Button>
          )}
          {/* Hidden during a run, as the dialog hides Cancel: it can't take back what was sent. */}
          {busy ? null : (
            <Button size="sm" variant="tertiary" onClick={clearSelection}>
              {BULK.clearSelection}
            </Button>
          )}
        </section>
      ) : null}
      <BulkArchiveDialog
        open={asked !== null}
        onOpenChange={(next) => {
          if (!next) {
            setAsked(null);
            setDialogNotice(null);
          }
        }}
        count={asked?.ids.length ?? 0}
        nouns={nouns}
        effect={deleteEffect}
        busy={busy}
        notice={asked !== null ? dialogNotice : null}
        onConfirm={() => {
          if (asked !== null) void submit(asked);
        }}
        fallbackFocusRef={fallbackFocusRef}
      />
    </>
  );
}
