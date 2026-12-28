import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh }) }));
import { takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { SupplierPage } from '@/app/(app)/suppliers/[id]/SupplierPage';
import { NewSupplierPage } from '@/app/(app)/suppliers/new/NewSupplierPage';
import type { Supplier } from '@/lib/api/suppliers';
import { held, json, refused, renderWired, stubFetch, type Recorded } from './harness';

// A supplier whose name another supplier has apart from capitals and outer spaces: the app asks before it creates, saves or
// restores it (the twin of customer-shared-name.test.tsx and of
// customer-create.test.tsx's dialog tests). The pages are rendered whole, so each test drives the real wired actions over the
// BFF. Client sentences are asserted by exact full text; focus is read when the sentence is written, never after a timer.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.push.mockReset();
  nav.refresh.mockClear();
  takeArrivalMessage('');
});

const ID = '8c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f';
const NORTH: Supplier = { id: ID, code: 'NORTH', name: 'Northwind Supplies', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
const ARCHIVED: Supplier = { ...NORTH, archived_at: '2026-03-04T10:00:00Z' };

// The server's sentences (`SupplierWriter`). The first three are written for an API caller and are never shown on a first send.
const SHARED_ON_CREATE = 'Another supplier, live or archived, has this name or one that differs only in capitals or outer spaces. To create this one anyway, send the request again with allow_shared_name=true.';
const SHARED_ON_UPDATE = 'Another supplier, live or archived, has this name or one that differs only in capitals or outer spaces. To save it anyway, send the request again with allow_shared_name=true.';
const SHARED_ON_RESTORE = "Another supplier, live or archived, has this supplier's name or one that differs only in capitals or outer spaces. To restore it anyway, send the request again with allow_shared_name=true.";
const CODE_ON_CREATE = 'Another supplier already uses this code. Choose a different code.';
const CODE_ON_UPDATE = 'Another supplier already uses this code. Keep the current code or choose a different one.';
const NAME_ON_CREATE = 'Another supplier already uses this name. Choose a different name.';
const NAME_ON_UPDATE = 'Another supplier already uses this name. Keep the current name or choose a different one.';
const NAME_ON_RESTORE = "Another supplier now uses this supplier's name, so it can't be restored. It can be restored once that supplier is renamed.";

const HEADING = (name: string) => `“${name}” may already be a supplier.`;
const BODY = "Another supplier, possibly an archived one, has this name or one that differs only in capitals or in spaces at the start or end. Check it isn't the same supplier before you go ahead.";
const WITH = '?allow_shared_name=true';

const lost = () => {
  throw new TypeError('offline');
};
const NO_ANSWER = "We couldn't reach the server.";

const show = (s: Supplier = NORTH) => renderWired(<SupplierPage initial={s} canEdit canRestore />);
const region = () => document.querySelector<HTMLElement>('section > [role="status"]')!;
const field = (name: string) => screen.getByRole('textbox', { name });
const button = (name: string) => screen.getByRole('button', { name });
const sentOf = (c: Recorded) => {
  const u = new URL(c.url, 'http://x');
  return [c.method, u.pathname, u.search];
};
const searches = (calls: readonly Recorded[]) => calls.filter((c) => c.method !== 'GET').map((c) => new URL(c.url, 'http://x').search);
const settled = () =>
  act(async () => {
    await new Promise((t) => setTimeout(t, 20));
  });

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

type User = ReturnType<typeof userEvent.setup>;

async function fillAndCreate(u: User) {
  await u.type(field('Code'), 'NORTH');
  await u.type(field('Name'), 'Northwind Supplies');
  await u.type(field('Country'), 'gb');
  await u.type(field('Currency'), 'gbp');
  await u.type(field('Payment terms (days)'), '30');
  await u.click(button('Create supplier'));
}

async function renameAndSave(u: User) {
  await u.clear(field('Name'));
  await u.type(field('Name'), 'Acme');
  await u.click(button('Save'));
}

/** The dialog as asked: the heading with the name, the body, focus on Cancel, one confirm, and nothing of the server's sentence. */
function expectAsked(d: HTMLElement, name: string, confirm: string, served: string) {
  expect(within(d).getByText(HEADING(name)).textContent).toBe(HEADING(name));
  expect(within(d).getByText(BODY).textContent).toBe(BODY);
  expect(within(d).getByRole('button', { name: 'Cancel' })).toHaveFocus();
  expect(within(d).getAllByRole('button').map((b) => b.textContent)).toEqual(['Cancel', confirm]);
  expect(document.body.textContent).not.toContain(served);
}

describe('New supplier — nearly another supplier\'s name', () => {
  it('the first send has no switch and is refused → the dialog; Cancel sends nothing, keeps the entries and returns focus to Create supplier', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_CREATE)]);
    const u = userEvent.setup();
    renderWired(<NewSupplierPage />);
    await fillAndCreate(u);
    const d = await screen.findByRole('dialog');
    expectAsked(d, 'Northwind Supplies', 'Create anyway', SHARED_ON_CREATE);
    expect(screen.queryByText('Not created')).toBeNull();
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(button('Create supplier')).toHaveFocus());
    expect(['Code', 'Name', 'Country', 'Currency', 'Payment terms (days)'].map((n) => (field(n) as HTMLInputElement).value)).toEqual(['NORTH', 'Northwind Supplies', 'GB', 'GBP', '30']);
    await settled();
    expect(calls.map(sentOf)).toEqual([['POST', '/bff/api/suppliers', '']]);
  });

  it('Create anyway sends the values as first sent, once, with the switch and a fresh key, whatever the form holds by then', async () => {
    const resend = held();
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_CREATE), resend.reply]);
    const u = userEvent.setup();
    renderWired(<NewSupplierPage />);
    await fillAndCreate(u);
    const d = await screen.findByRole('dialog');
    fireEvent.change(document.querySelector('#supplier-name')!, { target: { value: 'Southwind' } });
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    expect(within(d).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    await u.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    resend.release(json(201, NORTH));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/suppliers/${ID}`));
    expect(button('Create supplier')).toHaveAttribute('aria-busy', 'true');
    expect(calls.map(sentOf)).toEqual([
      ['POST', '/bff/api/suppliers', ''],
      ['POST', '/bff/api/suppliers', WITH],
    ]);
    expect(calls[1]!.body).toBe(calls[0]!.body);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ code: 'NORTH', name: 'Northwind Supplies', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30 });
    const keys = calls.map((c) => c.headers.get('idempotency-key'));
    expect(keys[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
    expect(takeArrivalMessage(`/suppliers/${ID}`)).toBe('NORTH was created.');
  });

  it('a code refusal after Create anyway shows under "Not created", focused, with the dialog closed; the next press has no switch', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_CREATE), refused('supplier.code_is_unique_per_workspace', CODE_ON_CREATE), json(201, NORTH)]);
    const u = userEvent.setup();
    renderWired(<NewSupplierPage />);
    await fillAndCreate(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Create anyway' }));
    expect(await screen.findByText(CODE_ON_CREATE)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Not created')).toHaveFocus();
    await u.click(button('Create supplier'));
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(searches(calls)).toEqual(['', WITH, '']);
  });

  it('a live supplier\'s exact name never opens the dialog', async () => {
    stubFetch([refused('supplier.name_is_unique_per_workspace', NAME_ON_CREATE)]);
    const u = userEvent.setup();
    renderWired(<NewSupplierPage />);
    await fillAndCreate(u);
    expect(await screen.findByText(NAME_ON_CREATE)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a switched send answered with the question again (its query lost on the way) never shows the API\'s instruction and never asks twice', async () => {
    stubFetch([refused('supplier.name_is_shared', SHARED_ON_CREATE), refused('supplier.name_is_shared', SHARED_ON_CREATE)]);
    const u = userEvent.setup();
    renderWired(<NewSupplierPage />);
    await fillAndCreate(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Create anyway' }));
    expect(await screen.findByText('Not created')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.textContent).not.toContain(SHARED_ON_CREATE);
  });

  it('Create anyway with no answer says so, focused, and keeps the entries; a second Create anyway still works', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_CREATE), lost, refused('supplier.name_is_shared', SHARED_ON_CREATE), json(201, NORTH)]);
    const u = userEvent.setup();
    renderWired(<NewSupplierPage />);
    await fillAndCreate(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Create anyway' }));
    expect(await screen.findByText("We can't tell whether NORTH was created. Search the list for NORTH before you try again.")).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(NO_ANSWER)).toHaveFocus();
    expect(field('Name')).toHaveValue('Northwind Supplies');
    await u.click(button('Create supplier'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Create anyway' }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/suppliers/${ID}`));
    expect(searches(calls)).toEqual(['', WITH, '', WITH]);
  });
});

