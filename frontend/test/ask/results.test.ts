// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ASK_LINKS, ASK_TOPICS, missingFrom } from '@/copy/ask';
import { ASK_PAGES, pagesInstead } from '@/lib/ask/links';
import { askResult, askTopics } from '@/lib/ask/results';
import type { ApiResult } from '@/lib/bff/apiCall';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { declined, LATER, part, purchase, reorder, reorderPart, sale, salesPart, stock, stockPart } from './fixtures';

// What the panel may show of an answer. A reply is shown whole or is a lost answer: never a sentence that says there are lines
// over an empty list.

const ok = (body: unknown): ApiResult => ({ kind: 'ok', status: 200, body });
const read = (...parts: unknown[]) => askResult(ok({ parts }));
const LOST = { kind: 'lost' };

describe('a reply that agrees with itself is shown', () => {
  it('rows, the three sentences and the link, in the server’s order', () => {
    const r = read(reorderPart([reorder()]), part({ topic: 'purchases_on_the_way', answer: 'Second.', total: 61, purchases_on_the_way: [purchase()], link: 'purchase_orders' }));
    expect(r).toMatchObject({
      kind: 'answered',
      parts: [
        { answer: '1 item needs reordering.', readAs: 'I read this as: items to reorder, from all suppliers.', note: null, link: 'overview', rows: { topic: 'items_to_reorder', rows: [{ sku: 'BRK-10' }] } },
        { answer: 'Second.', link: 'purchase_orders', rows: { topic: 'purchases_on_the_way', rows: [{ order_number: 'PO-000123' }] } },
      ],
    });
  });

  it('nothing found: no rows, never an empty list to render', () => {
    expect(read(part({ outcome: 'nothing_found', topic: 'items_to_reorder', total: 0, items_to_reorder: [] }))).toMatchObject({ kind: 'answered', parts: [{ rows: null }] });
  });

  it.each(['not_allowed', 'not_covered', 'unclear'])('%s, with a known topic and with none', (outcome) => {
    expect(read(declined({ outcome, topic: 'items_to_reorder' }))).toMatchObject({ kind: 'answered', parts: [{ rows: null }] });
    expect(read(declined({ outcome, topic: null }))).toMatchObject({ kind: 'answered' });
  });

  // Fault: a refused part's link or note dropped because it has no rows.
  it('a refused part keeps its link and its note', () => {
    expect(read(declined({ outcome: 'not_allowed', link: 'pick_queue', note: 'Open Orders to pick.' }))).toMatchObject({ parts: [{ link: 'pick_queue', note: 'Open Orders to pick.' }] });
  });

  // Fault: a topic the server gained later treated as a broken reply, or its lists shown as something they aren't.
  it('a topic this build doesn’t know, with lists it doesn’t know: its sentences and link, no rows', () => {
    const later = part({ topic: LATER, answer: '2 returns to check.', note: 'Some may be late.', total: 2, [LATER]: [{ odd: 1 }], link: 'overview' });
    expect(read(later)).toEqual({ kind: 'answered', parts: [{ answer: '2 returns to check.', readAs: expect.any(String), note: 'Some may be late.', link: 'overview', rows: null }] });
  });

  it('an outcome this build doesn’t know is shown as sentences; an unknown link is no link', () => {
    expect(read(declined({ outcome: 'later_on', topic: 'items_to_reorder', link: 'returns' }))).toMatchObject({ kind: 'answered', parts: [{ rows: null, link: null }] });
  });

  it('an unknown status and extra members don’t break a row', () => {
    expect(read(part({ topic: 'purchases_on_the_way', purchases_on_the_way: [purchase({ status: 'on_hold', extra: 1 })] }))).toMatchObject({ kind: 'answered' });
  });

  it('stock and sales rows, each under its own topic', () => {
    expect(read(stockPart([stock(), stock({ warehouse: 'North' })]), salesPart([sale()]))).toMatchObject({
      kind: 'answered',
      parts: [
        { link: 'stock', rows: { topic: 'item_stock', rows: [{ warehouse: 'Main' }, { warehouse: 'North' }] } },
        { link: 'sales_orders', rows: { topic: 'sales_to_ship', rows: [{ order_number: 'SO-000456' }] } },
      ],
    });
  });

  // Fault: a figure of 0 taken for nothing found.
  it('none on hand is an answer with a row of 0 and no warehouse', () => {
    expect(read(stockPart([stock({ warehouse: null, qty_on_hand: '0.000000' })], { answer: 'None on hand.', note: null }))).toMatchObject({ kind: 'answered', parts: [{ rows: { rows: [{ qty_on_hand: '0.000000', warehouse: null }] } }] });
  });

  it('a sale with neither customer code nor name, and one with an unknown status', () => {
    expect(read(salesPart([sale({ customer_code: null, customer: null }), sale({ status: 'on_hold' })]))).toMatchObject({ kind: 'answered' });
  });

  // Fault: a name checked like a sentence. The question was counted, so one odd name must not cost the whole answer.
  it.each([' ', '\u00a0\u00a0', '\u2003'])('names made only of spaces (%j) are shown, not a lost answer', (odd) => {
    expect(read(reorderPart([reorder({ item_name: odd, preferred_supplier: odd })]))).toMatchObject({ kind: 'answered', parts: [{ rows: { rows: [{ item_name: odd }] } }] });
    expect(read(stockPart([stock({ item_name: odd, warehouse: odd })]))).toMatchObject({ kind: 'answered', parts: [{ rows: { rows: [{ warehouse: odd }] } }] });
    expect(read(part({ topic: 'purchases_on_the_way', total: 1, purchases_on_the_way: [purchase({ item_name: odd, supplier: odd, warehouse: odd })] }))).toMatchObject({ kind: 'answered', parts: [{ rows: { rows: [{ supplier: odd }] } }] });
    expect(read(salesPart([sale({ item_name: odd, customer: odd, warehouse: odd })]))).toMatchObject({ kind: 'answered', parts: [{ rows: { rows: [{ customer: odd }] } }] });
  });

  it('total may be above the rows sent, never below', () => {
    expect(read(reorderPart([reorder()], { total: 61 }))).toMatchObject({ kind: 'answered' });
  });
});

