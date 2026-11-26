import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: nav.refresh }) }));
import { CustomerPage } from '@/app/(app)/customers/[id]/CustomerPage';
import type { Customer } from '@/lib/api/customers';
import { held, json, refused, renderWired, stubFetch, type Recorded } from './harness';

// Customers C-2b (customers-c2b-r13.md §2.3 tests 1–4, 6, 7, 13 as fixed by customers-c2b-r13-red.md M-1…M-3, L-2;
// b4-architecture.md Revision 13 R13-1 / R13-1c; STATES.md ST-9a; customers-c2b-ux-copy.md Revision 1 — FINAL). The page is
// rendered whole, so each test drives the real wired Save and Restore (`lib/customers/wired.ts`) over the BFF. Every client
// sentence is asserted by exact full text; dialog assertions are scoped `within(dialog)`. Focus is read when the sentence
// is written (a MutationObserver on the status region), never after a timer: Radix's close-focus timer would mask the
// order (r13-red M-3).

afterEach(() => {
  vi.unstubAllGlobals();
  nav.refresh.mockClear();
});

const CID = '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4e';
const NORTH: Customer = { id: CID, code: 'NORTH', name: 'Northwind Retail', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ARCHIVED: Customer = { ...NORTH, archived_at: '2026-03-04T10:00:00Z' };

// The server's sentences (BK-47, `CustomerWriter.php`), byte for byte where the client shows them as sent.
/** `CustomerWriter::NAME_SHARED_ON_UPDATE` (`:127`); never shown on a first send (the dialog replaces it). */
const SHARED = 'Another customer, live or archived, already has this name, so the change was not saved. Two customers can share a name: to save it anyway, send the request again with allow_shared_name=true.';
/** `CustomerWriter::NAME_SHARED_ON_RESTORE` (`:129`). */
const SHARED_ON_RESTORE = "Another customer, live or archived, has this customer's name, so it was not restored. Two customers can share a name: to restore it anyway, send the request again with allow_shared_name=true.";
const R2 = 'Another customer already uses this code. Keep the current code or choose a different one.';
/** `CustomerWriter::CODE_TAKEN_ON_RESTORE` (`:118`). */
const R10 = "Another customer now uses this customer's code, so it can't be restored. It can be restored once that customer's code is changed.";
/** `CustomerWriter::NOT_ARCHIVED` (`:110`). */
const NOT_ARCHIVED = 'This customer is not archived, so there is nothing to restore.';

// The client's sentences (ST-9a; customers-c2b-ux-copy.md Revision 1 — FINAL), exact.
const HEADING = (name: string) => `Another customer is already called “${name}”.`;
const BODY = "Check it isn't the same customer. Two customers can share a name; their codes tell them apart.";
const RESTORED = 'NORTH was restored.';
const ALREADY = 'NORTH was already restored.';
const INTERRUPTED = "We can't tell whether NORTH was restored. Press Restore customer to try again.";

const show = (c: Customer = NORTH, over: { canEdit?: boolean; canRestore?: boolean } = {}) => renderWired(<CustomerPage customer={c} canEdit={over.canEdit ?? true} canRestore={over.canRestore ?? false} />);
const region = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const field = (name: string) => screen.getByRole('textbox', { name });
const save = () => screen.getByRole('button', { name: 'Save' });
const pathOf = (c: Recorded) => new URL(c.url, 'http://x').pathname;
const searchOf = (c: Recorded) => new URL(c.url, 'http://x').search;
const dialog = () => screen.getByRole('dialog');

/** Every non-empty write to the page's status region, with what held focus at that moment. */
function speakLog(): { text: string; focus: Element | null }[] {
  const log: { text: string; focus: Element | null }[] = [];
  const el = region();
  new MutationObserver(() => {
    const t = el.textContent ?? '';
    if (t !== '') log.push({ text: t, focus: document.activeElement });
  }).observe(el, { subtree: true, childList: true, characterData: true });
  return log;
}

const renameAndSave = async (u: ReturnType<typeof userEvent.setup>, how: 'click' | 'enter' = 'click') => {
  await u.clear(field('Name'));
  await u.type(field('Name'), 'Acme');
  if (how === 'click') await u.click(save());
  else await u.type(field('Name'), '{Enter}');
};

describe('Customers C-2b — test 1: Save refused shared-name → the dialog; Cancel; Save anyway', () => {
  it('the dialog names the Name as typed; Cancel sends nothing, keeps the values and returns focus to Save', async () => {
    const calls = stubFetch([refused('customer.name_is_shared', SHARED)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    const d = await screen.findByRole('dialog');
    expect(within(d).getByText(HEADING('Acme')).textContent).toBe(HEADING('Acme'));
    expect(within(d).getByText(BODY).textContent).toBe(BODY);
    expect(within(d).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(d).getByRole('button', { name: 'Save anyway' })).toBeInTheDocument();
    expect(within(d).queryByRole('button', { name: 'Restore anyway' })).toBeNull();
    // No notice, and the server's sentence nowhere.
    expect(screen.queryByText('Not saved')).toBeNull();
    expect(document.body.textContent).not.toContain(SHARED);
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(save()).toHaveFocus());
    expect(field('Name')).toHaveValue('Acme');
    expect(calls.map((c) => [c.method, pathOf(c)])).toEqual([['PATCH', `/bff/api/customers/${CID}`]]);
  });

  it('Enter in Name → shared-name → Cancel → focus back on Name (ui Dialog returns focus to where it was, r13-red M-2)', async () => {
    stubFetch([refused('customer.name_is_shared', SHARED)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u, 'enter');
    const d = await screen.findByRole('dialog');
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(field('Name')).toHaveFocus());
  });

  it('Save anyway sends exactly one more UpdateCustomer: same path, same body, with ?allow_shared_name=true and no Idempotency-Key; the h1 has focus when "{code} was saved." is spoken', async () => {
    const after = { ...NORTH, name: 'Acme' };
    const resend = held();
    const calls = stubFetch([refused('customer.name_is_shared', SHARED), resend.reply, json(200, after)]);
    const u = userEvent.setup();
    show();
    const spoken = speakLog();
    await renameAndSave(u);
    const d = await screen.findByRole('dialog');
    await u.click(within(d).getByRole('button', { name: 'Save anyway' }));
    // Busy: Cancel hidden; a second press sends nothing more (r13-red M-3).
    expect(within(d).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await u.click(within(d).getByRole('button', { name: 'Save anyway' }));
    expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2);
    resend.release(json(200, after));
    await waitFor(() => expect(region().textContent).toBe('NORTH was saved.'));
    expect(calls.map((c) => [c.method, pathOf(c), searchOf(c)])).toEqual([
      ['PATCH', `/bff/api/customers/${CID}`, ''],
      ['PATCH', `/bff/api/customers/${CID}`, '?allow_shared_name=true'],
      ['GET', `/bff/api/customers/${CID}`, ''],
    ]);
    expect(calls[1]!.body).toBe(calls[0]!.body);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ name: 'Acme' });
    expect(calls[0]!.headers.has('idempotency-key')).toBe(false);
    expect(calls[1]!.headers.has('idempotency-key')).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(spoken).toEqual([{ text: 'NORTH was saved.', focus: screen.getByRole('heading', { level: 1 }) }]);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('NORTH — Acme');
  });
});