describe('A supplier\'s page — renaming to nearly another supplier\'s name', () => {
  it('Save is refused → the dialog; Cancel sends nothing more, reads nothing, keeps the entry and returns focus to Save', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_UPDATE)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    const d = await screen.findByRole('dialog');
    expectAsked(d, 'Acme', 'Save anyway', SHARED_ON_UPDATE);
    expect(screen.queryByText('Not saved')).toBeNull();
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(button('Save')).toHaveFocus());
    expect(field('Name')).toHaveValue('Acme');
    await settled();
    expect(calls.map(sentOf)).toEqual([['PATCH', `/bff/api/suppliers/${ID}`, '']]);
  });

  it('Save anyway sends the refused body once more with the switch, whatever the form holds by then; "NORTH was saved." is spoken with focus on the h1', async () => {
    const after = { ...NORTH, name: 'Acme' };
    const resend = held();
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_UPDATE), resend.reply, json(200, after)]);
    const u = userEvent.setup();
    show();
    const spoken = speakLog();
    await renameAndSave(u);
    const d = await screen.findByRole('dialog');
    fireEvent.change(document.querySelector('#supplier-name')!, { target: { value: 'Later' } });
    await u.click(within(d).getByRole('button', { name: 'Save anyway' }));
    expect(within(d).queryByRole('button', { name: 'Cancel' })).toBeNull();
    await u.click(within(d).getByRole('button', { name: 'Save anyway' }));
    resend.release(json(200, after));
    await waitFor(() => expect(region().textContent).toBe('NORTH was saved.'));
    expect(calls.map(sentOf)).toEqual([
      ['PATCH', `/bff/api/suppliers/${ID}`, ''],
      ['PATCH', `/bff/api/suppliers/${ID}`, WITH],
      ['GET', `/bff/api/suppliers/${ID}`, ''],
    ]);
    expect(calls[1]!.body).toBe(calls[0]!.body);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ name: 'Acme' });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(spoken).toEqual([{ text: 'NORTH was saved.', focus: screen.getByRole('heading', { level: 1 }) }]);
  });

  it('a code refusal after Save anyway shows under "Not saved"; the next Save has no switch', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_UPDATE), refused('supplier.code_is_unique_per_workspace', CODE_ON_UPDATE), json(200, NORTH), refused('supplier.name_is_shared', SHARED_ON_UPDATE)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByText(CODE_ON_UPDATE)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText('Not saved')).toHaveFocus();
    await u.click(button('Save'));
    await screen.findByRole('dialog');
    expect(searches(calls)).toEqual(['', WITH, '']);
  });

  it('a live supplier\'s exact name never opens the dialog', async () => {
    stubFetch([refused('supplier.name_is_unique_per_workspace', NAME_ON_UPDATE), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    expect(await screen.findByText(NAME_ON_UPDATE)).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('a switched Save answered with the question again (its query lost on the way) is an ordinary refusal, never a second dialog', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_UPDATE), refused('supplier.name_is_shared', SHARED_ON_UPDATE), json(200, NORTH)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByText('Not saved')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(searches(calls)).toEqual(['', WITH]);
  });

  it('Save anyway with no answer says so, focused, and keeps the entry; a second Save anyway still works', async () => {
    const after = { ...NORTH, name: 'Acme' };
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_UPDATE), lost, refused('supplier.name_is_shared', SHARED_ON_UPDATE), json(200, after), json(200, after)]);
    const u = userEvent.setup();
    show();
    await renameAndSave(u);
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save anyway' }));
    expect(await screen.findByText("We can't tell whether your changes to NORTH were saved. Reload the page to check.")).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(NO_ANSWER)).toHaveFocus();
    expect(field('Name')).toHaveValue('Acme');
    await u.click(button('Save'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Save anyway' }));
    await waitFor(() => expect(region().textContent).toBe('NORTH was saved.'));
    expect(searches(calls)).toEqual(['', WITH, '', WITH]);
  });
});

