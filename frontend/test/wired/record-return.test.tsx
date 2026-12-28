import { act, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, replace: nav.replace, refresh: nav.refresh }), usePathname: () => '/fulfilments/x/return' }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { ShipmentPage } from '@/app/(app)/fulfilments/[id]/ShipmentPage';
import { ReturnPage } from '@/app/(app)/sales-returns/[id]/ReturnPage';
import type { SalesReturn } from '@/lib/api/sales';
import { RecordReturnPage, type ReturnLocations } from '@/app/(app)/fulfilments/[id]/return/RecordReturnPage';
import { COULD_NOT_REACH, NOT_RECORDED, REFUSED_WITHOUT_MESSAGE } from '@/copy/headings';
import { RECORD_RETURN } from '@/copy/sales';
import { unitSpoken, unitSuffixSpoken } from '@/copy/units';
import type { Fulfilment } from '@/lib/api/sales';
import { atText, held, json, problem, refused, renderWired, shownText, stubFetch, type Recorded } from './harness';

// Credit family F-3b, the Record return page's client half (f3-fe-lead-design.md D-8 as replaced by R-4, R-5, FP-8, AC-8; UX
// key 96 with RF-1, RF-2, FC-3, FS-1, FS-2; tests 25′, 26, 27′, 28′, 29, 30, 30b′). The real island, the real form, the REAL
// `lib/sales/wired.ts` `salesReturnCreate` and the browser transport over a stubbed fetch that records every request. Each
// test names its plant.

const SHIPMENT = 'e1b2c3d4-0000-4000-8000-000000000003';
const RETURN = 'a7b2c3d4-0000-4000-8000-000000000001';
const ORIGIN = 'c9b2c3d4-0000-4000-8000-000000000001';
const Q = 'c9b2c3d4-0000-4000-8000-000000000002';
const L1 = 'a1b2c3d4-0000-4000-8000-000000000001';
const L2 = 'a1b2c3d4-0000-4000-8000-000000000002';
const F: Fulfilment = {
  id: SHIPMENT,
  fulfilment_number: 'FUL-000003',
  shipped_at: '2026-03-04T11:00:00Z',
  sales_order: { id: 'd1b2c3d4-0000-4000-8000-000000000001', order_number: 'SO-000001' },
  shipped_by: { id: 'f1b2c3d4-0000-4000-8000-000000000001', display_name: 'Wanda Warehouse' },
  lines: [
    { id: L1, sales_order_line: { id: 'b1b2c3d4-0000-4000-8000-000000000001', line_number: 1 }, inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'SKU-1', name: 'Widget' }, quantity: '2.000000', storage_location: { id: ORIGIN, code: 'A-01' }, unit_of_measure_code: 'EA' },
    { id: L2, sales_order_line: { id: 'b1b2c3d4-0000-4000-8000-000000000002', line_number: 2 }, inventory_item: { id: 'c1b2c3d4-0000-4000-8000-000000000002', sku: 'SKU-2', name: 'Gadget' }, quantity: '5.500000', storage_location: { id: ORIGIN, code: 'A-01' }, unit_of_measure_code: 'KG' },
  ],
};
const SELECT: ReturnLocations = { kind: 'select', bins: [{ id: ORIGIN, code: 'A-01', kind: 'bin' }, { id: Q, code: 'Q-01', kind: 'quarantine' }] };
const URL = `/bff/api/fulfilments/${SHIPMENT}/sales-returns`;
const CREATED = { id: RETURN, sales_return_number: 'RET-000004', reason: 'defective', returned_at: '2026-03-05T00:00:00Z', fulfilment: { id: SHIPMENT, fulfilment_number: 'FUL-000003' }, invoice: null, credit_target: null, deducts: false, credit_blocked_by_payment: false, adjustment_decision_owed: false, recorded_by: { id: 'u', display_name: 'U' }, created_at: '2026-03-05T00:00:00Z', lines: [] };

const show = (over: { locations?: ReturnLocations; canOpenReturn?: boolean; canListReturns?: boolean } = {}) =>
  renderWired(<RecordReturnPage fulfilment={F} locations={over.locations ?? SELECT} canOpenReturn={over.canOpenReturn ?? true} canListReturns={over.canListReturns ?? true} />);
