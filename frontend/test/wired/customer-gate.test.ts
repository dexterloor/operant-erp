import { isValidElement, type ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ReadFailure } from '@/lib/bff/reads';

// Customers C-1 (customers-plan.md Revision 0 §8 C-1 test 6 under Revision 1 — FINAL R1-6; the supplier-gate.test.ts
// shape), as moved deliberately by C-2a: the customer page takes the customer, `canEdit` (UpdateCustomer's codes — the
// editor, C-2a), its two sections' first reads and its History's, and nothing else, so no Restore, Delete, Add, Edit or Remove can be
// offered — and its gate is GetCustomer's. Each section is read on the server only for a holder of its read's codes (A-20). The list page: its gate, the address's view
// (`?archived=true` kept on reload, never a cursor or a search), and 401 / 403 / 404 / a non-record id.

// Fixed loader answers holding distinct rows (customers-c1-commit-red.md M-2): the page must hand each section EXACTLY its
// loader's answer — same object, same rows, same order — so a page that reorders or cuts a section's rows goes red.
const fixed = vi.hoisted(() => ({
  contacts: { kind: 'ok', contacts: [{ id: 'c1000000-0000-4000-8000-000000000003', name: 'Contact 3', email: null, phone: null, is_primary: true }, { id: 'c1000000-0000-4000-8000-000000000001', name: 'Contact 1', email: 'c1@example.com', phone: null, is_primary: false }] },
  addresses: { kind: 'ok', addresses: [{ id: 'a1000000-0000-4000-8000-000000000002', kind: 'shipping', line: '2 New St', city: 'Leeds', postal_code: 'LS1', country_code: 'GB' }, { id: 'a1000000-0000-4000-8000-000000000001', kind: 'billing', line: '1 Old St', city: 'York', postal_code: 'YO1', country_code: 'GB' }] },
}));
const v = vi.hoisted(() => ({ codes: [] as string[], listCalls: [] as unknown[][], childCalls: [] as unknown[][], customer: 'ok' as 'ok' | 'not-found' | 'session-ended' | 'forbidden', list: 'ok' as 'ok' | 'session-ended' | 'forbidden', contacts: 'ok' as 'ok' | 'session-ended' | 'server-error', addresses: 'ok' as 'ok' | 'session-ended' | 'server-error', history: 'ok' as 'ok' | ReadFailure }));
vi.mock('@/app/(app)/currentViewer', async (actual) => ({
  ...(await actual<typeof import('@/app/(app)/currentViewer')>()),
  currentViewer: async () => ({ session: { sid: 's' }, viewer: { id: 'v', permissionCodes: v.codes } }),
}));
vi.mock('next/navigation', () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`);
  },
  notFound: () => {
    throw new Error('not found');
  },
}));
vi.mock('@/lib/bff/server/reads', () => ({ serverRead: () => 'read' }));
// A-20's per-section gate cannot be told apart by real code sets: ListCustomerContacts and ListCustomerAddresses share
// GetCustomer's code (customer.view), so every viewer of the page holds both. To prove the page reads a section only for a
// holder of ITS read's codes, one test withholds a named read's gate here; every other check is the real one.
const gate = vi.hoisted(() => ({ withheld: [] as string[] }));
vi.mock('@/lib/bff/surface', async (actual) => {
  const real = await actual<typeof import('@/lib/bff/surface')>();
  return { ...real, viewerMay: (op: string, codes: readonly string[]) => !gate.withheld.includes(op) && real.viewerMay(op, codes) };
});
const CUSTOMER = { id: '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4e', code: 'NORTH', name: 'Northwind Retail', country_code: 'GB', currency_code: 'GBP', payment_terms_days: 30, archived_at: null };
vi.mock('@/lib/customers/load', () => ({
  loadCustomer: async () => (v.customer === 'ok' ? { kind: 'ok', customer: CUSTOMER } : { kind: v.customer }),
  loadContacts: async (...args: unknown[]) => {
    v.childCalls.push(['contacts', ...args]);
    return v.contacts === 'ok' ? fixed.contacts : { kind: v.contacts };
  },
  loadAddresses: async (...args: unknown[]) => {
    v.childCalls.push(['addresses', ...args]);
    return v.addresses === 'ok' ? fixed.addresses : { kind: v.addresses };
  },
  loadCustomers: async (...args: unknown[]) => {
    v.listCalls.push(args);
    return v.list === 'ok' ? { kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: false } : { kind: v.list };
  },
}));

// The History's loader, recorded with the sections' reads, so their order shows. `recordHistory`, which checks the permission, is real.
vi.mock('@/lib/audit/load', async (actual) => ({
  ...(await actual<typeof import('@/lib/audit/load')>()),
  loadRecordHistory: async (...args: unknown[]) => {
    v.childCalls.push(['history', ...args]);
    return v.history === 'ok' ? { kind: 'ok', items: [], nextCursor: null, previousCursor: null } : { kind: v.history };
  },
}));

const { default: Page, generateMetadata } = await import('@/app/(app)/customers/[id]/page');
const { default: ListPage, metadata } = await import('@/app/(app)/customers/page');
const { CustomersDenied } = await import('@/app/(app)/customers/CustomerStates');
const { CustomersList } = await import('@/app/(app)/customers/CustomersList');
const { CustomerPage } = await import('@/app/(app)/customers/[id]/CustomerPage');

async function render(codes: string[]): Promise<ReactElement> {
  v.codes = codes;
  v.customer = 'ok';
  v.contacts = 'ok';
  v.addresses = 'ok';
  v.history = 'ok';
  v.childCalls = [];
  const el = await Page({ params: Promise.resolve({ id: CUSTOMER.id }) });
  expect(isValidElement(el)).toBe(true);
  return el as ReactElement;
}

describe('/customers/[id] — Documents: each register by its own codes, and no extra read', () => {
  it.each([
    [['customer.view'], { salesOrders: false, invoices: false, creditNotes: false }],
    [['customer.view', 'sales_order.view'], { salesOrders: true, invoices: false, creditNotes: false }],
    [['customer.view', 'invoice.view'], { salesOrders: false, invoices: true, creditNotes: true }],
  ])('%j → %j', async (codes, documents) => {
    const el = await render(codes);
    expect((el.props as { documents: unknown }).documents).toEqual(documents);
    expect(v.childCalls.map((c) => c[0])).toEqual(['contacts', 'addresses']);
  });
});

describe('/customers/[id] — gated on GetCustomer; the editor only for UpdateCustomer (test 6, C-2a)', () => {
  it.each([
    ['the viewer shape (customer.view): read-only', ['customer.view'], false],
    ['the sales_rep shape (every customer code): the editor', ['customer.view', 'customer.create', 'customer.edit', 'customer.delete'], true],
    // Commit RED L-4: two seats that tell UpdateCustomer apart from DeleteCustomer and CreateCustomer.
    ['customer.view + customer.edit only: the editor', ['customer.view', 'customer.edit'], true],
    ['customer.view + create + delete, no edit: read-only', ['customer.view', 'customer.create', 'customer.delete'], false],
  ] as const)('%s, handed the customer, canEdit, its two sections\' first reads and its History, and nothing else', async (_, codes, canEdit) => {
    const el = await render([...codes]);
    expect(el.type).toBe(CustomerPage);
    // Customers C-4a (customers-plan-c4c5.md Revision 1 R1-0 F-8): `canAddContact` and `canEditContact` join, in the fixed order;
    // C-4b inserts `canRemoveContact` after them; C-5a inserts `canAddAddress` and `canEditAddress` after it;
    // C-5b inserts `canRemoveAddress` after `canEditAddress`; C-2b inserts `canRestore` (RestoreCustomer's codes) after it;
    // C-6 inserts `canDelete` (DeleteCustomer's codes) after `canRestore` (the supplier page's order); `history` stands after `addresses`.
    expect(Object.keys(el.props as object)).toEqual(['customer', 'canEdit', 'canAddContact', 'canEditContact', 'canRemoveContact', 'canAddAddress', 'canEditAddress', 'canRemoveAddress', 'canRestore', 'canDelete', 'contacts', 'addresses', 'history', 'documents']);
    const props = el.props as Record<string, unknown>;
    expect(props.canEdit).toBe(canEdit);
    // Every contact write needs customer.edit today, as UpdateCustomer does.
    expect(props.canAddContact).toBe(canEdit);
    expect(props.canEditContact).toBe(canEdit);
    expect(props.canRemoveContact).toBe(canEdit);
    // Every address write needs customer.edit today too.
    expect(props.canAddAddress).toBe(canEdit);
    expect(props.canEditAddress).toBe(canEdit);
    expect(props.canRemoveAddress).toBe(canEdit);
    // C-2b: Restore customer needs customer.delete (RestoreCustomer's codes in the contract), never customer.edit.
    expect(props.canRestore).toBe((codes as readonly string[]).includes('customer.delete'));
    // C-6: Delete customer needs customer.delete (DeleteCustomer's codes in the contract), never customer.edit.
    expect(props.canDelete).toBe((codes as readonly string[]).includes('customer.delete'));
    expect(props.customer).toEqual(CUSTOMER);
    expect(props.contacts).toBe(fixed.contacts);
    expect(props.addresses).toBe(fixed.addresses);
    expect(fixed.contacts.contacts.map((c) => c.name)).toEqual(['Contact 3', 'Contact 1']);
    expect(fixed.addresses.addresses.map((a) => a.line)).toEqual(['2 New St', '1 Old St']);
    // Each section's read is sent on the server with the customer id and nothing else.
    expect(v.childCalls).toEqual([
      ['contacts', 'read', CUSTOMER.id],
      ['addresses', 'read', CUSTOMER.id],
    ]);
  });

  // Customers C-4a test 20a (customers-plan-c4c5.md Revision 1 R1-2): each contact prop is read from ITS operation's codes.
  // Every contact write and UpdateCustomer share customer.edit, so only a withheld gate tells them apart (the A-20 shape).
  it.each([
    ['CreateCustomerContact', 'canAddContact'],
    ['UpdateCustomerContact', 'canEditContact'],
    // Customers C-4b test 20b: Remove from DeleteCustomerContact's own gate.
    ['DeleteCustomerContact', 'canRemoveContact'],
    // Customers C-5a A19: Add and Edit address from their own gates.
    ['CreateCustomerAddress', 'canAddAddress'],
    ['UpdateCustomerAddress', 'canEditAddress'],
    // Customers C-5b A19: Remove address from DeleteCustomerAddress's own gate.
    ['DeleteCustomerAddress', 'canRemoveAddress'],
  ] as const)('test 20a — withholding %s turns off %s alone (each from its own gate, never UpdateCustomer\'s)', async (op, prop) => {
    gate.withheld = [op];
    try {
      const el = await render(['customer.view', 'customer.edit']);
      const props = el.props as Record<string, unknown>;
      expect(props.canEdit).toBe(true);
      for (const p of ['canAddContact', 'canEditContact', 'canRemoveContact', 'canAddAddress', 'canEditAddress', 'canRemoveAddress']) expect(props[p], p).toBe(p !== prop);
    } finally {
      gate.withheld = [];
    }
  });

  it('a 401 on either section read → the session-ended notice for this address; any other failure is the section\'s own', async () => {
    v.codes = ['customer.view'];
    v.customer = 'ok';
    for (const which of ['contacts', 'addresses'] as const) {
      v.contacts = 'ok';
      v.addresses = 'ok';
      v[which] = 'session-ended';
      await expect(Page({ params: Promise.resolve({ id: CUSTOMER.id }) })).rejects.toThrow(encodeURIComponent(`/customers/${CUSTOMER.id}`));
      v[which] = 'server-error';
      const el = (await Page({ params: Promise.resolve({ id: CUSTOMER.id }) })) as ReactElement;
      expect(el.type).toBe(CustomerPage);
      expect((el.props as Record<string, unknown>)[which]).toEqual({ kind: 'server-error' });
    }
  });

  it.each([
    ['ListCustomerContacts', 'contacts', 'addresses'],
    ['ListCustomerAddresses', 'addresses', 'contacts'],
  ] as const)('a viewer not satisfying %s\'s gate: that section is absent (null) and not read; the other is (A-20)', async (op, absent, present) => {
    gate.withheld = [op];
    try {
      const el = await render(['customer.view']);
      expect(el.type).toBe(CustomerPage);
      const props = el.props as Record<string, unknown>;
      expect(props[absent]).toBeNull();
      expect(props[present]).not.toBeNull();
      expect(v.childCalls.map((c) => c[0])).toEqual([present]);
    } finally {
      gate.withheld = [];
    }
  });

  it('without customer.view the page is ST-4b, even with every write code, and neither section is read', async () => {
    expect((await render(['customer.edit', 'customer.delete', 'customer.create'])).type).toBe(CustomersDenied);
    expect(v.childCalls).toEqual([]);
  });

  it('401 → the session-ended notice for this address; 403 → ST-4b; 404 → ST-5; a non-record id → ST-5', async () => {
    v.codes = ['customer.view'];
    v.customer = 'session-ended';
    await expect(Page({ params: Promise.resolve({ id: CUSTOMER.id }) })).rejects.toThrow(encodeURIComponent(`/customers/${CUSTOMER.id}`));
    v.customer = 'forbidden';
    expect(((await Page({ params: Promise.resolve({ id: CUSTOMER.id }) })) as ReactElement).type).toBe(CustomersDenied);
    v.customer = 'not-found';
    await expect(Page({ params: Promise.resolve({ id: CUSTOMER.id }) })).rejects.toThrow('not found');
    v.customer = 'ok';
    await expect(Page({ params: Promise.resolve({ id: 'not-a-uuid' }) })).rejects.toThrow('not found');
  });

  it('the page title is "{code} — {name}"; without the read it is the list heading', async () => {
    v.codes = ['customer.view'];
    v.customer = 'ok';
    expect((await generateMetadata({ params: Promise.resolve({ id: CUSTOMER.id }) })).title).toBe('NORTH — Northwind Retail');
    v.codes = [];
    expect((await generateMetadata({ params: Promise.resolve({ id: CUSTOMER.id }) })).title).toBe('Customers');
  });
});

describe('/customers/[id] — reading the customer’s History', () => {
  const HISTORY = 'audit_log.view_record';
  const historyOf = (el: ReactElement) => (el.props as { history: { subject: unknown; load: unknown; viewerId: string } | null }).history;

  // Plant: read it before the contacts and addresses → red.
  it('for a holder of its permission: read once, last, for this customer and from the first page', async () => {
    const el = await render(['customer.view', HISTORY]);
    expect(v.childCalls).toEqual([
      ['contacts', 'read', CUSTOMER.id],
      ['addresses', 'read', CUSTOMER.id],
      ['history', 'read', { type: 'customer', id: CUSTOMER.id }, { q: '', cursor: null }],
    ]);
    expect(historyOf(el)).toEqual({ subject: { type: 'customer', id: CUSTOMER.id }, load: { kind: 'ok', items: [], nextCursor: null, previousCursor: null }, readId: expect.any(String), viewerId: 'v' });
  });

  it('without it, whatever else is held: null, and nothing is asked', async () => {
    const el = await render(['customer.view', 'customer.edit', 'customer.delete', 'audit_log.view']);
    expect(historyOf(el)).toBeNull();
    expect(v.childCalls.map((c) => c[0])).toEqual(['contacts', 'addresses']);
  });

  it('without customer.view nothing is read, whoever may read a History', async () => {
    expect((await render([HISTORY])).type).toBe(CustomersDenied);
    expect(v.childCalls).toEqual([]);
  });

  // Plant: no redirect → red.
  it('a 401 → the session-ended notice for this address', async () => {
    await render(['customer.view', HISTORY]);
    v.history = 'session-ended';
    await expect(Page({ params: Promise.resolve({ id: CUSTOMER.id }) })).rejects.toThrow(encodeURIComponent(`/customers/${CUSTOMER.id}`));
  });

  it.each(['forbidden', 'server-error', 'unreachable', 'not-found'] as const)('%s doesn’t take the customer away: the section shows it', async (kind) => {
    await render(['customer.view', HISTORY]);
    v.history = kind;
    const el = (await Page({ params: Promise.resolve({ id: CUSTOMER.id }) })) as ReactElement;
    expect(el.type).toBe(CustomerPage);
    expect(historyOf(el)!.load).toEqual({ kind });
  });
});

describe('/customers — the list page', () => {
  const at = async (codes: string[], searchParams: Record<string, string>) => {
    v.codes = codes;
    v.list = 'ok';
    v.listCalls = [];
    return (await ListPage({ searchParams: Promise.resolve(searchParams) })) as ReactElement;
  };

  it('the title is "Customers"', () => {
    expect(metadata.title).toBe('Customers');
  });

  it('without customer.view it is ST-4b and reads nothing', async () => {
    expect((await at(['customer.edit', 'customer.create'], {})).type).toBe(CustomersDenied);
    expect(v.listCalls).toEqual([]);
  });

  it('?archived=true is kept on reload: the first read is the Archived view, page 1, no search, no cursor', async () => {
    const el = await at(['customer.view'], { archived: 'true', q: 'A', after: 'x' });
    expect(el.type).toBe(CustomersList);
    expect(el.props).toEqual(expect.objectContaining({ initialArchived: true }));
    expect(v.listCalls).toEqual([['read', true, { q: '', cursor: null }]]);
  });

  // C-3 (D-8; deliberate edit of a shipped test): the list is now handed `canCreate` from `CreateCustomer`'s codes.
  // Bulk delete on the lists: and `canBulk` from `DeleteCustomer`'s.
  it('anything but ?archived=true is the live view, page 1; the list is told whether the viewer may create', async () => {
    const el = await at(['customer.view', 'customer.create'], { archived: 'yes', q: 'A', before: 'y' });
    expect(Object.keys(el.props as object).sort()).toEqual(['canBulk', 'canCreate', 'initial', 'initialArchived']);
    expect((el.props as { canCreate: boolean }).canCreate).toBe(true);
    expect((el.props as { canBulk: boolean }).canBulk).toBe(false);
    expect((el.props as { initialArchived: boolean }).initialArchived).toBe(false);
    expect(v.listCalls).toEqual([['read', false, { q: '', cursor: null }]]);
  });

  it('401 → the session-ended notice for /customers (the view kept); 403 → ST-4b', async () => {
    v.codes = ['customer.view'];
    v.list = 'session-ended';
    await expect(ListPage({ searchParams: Promise.resolve({ archived: 'true' }) })).rejects.toThrow(encodeURIComponent('/customers?archived=true'));
    v.list = 'forbidden';
    expect(((await ListPage({ searchParams: Promise.resolve({}) })) as ReactElement).type).toBe(CustomersDenied);
  });
});

// Customers C-3 T-1 (customers-c3-design.md D-9; the supplier-gate.test.ts S-2 shape): `/customers/new` checks GetCustomer
// first (a creator who cannot view customers would land on ST-4b right after a create), then CreateCustomer (ST-4b naming
// adding customers). The list's create offer reads CreateCustomer's gate alone (D-8). Every default creator also holds
// customer.view, so the order is only told apart by a withheld gate (the A-20 shape above).
const { default: NewPage, metadata: newMetadata } = await import('@/app/(app)/customers/new/page');
const { CustomerCreateDenied } = await import('@/app/(app)/customers/CustomerStates');
const { NewCustomerPage } = await import('@/app/(app)/customers/new/NewCustomerPage');

describe('C-3 T-1 — /customers/new is gated on GetCustomer, then CreateCustomer', () => {
  const at = async (codes: string[], withheld: string[] = []) => {
    v.codes = codes;
    gate.withheld = withheld;
    try {
      return ((await NewPage()) as ReactElement).type;
    } finally {
      gate.withheld = [];
    }
  };

  it('the title is "New customer"', () => {
    expect(newMetadata.title).toBe('New customer');
  });

  it('CreateCustomer without GetCustomer → ST-4b for customers; GetCustomer without CreateCustomer → ST-4b for adding customers; both → the page', async () => {
    expect(await at([])).toBe(CustomersDenied);
    expect(await at(['customer.create'])).toBe(CustomersDenied);
    expect(await at(['customer.view', 'customer.create'], ['GetCustomer'])).toBe(CustomersDenied);
    expect(await at(['customer.view'])).toBe(CustomerCreateDenied);
    expect(await at(['customer.view', 'customer.create'], ['CreateCustomer'])).toBe(CustomerCreateDenied);
    expect(await at(['customer.view', 'customer.create'])).toBe(NewCustomerPage);
  });

  it('the viewer shape (customer.view alone) is refused; the sales_rep shape reaches the page', async () => {
    expect(await at(['customer.view'])).toBe(CustomerCreateDenied);
    expect(await at(['customer.view', 'customer.create', 'customer.edit', 'customer.delete'])).toBe(NewCustomerPage);
  });

  it('the list passes canCreate from CreateCustomer alone (D-8)', async () => {
    for (const [codes, withheld, expected] of [
      [['customer.view', 'customer.create'], [], true],
      [['customer.view'], [], false],
      [['customer.view', 'customer.create'], ['CreateCustomer'], false],
    ] as const) {
      v.codes = [...codes];
      v.list = 'ok';
      gate.withheld = [...withheld];
      try {
        const el = (await ListPage({ searchParams: Promise.resolve({}) })) as ReactElement;
        expect(el.type).toBe(CustomersList);
        expect((el.props as { canCreate: boolean }).canCreate).toBe(expected);
      } finally {
        gate.withheld = [];
      }
    }
  });
});