describe('An archived supplier\'s page — restoring beside nearly the same name', () => {
  it('Restore is refused → the dialog with the stored name; Cancel sends nothing, keeps the banner and returns focus to Restore supplier', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_RESTORE)]);
    const u = userEvent.setup();
    show(ARCHIVED);
    await u.click(button('Restore supplier'));
    const d = await screen.findByRole('dialog');
    expectAsked(d, 'Northwind Supplies', 'Restore anyway', SHARED_ON_RESTORE);
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(button('Restore supplier')).toHaveFocus());
    expect(screen.getByText(/This supplier was archived on/)).toBeInTheDocument();
    expect(screen.queryByText('Not restored')).toBeNull();
    await settled();
    expect(calls.map(sentOf)).toEqual([['POST', `/bff/api/suppliers/${ID}/restoration`, '']]);
  });

  it('Restore anyway sends it once more with the switch; the page turns live and "NORTH was restored." is spoken with focus on the h1', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_RESTORE), json(200, NORTH), json(200, NORTH)]);
    const u = userEvent.setup();
    show(ARCHIVED);
    const spoken = speakLog();
    await u.click(button('Restore supplier'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore anyway' }));
    await waitFor(() => expect(region().textContent).toBe('NORTH was restored.'));
    expect(calls.map(sentOf)).toEqual([
      ['POST', `/bff/api/suppliers/${ID}/restoration`, ''],
      ['POST', `/bff/api/suppliers/${ID}/restoration`, WITH],
      ['GET', `/bff/api/suppliers/${ID}`, ''],
    ]);
    expect(calls[1]!.body).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText(/This supplier was archived on/)).toBeNull();
    expect(field('Name')).toHaveValue('Northwind Supplies');
    expect(spoken).toEqual([{ text: 'NORTH was restored.', focus: screen.getByRole('heading', { level: 1 }) }]);
  });

  it('a live supplier\'s exact name, and a switched Restore answered with the question again, show "Not restored" and no dialog', async () => {
    const calls = stubFetch([refused('supplier.name_is_unique_per_workspace', NAME_ON_RESTORE), json(200, ARCHIVED), refused('supplier.name_is_shared', SHARED_ON_RESTORE), refused('supplier.name_is_shared', SHARED_ON_RESTORE), json(200, ARCHIVED)]);
    const u = userEvent.setup();
    show(ARCHIVED);
    await u.click(button('Restore supplier'));
    expect(await screen.findByText(NAME_ON_RESTORE)).toBeInTheDocument();
    expect(screen.getByText('Not restored')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    await u.click(button('Restore supplier'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore anyway' }));
    expect(await screen.findByText('Not restored')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(searches(calls)).toEqual(['', '', WITH]);
  });

  it('Restore anyway with no answer says so, focused, and stays archived; a second Restore anyway still works', async () => {
    const calls = stubFetch([refused('supplier.name_is_shared', SHARED_ON_RESTORE), lost, refused('supplier.name_is_shared', SHARED_ON_RESTORE), json(200, NORTH), json(200, NORTH)]);
    const u = userEvent.setup();
    show(ARCHIVED);
    await u.click(button('Restore supplier'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore anyway' }));
    expect(await screen.findByText("We can't tell whether NORTH was restored. Press Restore supplier to try again.")).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(NO_ANSWER)).toHaveFocus();
    expect(screen.getByText(/This supplier was archived on/)).toBeInTheDocument();
    await u.click(button('Restore supplier'));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Restore anyway' }));
    await waitFor(() => expect(region().textContent).toBe('NORTH was restored.'));
    expect(searches(calls)).toEqual(['', WITH, '', WITH]);
  });
});
