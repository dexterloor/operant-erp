import { readFileSync } from 'node:fs';
import path from 'node:path';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { StatusChip } from '@/components/ui/StatusChip';
import { PURCHASE_ORDER_STATUS } from '@/copy/purchasing';
import { INVOICE_STATUS, SALES_RETURN_CREDIT, SALES_STATUS } from '@/copy/sales';
import { color, statusChip } from '@/styles/tokens';
// @ts-expect-error — plain ESM script without type declarations
import { ratio } from '../scripts/contrast-lib.mjs';

// The colour of a record's status, from the tokens' status list. A status the list doesn't have would be shown in grey without
// anyone noticing, so the list is held to the values the server can send.
const SPEC = JSON.parse(readFileSync(path.resolve(__dirname, '../../contracts/openapi.json'), 'utf8')) as { components: { schemas: Record<string, { properties: { status?: { enum?: string[] } } }> } };
const served = (schema: string) => {
  const values = SPEC.components.schemas[schema]?.properties.status?.enum;
  if (values === undefined || values.length === 0) throw new Error(`The contract gives no status values for ${schema}.`);
  return [...values].sort();
};
const words = (copy: Readonly<Record<string, { label: string }>>) => Object.fromEntries(Object.entries(copy).map(([k, v]) => [k, v.label]));
const labels = (list: Readonly<Record<string, { label: string }>>) => words(list);

describe('the status list of the tokens', () => {
  it('has every status the server can send, and no other', () => {
    expect(Object.keys(statusChip.purchase_order).sort()).toEqual(served('PurchaseOrder'));
    expect(Object.keys(statusChip.sales_order).sort()).toEqual(served('SalesOrder'));
    // "Credited in full" is worked out from the served `credited_in_full`, not a status of its own.
    expect(Object.keys(statusChip.invoice).filter((k) => k !== 'credited_in_full').sort()).toEqual(served('Invoice'));
    expect(statusChip.invoice).toHaveProperty('credited_in_full');
    // A return has no served status: the app works out what is owed on it.
    expect(Object.keys(statusChip.sales_return).sort()).toEqual(Object.keys(SALES_RETURN_CREDIT).sort());
  });

  it('says the words the pages say', () => {
    expect(labels(statusChip.purchase_order)).toEqual(words(PURCHASE_ORDER_STATUS));
    expect(labels(statusChip.sales_order)).toEqual(words(SALES_STATUS));
    const { unpaid, credited, ...rest } = words(INVOICE_STATUS);
    expect(labels(statusChip.invoice)).toEqual({ ...rest, issued: unpaid, credited_in_full: credited });
    expect(labels(statusChip.sales_return)).toEqual(words(SALES_RETURN_CREDIT));
  });

  it('every tone it uses can be read in both themes, on its own ground', () => {
    const tones = new Set<'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'violet'>([statusChip.purchase_order, statusChip.sales_order, statusChip.invoice, statusChip.sales_return].flatMap((l) => Object.values(l).map((c) => c.tone)));
    expect(tones.size).toBeGreaterThan(4);
    for (const theme of ['light', 'dark'] as const) for (const tone of tones) expect(ratio(color[theme][tone]['subtle-fg'], color[theme][tone]['subtle-bg']), `${theme} ${tone}`).toBeGreaterThanOrEqual(4.5);
  });
});

describe('StatusChip', () => {
  it.each([
    ['purchase_order', 'received', 'success'],
    ['sales_order', 'partially_fulfilled', 'warning'],
    ['invoice', 'overdue', 'danger'],
    ['invoice', 'credited_in_full', 'violet'],
    ['sales_return', 'toCredit', 'info'],
  ] as const)('%s, %s: the word, in the tone %s', (of, status, tone) => {
    render(<StatusChip of={statusChip[of]} status={status}>The word</StatusChip>);
    expect(screen.getByText('The word').parentElement!.className).toMatch(new RegExp(`_${tone}_`));
  });

  it('a status newer than this app keeps its word, in grey', () => {
    render(<StatusChip of={statusChip.invoice} status="toString">Something new</StatusChip>);
    expect(screen.getByText('Something new').parentElement!.className).toMatch(/_neutral_/);
  });

  // The four record pages with a status; the word stays inside the chip.
  it.each([
    ['purchase-orders/[id]/PurchaseOrderPage.tsx', '<StatusChip of={statusChip.purchase_order} status={s}>{statusLabel(s)}</StatusChip>'],
    ['sales-orders/[id]/SalesOrderPage.tsx', '<StatusChip of={statusChip.sales_order} status={s}>{salesStatusLabel(s)}</StatusChip>'],
    ['invoices/[id]/InvoicePage.tsx', "<StatusChip of={statusChip.invoice} status={key === 'credited' ? 'credited_in_full' : invoice.status}>{invoiceStatusLabel(key, invoice.status)}</StatusChip>"],
    ['sales-returns/[id]/ReturnPage.tsx', '<StatusChip of={statusChip.sales_return} status={key}>{returnCreditLabel(key)}</StatusChip>'],
  ])('%s shows its status in it', (file, chip) => {
    const source = readFileSync(path.resolve(__dirname, '../src/app/(app)', file), 'utf8');
    expect(source).toContain(chip);
    expect(source).not.toMatch(/<Chip>/);
  });
});
