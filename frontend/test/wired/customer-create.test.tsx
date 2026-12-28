import { StrictMode, useLayoutEffect, useState } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh }) }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { BffProvider } from '@/app/(app)/BffProvider';
import { CustomerCreateDenied } from '@/app/(app)/customers/CustomerStates';
import { NewCustomerPage } from '@/app/(app)/customers/new/NewCustomerPage';
import { CustomerPage } from '@/app/(app)/customers/[id]/CustomerPage';
import { RouteFocus } from '@/components/shell/RouteFocus';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { NEW_CUSTOMER } from '@/copy/customers';
import { wireFields } from '@/lib/bff/surface';
import type { Customer } from '@/lib/api/customers';
import { SID, TZ, held, json, problem, refused, renderWired, stubFetch, type Recorded } from './harness';

// Customers C-3 (customers-c3-design.md "## FINAL": the RED's fixes as ruled by Revision 1 U-1…U-4, over Revision 0 §4
// T-1…T-11 plus RED L-7's T-12…T-14; b4-architecture.md Revision 13; STATES.md ST-9a with **Create anyway**). The page is
// rendered whole, so every test drives the real wired create (`lib/customers/wired.ts` `customerCreate` /
// `customerCreateResend`) over the BFF and reads the wire. Every client sentence is asserted by exact full text; dialog
// assertions are scoped `within(dialog)`; focus after a dialog closes is read when the sentence is written (a
// MutationObserver), never after a timer, because Radix's close-focus timer would mask the order (r13-red M-3).
// T-1 (the page's gates) is in `customer-gate.test.ts` and T-9 (the list) in `customers-list.test.tsx`.

afterEach(() => {
  vi.unstubAllGlobals();
  nav.push.mockReset();
  takeArrivalMessage('');
});

const NEW_ID = '8c3d4e5f-6a7b-4c8d-9e0f-1a2b3c4d5e6f';
/** The 201 body. Its code differs from the typed `NORTH` (RED L-6): the arrival message must name the STORED code. */
const CREATED: Customer = { id: NEW_ID, code: 'NORTH-1', name: 'Northwind Retail', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };

// The server's sentences (`CustomerWriter.php`), byte for byte where the client shows them as sent.
/** `CODE_TAKEN_ON_CREATE` (`:74`), R1. */
const R1 = 'Another customer already uses this code. Choose a different code.';
/** `NAME_SHARED_ON_CREATE` (`:125`): an API instruction, never rendered on this page (D-5 as ruled by U-4). */
const SHARED_ON_CREATE = 'Another customer, live or archived, already has this name, so this customer was not created. Two customers can share a name: to create it anyway, send the request again with allow_shared_name=true.';
/** `TERMS_OUT_OF_RANGE` (`:163`) with the customer's 3650-day bound. */
const TERMS_OUT = 'Payment terms must be a whole number of days from 0 to 3650.';

// The client's sentences (customers-c3-design.md §2 as amended; ST-9a), exact.
const CODE_HINT = "A short code people will recognise, for example ACME. Two customers can't share a code unless one of them is archived, and capitals and spaces count.";
const COUNTRY_HINT = 'Two letters, for example GB. Each address added later keeps its own country.';
const CURRENCY_HINT = "Three letters, for example GBP. The currency this customer is usually invoiced in. New sales orders for this customer use it. Changing it later doesn't change orders already made, or their invoices.";
const TERMS_HINT = "Days after the invoice date that payment is due. 0 means due on the invoice date. Leave it empty to use the default; the customer's page shows the days once it's created.";
const HEADING = (name: string) => `Another customer is already called “${name}”.`;
const BODY = "Check it isn't the same customer. Two customers can share a name; their codes tell them apart.";
const INTERRUPTED = "We can't tell whether NORTH was created. Search the list for NORTH before you try again.";
const INTERRUPTED_NO_CODE = "We can't tell whether the new customer was created. Check the list of customers before you try again.";
const REFUSED_WITHOUT_MESSAGE = "This change wasn't made. Reload the page to see where things stand, then try again.";
const FORBIDDEN = 'This needs the Create customers permission, which you no longer have. Your workspace administrator can grant it.';
const NOT_FOUND = "We couldn't find that. It may have been deleted, or you may not have access.";
const COULD_NOT_REACH = "We couldn't reach the server.";
const WENT_WRONG = 'Something went wrong on our side.';