describe('a reply that contradicts itself is a lost answer', () => {
  // Each row is one fault to plant in the check.
  it.each<[string, unknown[]]>([
    ['answered with an empty list', [reorderPart([])]],
    ['answered with no list', [reorderPart([], { items_to_reorder: null })]],
    ['answered without a topic', [part({ topic: null })]],
    ['nothing found, with a row', [reorderPart([reorder()], { outcome: 'nothing_found', total: 0 })]],
    ['nothing found, with a total', [reorderPart([], { outcome: 'nothing_found', total: 1 })]],
    ['a total below the rows', [reorderPart([reorder(), reorder()], { total: 1 })]],
    ['a total that isn’t a whole number', [reorderPart([reorder()], { total: 1.5 })]],
    ['a total sent as text', [reorderPart([reorder()], { total: '1' })]],
    ['the other list filled too', [reorderPart([reorder()], { purchases_on_the_way: [] })]],
    ['a refusal with a list', [declined({ items_to_reorder: [] })]],
    ['stock with a list of sales too', [stockPart([stock()], { sales_to_ship: [] })]],
    ['sales with a list of stock too', [salesPart([sale()], { item_stock: [] })]],
    ['stock answered with an empty list', [stockPart([])]],
    ['stock’s own list missing', [stockPart([stock()], { item_stock: undefined })]],
    ...(['items_to_reorder', 'item_stock', 'purchases_on_the_way', 'sales_to_ship'] as const).map((known): [string, unknown[]] => [`an unknown topic with the list ${known}`, [part({ topic: LATER, [known]: [] })]]),
    ['a blank answer', [reorderPart([reorder()], { answer: ' ' })]],
    ['a note that isn’t text', [reorderPart([reorder()], { note: 7 })]],
    ['no parts', []],
    ['three parts', [declined(), declined(), declined()]],
    ['one good part and one broken', [reorderPart([reorder()]), reorderPart([])]],
  ])('%s', (_n, parts) => {
    expect(read(...parts)).toEqual(LOST);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no name', { item_name: '' }],
    ['a quantity as a number', { suggested_quantity: 5 }],
    ['a quantity that isn’t one', { qty_on_order: 'lots' }],
    ['an unknown unit', { unit_of_measure_code: 'PAIR' }],
    ['a supplier left out', { preferred_supplier: undefined }],
  ])('an item to reorder with %s', (_n, over) => {
    expect(read(reorderPart([reorder(), reorder(over)]))).toEqual(LOST);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no order number', { order_number: null }],
    ['a day that doesn’t exist', { expected_day: '2026-13-40' }],
    ['31 February', { expected_day: '2026-02-31' }],
    ['a time where a day belongs', { expected_day: '2026-12-28T00:00:00Z' }],
    ['days late below 0', { days_late: -1 }],
    ['no warehouse', { warehouse: undefined }],
  ])('a purchase with %s', (_n, over) => {
    expect(read(part({ topic: 'purchases_on_the_way', purchases_on_the_way: [purchase(over)] }))).toEqual(LOST);
  });

  it.each<[string, Record<string, unknown>]>([
    ['no SKU', { sku: null }],
    ['a blank warehouse', { warehouse: '' }],
    ['the warehouse left out', { warehouse: undefined }],
    ['a figure and no warehouse', { warehouse: null }],
    ['no figure', { qty_on_hand: null }],
    ['an unknown unit', { unit_of_measure_code: 'PAIR' }],
  ])('stock with %s', (_n, over) => {
    expect(read(stockPart([stock(), stock(over)]))).toEqual(LOST);
  });

  // Fault, the first four: half a customer shown as "CUST-01 — null", or as nobody.
  it.each<[string, Record<string, unknown>]>([
    ['a customer code and no name', { customer: null }],
    ['a customer name and no code', { customer_code: null }],
    ['a customer with no name', { customer: '' }],
    ['the customer’s name left out', { customer: undefined }],
    ['no warehouse', { warehouse: null }],
    ['no order number', { order_number: '' }],
    ['a quantity as a number', { quantity_outstanding: 4 }],
    ['an unknown unit', { unit_of_measure_code: 'PAIR' }],
  ])('a sale with %s', (_n, over) => {
    expect(read(salesPart([sale(), sale(over)]))).toEqual(LOST);
  });

  it.each<[string, unknown]>([['nothing', undefined], ['null', null], ['text', '<html>'], ['parts that aren’t a list', { parts: {} }], ['a part that isn’t an object', { parts: ['x'] }]])('a body of %s', (_n, body) => {
    expect(askResult(ok(body))).toEqual(LOST);
  });
});

