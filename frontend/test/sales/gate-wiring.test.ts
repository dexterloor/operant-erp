import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { gateCode, viewerMay } from '@/lib/bff/surface';
import { BUILT_PAGE_HREFS } from '@/lib/routes';
import { BUILT_TARGET_PAGES } from '@/lib/sales/arrival';
import { RECORD_RETURN_GATES } from '@/lib/sales/returns';
import { CANCEL_GATES, CONFIRM_GATES, CREATE_ORDER_GATES, FULFIL_GATES, LINE_ADD_GATES, LINE_DELETE_GATES, LINE_EDIT_GATES, LINE_RESTORE_GATES, DELETE_GATES, ORDER_EDIT_GATES, ORDER_GATES, RESTORE_GATES, SHIPMENT_GATES } from '@/lib/sales/results';
import { readSourceTree } from '../sourceTree';

/** The text of every .ts and .tsx file under src/app, read once while this file loads (FE-R41). */
const APP_SOURCES: readonly string[] = readSourceTree('app').filter((f) => /\.(ts|tsx)$/.test(f.file)).map((f) => f.source);

// Sales S-1a: the fulfil page and the queue's row links gate on FULFIL_GATES through `viewerMay` (and ST-4b names the
// failed gate through `gateCode`). Both read the client projection, so every gate operation must be wired there, or the
// fulfil page and the whole queue page throw for every viewer. Unmocked on purpose. (It found the gap at S-1a: GetPickList was
// not wired, so both helpers threw; it was then added to scripts/api-surface.client-ops.json.)
describe('FULFIL_GATES are readable by the gate helpers the pages use', () => {
  for (const operation of FULFIL_GATES) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing`, () => {
      expect(() => viewerMay(operation, ['fulfilment.view', 'inventory_item.view'])).not.toThrow();
      expect(() => gateCode(operation)).not.toThrow();
    });
  }
});

// Commit RED L-3: the back link's other targets gate on operations that are NOT wired today (GetSalesOrder, ListFulfilments,
// GetFulfilment); each call sits behind its target's built flag, which is false. The commit that flips a flag wires the
// operations it gates in the same commit, or this goes red (the same defect `GetPickList` had, as a named test).
const BACK_TARGET_GATES: readonly (readonly [string, boolean, readonly string[]])[] = [
  ['order', BUILT_TARGET_PAGES.order, ORDER_GATES],
  ['shipment', BUILT_TARGET_PAGES.shipment, ['GetFulfilment']],
  ['fulfilments', BUILT_PAGE_HREFS.includes('/fulfilments'), ['ListFulfilments']],
];
const isWired = (operation: string) => {
  try {
    viewerMay(operation, []);
    return true;
  } catch {
    return false;
  }
};
describe('the back link’s target gates are wired whenever their target is built (commit RED L-3)', () => {
  for (const [target, built, operations] of BACK_TARGET_GATES) {
    it(`${target}: each gate operation is wired, or the target's built flag is false`, () => {
      for (const operation of operations) expect(isWired(operation) || !built, `${operation}: wire it in the commit that flips its flag (${target})`).toBe(true);
      if (built) for (const operation of operations) expect(() => viewerMay(operation, [])).not.toThrow();
    });
  }
});

// Shipments F-1a test 4 (f1-fe-lead-design.md D-8): both shipment targets are built from this slice, so ListFulfilments and
// GetFulfilment are wired (the cases above then run with their flags true), and SHIPMENT_GATES is readable.
describe('Shipments F-1a test 4 — the shipment targets are built and their gates wired', () => {
  it('both flags are true, and ListFulfilments and every SHIPMENT_GATES operation answer viewerMay and gateCode', () => {
    expect(BUILT_TARGET_PAGES.shipment).toBe(true);
    expect(BUILT_PAGE_HREFS).toContain('/fulfilments');
    for (const operation of ['ListFulfilments', ...SHIPMENT_GATES]) {
      expect(isWired(operation), operation).toBe(true);
      expect(gateCode(operation), operation).not.toBeNull();
    }
  });
});

// Shipments F-1a test 34a (D-5′): the shipment page's Pick list link shows for `!canOpenOrder && FULFIL_GATES.every`, and that
// is only safe as written while every viewer the shipment page admits is one the pick page would also admit.
describe('Shipments F-1a test 34a — FULFIL_GATES and SHIPMENT_GATES require the same permission codes', () => {
  it('the two gate sets name the same codes', () => {
    const codes = (ops: readonly string[]) => [...new Set(ops.map((o) => gateCode(o)))].sort();
    expect(codes(SHIPMENT_GATES), 'the shipment page now admits a viewer the pick page refuses: give 34b a seat that passes SHIPMENT_GATES but fails FULFIL_GATES and assert showPickListLink is false for it').toEqual(codes(FULFIL_GATES));
  });
});