const paragraphs = () => [...document.querySelectorAll('p')].map((p) => p.textContent);
const qty = (line: number) => screen.getByRole('textbox', { name: RECORD_RETURN.lineQuantity(line) });
const loc = (line: number) => screen.getByRole('combobox', { name: RECORD_RETURN.lineLocation(line) }) as HTMLSelectElement;
const press = () => userEvent.click(screen.getByRole('button', { name: RECORD_RETURN.submit }));
const box = () => screen.getByRole('dialog', { name: RECORD_RETURN.confirmTitle });
const confirm = () => userEvent.click(within(box()).getByRole('button', { name: RECORD_RETURN.confirmConfirm }));
const goBack = () => userEvent.click(within(box()).getByRole('button', { name: RECORD_RETURN.confirmDismiss }));
/** Record return on the form, then in the box. */
const submit = async () => {
  await press();
  await confirm();
};
const key = (c: Recorded) => c.headers.get('idempotency-key');
const writes = (calls: Recorded[]) => calls.filter((c) => c.method === 'POST' && c.url === URL);
const reason = (label: string) => userEvent.click(screen.getByRole('radio', { name: label }));

beforeEach(() => {
  takeArrivalMessage('');
  nav.push.mockReset();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('F-3b test 25′ — the rows, the select and the fallback', () => {
  // The server cannot send this. It exists only to tell "read from the line" from "looked up by item". Plant: look the
  // unit up by item id → red.
  it('two lines naming the same item with different codes: the Shipped cell and the box suffix show each line’s own', () => {
    const [a, b] = F.lines;
    renderWired(<RecordReturnPage fulfilment={{ ...F, lines: [a!, { ...b!, inventory_item: a!.inventory_item, unit_of_measure_code: 'BOX' }] }} locations={SELECT} canOpenReturn canListReturns />);
    for (const [n, code, served] of [[1, 'EA', '2'], [2, 'BOX', '5.5']] as const) {
      const cell = document.querySelectorAll('tbody tr')[n - 1]!.querySelectorAll('td')[2]!;
      expect(shownText(cell)).toBe(`${served} ${code}`);
      expect(atText(cell)).toBe(`${served} ${unitSpoken(code)}`);
      expect(qty(n).parentElement!.querySelector('[aria-hidden="true"]')?.textContent).toBe(code);
      expect(qty(n)).toHaveAccessibleDescription(unitSuffixSpoken(code));
    }
  });
  // Plants: preselect nothing when the origin is offered → red; drop the kind word → red.
  it('each line shows its shipped quantity with its unit; the select starts on the origin and offers a quarantine location by its kind', () => {
    show();
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(RECORD_RETURN.title('FUL-000003'));
    const rows = document.querySelectorAll('tbody tr');
    expect(rows).toHaveLength(2);
    // commit RED L-2: the Shipped cell is SpokenQuantity's rendering exactly (QR-2 shown, the unit code shown, its word read).
    const shipped = rows[1]!.querySelectorAll('td')[2]!;
    expect(shownText(shipped)).toBe('5.5 KG');
    expect(atText(shipped)).toBe('5.5 kilograms');
    expect(shipped.textContent).not.toContain('5.500000');
    expect(loc(1).value).toBe(ORIGIN);
    expect([...loc(1).options].map((o) => o.textContent)).toEqual([RECORD_RETURN.optionOrigin('A-01', 'Bin'), RECORD_RETURN.optionLabel('Q-01', 'Quarantine')]);
    expect(paragraphs()).toContain(RECORD_RETURN.bodyStock);
    expect(paragraphs()).not.toContain(RECORD_RETURN.locationsLoadFailed);
  });

  // Plant: show the fallback sentence under a select (or none on the fallback) → red.
  it('on the fallback: no select, each origin as a fact, and the sentence for why (read failed / no warehouse, FS-2)', () => {
    const view = show({ locations: { kind: 'fallback', why: 'load-failed' } });
    expect(screen.queryAllByRole('combobox')).toHaveLength(0);
    expect(paragraphs()).toContain(RECORD_RETURN.locationsLoadFailed);
    expect(paragraphs()).toContain(RECORD_RETURN.bodyStockFallback);
    expect(paragraphs().filter((p) => p === RECORD_RETURN.goesBackTo('A-01'))).toHaveLength(2);
    view.unmount();
    const second = show({ locations: { kind: 'fallback', why: 'no-warehouse' } });
    expect(paragraphs()).toContain(RECORD_RETURN.locationsNoWarehouse);
    expect(paragraphs()).not.toContain(RECORD_RETURN.locationsLoadFailed);
    second.unmount();
    // UX D-2. Plant: say locationsLoadFailed when no read was made → red.
    show({ locations: { kind: 'fallback', why: 'not-permitted' } });
    expect(paragraphs()).toContain(RECORD_RETURN.locationsNotPermitted);
    expect(paragraphs()).not.toContain(RECORD_RETURN.locationsLoadFailed);
  });

  // commit RED L-1 (RF-2). Plant: the hint per row → red.
  it('the location hint is said once, above the lines, and not under each select', () => {
    show();
    expect(paragraphs().filter((p) => p === RECORD_RETURN.lineLocationHint)).toHaveLength(1);
    expect(loc(1).getAttribute('aria-describedby') ?? '').not.toMatch(/hint/);
    expect(document.body.textContent!.split(RECORD_RETURN.lineLocationHint)).toHaveLength(2);
  });

  // FS-1. Plant: preselect when the origin is not among the options → red.
  it('an origin no longer offered: the select starts empty with FS-1’s sentence, and a filled line without a location is refused before any request', async () => {
    const calls = stubFetch([]);
    show({ locations: { kind: 'select', bins: [{ id: Q, code: 'Q-01', kind: 'quarantine' }] } });
    expect(loc(1).value).toBe('');
    expect(document.body.textContent).toContain(RECORD_RETURN.lineLocationOriginArchived('A-01'));
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await press();
    expect(document.body.textContent).toContain(RECORD_RETURN.locationRequired(1));
    expect(calls).toHaveLength(0);
  });

  // Plant: a `span` for the explanation → red.
  it('each reason is explained on its own line, not run on from its name', () => {
    show();
    const reasons = screen.getAllByRole('radio');
    expect(reasons.length).toBeGreaterThan(1);
    for (const r of reasons) expect(document.getElementById(r.getAttribute('aria-describedby')!)!.tagName).toBe('P');
  });

  it('recorded_in_error keeps the select and adds FC-3’s hint', async () => {
    show();
    await reason('Shipment recorded by mistake');
    expect(loc(1)).toBeTruthy();
    expect(document.body.textContent).toContain(RECORD_RETURN.lineLocationHintInError);
  });
});

describe('F-3b test 26 — client checks send nothing', () => {
  // Plant: drop a check → a request is made → red.
  it.each([['1,5', RECORD_RETURN.quantityInvalid], ['-1', RECORD_RETURN.quantityInvalid], ['0', RECORD_RETURN.quantityZero], ['0.000', RECORD_RETURN.quantityZero], ['12345678901234', RECORD_RETURN.quantityInvalid]])('%s → %s', async (typed, sentence) => {
    const calls = stubFetch([]);
    show();
    await reason('Defective');
    await userEvent.type(qty(1), typed);
    await press();
    expect(document.body.textContent).toContain(sentence);
    expect(calls).toHaveLength(0);
  });
  it('no reason, or no filled line, is refused before any request', async () => {
    const calls = stubFetch([]);
    show();
    await userEvent.type(qty(1), '1');
    await press();
    expect(document.body.textContent).toContain(RECORD_RETURN.reasonRequired);
    await reason('Defective');
    await userEvent.clear(qty(1));
    await press();
    expect(document.body.textContent).toContain(RECORD_RETURN.noLines);
    expect(calls).toHaveLength(0);
  });
});

describe('F-3b tests 27′, 29 — the exact request, and where a 201 goes', () => {
  // Plants: send returned_at, a blank line, or the origin instead of the chosen location → red.
  it('2.5 is accepted; the body is the reason and the filled lines, with the CHOSEN location; a 201 goes to the return with the arrival sentence', async () => {
    const calls = stubFetch([json(201, CREATED)]);
    show();
    await reason('Defective');
    await userEvent.type(qty(2), ' 2.5 ');
    await userEvent.selectOptions(loc(2), Q);
    await submit();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/sales-returns/${RETURN}`));
    expect(writes(calls)).toHaveLength(1);
    expect(JSON.parse(writes(calls)[0]!.body!)).toEqual({ reason: 'defective', lines: [{ fulfilment_line_id: L2, quantity: '2.5', storage_location_id: Q }] });
    expect(writes(calls)[0]!.headers.get('idempotency-key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(takeArrivalMessage(`/sales-returns/${RETURN}`)).toBe(RECORD_RETURN.recordedArrival('RET-000004'));
  });
  // Plant: navigate to the return for a viewer who cannot open it → red.
  it('without RETURN_GATES the 201 goes back to the shipment, with the stayed sentence', async () => {
    stubFetch([json(201, CREATED)]);
    show({ canOpenReturn: false });
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await submit();
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/fulfilments/${SHIPMENT}`));
    expect(takeArrivalMessage(`/fulfilments/${SHIPMENT}`)).toBe(RECORD_RETURN.recordedStayed('RET-000004'));
  });
  it('on the fallback the origin is sent', async () => {
    const calls = stubFetch([json(201, CREATED)]);
    show({ locations: { kind: 'fallback', why: 'load-failed' } });
    await reason('Other reason');
    await userEvent.type(qty(1), '1');
    await submit();
    await waitFor(() => expect(writes(calls)).toHaveLength(1));
    expect(JSON.parse(writes(calls)[0]!.body!).lines).toEqual([{ fulfilment_line_id: L1, quantity: '1', storage_location_id: ORIGIN }]);
  });
});