describe('a question that wasn’t answered', () => {
  const AT = '2026-12-28T00:00:00+00:00';
  // Fault: "your time" given for the limit of a minute, or for one question at a time.
  it.each([
    ['ask.person_day', true],
    ['ask.workspace_day', true],
    ['ask.person_minute', false],
    ['ask.one_at_a_time', false],
  ])('%s: the server’s sentence; a time only for a day’s limit', (rule, timed) => {
    expect(askResult({ kind: 'rate-limited', limit: { rule, message: 'm', resetsAt: AT } })).toEqual({ kind: 'limited', message: 'm', ...(timed ? { resetsAt: AT } : {}) });
  });

  it.each<[string, ApiResult, unknown]>([
    ['a day’s limit with no time', { kind: 'rate-limited', limit: { rule: 'ask.person_day', message: 'm' } }, { kind: 'limited', message: 'm' }],
    ['used up', { kind: 'server-error', ask: { problem: 'ai-capacity-exhausted', resetsAt: AT } }, { kind: 'used-up', resetsAt: AT }],
    ['used up, no time', { kind: 'server-error', ask: { problem: 'ai-capacity-exhausted' } }, { kind: 'used-up' }],
    ['unavailable', { kind: 'server-error', ask: { problem: 'ai-unavailable' } }, { kind: 'unavailable' }],
    ['refused', { kind: 'refused', rule: 'ask.workspace_not_included', message: 'Not here.' }, { kind: 'refused', message: 'Not here.' }],
    ['invalid', { kind: 'refused', rule: 'required', message: 'Type a question.', violations: [{ pointer: '/question', code: 'required', message: 'Type a question.' }] }, { kind: 'invalid', message: 'Type a question.' }],
    ['forbidden', { kind: 'forbidden' }, { kind: 'forbidden' }],
    ['session ended', { kind: 'session-ended' }, { kind: 'session-ended' }],
    // Faults: any of these said to be "not asked", which would promise that it didn't count.
    ['unreachable', { kind: 'unreachable' }, LOST],
    ['any other server error', { kind: 'server-error' }, LOST],
    ['a 429 without words', { kind: 'rate-limited' }, LOST],
    ['a refusal without words', { kind: 'refused', rule: '', message: '' }, LOST],
    ['not found', { kind: 'not-found' }, LOST],
  ])('%s', (_n, served, want) => {
    expect(askResult(served)).toEqual(want);
  });
});