// Sales S-2 (final check F-2: wire exactly what the browser calls or a gate names, `surface.ts:9-11`): one case per wired
// operation an S-2 gate names. GetSalesOrder: ORDER_GATES on the order page, the list's row links and the fulfil page's
// `canOrder`. ListSalesOrders: the list page's gate and the fulfil not-found's `canSalesOrders` (B-1). ListSalesOrderLines:
// the order page's gate on the lines read and the lines section's ST-4c label (`gateCode`). CreateFulfilment (Ship vs Pick
// list, key 42 / 42b) is wired since S-1b. Each would throw for every viewer if it were not wired.
describe('S-2 gates are readable by the gate helpers the pages use (F-2)', () => {
  for (const operation of ['GetSalesOrder', 'ListSalesOrders', 'ListSalesOrderLines', 'CreateFulfilment'] as const) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing`, () => {
      expect(() => viewerMay(operation, ['sales_order.view', 'inventory_item.view'])).not.toThrow();
      expect(() => gateCode(operation)).not.toThrow();
      expect(gateCode(operation)).not.toBeNull();
    });
  }
});

// Sales S-3 (F-2's rule: wire exactly what the browser calls or a gate names): the create page's gates and the list's
// `canCreate` (CREATE_ORDER_GATES), and key 48's link gate (CreateCustomerAddress, GetCustomer). CreateSalesOrder is wired
// by S-3 (the browser calls it); the others were wired by their own families. Each would throw for every viewer if not.
describe('S-3 gates are readable by the gate helpers the pages use', () => {
  for (const operation of [...CREATE_ORDER_GATES, 'CreateCustomerAddress', 'GetCustomer'] as const) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing`, () => {
      expect(() => viewerMay(operation, ['sales_order.view', 'sales_order.create'])).not.toThrow();
      expect(gateCode(operation)).not.toBeNull();
    });
  }

  it('CreateSalesOrder is gated on sales_order.create alone (the contract)', () => {
    expect(gateCode('CreateSalesOrder')).toBe('sales_order.create');
    expect(viewerMay('CreateSalesOrder', ['sales_order.create'])).toBe(true);
    expect(viewerMay('CreateSalesOrder', ['sales_order.view'])).toBe(false);
  });
});

// Sales S-4a (s4a-fe-lead-confirms.md Revision 1 — FINAL F-1 D-1, L-2): the order page's editor shows only for a viewer
// passing ORDER_EDIT_GATES, read on the server through `viewerMay`, and the editor names its lost permissions through
// `gateCode`. UpdateSalesOrder is wired by S-4a (the browser calls it); the three reads were wired by their own families.
// Each would throw for every viewer if it were not wired.
describe('S-4a: ORDER_EDIT_GATES are readable by the gate helpers the order page uses (D-1)', () => {
  for (const operation of ORDER_EDIT_GATES) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing, gateCode non-null`, () => {
      expect(() => viewerMay(operation, ['sales_order.view', 'sales_order.edit'])).not.toThrow();
      expect(() => gateCode(operation)).not.toThrow();
      expect(gateCode(operation)).not.toBeNull();
    });
  }

  it('UpdateSalesOrder is gated on its one served code, sales_order.edit (re-derived from contracts/api-surface.json)', () => {
    expect(gateCode('UpdateSalesOrder')).toBe('sales_order.edit');
    expect(viewerMay('UpdateSalesOrder', ['sales_order.edit'])).toBe(true);
    expect(viewerMay('UpdateSalesOrder', ['sales_order.view'])).toBe(false);
  });
});

// Sales S-4b1 (s4b-fe-lead-confirms.md Revision 1 — FINAL F-2 items 2, 16; G-15, G-16; tests T-1, T-26, T-33). The draft
// order's line actions decide from LINE_ADD_GATES / LINE_EDIT_GATES alone, on the server. Each constant is pinned as a
// LITERAL array (dropping `ListItems` from Add's is page-equivalent: the page would still show Add line, so only this pin
// sees it), and each flag's initialiser in `[id]/page.tsx` names exactly its own constant (M-3: a swap is evidence here).
const LINE_GATE_FLAGS = [
  ['canAddLine', 'LINE_ADD_GATES'],
  ['canEditLine', 'LINE_EDIT_GATES'],
] as const;
const ORDER_PAGE_FILE = 'src/app/(app)/sales-orders/[id]/page.tsx';

/** Each `const <flag> = …;` initialiser in `source`, by flag name. */
function flagInitialisers(source: string): Map<string, string> {
  const found = new Map<string, string>();
  for (const [flag] of LINE_GATE_FLAGS) {
    const m = new RegExp(`const ${flag}\\s*=([^;]*);`).exec(source);
    if (m) found.set(flag, m[1]!);
  }
  return found;
}
/** What is wrong with the flags' wiring: a flag missing, not naming its own constant, or naming another line constant. */
function flagDefects(source: string): string[] {
  const inits = flagInitialisers(source);
  const defects: string[] = [];
  for (const [flag, own] of LINE_GATE_FLAGS) {
    const init = inits.get(flag);
    if (init === undefined) {
      defects.push(`${flag}: no initialiser`);
      continue;
    }
    if (!new RegExp(`\\b${own}\\b`).test(init)) defects.push(`${flag}: does not name ${own}`);
    for (const other of init.match(/\bLINE_[A-Z]+_GATES\b/g) ?? []) if (other !== own) defects.push(`${flag}: names ${other}`);
  }
  return defects;
}

describe('S-4b1: the line gate constants are the literal arrays, and each flag reads its own (T-1, G-15)', () => {
  it('LINE_ADD_GATES and LINE_EDIT_GATES equal their literal arrays (M-1 drop ListItems → red)', () => {
    expect([...LINE_ADD_GATES]).toEqual(['CreateSalesOrderLine', 'ListItems']);
    expect([...LINE_EDIT_GATES]).toEqual(['UpdateSalesOrderLine']);
  });

  it('each flag initialiser in [id]/page.tsx names exactly its own constant (M-1b canEditLine from LINE_ADD_GATES → red)', () => {
    const source = readFileSync(join(process.cwd(), ORDER_PAGE_FILE), 'utf8');
    expect(flagInitialisers(source).size, 'both flags found (not vacuous)').toBe(LINE_GATE_FLAGS.length);
    expect(flagDefects(source)).toEqual([]);
    // Planted swap, inside the same test: the check sees it.
    const swapped = source.replace(/const canEditLine\s*=\s*LINE_EDIT_GATES/, 'const canEditLine = LINE_ADD_GATES');
    expect(swapped).not.toBe(source);
    expect(flagDefects(swapped)).toEqual(['canEditLine: does not name LINE_EDIT_GATES', 'canEditLine: names LINE_ADD_GATES']);
  });

  for (const operation of [...LINE_ADD_GATES, ...LINE_EDIT_GATES]) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer without throwing, gateCode non-null`, () => {
      expect(() => viewerMay(operation, ['sales_order.edit', 'inventory_item.view'])).not.toThrow();
      expect(gateCode(operation)).not.toBeNull();
    });
  }

  it('the two line writes are gated on sales_order.edit alone (the contract)', () => {
    for (const operation of ['CreateSalesOrderLine', 'UpdateSalesOrderLine']) {
      expect(gateCode(operation)).toBe('sales_order.edit');
      expect(viewerMay(operation, ['sales_order.edit'])).toBe(true);
      expect(viewerMay(operation, ['sales_order.view'])).toBe(false);
    }
  });
});