describe('commit RED H-1, M-1 — no second return after a 201; a fallback refusal is focused', () => {
  // H-1. Plant: reset busy before settle on a 201 → red.
  it('after a 201 the button stays busy while the page navigates; a second press records nothing', async () => {
    const calls = stubFetch([json(201, CREATED), json(201, { ...CREATED, id: 'a7b2c3d4-0000-4000-8000-000000000002' })]);
    show();
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await submit();
    await waitFor(() => expect(nav.push).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    await press();
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.type(qty(1), '{Enter}');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(calls)).toHaveLength(1);
    expect(screen.getByRole('button', { name: RECORD_RETURN.submit }).getAttribute('aria-busy')).toBe('true');
    expect(nav.push).toHaveBeenCalledTimes(1);
  });
  // H-1 (L-8 guard). Plant: drop the mounted check → red.
  it('a 201 that lands after the page unmounted leaves its sentence but navigates nowhere', async () => {
    let release: (r: Response) => void = () => {};
    stubFetch([() => new Promise<Response>((resolve) => (release = resolve))]);
    const view = show();
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await submit();
    view.unmount();
    release(json(201, CREATED));
    await waitFor(() => expect(takeArrivalMessage(`/sales-returns/${RETURN}`)).toBe(RECORD_RETURN.recordedArrival('RET-000004')));
    expect(nav.push).not.toHaveBeenCalled();
  });
  // M-1. Plant: drop the error span's id → red.
  it('on the fallback a 422 on a line’s location moves focus to its sentence', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/storage_location_id', code: 'storage_location.is_live', message: 'served' }] })]);
    show({ locations: { kind: 'fallback', why: 'load-failed' } });
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await submit();
    await waitFor(() => expect(document.activeElement?.textContent).toBe(RECORD_RETURN.locationRefusedFallback('A-01')));
  });
});