const TERMS = 'Payment terms (days)';
const FIELDS = ['code', 'name', 'country_code', 'currency_code', 'payment_terms_days'] as const;
const field = (name: string) => screen.getByRole('textbox', { name });
/** A form field by id, for when a modal dialog hides the page from the accessibility tree. */
const input = (id: string) => document.querySelector<HTMLInputElement>(`#customer-${id}`)!;
const submit = () => screen.getByRole('button', { name: 'Create customer' });
const posts = (calls: readonly Recorded[]) => calls.filter((c) => c.method === 'POST');
const searchOf = (c: Recorded) => new URL(c.url, 'http://x').search;
const pathOf = (c: Recorded) => new URL(c.url, 'http://x').pathname;
const keyOf = (c: Recorded) => c.headers.get('idempotency-key');
const shared = () => refused('customer.name_is_shared', SHARED_ON_CREATE);
const show = () => renderWired(<NewCustomerPage />);

async function fill(u: ReturnType<typeof userEvent.setup>, { code = 'NORTH', name = 'Northwind Retail', country = 'gb', currency = 'gbp', terms = '' } = {}) {
  if (code !== '') await u.type(field('Code'), code);
  if (name !== '') await u.type(field('Name'), name);
  if (country !== '') await u.type(field('Country'), country);
  if (currency !== '') await u.type(field('Currency'), currency);
  if (terms !== '') await u.type(field(TERMS), terms);
}

/**
 * Where focus was at the moment `text` first appeared in the document (a MutationObserver: the moment a screen reader is
 * given it, before any later timer could move focus). Resolves with the element that had focus.
 */
function focusWhenShown(text: string): Promise<Element | null> {
  return new Promise((resolve) => {
    const seen = () => [...document.querySelectorAll('p, h2, h3, span, div')].some((el) => el.textContent === text);
    const o = new MutationObserver(() => {
      if (seen()) {
        o.disconnect();
        resolve(document.activeElement);
      }
    });
    o.observe(document.body, { subtree: true, childList: true, characterData: true });
  });
}

/** Opens the dialog: fills the form, presses Create customer, the first send is refused shared-name. */
async function toDialog(u: ReturnType<typeof userEvent.setup>, how: 'click' | 'enter' = 'click') {
  await fill(u);
  if (how === 'click') await u.click(submit());
  else await u.type(field('Name'), '{Enter}');
  return screen.findByRole('dialog');
}

describe('/customers/new — the form (T-12, D-11; NEW_CUSTOMER)', () => {
  it('h1 New customer; Code, Name, Country, Currency, Payment terms (days) in that order; the create-only hints; no Name hint; Cancel goes to the list', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'New customer' })).toBeInTheDocument();
    expect(screen.getAllByRole('textbox').map((i) => i.getAttribute('name'))).toEqual([...FIELDS]);
    expect(field('Code')).toHaveAccessibleDescription(CODE_HINT);
    expect(field('Name')).not.toHaveAccessibleDescription();
    expect(field('Country')).toHaveAccessibleDescription(COUNTRY_HINT);
    expect(field('Currency')).toHaveAccessibleDescription(CURRENCY_HINT);
    // currency-hint-ux.md F-4: new sales orders take the customer's currency, so the customer hint never says it is unused
    // (scoped to the customer hint: the supplier terms hint keeps that phrase, and it is still true there).
    expect(field('Currency')).not.toHaveAccessibleDescription(expect.stringContaining('nothing else in the app uses it'));
    expect(field(TERMS)).toHaveAccessibleDescription(TERMS_HINT);
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/customers');
    // T-12: the record page's hints speak of addresses below and invoices already issued; neither exists here.
    expect(document.body.textContent).not.toContain('below');
    expect(document.body.textContent).not.toContain('already issued');
  });

  it('Payment terms starts empty (U-1: no prefilled 30); Country and Currency are upper-cased as typed', async () => {
    const u = userEvent.setup();
    show();
    expect(field(TERMS)).toHaveValue('');
    await u.type(field('Country'), 'gb');
    await u.type(field('Currency'), 'gbp');
    expect(field('Country')).toHaveValue('GB');
    expect(field('Currency')).toHaveValue('GBP');
    expect(field('Country')).toHaveAttribute('maxlength', '2');
    expect(field('Currency')).toHaveAttribute('maxlength', '3');
  });
});