// T-33 (F-2 item 2's premise): one flag per line action is sound only while the four line writes carry EQUAL codes in the
// served contract. If the server ever splits them (say a `sales_order_line.delete`), this goes red and the flags are re-cut.
const LINE_WRITES = ['CreateSalesOrderLine', 'UpdateSalesOrderLine', 'DeleteSalesOrderLine', 'RestoreSalesOrderLine'] as const;
type Surface = { operations: Record<string, { permission: { kind: string; codes: string[] } }> };
function lineWriteCodeDefects(surface: Surface): string[] {
  const shapes = LINE_WRITES.map((op) => {
    const p = surface.operations[op]?.permission;
    return p ? `${p.kind}:${[...p.codes].sort().join(',')}` : 'missing';
  });
  return shapes.every((s) => s === shapes[0] && s !== 'missing') ? [] : LINE_WRITES.map((op, i) => `${op} ${shapes[i]}`);
}
describe('S-4b1: the four line writes carry equal codes in contracts/api-surface.json (T-33)', () => {
  const surface = JSON.parse(readFileSync(join(process.cwd(), '..', 'contracts', 'api-surface.json'), 'utf8')) as Surface;

  it('all four are all_of [sales_order.edit]', () => {
    expect(lineWriteCodeDefects(surface)).toEqual([]);
    expect(surface.operations.CreateSalesOrderLine!.permission).toEqual({ kind: 'all_of', codes: ['sales_order.edit'] });
  });

  it('a copy of the surface with one code changed goes red (the planted control)', () => {
    const copy = structuredClone(surface);
    copy.operations.DeleteSalesOrderLine!.permission.codes = ['sales_order_line.delete'];
    expect(lineWriteCodeDefects(copy)).toContain('DeleteSalesOrderLine all_of:sales_order_line.delete');
  });
});

// G-16 / T-26 (D-12) was a tripwire: once ConfirmSalesOrder was wired for the browser, the sales order page had to name the
// two purchasing guards (`dirtyLines`, `linesHiddenDirty`). Sales S-5a wired it and built both guards, so the tripwire is
// REMOVED as designed (s5-fe-lead-design.md F-7, R-12): the behaviour is now held by `test/sales/sales-order-confirm.test.tsx`
// T-8, T-8b and T-9a…T-9d (Confirm order unavailable with its reason while a line row, the hidden lines or the header hold a
// change not saved), which a name check could never prove.

// Sales S-4b2 (s4b-fe-lead-confirms.md FINAL F-3 item 1; G-15; T-1′): Delete line and Restore line (with Deleted lines) decide
// from LINE_DELETE_GATES / LINE_RESTORE_GATES alone, each pinned as a literal; each flag's initialiser names its own constant.
describe('S-4b2: the delete and restore gate constants are the literal arrays, and each flag reads its own (T-1′, G-15)', () => {
  const FLAGS = [
    ['canDeleteLine', 'LINE_DELETE_GATES'],
    ['canRestoreLine', 'LINE_RESTORE_GATES'],
  ] as const;
  const defects = (source: string): string[] =>
    FLAGS.flatMap(([flag, own]) => {
      const m = new RegExp(`const ${flag}\\s*=([^;]*);`).exec(source);
      if (m === null) return [`${flag}: no initialiser`];
      const init = m[1]!;
      return [...(new RegExp(`\\b${own}\\b`).test(init) ? [] : [`${flag}: does not name ${own}`]), ...(init.match(/\bLINE_[A-Z]+_GATES\b/g) ?? []).filter((o) => o !== own).map((o) => `${flag}: names ${o}`)];
    });

  it('LINE_DELETE_GATES and LINE_RESTORE_GATES equal their literal arrays', () => {
    expect([...LINE_DELETE_GATES]).toEqual(['DeleteSalesOrderLine']);
    expect([...LINE_RESTORE_GATES]).toEqual(['RestoreSalesOrderLine']);
  });

  it('canDeleteLine / canRestoreLine name exactly their own constants (M-1c canRestoreLine from LINE_DELETE_GATES → red)', () => {
    const source = readFileSync(join(process.cwd(), ORDER_PAGE_FILE), 'utf8');
    expect(defects(source)).toEqual([]);
    const swapped = source.replace(/const canRestoreLine\s*=\s*LINE_RESTORE_GATES/, 'const canRestoreLine = LINE_DELETE_GATES');
    expect(swapped).not.toBe(source);
    expect(defects(swapped)).toEqual(['canRestoreLine: does not name LINE_RESTORE_GATES', 'canRestoreLine: names LINE_DELETE_GATES']);
  });

  for (const operation of [...LINE_DELETE_GATES, ...LINE_RESTORE_GATES]) {
    it(`viewerMay('${operation}') and gateCode('${operation}') answer, gated on sales_order.edit alone`, () => {
      expect(gateCode(operation)).toBe('sales_order.edit');
      expect(viewerMay(operation, ['sales_order.edit'])).toBe(true);
      expect(viewerMay(operation, ['sales_order.view'])).toBe(false);
    });
  }
});