describe('F-3b tests 28′, 30, 30b′ — refusals, the lost answer and the earlier press', () => {
  // Plant: render the served text ("Line 1 of this request") → red.
  it('error_returns_to_its_bin shows the house banner, never the served sentence; quantity_within_shipped its house sentence', async () => {
    stubFetch([refused('sales_return.error_returns_to_its_bin', 'Line 1 of this request left from a different location'), refused('sales_return.quantity_within_shipped', 'Order line 1 shipped 2 …')]);
    show();
    await reason('Shipment recorded by mistake');
    await userEvent.type(qty(1), '1');
    await userEvent.selectOptions(loc(1), Q);
    await submit();
    await screen.findByText(RECORD_RETURN.errorReturnsToOrigin);
    expect(screen.getByText(NOT_RECORDED, { selector: 'p' })).toBeTruthy();
    expect(document.body.textContent).not.toContain('of this request');
    await submit();
    await screen.findByText(RECORD_RETURN.quantityOver);
    expect(document.body.textContent).not.toContain('Order line 1 shipped');
  });

  // 30: a 422 index maps through the SENT order (line 1 left blank, so index 0 is line 2). Plant: map to the shipment order → red.
  it('a 422 on /lines/0/storage_location_id lands under line 2 when line 1 was left empty', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/storage_location_id', code: 'storage_location.is_live', message: 'served' }] })]);
    show();
    await reason('Defective');
    await userEvent.type(qty(2), '1');
    await submit();
    await waitFor(() => expect(loc(2).getAttribute('aria-invalid')).toBe('true'));
    expect(loc(1).getAttribute('aria-invalid')).toBeNull();
    expect(document.body.textContent).toContain(RECORD_RETURN.locationRefused);
  });

  // 28′ plants: freeze the form after a lost answer, or send a new key on the next press → red.
  it('a lost answer: the lost-answer sentence, the form stays editable, and an EDITED resend uses the same key', async () => {
    const calls = stubFetch([
      () => {
        throw new TypeError('Failed to fetch');
      },
      json(201, CREATED),
    ]);
    show();
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await submit();
    await screen.findByText(RECORD_RETURN.lostAnswer);
    expect(screen.getByText(COULD_NOT_REACH, { selector: 'p' })).toBeTruthy();
    await userEvent.type(qty(1), '5');
    await submit();
    await waitFor(() => expect(writes(calls)).toHaveLength(2));
    expect(writes(calls)[1]!.headers.get('idempotency-key')).toBe(writes(calls)[0]!.headers.get('idempotency-key'));
    expect(JSON.parse(writes(calls)[1]!.body!).lines[0].quantity).toBe('15');
  });

  // 30b′. Plant: say "recorded as {n}" or keep the key → red.
  it('409 idempotency-key-conflict: names the newest return as a link and never says it was this attempt; the next press takes a new key', async () => {
    const newest = { ...CREATED, id: 'a7b2c3d4-0000-4000-8000-000000000009', sales_return_number: 'RET-000009' };
    const calls = stubFetch([problem(409, 'idempotency-key-conflict'), json(200, { items: [newest], next_cursor: null, previous_cursor: null, tenant_has_rows: true }), refused('x.unknown', 'served')]);
    show();
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await submit();
    const link = await screen.findByRole('link', { name: 'RET-000009' });
    expect(link.getAttribute('href')).toBe('/sales-returns/a7b2c3d4-0000-4000-8000-000000000009');
    expect(link.parentElement!.textContent).toBe(`${RECORD_RETURN.earlierRecordedBefore}RET-000009${RECORD_RETURN.earlierRecordedAfter}`);
    expect(link.parentElement!.textContent).not.toMatch(/recorded as/i);
    await submit();
    await screen.findByText(REFUSED_WITHOUT_MESSAGE);
    expect(writes(calls)[1]!.headers.get('idempotency-key')).not.toBe(writes(calls)[0]!.headers.get('idempotency-key'));
  });

  it('403 names the permission; recorded_in_error_before_invoice names the shipment', async () => {
    stubFetch([problem(403, 'permission-denied'), refused('sales_return.recorded_in_error_before_invoice', 'served')]);
    show();
    await reason('Defective');
    await userEvent.type(qty(1), '1');
    await submit();
    await waitFor(() => expect(document.body.textContent).toContain('Record sales returns'));
    await submit();
    await screen.findByText(RECORD_RETURN.inErrorInvoiced('FUL-000003'));
    expect(within(document.body).queryByText('served')).toBeNull();
  });
});

