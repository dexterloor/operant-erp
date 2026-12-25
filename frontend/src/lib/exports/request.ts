import { EXPORT_REFUSAL } from '../api/exports';
import type { ApiCaller, FileResult } from '../bff/apiCall';
import { exportResource, type ExportList } from '../bff/surface';

// One list as a file (csv-export-design.md §3). The request names the list's resource and repeats the filters of the read
// whose rows are on screen, built by that list's own query function, so the file holds the rows of the view and no others.

export type { ExportList } from '../bff/surface';

export type ExportResult = { kind: 'ok'; bytes: ArrayBuffer; fileName: string } | { kind: 'over-limit'; message: string } | Exclude<FileResult, { kind: 'ok' }>;

/** The server's two limits on a file, rows and size. Both sentences advise narrower filters. */
const OVER_LIMIT: readonly (string | undefined)[] = Object.values(EXPORT_REFUSAL);

/** A file holds the whole view: nothing that names a page, or an order of its own, belongs in its filters. */
const NOT_A_FILTER = ['after', 'before', 'limit', 'sort'];

export async function requestExport(caller: ApiCaller, list: ExportList, query: URLSearchParams, signal?: AbortSignal): Promise<ExportResult> {
  const filters = Object.fromEntries(query);
  const stray = NOT_A_FILTER.filter((name) => name in filters);
  if (stray.length > 0) throw new Error(`An export of ${list} was asked for with ${stray.join(', ')}.`);
  const resource = exportResource(list);
  const r = await caller.file('CreateExport', {}, { resource, filters }, { signal });
  if (r.kind === 'refused' && OVER_LIMIT.includes(r.rule) && r.message !== '') return { kind: 'over-limit', message: r.message };
  // A view this person may no longer see (returns by invoice, once `invoice.view` is gone): trying again can't work.
  if (r.kind === 'refused' && r.violations !== undefined && r.violations.length > 0 && r.violations.every((v) => v.code === 'not_permitted')) return { kind: 'forbidden' };
  if (r.kind !== 'ok') return r;
  return { kind: 'ok', bytes: r.bytes, fileName: fileNameOf(r.headers) ?? `${resource}.csv` };
}

/** The served file name, when it is a plain one: no path, no quoting to undo. */
function fileNameOf(headers: Headers): string | null {
  return /\bfilename="([A-Za-z0-9_-]+\.csv)"/.exec(headers.get('content-disposition') ?? '')?.[1] ?? null;
}