// Sales S-5b (s5-fe-lead-design.md Revision 1 — FINAL F-1, F-7 tests 1–2): Cancel order decides from CANCEL_GATES alone, on
// the server (`canCancel`, permission-only; the browser adds the committed status). The constant is pinned as a literal; the
// flag's initialiser names exactly its own constant and no other `*_GATES` (T-1b). The operation is wired for the browser
// (the dialog's `gateCode`) and gated on sales_order.cancel alone in the served contract (T-2b).
describe('S-5b: CANCEL_GATES is the literal array, and canCancel reads it alone (T-1b)', () => {
  const defects = (source: string): string[] => {
    const m = /const canCancel\s*=([^;]*);/.exec(source);
    if (m === null) return ['canCancel: no initialiser'];
    const init = m[1]!;
    return [...(/\bCANCEL_GATES\b/.test(init) ? [] : ['canCancel: does not name CANCEL_GATES']), ...(init.match(/\b[A-Z_]+_GATES\b/g) ?? []).filter((o) => o !== 'CANCEL_GATES').map((o) => `canCancel: names ${o}`)];
  };

  it('CANCEL_GATES equals its literal array', () => {
    expect([...CANCEL_GATES]).toEqual(['CancelSalesOrder']);
  });

  it('canCancel names exactly CANCEL_GATES (plant: canCancel from LINE_EDIT_GATES → red)', () => {
    const source = readFileSync(join(process.cwd(), ORDER_PAGE_FILE), 'utf8');
    expect(defects(source)).toEqual([]);
    const swapped = source.replace(/const canCancel\s*=\s*CANCEL_GATES/, 'const canCancel = LINE_EDIT_GATES');
    expect(swapped).not.toBe(source);
    expect(defects(swapped)).toEqual(['canCancel: does not name CANCEL_GATES', 'canCancel: names LINE_EDIT_GATES']);
  });
});

type CancelSurface = { operations: Record<string, { permission: { kind: string; codes: string[] }; idempotency_key_required?: boolean }> };
/** What is wrong with CancelSalesOrder's served gate: anything other than all_of [sales_order.cancel]. */
function cancelCodeDefects(surface: CancelSurface): string[] {
  const p = surface.operations.CancelSalesOrder?.permission;
  if (p === undefined) return ['CancelSalesOrder: missing'];
  return p.kind === 'all_of' && p.codes.length === 1 && p.codes[0] === 'sales_order.cancel' ? [] : [`CancelSalesOrder: ${p.kind}:${p.codes.join(',')}`];
}
describe('S-5b: CancelSalesOrder is wired and gated on sales_order.cancel alone (T-2b)', () => {
  const surface = JSON.parse(readFileSync(join(process.cwd(), '..', 'contracts', 'api-surface.json'), 'utf8')) as CancelSurface;

  it('the served contract says all_of [sales_order.cancel]; the browser helpers agree; a view-only seat may not', () => {
    expect(cancelCodeDefects(surface)).toEqual([]);
    expect(gateCode('CancelSalesOrder')).toBe('sales_order.cancel');
    expect(viewerMay('CancelSalesOrder', ['sales_order.cancel'])).toBe(true);
    expect(viewerMay('CancelSalesOrder', ['sales_order.view'])).toBe(false);
    expect(viewerMay('CancelSalesOrder', ['sales_order.view', 'sales_order.edit', 'sales_order.confirm'])).toBe(false);
  });

  it('a copy of the surface with the code changed goes red (the planted control)', () => {
    const copy = structuredClone(surface);
    copy.operations.CancelSalesOrder!.permission.codes = ['sales_order.edit'];
    expect(cancelCodeDefects(copy)).toEqual(['CancelSalesOrder: all_of:sales_order.edit']);
  });
});

// Sales S-5a (s5-fe-lead-design.md Revision 1 — FINAL F-1, F-7 tests 1–2): Confirm order decides from CONFIRM_GATES alone, on
// the server (`canConfirm`, permission-only; the browser adds the committed status: a live draft). The constant is pinned as a
// literal; the flag's initialiser names exactly its own constant and no other `*_GATES` (T-1a). The operation is wired for the
// browser and gated on sales_order.confirm alone in the served contract (T-2a).
describe('S-5a: CONFIRM_GATES is the literal array, and canConfirm reads it alone (T-1a)', () => {
  const defects = (source: string): string[] => {
    const m = /const canConfirm\s*=([^;]*);/.exec(source);
    if (m === null) return ['canConfirm: no initialiser'];
    const init = m[1]!;
    return [...(/\bCONFIRM_GATES\b/.test(init) ? [] : ['canConfirm: does not name CONFIRM_GATES']), ...(init.match(/\b[A-Z_]+_GATES\b/g) ?? []).filter((o) => o !== 'CONFIRM_GATES').map((o) => `canConfirm: names ${o}`)];
  };

  it('CONFIRM_GATES equals its literal array', () => {
    expect([...CONFIRM_GATES]).toEqual(['ConfirmSalesOrder']);
  });

  it('canConfirm names exactly CONFIRM_GATES (plant: canConfirm from LINE_EDIT_GATES → red)', () => {
    const source = readFileSync(join(process.cwd(), ORDER_PAGE_FILE), 'utf8');
    expect(defects(source)).toEqual([]);
    const swapped = source.replace(/const canConfirm\s*=\s*CONFIRM_GATES/, 'const canConfirm = LINE_EDIT_GATES');
    expect(swapped).not.toBe(source);
    expect(defects(swapped)).toEqual(['canConfirm: does not name CONFIRM_GATES', 'canConfirm: names LINE_EDIT_GATES']);
  });
});