// A return is permanent, so Record return asks first. The box only stands in front of the write: what the page knows of an earlier
// attempt, and the key that keeps it from being recorded twice, live on the page and outlast the box.
describe('Record this return? — the box before the write', () => {
  const lost = () => {
    throw new TypeError('Failed to fetch');
  };
  const fill = async (quantity = '1') => {
    await reason('Defective');
    await userEvent.type(qty(1), quantity);
  };

  // Plants: send on the first press → red; focus Record return first → red; count every line → red.
  it('Record return opens the box, on Go back, and sends nothing; the box says how many lines and that it is permanent', async () => {
    const calls = stubFetch([]);
    show();
    await fill();
    await press();
    expect(calls).toHaveLength(0);
    expect(document.activeElement).toBe(within(box()).getByRole('button', { name: RECORD_RETURN.confirmDismiss }));
    expect(box()).toHaveAccessibleDescription(RECORD_RETURN.confirmBody(1));
    await goBack();
    await userEvent.type(qty(2), '1');
    await press();
    expect(box()).toHaveAccessibleDescription(RECORD_RETURN.confirmBody(2));
    expect(calls).toHaveLength(0);
  });

  // Plants: focus the button always → red; clear the entries → red.
  it.each([
    ['Go back', goBack],
    ['Escape', () => userEvent.keyboard('{Escape}')],
  ] as const)('%s sends nothing, keeps every entry, and puts focus back where it was', async (_name, close) => {
    const calls = stubFetch([]);
    show();
    await fill();
    await userEvent.selectOptions(loc(1), Q);
    await press();
    await close();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('button', { name: RECORD_RETURN.submit })));
    // Enter in the quantity box presses the button too, and focus was never on it.
    await userEvent.type(qty(1), '{Enter}');
    expect(box()).toBeTruthy();
    await close();
    await waitFor(() => expect(document.activeElement).toBe(qty(1)));
    expect((qty(1) as HTMLInputElement).value).toBe('1');
    expect(loc(1).value).toBe(Q);
    expect((screen.getByRole('radio', { name: 'Defective' }) as HTMLInputElement).checked).toBe(true);
    expect(calls).toHaveLength(0);
  });

  // Plant: open the box before the checks → red.
  it('a missing reason, location or quantity never opens the box', async () => {
    const calls = stubFetch([]);
    show({ locations: { kind: 'select', bins: [{ id: Q, code: 'Q-01', kind: 'quarantine' }] } });
    await userEvent.type(qty(1), '1');
    await press();
    expect(document.body.textContent).toContain(RECORD_RETURN.reasonRequired);
    expect(screen.queryByRole('dialog')).toBeNull();
    await reason('Defective');
    await press();
    expect(document.body.textContent).toContain(RECORD_RETURN.locationRequired(1));
    expect(screen.queryByRole('dialog')).toBeNull();
    await userEvent.clear(qty(1));
    await press();
    expect(document.body.textContent).toContain(RECORD_RETURN.noLines);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(calls).toHaveLength(0);
  });

  // Plant: leave the old notice when the form is checked → red.
  it('once the form is put right, the banner that said what was wrong is gone, behind the box and after Go back', async () => {
    stubFetch([]);
    show();
    await reason('Defective');
    await press();
    expect(screen.getByText(RECORD_RETURN.noLines)).toBeTruthy();
    await userEvent.type(qty(1), '1');
    await press();
    expect(box()).toBeTruthy();
    expect(screen.queryByText(RECORD_RETURN.noLines)).toBeNull();
    await goBack();
    expect(screen.queryByText(RECORD_RETURN.noLines)).toBeNull();
    expect(screen.queryByText(NOT_RECORDED, { selector: 'p' })).toBeNull();
  });

  // Plant: remove the busy guard → red. Both presses land before the page draws again, so the button can't be the guard.
  it('two quick confirms, and Enter then a click, send one request', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply, json(201, CREATED)]);
    show();
    await fill();
    await press();
    const button = within(box()).getByRole('button', { name: RECORD_RETURN.confirmConfirm });
    act(() => {
      button.click();
      button.click();
    });
    expect(writes(calls)).toHaveLength(1);
    act(() => button.focus());
    await userEvent.keyboard('{Enter}');
    await userEvent.click(button);
    expect(writes(calls)).toHaveLength(1);
    answer.release(json(201, CREATED));
    await waitFor(() => expect(nav.push).toHaveBeenCalledTimes(1));
    expect(writes(calls)).toHaveLength(1);
  });

  // Plant: let Escape close a busy box → red.
  it('while sending, Go back is gone and Escape does nothing; the answer is then shown on the page', async () => {
    const answer = held();
    const calls = stubFetch([answer.reply]);
    show();
    await fill();
    await submit();
    expect(within(box()).queryByRole('button', { name: RECORD_RETURN.confirmDismiss })).toBeNull();
    await userEvent.keyboard('{Escape}');
    expect(box()).toBeTruthy();
    answer.release(refused('sales_return.quantity_within_shipped', 'served'));
    await screen.findByText(RECORD_RETURN.quantityOver);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(calls)).toHaveLength(1);
  });

  // Plant: move focus before the box closes → red.
  it('a line refused: the box closes and focus stays on that field', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/storage_location_id', code: 'storage_location.is_live', message: 'served' }] })]);
    show();
    await fill();
    await submit();
    await waitFor(() => expect(loc(1).getAttribute('aria-invalid')).toBe('true'));
    expect(screen.queryByRole('dialog')).toBeNull();
    // The box gives focus back on a timer of its own.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(document.activeElement).toBe(loc(1));
  });

  // Plants, one at a time, each → red: clear the notice when the form is checked, with no standing line; drop the standing line;
  // forget the lost answer when the box opens or closes; make the key when the box opens, or on each send; make the action again
  // when the box opens or closes.
  it('after a lost answer the warning and the key survive the box, Go back, Escape and a failed check', async () => {
    const calls = stubFetch([lost, json(201, CREATED)]);
    show();
    await fill();
    await submit();
    await screen.findByText(RECORD_RETURN.lostAnswer);

    for (const close of [goBack, () => userEvent.keyboard('{Escape}')]) {
      await press();
      expect(within(box()).getByText(RECORD_RETURN.confirmUnsure)).toBeTruthy();
      expect(box()).toHaveAccessibleDescription(expect.stringContaining(RECORD_RETURN.confirmUnsure));
      expect(screen.getAllByText(RECORD_RETURN.lostAnswer)).toHaveLength(1);
      await close();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(screen.getAllByText(RECORD_RETURN.lostAnswer)).toHaveLength(1);
      expect((qty(1) as HTMLInputElement).value).toBe('1');
      expect(writes(calls)).toHaveLength(1);
    }

    // A failed check shows its own banner, and the warning stays beside it.
    await userEvent.clear(qty(1));
    await press();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(RECORD_RETURN.noLines)).toBeTruthy();
    expect(screen.getAllByText(RECORD_RETURN.lostAnswer)).toHaveLength(1);

    await userEvent.type(qty(1), '1');
    await press();
    expect(within(box()).getByText(RECORD_RETURN.confirmUnsure)).toBeTruthy();
    await confirm();
    await waitFor(() => expect(nav.push).toHaveBeenCalledTimes(1));
    expect(writes(calls)).toHaveLength(2);
    expect(key(writes(calls)[1]!)).toBe(key(writes(calls)[0]!));
    expect(writes(calls)[1]!.body).toBe(writes(calls)[0]!.body);
  });

  // Plant: let any refusal end the warning → red.
  it.each([
    ['no answer', lost],
    ['an answer that says nothing', json(500, {})],
  ] as const)('%s, then a refusal: the warning stands beside it, and the next send has the same key', async (_name, first) => {
    const calls = stubFetch([first, refused('sales_return.quantity_within_shipped', 'served'), json(201, CREATED)]);
    show();
    await fill();
    await submit();
    await screen.findByText(RECORD_RETURN.lostAnswer);
    await submit();
    await screen.findByText(RECORD_RETURN.quantityOver);
    expect(screen.getAllByText(RECORD_RETURN.lostAnswer)).toHaveLength(1);
    await press();
    expect(within(box()).getByText(RECORD_RETURN.confirmUnsure)).toBeTruthy();
    await confirm();
    await waitFor(() => expect(nav.push).toHaveBeenCalledTimes(1));
    expect(new Set(writes(calls).map(key)).size).toBe(1);
    expect(writes(calls)).toHaveLength(3);
  });

  // Plant: keep the old notice when the box sends → red.
  it('a lost answer, then a line refused: the old banner goes, the warning stays once', async () => {
    stubFetch([lost, problem(422, 'validation-failed', { errors: [{ pointer: '/lines/0/storage_location_id', code: 'storage_location.is_live', message: 'served' }] })]);
    show();
    await fill();
    await submit();
    await screen.findByText(COULD_NOT_REACH, { selector: 'p' });
    await submit();
    await waitFor(() => expect(loc(1)).toHaveFocus());
    expect(screen.queryByText(COULD_NOT_REACH, { selector: 'p' })).toBeNull();
    expect(screen.getAllByText(RECORD_RETURN.lostAnswer)).toHaveLength(1);
  });

  // Plants: don't keep that the earlier attempt was recorded → red; send the old key again → red.
  it('a lost answer, an edit, then "your earlier attempt was recorded": the box says this is another return, and only a confirm sends it, under a new key', async () => {
    const newest = { ...CREATED, id: 'a7b2c3d4-0000-4000-8000-000000000009', sales_return_number: 'RET-000009' };
    const calls = stubFetch([lost, problem(409, 'idempotency-key-conflict'), json(200, { items: [newest], next_cursor: null, previous_cursor: null, tenant_has_rows: true }), json(201, CREATED)]);
    show();
    await fill();
    await submit();
    await screen.findByText(RECORD_RETURN.lostAnswer);
    await userEvent.type(qty(1), '5');
    await submit();
    await screen.findByRole('link', { name: 'RET-000009' });
    expect(key(writes(calls)[1]!)).toBe(key(writes(calls)[0]!));
    expect(screen.queryByText(RECORD_RETURN.lostAnswer)).toBeNull();
    // The notice says it already, so the page doesn't say it twice.
    expect(screen.queryByText(RECORD_RETURN.earlierStands)).toBeNull();

    await press();
    expect(within(box()).getByText(RECORD_RETURN.confirmEarlier)).toBeTruthy();
    expect(within(box()).queryByText(RECORD_RETURN.confirmUnsure)).toBeNull();
    await goBack();
    expect(writes(calls)).toHaveLength(2);

    await userEvent.clear(qty(1));
    await press();
    expect(screen.getByText(RECORD_RETURN.noLines)).toBeTruthy();
    expect(screen.getAllByText(RECORD_RETURN.earlierStands)).toHaveLength(1);

    await userEvent.type(qty(1), '1');
    await press();
    expect(within(box()).getByText(RECORD_RETURN.confirmEarlier)).toBeTruthy();
    await confirm();
    await waitFor(() => expect(nav.push).toHaveBeenCalledTimes(1));
    expect(writes(calls)).toHaveLength(3);
    expect(key(writes(calls)[2]!)).not.toBe(key(writes(calls)[0]!));
  });
});

