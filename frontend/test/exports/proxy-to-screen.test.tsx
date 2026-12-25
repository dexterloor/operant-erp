import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SID, problem, testCaller } from '../wired/harness';
import { CSV_BYTES, apiCsv, bytesOf, captureSaves } from './capture';

// From the API's answer, through the real proxy, to the words on screen (csv-export-red.md M-4; csv-export-sec.md S-4, S-5).
// One `fetch` stands for both hops: a /bff/ path is handed to the proxy, anything else is the API. Only the session cookie's
// encryption is replaced; it has its own tests, and needs an environment without a DOM.

vi.mock('@/lib/bff/server/session', async (original) => ({
  ...(await original<typeof import('@/lib/bff/server/session')>()),
  cookieValue: () => 'sealed',
  unsealSession: async () => ({ sid: SID }),
  tokenOf: () => 'token',
}));

import { ExportButton } from '@/components/exports/ExportButton';
import { API_FILE_MAX_BYTES, API_FILE_TIMEOUT_MS, API_RESPONSE_MAX_BYTES } from '@/lib/bff/server/apiClient';
import { handleApiProxy } from '@/lib/bff/server/apiProxy';

const ORIGIN = 'https://localhost:3000';
let saves: ReturnType<typeof captureSaves>;
let relayed: Response[];

function throughTheProxy(api: (init: RequestInit) => Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  relayed = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL, init: RequestInit = {}) => {
      const url = String(input);
      if (!url.startsWith('/bff/')) {
        calls.push({ url, init });
        return api(init);
      }
      const headers = new Headers(init.headers);
      headers.set('origin', ORIGIN);
      headers.set('sec-fetch-site', 'same-origin');
      const answer = await handleApiProxy(new Request(`${ORIGIN}${url}`, { method: init.method, headers, body: init.body }));
      relayed.push(answer.clone());
      return answer;
    }),
  );
  return calls;
}

beforeEach(() => {
  vi.stubEnv('ERP_API_BASE_URL', 'http://127.0.0.1:8082');
  vi.stubEnv('APP_PUBLIC_ORIGIN', ORIGIN);
  saves = captureSaves();
});
afterEach(() => {
  saves.restore();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const show = () => render(<ExportButton caller={testCaller()} list="ListCustomers" query={new URLSearchParams({ q: 'Acme' })} ready />);
const press = () => fireEvent.click(screen.getByRole('button', { name: 'Export CSV' }));
const says = (words: string) => waitFor(() => expect(screen.getByRole('status').textContent).toBe(words));

describe('Export CSV, end to end', () => {
  it('the saved bytes are the bytes the API sent; the relayed answer is never stored and never sniffed (S-4, S-5)', async () => {
    const calls = throughTheProxy(async () => apiCsv('customer-20261225.csv'));
    show();
    press();
    await says('Saved customer-20261225.csv.');
    expect(await bytesOf(saves.saved[0]!.file)).toEqual([...CSV_BYTES]);
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('http://127.0.0.1:8082/api/v1/exports');
    expect(new Headers(calls[0]!.init.headers).get('accept')).toBe('text/csv, application/problem+json');
    expect(JSON.parse(new TextDecoder().decode(calls[0]!.init.body as Uint8Array))).toEqual({ resource: 'customer', filters: { q: 'Acme' } });
    expect(relayed).toHaveLength(1);
    // Uncompressed, so the length the API states is the file's own; the browser gets it under another name.
    expect(new Headers(calls[0]!.init.headers).get('accept-encoding')).toBe('identity');
    expect(relayed[0]!.headers.get('x-file-bytes')).toBe(String(CSV_BYTES.byteLength));
    expect(relayed[0]!.headers.get('cache-control')).toBe('no-store, private');
    expect(relayed[0]!.headers.get('x-content-type-options')).toBe('nosniff');
    expect(window.localStorage.length + window.sessionStorage.length).toBe(0);
  });

  it('a file over 32 MiB says it is too large, and one over the 8 MiB of every other answer is saved', async () => {
    expect(API_FILE_MAX_BYTES).toBe(32 * 1024 * 1024);
    let size = API_FILE_MAX_BYTES + 1;
    throughTheProxy(async () => apiCsv('customer-1.csv', new Uint8Array(size)));
    show();
    press();
    await says('This file is too large to export. Narrow the filters and try again.');
    expect(saves.saved).toEqual([]);
    size = API_RESPONSE_MAX_BYTES + 1;
    press();
    await says('Saved customer-1.csv.');
    expect(saves.saved[0]!.file.size).toBe(size);
  });

  it.each([
    ['shorter than the API stated', () => apiCsv('customer-1.csv', CSV_BYTES, CSV_BYTES.byteLength + 1)],
    ['longer: an error text after the last row', () => apiCsv('customer-1.csv', CSV_BYTES, CSV_BYTES.byteLength - 1)],
    ['of no stated size: an API from before it sent one', () => apiCsv('customer-1.csv', CSV_BYTES, null)],
    ['not a CSV at all, its size right', () => new Response('<b>Fatal</b>', { headers: { 'content-type': 'text/html', 'content-length': '12' } })],
  ])('a file %s is not saved, and the page says so', async (_n, reply) => {
    throughTheProxy(async () => reply());
    show();
    press();
    await says('Something went wrong and no file was saved. Try again.');
    expect(saves.createObjectURL).not.toHaveBeenCalled();
  });

  it('an API that has not answered after 60 s says no file came', async () => {
    vi.useFakeTimers();
    const calls = throughTheProxy((init) => new Promise((_, reject) => init.signal!.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')))));
    show();
    press();
    // The API's own limit starts when it is called, so the clock moves only once it has been.
    for (let i = 0; i < 50 && calls.length === 0; i++) await act(async () => void (await vi.advanceTimersByTimeAsync(0)));
    expect(calls).toHaveLength(1);
    await act(async () => void (await vi.advanceTimersByTimeAsync(API_FILE_TIMEOUT_MS - 1)));
    expect(screen.getByRole('status')).toHaveTextContent('Preparing the file…');
    await act(async () => void (await vi.advanceTimersByTimeAsync(1)));
    vi.useRealTimers();
    await says("We didn't get the file. Nothing was saved. Try again.");
    expect(relayed.map((r) => r.status)).toEqual([504]);
  });

  it("the server's too-many-rows sentence reaches the screen as served", async () => {
    throughTheProxy(async () => problem(409, 'business-rule-violated', { rule: 'export.too_many_rows', message: 'This view has more than 10,000 rows. Narrow the filters and export again.' }));
    show();
    press();
    await says('This view has more than 10,000 rows. Narrow the filters and export again.');
  });

  it('an API error whose text is not for the reader stays behind the proxy', async () => {
    throughTheProxy(async () => problem(500, 'internal', { detail: 'secret' }));
    show();
    press();
    await says('Something went wrong and no file was saved. Try again.');
  });
});