/** What is wrong with ConfirmSalesOrder's served gate: anything other than all_of [sales_order.confirm]. */
function confirmCodeDefects(surface: CancelSurface): string[] {
  const p = surface.operations.ConfirmSalesOrder?.permission;
  if (p === undefined) return ['ConfirmSalesOrder: missing'];
  return p.kind === 'all_of' && p.codes.length === 1 && p.codes[0] === 'sales_order.confirm' ? [] : [`ConfirmSalesOrder: ${p.kind}:${p.codes.join(',')}`];
}
describe('S-5a: ConfirmSalesOrder is wired and gated on sales_order.confirm alone (T-2a)', () => {
  const surface = JSON.parse(readFileSync(join(process.cwd(), '..', 'contracts', 'api-surface.json'), 'utf8')) as CancelSurface;

  it('the served contract says all_of [sales_order.confirm]; the browser helpers agree; a view-only or edit-only seat may not', () => {
    expect(confirmCodeDefects(surface)).toEqual([]);
    expect(gateCode('ConfirmSalesOrder')).toBe('sales_order.confirm');
    expect(viewerMay('ConfirmSalesOrder', ['sales_order.confirm'])).toBe(true);
    expect(viewerMay('ConfirmSalesOrder', ['sales_order.view'])).toBe(false);
    expect(viewerMay('ConfirmSalesOrder', ['sales_order.view', 'sales_order.edit', 'sales_order.cancel'])).toBe(false);
  });

  it('a copy of the surface with the code changed goes red (the planted control)', () => {
    const copy = structuredClone(surface);
    copy.operations.ConfirmSalesOrder!.permission.codes = ['sales_order.edit'];
    expect(confirmCodeDefects(copy)).toEqual(['ConfirmSalesOrder: all_of:sales_order.edit']);
  });
});

// Sales S-6a (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-9 T-A1, T-A2): Restore order decides from RESTORE_GATES alone, on
// the server (`canRestore`, permission-only; the browser adds the committed state: a deleted draft). The constant is pinned as a
// literal and the flag's initialiser names exactly its own constant (own assertion; the shipped LINE_*_GATES check is not
// widened, RED L-6). The operation is wired for the browser and gated on sales_order.delete alone in the served contract.
describe('S-6a: RESTORE_GATES is the literal array, and canRestore reads it alone (T-A1)', () => {
  const defects = (source: string): string[] => {
    const m = /const canRestore\s*=([^;]*);/.exec(source);
    if (m === null) return ['canRestore: no initialiser'];
    const init = m[1]!;
    return [...(/\bRESTORE_GATES\b/.test(init) ? [] : ['canRestore: does not name RESTORE_GATES']), ...(init.match(/\b[A-Z_]+_GATES\b/g) ?? []).filter((o) => o !== 'RESTORE_GATES').map((o) => `canRestore: names ${o}`)];
  };

  it('RESTORE_GATES equals its literal array', () => {
    expect([...RESTORE_GATES]).toEqual(['RestoreSalesOrder']);
  });

  it('canRestore names exactly RESTORE_GATES (plant: canRestore from CANCEL_GATES → red)', () => {
    const source = readFileSync(join(process.cwd(), ORDER_PAGE_FILE), 'utf8');
    expect(defects(source)).toEqual([]);
    const swapped = source.replace(/const canRestore\s*=\s*RESTORE_GATES/, 'const canRestore = CANCEL_GATES');
    expect(swapped).not.toBe(source);
    expect(defects(swapped)).toEqual(['canRestore: does not name RESTORE_GATES', 'canRestore: names CANCEL_GATES']);
  });
});

/** What is wrong with RestoreSalesOrder's served gate: anything other than all_of [sales_order.delete]. */
function restoreCodeDefects(surface: CancelSurface): string[] {
  const p = surface.operations.RestoreSalesOrder?.permission;
  if (p === undefined) return ['RestoreSalesOrder: missing'];
  return p.kind === 'all_of' && p.codes.length === 1 && p.codes[0] === 'sales_order.delete' ? [] : [`RestoreSalesOrder: ${p.kind}:${p.codes.join(',')}`];
}
describe('S-6a: RestoreSalesOrder is wired and gated on sales_order.delete alone (T-A2)', () => {
  const surface = JSON.parse(readFileSync(join(process.cwd(), '..', 'contracts', 'api-surface.json'), 'utf8')) as CancelSurface;

  it('the served contract says all_of [sales_order.delete]; the browser helpers agree; a view-only or edit-only seat may not', () => {
    expect(restoreCodeDefects(surface)).toEqual([]);
    expect(gateCode('RestoreSalesOrder')).toBe('sales_order.delete');
    expect(viewerMay('RestoreSalesOrder', ['sales_order.delete'])).toBe(true);
    expect(viewerMay('RestoreSalesOrder', ['sales_order.view'])).toBe(false);
    expect(viewerMay('RestoreSalesOrder', ['sales_order.view', 'sales_order.edit', 'sales_order.cancel', 'sales_order.confirm'])).toBe(false);
  });

  it('a copy of the surface with the code changed goes red (the planted control)', () => {
    const copy = structuredClone(surface);
    copy.operations.RestoreSalesOrder!.permission.codes = ['sales_order.edit'];
    expect(restoreCodeDefects(copy)).toEqual(['RestoreSalesOrder: all_of:sales_order.edit']);
  });
});

// Sales S-6b (s6-fe-lead-design.md Revision 1 — FINAL R1-3, R1-9 T-B1, T-B2): Delete order decides from DELETE_GATES alone, on the
// server (`canDelete`, permission-only; the browser adds the committed state: a live draft not deleted here). The constant is
// pinned as a literal and the flag's initialiser names exactly its own constant (own assertion, the T-A1 shape). The operation is
// wired for the browser and gated on sales_order.delete alone in the served contract.
describe('S-6b: DELETE_GATES is the literal array, and canDelete reads it alone (T-B1)', () => {
  const defects = (source: string): string[] => {
    const m = /const canDelete\s*=([^;]*);/.exec(source);
    if (m === null) return ['canDelete: no initialiser'];
    const init = m[1]!;
    return [...(/\bDELETE_GATES\b/.test(init) ? [] : ['canDelete: does not name DELETE_GATES']), ...(init.match(/\b[A-Z_]+_GATES\b/g) ?? []).filter((o) => o !== 'DELETE_GATES').map((o) => `canDelete: names ${o}`)];
  };

  it('DELETE_GATES equals its literal array', () => {
    expect([...DELETE_GATES]).toEqual(['DeleteSalesOrder']);
  });

  it('canDelete names exactly DELETE_GATES (plant: canDelete from RESTORE_GATES → red)', () => {
    const source = readFileSync(join(process.cwd(), ORDER_PAGE_FILE), 'utf8');
    expect(defects(source)).toEqual([]);
    const swapped = source.replace(/const canDelete\s*=\s*DELETE_GATES/, 'const canDelete = RESTORE_GATES');
    expect(swapped).not.toBe(source);
    expect(defects(swapped)).toEqual(['canDelete: does not name DELETE_GATES', 'canDelete: names RESTORE_GATES']);
  });
});