describe('F-3b test 24 — the shipment page’s Record return link, and the arrival sentence it hears', () => {
  // Plant: render the link without canRecordReturn → red.
  it('the link shows only for canRecordReturn, with or without the Returns section, and leads to /fulfilments/[id]/return', () => {
    const view = renderWired(<ShipmentPage fulfilment={F} canOpenOrder={false} showPickListLink={false} invoices={null} canIssue={false} canOpenInvoice={false} canRecordReturn />);
    expect(screen.getByRole('link', { name: RECORD_RETURN.action }).getAttribute('href')).toBe(`/fulfilments/${SHIPMENT}/return`);
    view.unmount();
    renderWired(<ShipmentPage fulfilment={F} canOpenOrder={false} showPickListLink={false} invoices={null} canIssue={false} canOpenInvoice={false} />);
    expect(screen.queryByRole('link', { name: RECORD_RETURN.action })).toBeNull();
  });
  it('the shipment page announces the stayed sentence Record return left for it', async () => {
    leaveArrivalMessage(`/fulfilments/${SHIPMENT}`, RECORD_RETURN.recordedStayed('RET-000004'));
    renderWired(<ShipmentPage fulfilment={F} canOpenOrder={false} showPickListLink={false} invoices={null} canIssue={false} canOpenInvoice={false} />);
    await waitFor(() => expect([...document.querySelectorAll('[role="status"]')].map((r) => r.textContent)).toContain(RECORD_RETURN.recordedStayed('RET-000004')));
  });
});