describe('Customers C-2b — test 2: a code collision shows R2 in the banner, never the dialog', () => {
  it('R2 → Not saved + R2 as sent; no dialog', async () => {
    stubFetch([refused('customer.code_is_unique_per_workspace', R2), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await u.clear(field('Code'));
    await u.type(field('Code'), 'SOUTH');
    await u.click(save());
    expect(await screen.findByText(R2)).toBeInTheDocument();
    expect(screen.getByText('Not saved', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('Customers C-2b — test 6: a shared-name refusal makes no GetCustomer re-read (D-1)', () => {
  it('the only request is the refused PATCH', async () => {
    const calls = stubFetch([refused('customer.name_is_shared', SHARED)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    await screen.findByRole('dialog');
    await act(async () => {
      await new Promise((t) => setTimeout(t, 20));
    });
    expect(calls.map((c) => c.method)).toEqual(['PATCH']);
  });
});

describe('Customers C-2b — test 7: a resend\'s answer is mapped like any answer and never reopens the dialog', () => {
  it('a resend refused code-taken shows R2 in the banner', async () => {
    stubFetch([refused('customer.name_is_shared', SHARED), refused('customer.code_is_unique_per_workspace', R2), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByText(R2)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  // customers-c2b-commit-red.md L-3 (retitled at C-3, deliberate edit of a shipped test): the server never answers
  // shared-name to a switched request, so no race reaches this; only a transport that drops the query does. The page shows
  // the server's sentence as sent until UX rules a dedicated sentence for all three resends (C-3 U-4 is create's interim).
  it('a switched resend answered shared-name (only reachable if the query is lost in transport) re-reads and shows the refusal as sent; the dialog does not reopen', async () => {
    const calls = stubFetch([refused('customer.name_is_shared', SHARED), refused('customer.name_is_shared', SHARED), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByText(SHARED)).toBeInTheDocument();
    expect(screen.getByText('Not saved', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls.map((c) => [c.method, searchOf(c)])).toEqual([
      ['PATCH', ''],
      ['PATCH', '?allow_shared_name=true'],
      ['GET', ''],
    ]);
  });
});

describe('Customers C-2b — test 3: Restore refused shared-name → the dialog; Restore anyway; Cancel', () => {
  it('the dialog names the stored name with Restore anyway; Cancel sends nothing, leaves the banner and Restore, focus on Restore', async () => {
    const calls = stubFetch([refused('customer.name_is_shared', SHARED_ON_RESTORE)]);
    const u = userEvent.setup();
    show(ARCHIVED, { canRestore: true });
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    const d = await screen.findByRole('dialog');
    expect(within(d).getByText(HEADING('Northwind Retail')).textContent).toBe(HEADING('Northwind Retail'));
    expect(within(d).getByText(BODY).textContent).toBe(BODY);
    expect(within(d).getByRole('button', { name: 'Restore anyway' })).toBeInTheDocument();
    expect(within(d).queryByRole('button', { name: 'Save anyway' })).toBeNull();
    expect(screen.queryByText('Not restored')).toBeNull();
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Restore customer' })).toHaveFocus());
    expect(screen.getByText(/This customer was archived on/)).toBeInTheDocument();
    expect(screen.queryByText('Not restored')).toBeNull();
    expect(calls.map((c) => [c.method, pathOf(c), searchOf(c)])).toEqual([['POST', `/bff/api/customers/${CID}/restoration`, '']]);
  });

  it('Restore anyway sends exactly one more RestoreCustomer with the query and no body; the page turns live; "{code} was restored." with focus on the h1', async () => {
    const live = { ...ARCHIVED, archived_at: null };
    const resend = held();
    const calls = stubFetch([refused('customer.name_is_shared', SHARED_ON_RESTORE), resend.reply, json(200, live)]);
    const u = userEvent.setup();
    show(ARCHIVED, { canRestore: true });
    const spoken = speakLog();
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    const d = await screen.findByRole('dialog');
    await u.click(within(d).getByRole('button', { name: 'Restore anyway' }));
    expect(within(d).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await u.click(within(d).getByRole('button', { name: 'Restore anyway' }));
    expect(calls.filter((c) => c.method === 'POST')).toHaveLength(2);
    resend.release(json(200, live));
    await waitFor(() => expect(region().textContent).toBe(RESTORED));
    expect(calls.map((c) => [c.method, pathOf(c), searchOf(c), c.body])).toEqual([
      ['POST', `/bff/api/customers/${CID}/restoration`, '', null],
      ['POST', `/bff/api/customers/${CID}/restoration`, '?allow_shared_name=true', null],
      ['GET', `/bff/api/customers/${CID}`, '', null],
    ]);
    expect(calls[1]!.headers.has('idempotency-key')).toBe(false);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/This customer was archived on/)).toBeNull();
    expect(field('Name')).toHaveValue('Northwind Retail');
    expect(spoken).toEqual([{ text: RESTORED, focus: screen.getByRole('heading', { level: 1 }) }]);
  });
});

// customers-c2b-commit-red.md L-5 (ridden by C-3): an interrupted resend leaves the page where a new press can be made,
// and that press goes out without the switch.
describe('Customers C-2b — L-5: an interrupted Restore anyway or Save anyway', () => {
  it('Restore anyway → no reply → the dialog closes; "We couldn\'t reach the server." + the restore interrupted sentence, focused when shown; the banner and Restore customer stay; a new press sends without the switch', async () => {
    const calls: Recorded[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        calls.push({ url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : null });
        n += 1;
        if (n === 1) return refused('customer.name_is_shared', SHARED_ON_RESTORE);
        if (n === 2) throw new TypeError('offline');
        return refused('customer.code_is_unique_per_workspace', R10);
      }),
    );
    const u = userEvent.setup();
    show(ARCHIVED, { canRestore: true });
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    const d = await screen.findByRole('dialog');
    const at: { dialog: Element | null; focus: Element | null }[] = [];
    const o = new MutationObserver(() => {
      if (at.length === 0 && [...document.querySelectorAll('p')].some((p) => p.textContent === INTERRUPTED)) at.push({ dialog: document.querySelector('[role="dialog"]'), focus: document.activeElement });
    });
    o.observe(document.body, { subtree: true, childList: true, characterData: true });
    await u.click(within(d).getByRole('button', { name: 'Restore anyway' }));
    expect((await screen.findByText(INTERRUPTED)).textContent).toBe(INTERRUPTED);
    o.disconnect();
    expect(at[0]!.dialog, 'the dialog is closed when the sentence is shown').toBeNull();
    expect(at[0]!.focus).toBe(screen.getByText("We couldn't reach the server."));
    expect(screen.getByText(/This customer was archived on/)).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    expect(await screen.findByText(R10)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'POST').map(searchOf)).toEqual(['', '?allow_shared_name=true', '']);
  });

  it('Save anyway → no reply → the dialog closes; "We couldn\'t reach the server." + the save interrupted sentence; Save stays; the next Save sends without the switch', async () => {
    const SAVE_INTERRUPTED = "We can't tell whether your changes to NORTH were saved. Reload the page to check.";
    const calls: Recorded[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        calls.push({ url: String(input), method: init.method ?? 'GET', headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : null });
        n += 1;
        if (n === 1) return refused('customer.name_is_shared', SHARED);
        if (n === 2) throw new TypeError('offline');
        return refused('customer.code_is_unique_per_workspace', R2);
      }),
    );
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    const d = await screen.findByRole('dialog');
    await u.click(within(d).getByRole('button', { name: 'Save anyway' }));
    expect((await screen.findByText(SAVE_INTERRUPTED)).textContent).toBe(SAVE_INTERRUPTED);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText("We couldn't reach the server.")).toHaveFocus();
    expect(field('Name')).toHaveValue('Acme');
    await u.click(save());
    expect(await screen.findByText(R2)).toBeInTheDocument();
    expect(calls.filter((c) => c.method === 'PATCH').map(searchOf)).toEqual(['', '?allow_shared_name=true', '']);
  });
});

describe('Customers C-2b — test 4: Restore without the dialog', () => {
  it('200 → banner gone, editable, same mount; "NORTH was restored." spoken with focus on the h1', async () => {
    const live = { ...ARCHIVED, archived_at: null };
    stubFetch([json(200, live), json(200, live)]);
    const u = userEvent.setup();
    show(ARCHIVED, { canRestore: true });
    const h1 = screen.getByRole('heading', { level: 1 });
    const spoken = speakLog();
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    await waitFor(() => expect(region().textContent).toBe(RESTORED));
    expect(screen.getByRole('heading', { level: 1 })).toBe(h1);
    expect(spoken).toEqual([{ text: RESTORED, focus: h1 }]);
    expect(field('Code')).toHaveValue('NORTH');
    expect(screen.queryByText(/This customer was archived on/)).toBeNull();
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it('code taken (R10) → Not restored + R10 as sent under the ST-9 banner; Restore stays; no dialog', async () => {
    stubFetch([refused('customer.code_is_unique_per_workspace', R10), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show(ARCHIVED, { canRestore: true });
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    expect(await screen.findByText(R10)).toBeInTheDocument();
    expect(screen.getByText('Not restored', { selector: 'p' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('button', { name: 'Restore customer' })).toBeInTheDocument();
  });

  it('a refusal whose re-read is live: "NORTH was already restored." (the copy, not the server\'s sentence)', async () => {
    stubFetch([refused('customer.is_not_archived', NOT_ARCHIVED), json(200, NORTH)]);
    const u = userEvent.setup();
    show(ARCHIVED, { canRestore: true });
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    await waitFor(() => expect(region().textContent).toBe(ALREADY));
  });

  it('unreachable: "We can\'t tell whether NORTH was restored. Press Restore customer to try again." under the could-not-reach heading', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new TypeError('offline'))));
    const u = userEvent.setup();
    show(ARCHIVED, { canRestore: true });
    await u.click(screen.getByRole('button', { name: 'Restore customer' }));
    expect((await screen.findByText(INTERRUPTED)).textContent).toBe(INTERRUPTED);
  });

  it('without RestoreCustomer\'s codes: the banner, no button', () => {
    show(ARCHIVED, { canRestore: false });
    expect(screen.getByText(/This customer was archived on/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Restore customer' })).toBeNull();
  });
});

describe('Customers C-2b — test 13 (r13-red M-1): Save anyway sends the refused body, never one recomputed from the form', () => {
  it('a held GetCustomer re-read (a contact dialog\'s onParentStale) commits while the dialog is open: the fields reset, and Save anyway still sends the refused body byte for byte', async () => {
    const S1 = "This customer is archived, so no contact can be added to it until it's restored.";
    const reread = held();
    const queues: Record<string, (Response | (() => Promise<Response>))[]> = {
      addContact: [refused('customer.is_archived', S1)],
      customer: [json(200, NORTH), reread.reply as () => Promise<Response>, json(200, { ...NORTH, name: 'Acme' })],
      contacts: [json(200, { items: [], next_cursor: null, previous_cursor: null, tenant_has_rows: false })],
      customerSave: [refused('customer.name_is_shared', SHARED), json(200, { ...NORTH, name: 'Acme' })],
    };
    const calls: Recorded[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
        const url = String(input);
        const method = init.method ?? 'GET';
        calls.push({ url, method, headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : null });
        const route = /\/contacts$/.test(url) ? (method === 'POST' ? 'addContact' : 'contacts') : method === 'PATCH' ? 'customerSave' : 'customer';
        const next = queues[route]!.shift() ?? json(500, { unexpected: url });
        return typeof next === 'function' ? next() : next;
      }),
    );
    const u = userEvent.setup();
    renderWired(<CustomerPage customer={NORTH} canEdit canAddContact contacts={{ kind: 'ok', contacts: [] }} />);
    // A contact write whose answer says the customer may be stale: closing the dialog has the page re-read it (held).
    await u.click(within(screen.getByRole('region', { name: 'Contacts' })).getAllByRole('button', { name: 'Add contact' })[0]!);
    await u.type(within(dialog()).getByRole('textbox', { name: 'Name' }), 'Ann Lee');
    await u.click(within(dialog()).getByRole('button', { name: 'Add contact' }));
    await within(dialog()).findByText('Not added', { selector: 'p' });
    await u.click(within(dialog()).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'GET' && pathOf(c) === `/bff/api/customers/${CID}`)).toHaveLength(2));
    // The Save is pressed while that re-read is still held, and is refused shared-name.
    await renameAndSave(u);
    const d = await screen.findByRole('dialog');
    const sentFirst = calls.find((c) => c.method === 'PATCH')!.body;
    // The held re-read lands under the open dialog with a different served customer: the fields reset to it.
    await act(async () => {
      reread.release(json(200, { ...NORTH, name: 'Northwind Served', payment_terms_days: 45 }));
      await new Promise((t) => setTimeout(t, 20));
    });
    // The page under the modal dialog is hidden from the accessibility tree, so the field is read by id.
    expect(document.querySelector<HTMLInputElement>('#customer-name')!.value).toBe('Northwind Served');
    await u.click(within(d).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH')).toHaveLength(2));
    const patches = calls.filter((c) => c.method === 'PATCH');
    expect(patches[1]!.body).toBe(sentFirst);
    expect(JSON.parse(patches[1]!.body!)).toEqual({ name: 'Acme' });
    expect(searchOf(patches[1]!)).toBe('?allow_shared_name=true');
  });
});