/** What is wrong with DeleteSalesOrder's served gate: anything other than all_of [sales_order.delete]. */
function deleteCodeDefects(surface: CancelSurface): string[] {
  const p = surface.operations.DeleteSalesOrder?.permission;
  if (p === undefined) return ['DeleteSalesOrder: missing'];
  return p.kind === 'all_of' && p.codes.length === 1 && p.codes[0] === 'sales_order.delete' ? [] : [`DeleteSalesOrder: ${p.kind}:${p.codes.join(',')}`];
}
describe('S-6b: DeleteSalesOrder is wired and gated on sales_order.delete alone (T-B2)', () => {
  const surface = JSON.parse(readFileSync(join(process.cwd(), '..', 'contracts', 'api-surface.json'), 'utf8')) as CancelSurface;

  it('the served contract says all_of [sales_order.delete]; the browser helpers agree; a view-only or edit-only seat may not', () => {
    expect(deleteCodeDefects(surface)).toEqual([]);
    expect(gateCode('DeleteSalesOrder')).toBe('sales_order.delete');
    expect(viewerMay('DeleteSalesOrder', ['sales_order.delete'])).toBe(true);
    expect(viewerMay('DeleteSalesOrder', ['sales_order.view'])).toBe(false);
    expect(viewerMay('DeleteSalesOrder', ['sales_order.view', 'sales_order.edit', 'sales_order.cancel', 'sales_order.confirm'])).toBe(false);
  });

  it('a copy of the surface with the code changed goes red (the planted control)', () => {
    const copy = structuredClone(surface);
    copy.operations.DeleteSalesOrder!.permission.codes = ['sales_order.edit'];
    expect(deleteCodeDefects(copy)).toEqual(['DeleteSalesOrder: all_of:sales_order.edit']);
  });
});