describe('/customers/new — T-10: an empty required field is caught on the press, nothing is sent', () => {
  it('empty Code, Name, Country and Currency → each sentence beside its field, focus on Code, no request; Payment terms empty is not caught', async () => {
    const calls = stubFetch([json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    await u.click(submit());
    await waitFor(() => expect(field('Code')).toHaveAttribute('aria-invalid', 'true'));
    expect(field('Code')).toHaveAccessibleDescription(`${CODE_HINT} Enter a code.`);
    expect(field('Name')).toHaveAccessibleDescription('Enter a name.');
    expect(field('Country')).toHaveAccessibleDescription(`${COUNTRY_HINT} Enter a country code.`);
    expect(field('Currency')).toHaveAccessibleDescription(`${CURRENCY_HINT} Enter a currency code.`);
    expect(field(TERMS)).not.toHaveAttribute('aria-invalid');
    expect(field('Code')).toHaveFocus();
    expect(screen.queryByText('Not created')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  it.each([
    ['Code', { code: '' }],
    ['Name', { name: '' }],
    ['Country', { country: '' }],
    ['Currency', { currency: '' }],
  ] as const)('only %s empty → its sentence, focus on it, no request', async (label, over) => {
    const calls = stubFetch([json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    await fill(u, over);
    await u.click(submit());
    await waitFor(() => expect(field(label)).toHaveAttribute('aria-invalid', 'true'));
    expect(field(label)).toHaveFocus();
    expect(screen.getAllByRole('textbox').filter((i) => i.getAttribute('aria-invalid') === 'true')).toEqual([field(label)]);
    expect(calls).toHaveLength(0);
  });
});

describe('/customers/new — T-2: Payment terms on create (U-1)', () => {
  it('empty → the key is absent from the body (the column default is stored)', async () => {
    const calls = stubFetch([json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(JSON.parse(calls[0]!.body!)).toEqual({ code: 'NORTH', name: 'Northwind Retail', country_code: 'GB', currency_code: 'GBP' });
    expect(Object.keys(JSON.parse(calls[0]!.body!))).not.toContain('payment_terms_days');
  });

  it('"30" → the JSON number 30', async () => {
    const calls = stubFetch([json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    await fill(u, { terms: '30' });
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(JSON.parse(calls[0]!.body!).payment_terms_days).toBe(30);
  });

  it('"abc" → sent as typed; the server\'s sentence shows beside the field, focused, no banner', async () => {
    const calls = stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/payment_terms_days', code: 'out_of_range', message: TERMS_OUT }] })]);
    const u = userEvent.setup();
    show();
    await fill(u, { terms: 'abc' });
    await u.click(submit());
    await waitFor(() => expect(field(TERMS)).toHaveAttribute('aria-invalid', 'true'));
    expect(JSON.parse(calls[0]!.body!).payment_terms_days).toBe('abc');
    expect(field(TERMS)).toHaveAccessibleDescription(`${TERMS_HINT} ${TERMS_OUT}`);
    expect(field(TERMS)).toHaveFocus();
    expect(screen.queryByText('Not created')).toBeNull();
  });

  it('"  " (spaces) → sent as the string "  ", not omitted (RED M-3)', async () => {
    const calls = stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/payment_terms_days', code: 'out_of_range', message: TERMS_OUT }] })]);
    const u = userEvent.setup();
    show();
    await fill(u, { terms: '  ' });
    await u.click(submit());
    await waitFor(() => expect(field(TERMS)).toHaveAttribute('aria-invalid', 'true'));
    expect(JSON.parse(calls[0]!.body!).payment_terms_days).toBe('  ');
  });
});

describe('/customers/new — T-4: a 201 (D-7)', () => {
  it('first send: POST /customers with the typed fields and an Idempotency-Key, no query; leaves "{stored code} was created." and navigates once; the form stays busy', async () => {
    const calls = stubFetch([json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/customers/${NEW_ID}`));
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(calls.map((c) => [c.method, pathOf(c), searchOf(c)])).toEqual([['POST', '/bff/api/customers', '']]);
    expect(keyOf(calls[0]!)).toMatch(/^[0-9a-f-]{36}$/);
    expect(takeArrivalMessage(`/customers/${NEW_ID}`)).toBe('NORTH-1 was created.');
    expect(submit()).toHaveAttribute('aria-busy', 'true');
    await u.click(submit());
    fireEvent.submit(submit().closest('form')!);
    await new Promise((r) => setTimeout(r, 10));
    expect(posts(calls)).toHaveLength(1);
    expect(screen.queryByText('Not created')).toBeNull();
  });

  it('Create anyway answered 201: the dialog closes, "{stored code} was created." is left and the page navigates; the form stays busy', async () => {
    const calls = stubFetch([shared(), json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/customers/${NEW_ID}`));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(takeArrivalMessage(`/customers/${NEW_ID}`)).toBe('NORTH-1 was created.');
    expect(submit()).toHaveAttribute('aria-busy', 'true');
    await u.click(submit());
    await new Promise((r) => setTimeout(r, 10));
    expect(posts(calls)).toHaveLength(2);
  });

  it('a malformed 201 body (no id) → "Something went wrong on our side." + the interrupted sentence; nothing navigates', async () => {
    const { id: _id, ...noId } = CREATED;
    void _id;
    stubFetch([json(201, noId)]);
    const u = userEvent.setup();
    show();
    await fill(u);
    const focus = focusWhenShown(INTERRUPTED);
    await u.click(submit());
    expect((await screen.findByText(INTERRUPTED)).textContent).toBe(INTERRUPTED);
    expect(await focus).toBe(screen.getByText(WENT_WRONG));
    expect(nav.push).not.toHaveBeenCalled();
  });
});

// RED M-1: the customer page takes the arrival message (the `/suppliers/new` precedent's describe.each).
describe.each([
  ['plain', false],
  ['StrictMode', true],
] as const)('/customers/[id] speaks the arrival message once, after the h1 has focus (%s)', (_name, strict) => {
  // The purchase-order-create.test.tsx shape (lint-clean: the setter is handed out in an effect, not during render).
  const controls: { go: (path: string) => void } = { go: () => {} };
  const go = (path: string) => controls.go(path);
  function Frame() {
    const [path, setPath] = useState('/customers/new');
    useLayoutEffect(() => {
      controls.go = setPath;
    }, []);
    return (
      <>
        <main id="main-content">{path === '/customers/new' ? <h1 tabIndex={-1}>New customer</h1> : <CustomerPage customer={CREATED} canEdit />}</main>
        <RouteFocus routeKey={path} />
      </>
    );
  }
  const mount = () => {
    const tree = (
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <Frame />
        </BffProvider>
      </TooltipProvider>
    );
    return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };
  const regionEl = () => document.querySelector('section > [role="status"]')!;

  it('the region holds "{code} was created." once, and the h1 is the active element when it does', async () => {
    mount();
    leaveArrivalMessage(`/customers/${NEW_ID}`, NEW_CUSTOMER.after(CREATED.code));
    const seen: { text: string; focusedH1: boolean }[] = [];
    const observer = new MutationObserver(() => {
      const r = document.querySelector('section > [role="status"]');
      if (r && r.textContent !== '') seen.push({ text: r.textContent ?? '', focusedH1: document.activeElement?.tagName === 'H1' });
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    act(() => go(`/customers/${NEW_ID}`));
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    observer.disconnect();
    expect(seen).toEqual([{ text: 'NORTH-1 was created.', focusedH1: true }]);
    expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1, name: 'NORTH-1 — Northwind Retail' }));
  });

  it('a plain visit (nothing left) says nothing', async () => {
    mount();
    act(() => go(`/customers/${NEW_ID}`));
    await new Promise((r) => setTimeout(r, 20));
    expect(regionEl().textContent).toBe('');
  });

  it('a reload (a later mount of the same page) says nothing: the message was taken once', async () => {
    leaveArrivalMessage(`/customers/${NEW_ID}`, 'NORTH-1 was created.');
    const first = mount();
    act(() => go(`/customers/${NEW_ID}`));
    await waitFor(() => expect(regionEl().textContent).toBe('NORTH-1 was created.'));
    first.unmount();
    mount();
    act(() => go(`/customers/${NEW_ID}`));
    await new Promise((r) => setTimeout(r, 20));
    expect(regionEl().textContent).toBe('');
  });

  it('a later writer wins: Save after the arrival message → the region says "{code} was saved."', async () => {
    stubFetch([json(200, { ...CREATED, payment_terms_days: 45 }), json(200, { ...CREATED, payment_terms_days: 45 })]);
    leaveArrivalMessage(`/customers/${NEW_ID}`, 'NORTH-1 was created.');
    mount();
    act(() => go(`/customers/${NEW_ID}`));
    await waitFor(() => expect(regionEl().textContent).toBe('NORTH-1 was created.'));
    const u = userEvent.setup();
    await u.clear(field(TERMS));
    await u.type(field(TERMS), '45');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(regionEl().textContent).toBe('NORTH-1 was saved.'));
    await new Promise((r) => setTimeout(r, 20));
    expect(regionEl().textContent).toBe('NORTH-1 was saved.');
  });
});

describe('/customers/new — T-3: the shared-name dialog (ST-9a, D-3)', () => {
  it('the first send carries no switch; shared-name → the dialog with the Name as sent, ST-9a\'s body, Cancel focused, Create anyway; no banner; the server\'s sentence nowhere; no other request', async () => {
    const calls = stubFetch([shared()]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    expect(searchOf(calls[0]!)).toBe('');
    expect(within(d).getByText(HEADING('Northwind Retail')).textContent).toBe(HEADING('Northwind Retail'));
    expect(within(d).getByText(BODY).textContent).toBe(BODY);
    expect(within(d).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    expect(within(d).getByRole('button', { name: 'Create anyway' })).toBeInTheDocument();
    expect(within(d).queryByRole('button', { name: 'Save anyway' })).toBeNull();
    expect(within(d).queryByRole('button', { name: 'Restore anyway' })).toBeNull();
    expect(screen.queryByText('Not created')).toBeNull();
    expect(document.body.textContent).not.toContain(SHARED_ON_CREATE);
    await act(async () => {
      await new Promise((t) => setTimeout(t, 20));
    });
    expect(calls).toHaveLength(1);
  });

  it('Cancel sends nothing, closes the dialog, keeps the values and returns focus to Create customer', async () => {
    const calls = stubFetch([shared()]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(submit()).toHaveFocus());
    expect(field('Code')).toHaveValue('NORTH');
    expect(field('Name')).toHaveValue('Northwind Retail');
    expect(field('Country')).toHaveValue('GB');
    expect(field('Currency')).toHaveValue('GBP');
    expect(calls).toHaveLength(1);
    expect(screen.queryByText('Not created')).toBeNull();
  });

  it('RED L-2: Enter in Name → shared-name → Cancel → focus back on Name (ui Dialog returns focus to where it was)', async () => {
    stubFetch([shared()]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u, 'enter');
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(field('Name')).toHaveFocus());
  });

  it('Escape closes the dialog and sends nothing', async () => {
    const calls = stubFetch([shared()]);
    const u = userEvent.setup();
    show();
    await toDialog(u);
    await u.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(calls).toHaveLength(1);
  });

  it('Create anyway sends exactly one more CreateCustomer: same path, the first body byte for byte, ?allow_shared_name=true; while it is in flight Cancel is hidden, a second press sends nothing and Escape does not close', async () => {
    const resend = held();
    const calls = stubFetch([shared(), resend.reply]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    expect(within(d).queryByRole('button', { name: 'Cancel' })).toBeNull();
    expect(within(d).getByRole('button', { name: 'Create anyway' })).toHaveAttribute('aria-busy', 'true');
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    await u.keyboard('{Escape}');
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(2);
    resend.release(json(201, CREATED));
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/customers/${NEW_ID}`));
    expect(calls.map((c) => [c.method, pathOf(c), searchOf(c)])).toEqual([
      ['POST', '/bff/api/customers', ''],
      ['POST', '/bff/api/customers', '?allow_shared_name=true'],
    ]);
    expect(calls[1]!.body).toBe(calls[0]!.body);
  });

  it('RED L-3: values changed behind the open dialog cannot reach the resend: Create anyway sends the first body byte for byte, and the heading keeps the Name as sent', async () => {
    const calls = stubFetch([shared(), json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    const sentFirst = calls[0]!.body;
    fireEvent.change(input('name'), { target: { value: 'Southwind Stores' } });
    fireEvent.change(input('code'), { target: { value: 'SOUTH' } });
    expect(input('name').value).toBe('Southwind Stores');
    expect(within(d).getByText(HEADING('Northwind Retail')).textContent).toBe(HEADING('Northwind Retail'));
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    await waitFor(() => expect(posts(calls)).toHaveLength(2));
    expect(calls[1]!.body).toBe(sentFirst);
    expect(JSON.parse(calls[1]!.body!)).toEqual({ code: 'NORTH', name: 'Northwind Retail', country_code: 'GB', currency_code: 'GBP' });
  });
});

describe('/customers/new — T-5: R1 (a code collision) shows in the banner, never the dialog (D-1)', () => {
  it('first send: Not created + R1 as sent, focus on the banner heading when it is shown, Code unmarked, no dialog', async () => {
    stubFetch([refused('customer.code_is_unique_per_workspace', R1)]);
    const u = userEvent.setup();
    show();
    await fill(u);
    const focus = focusWhenShown(R1);
    await u.click(submit());
    expect((await screen.findByText(R1)).textContent).toBe(R1);
    expect(await focus).toBe(screen.getByText('Not created'));
    expect(field('Code')).not.toHaveAttribute('aria-invalid');
    expect(field('Code')).toHaveAccessibleDescription(CODE_HINT);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('on the resend: the dialog is closed first, then Not created + R1 with focus on the banner heading', async () => {
    stubFetch([shared(), refused('customer.code_is_unique_per_workspace', R1)]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    let dialogAtShow: Element | null | undefined;
    const focus = focusWhenShown(R1).then((f) => {
      dialogAtShow = document.querySelector('[role="dialog"]');
      return f;
    });
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    expect((await screen.findByText(R1)).textContent).toBe(R1);
    const focused = await focus;
    expect(dialogAtShow, 'the dialog is closed when the sentence is shown').toBeNull();
    expect(focused).toBe(screen.getByText('Not created'));
    expect(field('Code')).not.toHaveAttribute('aria-invalid');
  });

  it('G-36: the body\'s keys are a subset of the served input schema\'s properties, and no unwritten column is sent', async () => {
    const calls = stubFetch([json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    await fill(u, { terms: '30' });
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    const keys = Object.keys(JSON.parse(calls[0]!.body!));
    const served = wireFields('Customer.CreateCustomerInput');
    expect(served.length).toBeGreaterThan(0);
    for (const k of keys) expect(served).toContain(k);
    for (const k of ['email', 'phone', 'credit_limit', 'is_active']) expect(keys).not.toContain(k);
  });
});

describe('/customers/new — T-6 and T-13: a fresh Idempotency-Key for every send; the switch never outlives its dialog', () => {
  it('T-6: the first send and Create anyway carry different keys; a press after the resend\'s error mints a third', async () => {
    const calls = stubFetch([shared(), refused('customer.code_is_unique_per_workspace', R1), json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    await screen.findByText(R1);
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    const keys = posts(calls).map(keyOf);
    expect(keys).toHaveLength(3);
    for (const k of keys) expect(k).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(keys).size).toBe(3);
    expect(posts(calls).map(searchOf)).toEqual(['', '?allow_shared_name=true', '']);
  });

  it('T-13: Cancel, then Create customer again → sent without the switch, with a fresh key', async () => {
    const calls = stubFetch([shared(), json(201, CREATED)]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    await u.click(within(d).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(posts(calls).map(searchOf)).toEqual(['', '']);
    expect(keyOf(calls[1]!)).not.toBe(keyOf(calls[0]!));
    expect(calls[1]!.body).toBe(calls[0]!.body);
  });
});

describe('/customers/new — T-7 (U-4): a switched resend answered shared-name is "Not created" without a message', () => {
  it('the dialog closes first; Not created + REFUSED_WITHOUT_MESSAGE, focused when shown; neither the API instruction nor the interrupted sentence; the dialog does not reopen', async () => {
    const calls = stubFetch([shared(), shared()]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    let dialogAtShow: Element | null | undefined;
    const focus = focusWhenShown(REFUSED_WITHOUT_MESSAGE).then((f) => {
      dialogAtShow = document.querySelector('[role="dialog"]');
      return f;
    });
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    expect((await screen.findByText(REFUSED_WITHOUT_MESSAGE)).textContent).toBe(REFUSED_WITHOUT_MESSAGE);
    const focused = await focus;
    expect(dialogAtShow, 'the dialog is closed when the sentence is shown').toBeNull();
    expect(focused).toBe(screen.getByText('Not created'));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.textContent).not.toContain(SHARED_ON_CREATE);
    expect(document.body.textContent).not.toContain(INTERRUPTED);
    expect(screen.queryByText(WENT_WRONG)).toBeNull();
    expect(posts(calls).map(searchOf)).toEqual(['', '?allow_shared_name=true']);
  });
});

describe('/customers/new — T-8 (D-6): a lost resend', () => {
  it('Create anyway with no reply → the dialog closes; "We couldn\'t reach the server." + the interrupted sentence, focused when shown; the next press sends without the switch', async () => {
    let n = 0;
    const calls: Recorded[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (inputUrl: RequestInfo | URL, init: RequestInit = {}) => {
        calls.push({ url: String(inputUrl), method: init.method ?? 'GET', headers: new Headers(init.headers), body: typeof init.body === 'string' ? init.body : null });
        n += 1;
        if (n === 1) return shared();
        if (n === 2) throw new TypeError('offline');
        return json(201, CREATED);
      }),
    );
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    let dialogAtShow: Element | null | undefined;
    const focus = focusWhenShown(INTERRUPTED).then((f) => {
      dialogAtShow = document.querySelector('[role="dialog"]');
      return f;
    });
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    expect((await screen.findByText(INTERRUPTED)).textContent).toBe(INTERRUPTED);
    const focused = await focus;
    expect(dialogAtShow, 'the dialog is closed when the sentence is shown').toBeNull();
    expect(focused).toBe(screen.getByText(COULD_NOT_REACH));
    expect(submit()).not.toHaveAttribute('aria-busy');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(calls.map(searchOf)).toEqual(['', '?allow_shared_name=true', '']);
  });

  it('a resend answered 500 → the dialog closes; "Something went wrong on our side." + the interrupted sentence', async () => {
    stubFetch([shared(), problem(500, 'internal')]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    expect((await screen.findByText(INTERRUPTED)).textContent).toBe(INTERRUPTED);
    expect(screen.getByText(WENT_WRONG)).toHaveFocus();
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('/customers/new — T-14: a resend answered 422 with field errors', () => {
  it('the dialog closes first, the fields are marked with the server\'s sentences, focus on the first errored field in screen order', async () => {
    stubFetch([
      shared(),
      problem(422, 'validation-failed', {
        errors: [
          { pointer: '/currency_code', code: 'unknown_reference', message: "This currency isn't supported yet." },
          { pointer: '/country_code', code: 'unknown_reference', message: "This country isn't supported yet." },
        ],
      }),
    ]);
    const u = userEvent.setup();
    show();
    const d = await toDialog(u);
    await u.click(within(d).getByRole('button', { name: 'Create anyway' }));
    await waitFor(() => expect(screen.queryByRole('dialog'), 'the dialog closes first').toBeNull());
    await waitFor(() => expect(field('Country')).toHaveAttribute('aria-invalid', 'true'));
    expect(field('Country')).toHaveAccessibleDescription(`${COUNTRY_HINT} This country isn't supported yet.`);
    expect(field('Currency')).toHaveAccessibleDescription(`${CURRENCY_HINT} This currency isn't supported yet.`);
    await waitFor(() => expect(field('Country')).toHaveFocus());
    expect(screen.queryByText('Not created')).toBeNull();
  });
});

describe('/customers/new — the other first-send outcomes (§2)', () => {
  it('a lost answer → "We couldn\'t reach the server." + the interrupted sentence (never "try again" on the key); the next press carries a new key', async () => {
    const keys: (string | null)[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_i: RequestInfo | URL, init: RequestInit = {}) => {
        keys.push(new Headers(init.headers).get('idempotency-key'));
        n += 1;
        if (n === 1) throw new TypeError('offline');
        return refused('customer.code_is_unique_per_workspace', R1);
      }),
    );
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    expect((await screen.findByText(INTERRUPTED)).textContent).toBe(INTERRUPTED);
    expect(screen.getByText(COULD_NOT_REACH)).toHaveFocus();
    await u.click(submit());
    expect((await screen.findByText(R1)).textContent).toBe(R1);
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  it('a code of spaces sent and the answer lost → the interrupted sentence that names no code (RED I-3)', async () => {
    stubFetch([problem(500, 'internal')]);
    const u = userEvent.setup();
    show();
    await fill(u, { code: '   ' });
    await u.click(submit());
    expect((await screen.findByText(INTERRUPTED_NO_CODE)).textContent).toBe(INTERRUPTED_NO_CODE);
  });

  it('a 403 names the Create customers permission under "Not created", focused', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    expect(await screen.findByText(/which you no longer have/)).toHaveTextContent(FORBIDDEN);
    expect(screen.getByText('Not created')).toHaveFocus();
  });

  it('a 404 → Not created + the not-found sentence, focused', async () => {
    stubFetch([problem(404, 'not-found')]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    expect((await screen.findByText(NOT_FOUND)).textContent).toBe(NOT_FOUND);
    expect(screen.getByText('Not created')).toHaveFocus();
  });

  it('a 422 with a form-level error → Not created + the sentence + "Check the marked fields below too." when a field is also marked', async () => {
    stubFetch([
      problem(422, 'validation-failed', {
        errors: [
          { pointer: '', code: 'y', message: 'Out of form.' },
          { pointer: '/payment_terms_days', code: 'out_of_range', message: TERMS_OUT },
        ],
      }),
    ]);
    const u = userEvent.setup();
    show();
    await fill(u, { terms: '9999' });
    await u.click(submit());
    expect((await screen.findByText('Out of form.')).textContent).toBe('Out of form.');
    expect(screen.getByText('Check the marked fields below too.').textContent).toBe('Check the marked fields below too.');
    expect(screen.getByText('Not created')).toHaveFocus();
    expect(field(TERMS)).toHaveAttribute('aria-invalid', 'true');
  });

  it('every answer but created gives the form back: Create customer is not busy after a refusal', async () => {
    stubFetch([refused('customer.code_is_unique_per_workspace', R1)]);
    const u = userEvent.setup();
    show();
    await fill(u);
    await u.click(submit());
    await screen.findByText(R1);
    expect(submit()).not.toHaveAttribute('aria-busy');
  });
});

describe('/customers/new without CreateCustomer (ST-4b)', () => {
  it('names adding customers and the Create customers permission', () => {
    renderWired(<CustomerCreateDenied />);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('access to adding customers.');
    expect(document.body.textContent).toContain('Create customers');
  });
});
