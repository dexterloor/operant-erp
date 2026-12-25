'use client';

import { Download } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { EXPORT_LIST } from '@/copy/exports';
import type { ApiCaller } from '@/lib/bff/apiCall';
import { requestExport, type ExportList, type ExportResult } from '@/lib/exports/request';
import { saveFile } from '@/lib/exports/save';
import styles from './ExportButton.module.css';

export interface ExportButtonProps {
  caller: ApiCaller;
  /** The page's own List operation: the server answers with that list's rows, under that list's permission. */
  list: ExportList;
  /** The read that produced the rows on screen, built by the list's own query function with no cursor. */
  query: URLSearchParams;
  /** False until a view has loaded, and on an empty view: a file of headings helps nobody. */
  ready: boolean;
  /** Why the list can't be exported just now; the button stays, and says so. */
  unavailableReason?: string;
  /** A caution about this list's file, said after the shared note. */
  caution?: string;
  /** Said after an answer that asks for narrower filters, by a list whose page has none that reach the file. */
  narrowHint?: string;
}

/**
 * Export CSV, on a list's controls. One press asks for one file and saves it as it arrived. The outcome is written to this
 * control's own region, and focus stays on the button. The region outlives the button (`ready` false), so an export still
 * running when the view changes can say how it ended. Leaving the page stops the request, and nothing is saved.
 */
export function ExportButton({ caller, list, query, ready, unavailableReason, caution, narrowHint }: ExportButtonProps) {
  const [working, setWorking] = useState(false);
  const live = useLiveRegion();
  const noteId = useId();
  const reasonId = useId();
  /** The running press; made at the press, so an effect that runs twice has nothing to stop. */
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const press = async () => {
    const stop = new AbortController();
    running.current = stop;
    setWorking(true);
    live.announce(EXPORT_LIST.working);
    let said: string;
    try {
      const result = await requestExport(caller, list, query, stop.signal);
      if (stop.signal.aborted) return;
      if (result.kind === 'ok') saveFile(result.bytes, result.fileName);
      said = narrowHint !== undefined && asksToNarrow(result) ? `${outcome(result)} ${narrowHint}` : outcome(result);
    } catch {
      said = EXPORT_LIST.failed;
    }
    setWorking(false);
    live.announce(said);
  };

  return (
    <div className={styles.box}>
      {ready ? (
        <>
          <Button icon={<Download aria-hidden="true" width={16} height={16} strokeWidth={1.5} />} loading={working} aria-describedby={noteId} unavailableReasonId={unavailableReason === undefined ? undefined : reasonId} onClick={() => void press()}>
            {EXPORT_LIST.action}
          </Button>
          {unavailableReason === undefined ? null : (
            <p id={reasonId} className={styles.note}>
              {unavailableReason}
            </p>
          )}
          <p id={noteId} className={styles.note}>
            {EXPORT_LIST.note}
            {caution === undefined ? null : ` ${caution}`}
          </p>
        </>
      ) : null}
      <LiveRegion message={live.message} />
    </div>
  );
}

/** The answers whose advice is to narrow the filters: this app's own size limit, and the server's two. */
const asksToNarrow = (result: ExportResult) => result.kind === 'too-large' || result.kind === 'over-limit';

function outcome(result: ExportResult): string {
  switch (result.kind) {
    case 'ok':
      return EXPORT_LIST.saved(result.fileName);
    case 'over-limit':
      // The server's own sentence.
      return result.message;
    case 'too-large':
      return EXPORT_LIST.tooLarge;
    case 'forbidden':
      return EXPORT_LIST.forbidden;
    case 'rate-limited':
      return EXPORT_LIST.rateLimited;
    case 'no-answer':
      return EXPORT_LIST.noAnswer;
    case 'session-ended':
      // The page is already on its way to sign-in, or reloading.
      return '';
    case 'refused':
      // Any other 409's sentence is the server's own too. A 422 means this app sent a filter the list doesn't take:
      // nothing the reader can act on.
      return result.violations === undefined && result.message !== '' ? result.message : EXPORT_LIST.failed;
    default:
      return EXPORT_LIST.failed;
  }
}