// Invoices F-2a test 2 (f2-fe-lead-design.md §9, §5.1): `viewerMay` throws on an operation the client projection does not
// carry, so every operation a page or island under src/app names through a literal `viewerMay('…')` must be wired in
// scripts/api-surface.client-ops.json in the same commit. The invoice pages name ListInvoices, GetInvoice, ListInvoiceLines
// (through the gate constants), GetCustomer and GetItem. The limit: an operation named through a variable is not seen here
// (the gate sets are checked by name below and in test/sales/invoices.test.ts).
const CLIENT_OPS: readonly string[] = JSON.parse(readFileSync(join(__dirname, '../../scripts/api-surface.client-ops.json'), 'utf8')) as string[];
const literalViewerMayOps = (sources: readonly string[]) => [...new Set(sources.flatMap((s) => [...s.matchAll(/\bviewerMay\(\s*'([A-Za-z]+)'/g)].map((m) => m[1]!)))].sort();
const unwiredOf = (sources: readonly string[]) => literalViewerMayOps(sources).filter((op) => !CLIENT_OPS.includes(op));
describe('Invoices F-2a test 2 — every operation a page names through viewerMay is wired', () => {
  it('no literal viewerMay operation under src/app is missing from client-ops; the invoice gates are wired', () => {
    const sources = APP_SOURCES;
    // Positive control: the scan sees the invoice pages' own literal calls.
    expect(literalViewerMayOps(sources)).toEqual(expect.arrayContaining(['GetCustomer', 'GetItem', 'ListFulfilments']));
    expect(unwiredOf(sources)).toEqual([]);
    for (const operation of ['ListInvoices', 'GetInvoice', 'ListInvoiceLines']) {
      expect(isWired(operation), operation).toBe(true);
      expect(gateCode(operation), operation).toBe('invoice.view');
    }
  });
  // Invoices F-2c moved this plant: PayInvoice is wired from F-2c, so the unwired operation planted was VoidInvoice (F-2d).
  // Invoices F-2d moved it again: VoidInvoice is wired from F-2d, so the unwired operation planted is IssueCreditNote (no
  // client page uses it yet). Credit family F-3d moved it once more: IssueCreditNote is wired from F-3d, so the unwired
  // operation planted was IssueAdjustmentCreditNote. Credit without a return wired that one, so it was CreateBulkArchival. Bulk
  // delete on the lists wired that one, so it was CreateBulkRoleAssignment. Giving
  // a role to several people from the Users list wired that one, so it is now GetRoleGrantProposal (no screen reads one by itself).
  it('plant: a page naming GetRoleGrantProposal (unwired) through viewerMay is red', () => {
    expect(unwiredOf([...APP_SOURCES, "export const canOpen = viewerMay('GetRoleGrantProposal', codes);"])).toEqual(['GetRoleGrantProposal']);
    expect(isWired('GetRoleGrantProposal')).toBe(false);
  });
});

// Invoices F-2b (f2-fe-lead-design.md D-6, D-10): the shipment page names IssueInvoice and ListInvoices through viewerMay;
// IssueInvoice is wired from this slice and gated on invoice.issue alone (canIssue reads it, never a role).
describe('Invoices F-2b — IssueInvoice is wired and gated on invoice.issue alone', () => {
  // Plant: drop IssueInvoice from scripts/api-surface.client-ops.json (and regenerate) → red (the page's viewerMay throws).
  it('IssueInvoice answers viewerMay and gateCode; its code is invoice.issue; only a holder of that code may use it', () => {
    expect(isWired('IssueInvoice')).toBe(true);
    expect(gateCode('IssueInvoice')).toBe('invoice.issue');
    expect(viewerMay('IssueInvoice', ['invoice.issue'])).toBe(true);
    expect(viewerMay('IssueInvoice', ['invoice.view', 'fulfilment.view', 'invoice.pay', 'invoice.void'])).toBe(false);
  });
});

// Invoices F-2c (f2-fe-lead-design.md D-8 as replaced by R-3, D-10; R-13 "gate-wiring + 2"): the invoice page names
// PayInvoice and ReverseInvoicePayment through viewerMay; both are wired from this slice and gated on invoice.pay alone
// (canPay / canReverse read them, never a role). Plant: drop either from scripts/api-surface.client-ops.json (and
// regenerate) → red (the page's viewerMay throws).
describe('Invoices F-2c — PayInvoice and ReverseInvoicePayment are wired and gated on invoice.pay alone', () => {
  it('each answers viewerMay and gateCode; its code is invoice.pay; only a holder of that code may use it', () => {
    for (const operation of ['PayInvoice', 'ReverseInvoicePayment']) {
      expect(isWired(operation), operation).toBe(true);
      expect(gateCode(operation), operation).toBe('invoice.pay');
      expect(viewerMay(operation, ['invoice.pay']), operation).toBe(true);
      expect(viewerMay(operation, ['invoice.view', 'invoice.issue', 'invoice.void', 'fulfilment.view']), operation).toBe(false);
    }
  });
});

// Invoices F-2d (f2-fe-lead-design.md D-8 as replaced by R-3, D-10; R-13): the invoice page names VoidInvoice through
// viewerMay; it is wired from this slice and gated on invoice.void alone (canVoid reads it, never a role or the owner marker,
// R16-5). Plant: drop VoidInvoice from scripts/api-surface.client-ops.json (and regenerate) → red (the page's viewerMay throws).
describe('Invoices F-2d — VoidInvoice is wired and gated on invoice.void alone', () => {
  it('it answers viewerMay and gateCode; its code is invoice.void; only a holder of that code may use it', () => {
    expect(isWired('VoidInvoice')).toBe(true);
    expect(gateCode('VoidInvoice')).toBe('invoice.void');
    expect(viewerMay('VoidInvoice', ['invoice.void'])).toBe(true);
    expect(viewerMay('VoidInvoice', ['invoice.view', 'invoice.issue', 'invoice.pay', 'tenant_settings.view', 'fulfilment.view'])).toBe(false);
  });
});

// Credit family F-3a test 2 (f3-fe-lead-design.md §9, §5.1; R-14): the return pages and the shipment page's Returns section
// name ListSalesReturns and GetSalesReturn (through literals and RETURN_GATES), each wired in client-ops in this commit.
// IssueCreditNote stays unwired until F-3d, so no F-3a page may name it.
describe('Credit family F-3a test 2 — the return operations are wired', () => {
  const OPS: readonly string[] = JSON.parse(readFileSync(join(__dirname, '../../scripts/api-surface.client-ops.json'), 'utf8')) as string[];
  const unwired = (src: readonly string[]) => [...new Set(src.flatMap((s) => [...s.matchAll(/\bviewerMay\(\s*'([A-Za-z]+)'/g)].map((m) => m[1]!)))].filter((op) => !OPS.includes(op));
  it('ListSalesReturns and GetSalesReturn are wired and gated on sales_return.view; no literal viewerMay under src/app is unwired', () => {
    for (const operation of ['ListSalesReturns', 'GetSalesReturn']) {
      expect(OPS, operation).toContain(operation);
      expect(gateCode(operation), operation).toBe('sales_return.view');
    }
    expect(APP_SOURCES.some((s) => /viewerMay\('ListSalesReturns'/.test(s))).toBe(true);
    expect(unwired(APP_SOURCES)).toEqual([]);
  });
  it('plant: a page naming an unwired operation through viewerMay is red (IssueCreditNote is wired from F-3d, IssueAdjustmentCreditNote from Credit without a return)', () => {
    expect(OPS).toEqual(expect.arrayContaining(['IssueCreditNote', 'IssueAdjustmentCreditNote']));
    expect(unwired([...APP_SOURCES, "export const canX = viewerMay('GetRoleGrantProposal', codes);"])).toEqual(['GetRoleGrantProposal']);
  });
});

// Credit family F-3b (D-8, AC-8): the Record return page's gates and the bin walk's two reads, and the re-read after an earlier
// press, all answer the gate helpers the server pages use (viewerMay throws on an unwired operation).
describe('Credit family F-3b — the Record return gates and reads are wired', () => {
  it('every RECORD_RETURN_GATES operation, ListWarehouses, ListStorageLocations and ListSalesReturns answer viewerMay and gateCode', () => {
    expect([...RECORD_RETURN_GATES]).toEqual(['CreateSalesReturn', 'GetFulfilment', 'GetItem']);
    for (const operation of [...RECORD_RETURN_GATES, 'ListWarehouses', 'ListStorageLocations', 'ListSalesReturns']) {
      expect(isWired(operation), operation).toBe(true);
      expect(gateCode(operation), operation).not.toBeNull();
    }
    expect(gateCode('CreateSalesReturn')).toBe('sales_return.create');
  });
});

// Credit family F-3c test 2 (f3-fe-lead-design.md §9, §5.1; R-14): the credit-note pages and the two Credit notes sections name
// ListCreditNotes and GetCreditNote (through literals and CREDIT_NOTE_GATES), each wired in client-ops in this commit and gated
// on invoice.view. Plant: drop ListCreditNotes from the client-ops list → red.
describe('Credit family F-3c test 2 — the credit-note reads are wired on invoice.view', () => {
  const OPS: readonly string[] = JSON.parse(readFileSync(join(__dirname, '../../scripts/api-surface.client-ops.json'), 'utf8')) as string[];
  it('ListCreditNotes and GetCreditNote are wired, each gated on invoice.view alone', () => {
    for (const operation of ['ListCreditNotes', 'GetCreditNote']) {
      expect(OPS, operation).toContain(operation);
      expect(gateCode(operation), operation).toBe('invoice.view');
      expect(viewerMay(operation, ['invoice.view']), operation).toBe(true);
      expect(viewerMay(operation, ['sales_return.view', 'fulfilment.view', 'invoice.pay', 'invoice.issue']), operation).toBe(false);
    }
    expect(BUILT_PAGE_HREFS).toContain('/credit-notes');
  });
});

// Credit family F-3d (f3-fe-lead-design.md §5.1 as amended by FP-12; R-14): Issue credit note is wired in client-ops in this
// commit and gated on credit_note.issue; the return page renders it only with ListInvoices too (the invoice.view proxy, because
// the body needs quantity_creditable, served under invoice.view only). Plant: drop IssueCreditNote from client-ops → red.
describe('Credit family F-3d — IssueCreditNote is wired on credit_note.issue', () => {
  // Return decisions: the same gate, and each press needs a key.
  it('CreateAdjustmentDecision answers viewerMay and gateCode on credit_note.issue', () => {
    expect(OPS).toContain('CreateAdjustmentDecision');
    expect(isWired('CreateAdjustmentDecision')).toBe(true);
    expect(gateCode('CreateAdjustmentDecision')).toBe('credit_note.issue');
    expect(viewerMay('CreateAdjustmentDecision', ['credit_note.issue'])).toBe(true);
    expect(viewerMay('CreateAdjustmentDecision', ['invoice.view', 'sales_return.view'])).toBe(false);
  });

  // Credit without a return has a permission of its own. Plant: gate it on credit_note.issue → red.
  it('IssueAdjustmentCreditNote answers viewerMay and gateCode on credit_note.adjust', () => {
    expect(OPS).toContain('IssueAdjustmentCreditNote');
    expect(isWired('IssueAdjustmentCreditNote')).toBe(true);
    expect(gateCode('IssueAdjustmentCreditNote')).toBe('credit_note.adjust');
    expect(viewerMay('IssueAdjustmentCreditNote', ['credit_note.adjust'])).toBe(true);
    expect(viewerMay('IssueAdjustmentCreditNote', ['credit_note.issue', 'invoice.view'])).toBe(false);
  });

  const OPS: readonly string[] = JSON.parse(readFileSync(join(__dirname, '../../scripts/api-surface.client-ops.json'), 'utf8')) as string[];
  it('IssueCreditNote answers viewerMay and gateCode', () => {
    expect(OPS).toContain('IssueCreditNote');
    expect(gateCode('IssueCreditNote')).toBe('credit_note.issue');
    expect(viewerMay('IssueCreditNote', ['credit_note.issue'])).toBe(true);
    expect(viewerMay('IssueCreditNote', ['invoice.view', 'sales_return.view', 'invoice.issue'])).toBe(false);
  });
});

// Credit family F-3e (f3-fe-lead-design.md §4.14 D-14 as replaced by R-10; R-14's gate-wiring row): the invoice page names
// ListSalesReturns (the pay-past read, with PayInvoice) and IssueCreditNote (exit 1) through viewerMay; both are already wired
// (F-3a, F-3d) and gated on their own codes. Plants: drop `canListReturns` from the invoice page's server half → red; gate it on
// GetSalesReturn instead (RETURN_GATES) → red.
describe('Credit family F-3e — the invoice page names ListSalesReturns and IssueCreditNote', () => {
  const page = readFileSync(join(__dirname, '../../src/app/(app)/invoices/[id]/page.tsx'), 'utf8');
  it('both are named through viewerMay on the invoice page, wired, and gated on sales_return.view / credit_note.issue', () => {
    expect(page).toMatch(/canListReturns=\{viewerMay\('ListSalesReturns', codes\)\}/);
    expect(page).toMatch(/canIssueCredit=\{viewerMay\('IssueCreditNote', codes\)\}/);
    expect(gateCode('ListSalesReturns')).toBe('sales_return.view');
    expect(gateCode('IssueCreditNote')).toBe('credit_note.issue');
    // D-11 (role confirm): exit 1 drops FP-12's ListInvoices half because every invoice-page viewer passed GetInvoice; that
    // holds only while both are gated on one code.
    expect(gateCode('ListInvoices')).toBe(gateCode('GetInvoice'));
    expect(viewerMay('ListSalesReturns', ['invoice.pay', 'invoice.view'])).toBe(false);
  });
});

// Credit without a return: the page shows location codes, so it reads the shipment only for who may open the shipment's own page, where
// the same codes are. Plant: drop the condition, or gate it on another operation → red.
describe('Credit without a return — the shipment behind its location codes', () => {
  const page = readFileSync(join(__dirname, '../../src/app/(app)/invoices/[id]/credit/page.tsx'), 'utf8');
  it('is read under SHIPMENT_GATES, the shipment page’s own set, and through one call', () => {
    expect(page).toMatch(/canOpenShipment: SHIPMENT_GATES\.every\(\(operation\) => viewerMay\(operation, codes\)\)/);
    expect(page.match(/loadShippedFrom\(/g)).toHaveLength(1);
    expect(page).toMatch(/may\.canOpenShipment && parts\.length > 0 \? loadShippedFrom\(/);
    expect(gateCode('GetFulfilment')).toBe('fulfilment.view');
    expect(gateCode('GetItem')).toBe('inventory_item.view');
  });
});