describe('what a person can ask about', () => {
  it('the server’s list as sent, unknown topics too, unsorted', () => {
    expect(askTopics(ok({ topics: ['sales_to_ship', LATER, 'items_to_reorder'] }))).toEqual(['sales_to_ship', LATER, 'items_to_reorder']);
  });
  it.each<[string, ApiResult]>([['a failure', { kind: 'server-error' }], ['no list', ok({})], ['a list of something else', ok({ topics: [1] })], ['nothing', ok(null)]])('%s is an empty list', (_n, r) => {
    expect(askTopics(r)).toEqual([]);
  });

  it('the pages to use instead: one per topic, in order, none for an unknown topic', () => {
    expect(pagesInstead(['purchases_on_the_way', LATER, 'items_to_reorder', 'items_to_reorder'])).toEqual(['purchase_orders', 'overview']);
    expect(pagesInstead([LATER])).toEqual([]);
  });

  // Fault: stock sent to Stock on hand, which for some of the people who can ask starts from the items again.
  it('under a limit stock leads to items, and sales to sales orders', () => {
    expect(pagesInstead(['item_stock', 'sales_to_ship'])).toEqual(['items', 'sales_orders']);
  });

  it('every link leads to a page that exists, and has words', () => {
    for (const [link, href] of Object.entries(ASK_PAGES)) expect(BUILT_PAGE_HREFS, link).toContain(href);
    expect(Object.keys(ASK_LINKS).sort()).toEqual(Object.keys(ASK_PAGES).sort());
  });

  it('the examples are exactly these', () => {
    expect(Object.values(ASK_TOPICS).map((t) => t.example)).toEqual(['What needs reordering?', 'How much do we have of ', 'What is on the way from our suppliers?', 'Which sales orders are still to ship?']);
  });

  // Faults: the check too wide, so that a real question is never sent; or too narrow, so that a space beats it.
  it('only the start of a question on its own is missing something', () => {
    for (const q of ['How much do we have of', 'How much do we have of ', '  How much do we have of\u00a0']) expect(missingFrom(q), q).toBe("Add the item's name or code.");
    for (const q of ['How much do we have of brackets', 'How much', '', 'What needs reordering?', 'What is on the way from our suppliers?', 'Which sales orders are still to ship?']) expect(missingFrom(q), q).toBeUndefined();
  });
});