describe('F-3b — the return page announces the arrival sentence (D-8)', () => {
  // Plant: drop useArrivalMessage from ReturnPage → red.
  it('after a 201, the new return’s page speaks recordedArrival once', async () => {
    leaveArrivalMessage(`/sales-returns/${RETURN}`, RECORD_RETURN.recordedArrival('RET-000004'));
    renderWired(<ReturnPage salesReturn={CREATED as unknown as SalesReturn} canOpenItem={false} canOpenShipment canOpenInvoice />);
    await waitFor(() => expect([...document.querySelectorAll('[role="status"]')].map((r) => r.textContent)).toContain(RECORD_RETURN.recordedArrival('RET-000004')));
  });
});

describe('F-3b — key 96 byte for byte (UX R1, RF-1, RF-2, FC-3, FS-1, FS-2)', () => {
  // Plant: change any sentence in copy/sales.ts → red.
  it('the sentences the page shows are UX’s', () => {
    expect(RECORD_RETURN.title('FUL-1')).toBe('Record goods that came back from FUL-1');
    expect(RECORD_RETURN.intro).toBe('Enter what came back on each line. Leave a line empty if none of it came back.');
    expect(RECORD_RETURN.bodyStock).toBe('The goods go back into stock at the locations chosen below.');
    expect(RECORD_RETURN.bodyStockFallback).toBe('The goods go back into stock, each line to the location it was picked from.');
    expect(RECORD_RETURN.locationsLoadFailed).toBe("Other locations couldn't be loaded, so each line goes back to the location it was picked from.");
    expect(RECORD_RETURN.locationsNoWarehouse).toBe("The warehouse these goods were shipped from isn't among the active warehouses, so no other location can be offered. Each line is set to the location it was picked from.");
    expect(RECORD_RETURN.lineLocationOriginArchived('A-01')).toBe("A-01, where this was picked from, has been archived, so it can't take the goods back. Choose another location.");
    expect(RECORD_RETURN.locationRequired(2)).toBe('Choose a location for order line 2.');
    expect(RECORD_RETURN.errorReturnsToOrigin).toBe('A shipment recorded by mistake puts every line back where it was picked from. Set each line to its first location, or choose a different reason.');
    expect(RECORD_RETURN.lostAnswer).toBe("We can't tell whether the return was recorded. Stay on this page and press Record return again: it won't be recorded twice.");
    expect(`${RECORD_RETURN.earlierRecordedBefore}RET-9${RECORD_RETURN.earlierRecordedAfter}`).toBe("Your earlier attempt was recorded, so this one wasn't. The newest return from this shipment is RET-9: check it before recording anything else.");
    expect(RECORD_RETURN.earlierRecordedNoNumber).toBe("Your earlier attempt was recorded, so this one wasn't. Before recording anything else, reload the page to see this shipment's returns.");
    expect(RECORD_RETURN.quantityOver).toBe("More is being returned on a line than this shipment shipped of it, counting what has already come back. Check the quantities against the shipment's lines and its earlier returns.");
    expect(RECORD_RETURN.locationsNotPermitted).toBe("Other locations aren't offered, because choosing one needs the View warehouses and View locations permissions. Each line goes back to the location it was picked from.");
    expect(RECORD_RETURN.recordedArrival('RET-4')).toBe('RET-4 was recorded.');
    expect(RECORD_RETURN.recordedStayed('RET-4')).toBe('Recorded as RET-4. The goods were put back into the locations shown on the form.');
    expect(RECORD_RETURN.confirmTitle).toBe('Record this return?');
    expect(RECORD_RETURN.confirmBody(1)).toBe("This records a return of 1 line now, and puts the goods into the location shown on the form. A return can't be changed or deleted afterwards.");
    expect(RECORD_RETURN.confirmBody(3)).toBe("This records a return of 3 lines now, and puts the goods into the locations shown on the form. A return can't be changed or deleted afterwards.");
    expect(RECORD_RETURN.confirmUnsure).toBe("Your earlier attempt may already have been recorded. If it was, this won't record it again.");
    expect(RECORD_RETURN.confirmEarlier).toBe('Your earlier attempt was already recorded. This records another return.');
    expect(RECORD_RETURN.earlierStands).toBe("An earlier attempt from this page was recorded. Check this shipment's returns before you record another one.");
    expect([RECORD_RETURN.confirmConfirm, RECORD_RETURN.confirmDismiss]).toEqual(['Record return', 'Go back']);
    expect(RECORD_RETURN.locationRefused).toBe("This location can't take the goods back: it's archived, or it's in a different warehouse from the one they were shipped from. Choose another.");
  });
});
