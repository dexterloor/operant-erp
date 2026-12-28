import { render, waitFor } from '@testing-library/react';
import axe from 'axe-core';
import { describe, expect, it, vi } from 'vitest';
// `/items/new` (items I-2) calls `useRouter`; nothing else here does. Only that hook is replaced.
vi.mock('next/navigation', async (actual) => ({ ...(await actual<typeof import('next/navigation')>()), useRouter: () => ({ push: () => {}, refresh: () => {} }) }));
import { useState } from 'react';
import { ComponentPreview } from '@/components/preview/ComponentPreview';
import RootError from '@/app/error';
import RootNotFound from '@/app/not-found';
import { Checkbox } from '@/components/ui/Checkbox';
import { DateTime } from '@/components/ui/DateTime';
import { Dialog } from '@/components/ui/Dialog';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { PersonLifecycleActions } from '@/components/people/PersonLifecycleActions';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { User } from '@/lib/api/users';
import type { DeletePersonResult, RestorePersonResult, SwitchPersonResult } from '@/lib/people/results';
import { BulkHarness } from './bulk/harness';
import { ChecklistHarness } from './permissions/harness';
import { HELD_PAIR_PERSON, JONAS, OFFERED_HELD_PAIR_BY_ADMIN, OFFERED_JONAS_BY_ADMIN, OFFERED_SELF_ADMIN, PROPOSAL_BY_OTHER, PROPOSAL_EXPIRED, PROPOSAL_FINANCE, SAVE_REFUSALS as PICKER_REFUSALS, SELF_ADMIN } from '@/components/preview/fixtures/roles';
import { PickerHarness, scene as pickerScene } from './roles/harness';
import { CUSTOM_ROLE, DELETED_ROLE, MARGIN_ROLE, OWNER_ROLE, RESTORE_REFUSALS as ROLE_RESTORE_REFUSALS, SAVE_REFUSALS } from '@/components/preview/fixtures/permissions';
import { RoleRestoreActions } from '@/components/permissions/RoleRestoreActions';
import type { RestoreRoleResult } from '@/lib/permissions/results';
import { BULK_CONTENTION } from '@/components/preview/fixtures/bulk';
import { DELETE_REFUSALS, PERSON_ACTIVE, PERSON_DELETED_ACTIVE, PERSON_DELETED_SWITCHED_OFF, PERSON_SELF, PERSON_SWITCHED_OFF, RESTORE_REFUSALS, SWITCH_REFUSALS, VIEWER_ID } from '@/components/preview/fixtures/people';

/** The injected action has answered and its result is rendered (no `aria-busy` left) — see b4-step3-progress.md "Flake". */
const settled = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());


// axe on the component preview in jsdom. Two limits of jsdom, handled explicitly rather than by switching rules off:
//  - no layout or computed colours → colour-contrast is disabled here; contrast is computed from the tokens instead
//    (scripts/contrast.mjs, test/tokens.test.ts);
//  - no CSS media queries → all three navigation slots would be "visible" at once. The frame renders the 248 px
//    sidebar, the 64 px rail and the menu button and shows exactly one per width class with CSS. Each width class is
//    simulated by hiding the other slots, and axe runs once per class.
const CLASSES = { 'desktop ≥ 1280': 'sidebar', 'rail 768–1279': 'rail', 'menu < 768': 'menu' } as const;

describe('axe — component preview', () => {
  for (const [name, visible] of Object.entries(CLASSES)) {
    it(`has no violations at ${name}`, async () => {
      const { container } = render(<ComponentPreview />);
      const slots = container.querySelectorAll<HTMLElement>('[data-shell-slot]');
      expect(slots).toHaveLength(3);
      slots.forEach((el) => {
        el.style.display = el.dataset.shellSlot === visible ? '' : 'none';
      });
      const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      const summary = result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
      expect(summary).toEqual([]);
      // The page shows every token and component, so axe has a lot to read: about 3 s alone, longer beside other test files.
    }, 30_000);
  }
});

// B-4 step 1: the open Dialog is portalled out of the preview's container, so it gets its own axe run.
describe('axe — B-4 primitives', () => {
  it('an open Dialog with an unavailable Checkbox and a DateTime has no violations', async () => {
    const ref = { current: null as HTMLElement | null };
    render(
      <TooltipProvider>
        <h1 tabIndex={-1}>Page</h1>
        <Dialog open onOpenChange={() => undefined} title="Archive 3 items?" description={<p>You can restore them later.</p>} initialFocusRef={ref} fallbackFocusRef={ref}>
          <Checkbox label="Also archive lines" checked="mixed" onCheckedChange={() => undefined} unavailable describedBy="why" />
          <p id="why">Reason text.</p>
          <DateTime value="2026-10-22T06:05:00Z" form="date-time" timeZone="UTC" />
        </Dialog>
      </TooltipProvider>,
    );
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`)).toEqual([]);
  });
});

// B-4 step 2: the person surface in each main state, including open dialogs with a banner inside (portalled, so the
// whole document is checked).
describe('axe — B-4 person delete/restore', () => {
  const axeDoc = async () => {
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    return result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
  };
  const surface = (person: User, del: DeletePersonResult = DELETE_REFUSALS[0]!, res: RestorePersonResult = RESTORE_REFUSALS[0]!, sw: SwitchPersonResult = SWITCH_REFUSALS[0]!) => {
    const ref = { current: null as HTMLElement | null };
    return (
      <TooltipProvider>
        <main>
          <h1 tabIndex={-1}>{person.display_name}</h1>
          <PersonLifecycleActions person={person} viewerId={VIEWER_ID} canDelete canAssign onGiveRole={() => undefined} onPageTookOver={() => undefined} fallbackFocusRef={ref} timeZone="UTC" deletePerson={async () => del} restorePerson={async () => res} switchAccount={{ run: async () => sw, editCode: 'app_user.edit' }} />
        </main>
      </TooltipProvider>
    );
  };

  for (const [label, person] of [['person page', PERSON_ACTIVE], ['switched-off page', PERSON_SWITCHED_OFF], ['own page', PERSON_SELF], ['archived page', PERSON_DELETED_ACTIVE]] as const) {
    it(`${label}: no violations`, async () => {
      render(surface(person));
      expect(await axeDoc()).toEqual([]);
    });
  }

  it('the Delete dialog with a refusal inside: no violations', async () => {
    render(surface(PERSON_ACTIVE));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Delete person' }));
    await user.click(screen.getAllByRole('button', { name: 'Delete person' }).at(-1)!);
    await settled();
    expect(await axeDoc()).toEqual([]);
  });

  it('the Restore dialog (switched off) with a 403 inside, and the after-message: no violations', async () => {
    render(surface(PERSON_DELETED_SWITCHED_OFF, { kind: 'deleted' }, { kind: 'forbidden' }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Restore person' }));
    await user.click(screen.getAllByRole('button', { name: 'Restore person' }).at(-1)!);
    await settled();
    expect(await axeDoc()).toEqual([]);
  });

  // person-switch-design.md T2-15: both switch dialogs, one with a server refusal inside, one with the 403.
  it('the Switch off dialog with a refusal inside: no violations', async () => {
    render(surface(PERSON_ACTIVE));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Switch off account' }));
    await user.click(screen.getAllByRole('button', { name: 'Switch off account' }).at(-1)!);
    await settled();
    expect(screen.getByText('Not switched off')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });

  it('the Switch on dialog with a 403 inside: no violations', async () => {
    render(surface(PERSON_SWITCHED_OFF, undefined, undefined, { kind: 'forbidden' }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Switch on account' }));
    await user.click(screen.getAllByRole('button', { name: 'Switch on account' }).at(-1)!);
    await settled();
    expect(screen.getByText('Not switched on')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });

  it('after a restore of an active person (Give a role, Dismiss message): no violations', async () => {
    render(surface(PERSON_DELETED_ACTIVE, { kind: 'deleted' }, { kind: 'restored', person: { ...PERSON_DELETED_ACTIVE, archived_at: null } }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Restore person' }));
    await user.click(screen.getAllByRole('button', { name: 'Restore person' }).at(-1)!);
    await settled();
    expect(screen.getByRole('button', { name: 'Give a role' })).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });
});

// B-4 step 3: the bulk surface — the column, the bar (incl. an over-cap reason), the Delete dialog with a refusal inside,
// the banner zone (restore) and the after-message.
describe('axe — B-4 bulk', () => {
  const axeDoc = async () => {
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    return result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
  };
  const pick = async (user: ReturnType<typeof userEvent.setup>, n: number) => {
    for (const name of ['Sample Supplier A', 'Sample Supplier B', 'Sample Supplier C', 'Sample Supplier D'].slice(0, n)) {
      await user.click(screen.getByRole('checkbox', { name: `Select ${name}` }));
    }
  };

  it('the list with a selection over the cap: no violations', async () => {
    render(<BulkHarness run={async () => BULK_CONTENTION} maxMembers={3} />);
    const user = userEvent.setup();
    await pick(user, 4);
    expect(screen.getByText('You can delete up to 3 at a time.')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });

  it('the Delete dialog with a refusal inside: no violations', async () => {
    render(<BulkHarness run={async () => BULK_CONTENTION} maxMembers={10} />);
    const user = userEvent.setup();
    await pick(user, 2);
    await user.click(screen.getByRole('button', { name: 'Delete' }));
    await user.click(screen.getAllByRole('button', { name: 'Delete' }).at(-1)!);
    await settled();
    expect(screen.getByText('Not deleted')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });

  it('a restore refusal in the banner zone, then the after-message: no violations', async () => {
    const answers = [BULK_CONTENTION, { kind: 'done' as const, requested: 3, applied: 2 }];
    render(<BulkHarness run={async () => answers.shift()!} maxMembers={10} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Scope: archived' }));
    await user.click(screen.getByRole('checkbox', { name: 'Select every row on this page' }));
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    await settled();
    expect(screen.getByText('Not restored')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Restore' }));
    await settled();
    expect(screen.getByRole('button', { name: 'Dismiss message' })).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });
});

// B-4 step 4: the permission checklist — an editable custom role (refused boxes with reasons, help lines, a Left-out
// line, the dirty bar, a Not saved banner), a built-in role (read-only, described by the built-in line), the margin
// banner, and the read-only list (no role.edit).
describe('axe — B-4 permission checklist', () => {
  const axeDoc = async () => {
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    return result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
  };

  it('editing: a group tick with a Left-out line, the dirty bar, then a Not saved banner: no violations', { timeout: 30_000 }, async () => {
    render(<ChecklistHarness role={{ ...CUSTOM_ROLE, permission_codes: [] }} answer={SAVE_REFUSALS[0]} />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'All Purchasing permissions' }));
    expect(screen.getByText(/^Left out: /)).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await settled();
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });

  it('a built-in role, the margin banner, and the read-only list: no violations', { timeout: 30_000 }, async () => {
    const { unmount } = render(<ChecklistHarness role={OWNER_ROLE} />);
    expect(await axeDoc()).toEqual([]);
    unmount();
    const second = render(<ChecklistHarness role={MARGIN_ROLE} />);
    expect(await axeDoc()).toEqual([]);
    second.unmount();
    render(<ChecklistHarness role={CUSTOM_ROLE} canEdit={false} />);
    expect(await axeDoc()).toEqual([]);
  });
});

// Restore role (restore-role-design.md F-2 T-17): axe only; no paired mutation.
describe('axe — Restore role', () => {
  const axeDoc = async () => {
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    return result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
  };
  function Surface({ answer }: { answer: RestoreRoleResult }) {
    const ref = { current: null as HTMLElement | null };
    return (
      <TooltipProvider>
        <main>
          <h1 tabIndex={-1}>{DELETED_ROLE.name}</h1>
          <RoleRestoreActions role={DELETED_ROLE} canRestore restoreRole={async () => answer} fallbackFocusRef={ref} timeZone="UTC" />
        </main>
      </TooltipProvider>
    );
  }

  it('deleted with the button, then a refusal under it: no violations', async () => {
    render(<Surface answer={ROLE_RESTORE_REFUSALS[0]!} />);
    expect(await axeDoc()).toEqual([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Restore role' }));
    await settled();
    expect(screen.getByText('Not restored')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });

  it('the after-message with Dismiss message: no violations', async () => {
    function Restorable() {
      const [role, setRole] = useState(DELETED_ROLE);
      const ref = { current: null as HTMLElement | null };
      return (
        <TooltipProvider>
          <main>
            <h1 tabIndex={-1}>{role.name}</h1>
            <RoleRestoreActions
              role={role}
              canRestore
              restoreRole={async () => {
                const live = { ...role, archived_at: null };
                setRole(live);
                return { kind: 'restored', role: live, already: false };
              }}
              fallbackFocusRef={ref}
              timeZone="UTC"
            />
          </main>
        </TooltipProvider>
      );
    }
    render(<Restorable />);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Restore role' }));
    expect(await screen.findByText('Sample role was restored.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Dismiss message' })).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });
});

// B-4 step 5: the picker with staged ticks, the pair warning, refusals and the interrupted banner; the Waiting group with
// live and expired rows; a held conflicting pair; the own page; the no-role.view seat.
describe('axe — B-4 role picker + Waiting group', () => {
  const axeDoc = async () => {
    const result = await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } });
    return result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
  };

  it('staged ticks, the pair warning, a refusal banner and the interrupted banner: no violations', { timeout: 30_000 }, async () => {
    const answers = [PICKER_REFUSALS.assignProposalPending];
    render(
      <PickerHarness
        scene={pickerScene(JONAS, OFFERED_JONAS_BY_ADMIN, [PROPOSAL_FINANCE, PROPOSAL_EXPIRED, PROPOSAL_BY_OTHER])}
        canConfirm
        assign={() => answers.shift() ?? { kind: 'unreachable' }}
      />,
    );
    const user = userEvent.setup();
    await user.click(screen.getByRole('checkbox', { name: 'finance' }));
    await user.click(screen.getByRole('checkbox', { name: 'buyer' }));
    await user.click(screen.getByRole('checkbox', { name: 'viewer' }));
    expect(await axeDoc()).toEqual([]);
    await user.click(screen.getByRole('button', { name: 'Save roles' }));
    await settled();
    expect(screen.getByText('Not given: viewer')).toBeInTheDocument();
    expect(await axeDoc()).toEqual([]);
  });

  it('a held conflicting pair, the own page and the no-role.view seat: no violations', { timeout: 30_000 }, async () => {
    const a = render(<PickerHarness scene={pickerScene(HELD_PAIR_PERSON, OFFERED_HELD_PAIR_BY_ADMIN)} />);
    expect(await axeDoc()).toEqual([]);
    a.unmount();
    const b = render(<PickerHarness scene={pickerScene(SELF_ADMIN, OFFERED_SELF_ADMIN)} showProposals={false} />);
    expect(await axeDoc()).toEqual([]);
    b.unmount();
    render(<PickerHarness scene={pickerScene(JONAS, OFFERED_JONAS_BY_ADMIN)} roleView={false} />);
    await userEvent.setup().click(screen.getByRole('checkbox', { name: 'finance' }));
    expect(await axeDoc()).toEqual([]);
  });
});

// b3b-followup C-2: the page-level error and the root not-found, each as it renders frame-less (its own <main>).
describe('axe — page error and not found (b3b-followup C-2)', () => {
  it('the root error page and the root not-found page have no violations', async () => {
    for (const ui of [<RootError key="e" />, <RootNotFound key="n" />]) {
      const { container, unmount } = render(ui);
      const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false } } });
      expect(result.violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`)).toEqual([]);
      unmount();
    }
  });
});

// Items I-2 (items-i2-design.md Revision 1 — FINAL T-7): `/items/new`, untouched and after a client refusal (both
// field sentences showing) and after a banner.
describe('axe — /items/new (items I-2)', () => {
  it('the create form has no violations: as first shown, after the client refusal, and with a refusal banner', async () => {
    const { NewItemPage } = await import('@/app/(app)/items/new/NewItemPage');
    const { renderWired } = await import('./wired/harness');
    const { wireEnum } = await import('@/lib/bff/surface');
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'inventory_item.sku_is_unique_per_workspace', message: 'Another live item in this workspace already uses this SKU.' }), { status: 409, headers: { 'content-type': 'application/problem+json' } })));
    const { container } = renderWired(<NewItemPage />);
    const run = async () => (await axe.run(container, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
    expect(await run()).toEqual([]);
    const u = userEvent.setup();
    await u.clear(screen.getByRole('textbox', { name: 'Safety stock' }));
    await u.click(screen.getByRole('button', { name: 'Create item' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Unit of measure' })).toHaveAttribute('aria-invalid', 'true'));
    expect(await run()).toEqual([]);
    await u.type(screen.getByRole('textbox', { name: 'Safety stock' }), '0');
    await u.selectOptions(screen.getByRole('combobox', { name: 'Unit of measure' }), wireEnum('Item.CreateItemInput', 'unit_of_measure_code')[0]!);
    await u.click(screen.getByRole('button', { name: 'Create item' }));
    await screen.findByText('Not created');
    expect(await run()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

// Items I-3 T-6: the Delete item dialog with its stock line, and with a refusal inside.
describe('axe — Delete item (items I-3)', () => {
  it('the dialog with the stock line, then with a refusal inside: no violations', async () => {
    const { ItemPage } = await import('@/app/(app)/items/[id]/ItemPage');
    const { renderWired } = await import('./wired/harness');
    const I = { id: '7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', sku: 'A-1', name: 'Bolt', unit_of_measure_code: 'EA', reorder_point: '0.000000', reorder_quantity: '0.000000', safety_stock: '0.000000', supplier: null, archived_at: null, holds_stock: true };
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'transaction.contention', message: 'Some of the same records were being changed at the same moment. Nothing was saved; try again.' }), { status: 409, headers: { 'content-type': 'application/problem+json' } })));
    renderWired(<ItemPage initial={I} canEdit canRestore canDelete />);
    const run = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Delete item' }));
    expect(screen.getByText("This item still holds stock in at least one location, so it can't be deleted until none is left. Stock in quarantine is included.")).toBeInTheDocument();
    expect(await run()).toEqual([]);
    await u.click(screen.getAllByRole('button', { name: 'Delete item' }).at(-1)!);
    await screen.findByText('Not deleted');
    expect(await run()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

describe("axe — the item's preferred supplier", () => {
  it('the field with none and with one, its sentence, and the choice dialog: no violations', async () => {
    const { ItemPage } = await import('@/app/(app)/items/[id]/ItemPage');
    const { json, page, problem, renderWired, stubFetch } = await import('./wired/harness');
    const S = { id: 'c1b2c3d4-0000-4000-8000-000000000001', code: 'ACME', name: 'Acme Supplies', currency_code: 'GBP', archived_at: null };
    const I = { id: '7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', sku: 'A-1', name: 'Bolt', unit_of_measure_code: 'EA', reorder_point: '0.000000', reorder_quantity: '0.000000', safety_stock: '0.000000', supplier: null, archived_at: null, holds_stock: false };
    stubFetch([json(200, page([S])), problem(422, 'validation-failed', { errors: [{ pointer: '/supplier_id', code: 'unknown_reference', message: 'x' }] })]);
    renderWired(
      <main>
        <ItemPage initial={I} canEdit canRestore canChooseSupplier />
      </main>,
    );
    const run = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);
    const u = userEvent.setup();
    expect(await run()).toEqual([]);
    await u.click(screen.getByRole('button', { name: 'Choose a supplier' }));
    await screen.findByRole('dialog');
    expect(await run()).toEqual([]);
    await u.click(screen.getByRole('button', { name: 'Choose ACME' }));
    await u.click(screen.getByRole('button', { name: 'Save' }));
    await screen.findByText('This supplier was deleted after you opened the list. Choose another one.');
    expect(await run()).toEqual([]);
    vi.unstubAllGlobals();
  });
});

// Stock ST-1 (stock-plan.md §3.1, §6.7): the movement list with rows, a filtered empty state, and the movement page,
// each inside the frame's <main> as the app renders it.
describe('axe — stock movements (stock ST-1)', () => {
  const ITEM = { id: 'c1b2c3d4-0000-4000-8000-000000000001', sku: 'WID-001', name: 'Widget' };
  const M = { id: 'a1b2c3d4-0000-4000-8000-000000000001', quantity: '-2.500000', occurred_at: '2026-03-04T11:00:00Z', reason: 'receipt', source_type: 'goods_receipt', source_id: 'e1b2c3d4-0000-4000-8000-000000000003', inventory_item: ITEM, storage_location: { id: 'c9b2c3d4-0000-4000-8000-000000000001', code: 'A-01' }, unit_of_measure_code: 'EA' };
  const gates = { goodsReceipt: true, movement: true, shipment: true, customerReturn: true };
  const run = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);

  it('the list with rows, filtered: no violations', async () => {
    const { StockMovementsList } = await import('@/app/(app)/stock-movements/StockMovementsList');
    const { renderWired } = await import('./wired/harness');
    renderWired(<main><StockMovementsList initial={{ kind: 'ok', items: [M], nextCursor: 'n1', previousCursor: null, tenantHasRows: true }} itemId={ITEM.id} itemName={{ sku: ITEM.sku, name: ITEM.name }} gates={gates} canOpenItem canListOrders /></main>);
    expect(await run()).toEqual([]);
  });

  it('a filtered empty state and the unknown-item state: no violations', async () => {
    const { StockMovementsList } = await import('@/app/(app)/stock-movements/StockMovementsList');
    const { StockMovementsUnknownItem } = await import('@/app/(app)/stock-movements/StockMovementStates');
    const { renderWired } = await import('./wired/harness');
    const { unmount } = renderWired(<main><StockMovementsList initial={{ kind: 'ok', items: [], nextCursor: null, previousCursor: null, tenantHasRows: true }} itemId={ITEM.id} itemName={null} gates={gates} canOpenItem canListOrders /></main>);
    expect(await run()).toEqual([]);
    unmount();
    render(<main><StockMovementsUnknownItem /></main>);
    expect(await run()).toEqual([]);
  });

  it('the movement page: no violations', async () => {
    const { StockMovementPage } = await import('@/app/(app)/stock-movements/[id]/StockMovementPage');
    const { sourceOf } = await import('@/lib/stock/source');
    const { renderWired } = await import('./wired/harness');
    renderWired(<main><StockMovementPage movement={M} source={sourceOf(M, gates)} receiptNumber="GR-000123" partnerLocation={null} canOpenItem canListMovements /></main>);
    expect(await run()).toEqual([]);
  });
});

// Stock ST-2 (stock-st2-plan.md §7.5-8): the one-item and one-location views (with badges and the unknown banner), the
// picker's step 2, the withheld page and S-9a, each inside the frame's <main>.
describe('axe — stock on hand (stock ST-2)', () => {
  const W = 'a1000000-0000-4000-8000-000000000001';
  const L = 'b1000000-0000-4000-8000-000000000001';
  const I = 'c1000000-0000-4000-8000-000000000001';
  const ROW = { id: 'd1000000-0000-4000-8000-000000000001', inventory_item: { id: I, sku: 'WID-001', name: 'Widget' }, storage_location: { id: L, code: 'Q-01' }, warehouse: { id: W, name: 'Main' }, qty_on_hand: '2.500000', unit_of_measure_code: 'EA', version: 1, place_status: { quarantine: false, location_archived: false, warehouse_archived: false } };
  const NONE = { quarantine: false, locationArchived: false, warehouseArchived: false, unknown: false };
  const run = async () => (await axe.run(document.body, { rules: { 'color-contrast': { enabled: false } } })).violations.map((v) => `${v.id}: ${v.nodes.length} × ${v.help}`);

  it('the one-item view (badges, the banner) and the one-location view: no violations', async () => {
    const { StockLevelsView } = await import('@/app/(app)/stock/StockLevelsView');
    const { renderWired } = await import('./wired/harness');
    const { unmount } = renderWired(
      <main>
        <StockLevelsView scope="item" itemId={I} item={{ sku: 'WID-001', name: 'Widget', unit: 'EA', archived: false }} rows={[{ row: ROW, marker: { ...NONE, quarantine: true, unknown: true }, warehouseCode: 'WH-1' }]} tenantHasRows canOpenItem canListMovements canListOrders canCount countPermission="stock_movement.adjust" locationChoicePermissions={{ warehouses: 'warehouse.view', locations: 'storage_location.view' }} />
      </main>,
    );
    expect(await run()).toEqual([]);
    unmount();
    renderWired(
      <main>
        <StockLevelsView scope="location" warehouse={{ id: W, code: 'WH-1', name: 'Main' }} location={{ id: L, code: 'Q-01' }} marker={{ ...NONE, quarantine: true, warehouseArchived: true }} rows={[ROW]} tenantHasRows canOpenItem canListOrders canListMovements canCount countPermission="stock_movement.adjust" locationChoicePermissions={{ warehouses: 'warehouse.view', locations: 'storage_location.view' }} />
      </main>,
    );
    expect(await run()).toEqual([]);
  });

  // Stock ST-3a-2: Count's form over the view, filled in, then with both field errors.
  it('the count form, with its preview and with its errors: no violations', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const { StockLevelsView } = await import('@/app/(app)/stock/StockLevelsView');
    const { problem, renderWired, stubFetch } = await import('./wired/harness');
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/counted_quantity', code: 'negative', message: 'm' }, { pointer: '/note', code: 'blank', message: 'm' }] })]);
    renderWired(
      <main>
        <StockLevelsView scope="item" itemId={I} item={{ sku: 'WID-001', name: 'Widget', unit: 'EA', archived: false }} rows={[{ row: ROW, marker: { ...NONE, quarantine: true }, warehouseCode: 'WH-1' }]} tenantHasRows canOpenItem canListMovements canListOrders canCount countPermission="stock_movement.adjust" locationChoicePermissions={{ warehouses: 'warehouse.view', locations: 'storage_location.view' }} />
      </main>,
    );
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'Count in Q-01, WH-1 — Main' }));
    await u.type(screen.getByRole('textbox', { name: 'Counted quantity' }), '3');
    expect(await run()).toEqual([]);
    await u.click(screen.getByRole('button', { name: 'Record count' }));
    await screen.findByText('Say why the stock is being corrected.');
    expect(await run()).toEqual([]);
  });

  // Stock ST-3b: the two choices before a count where no row exists, and the form they open on 0.
  it('the item choice, the location choice and the no-row form: no violations', async () => {
    const { default: userEvent } = await import('@testing-library/user-event');
    const { StockLevelsView } = await import('@/app/(app)/stock/StockLevelsView');
    const { json, renderWired, stubFetch } = await import('./wired/harness');
    const I2 = 'c2000000-0000-4000-8000-000000000002';
    stubFetch([json(200, { items: [{ id: I2, sku: 'NUT-5', name: 'Nut', unit_of_measure_code: 'EA' }], next_cursor: null, previous_cursor: null, tenant_has_rows: true })]);
    const u = userEvent.setup();
    const { unmount } = renderWired(
      <main>
        <StockLevelsView scope="location" warehouse={{ id: W, code: 'WH-1', name: 'Main' }} location={{ id: L, code: 'Q-01' }} marker={NONE} rows={[ROW]} tenantHasRows canOpenItem={false} canListOrders canListMovements canCount canCountNew itemsPermission="inventory_item.view" countPermission="stock_movement.adjust" locationChoicePermissions={{ warehouses: 'warehouse.view', locations: 'storage_location.view' }} />
      </main>,
    );
    await u.click(screen.getByRole('button', { name: 'Count another item in this location' }));
    // Waits on the row's text, not on the button's name, so a nameless Choose is axe's to catch.
    await screen.findByText('Nut');
    expect(await run()).toEqual([]);
    await u.click(screen.getByRole('button', { name: 'Choose NUT-5' }));
    await screen.findByRole('textbox', { name: 'Counted quantity' });
    expect(await run()).toEqual([]);
    unmount();
    stubFetch([json(200, { items: [{ id: W, code: 'WH-1', name: 'Main', archived_at: null }], next_cursor: null, tenant_has_rows: true })]);
    renderWired(
      <main>
        <StockLevelsView scope="item" itemId={I} item={{ sku: 'WID-001', name: 'Widget', unit: 'EA', archived: false }} rows={[{ row: ROW, marker: NONE, warehouseCode: 'WH-1' }]} tenantHasRows canOpenItem canListMovements canListOrders canCount canCountNew countPermission="stock_movement.adjust" locationChoicePermissions={{ warehouses: 'warehouse.view', locations: 'storage_location.view' }} />
      </main>,
    );
    await u.click(screen.getByRole('button', { name: 'Count in another location' }));
    await screen.findByRole('option', { name: 'WH-1 — Main' });
    await u.click(screen.getByRole('button', { name: 'Count in this location' }));
    await screen.findByText('Choose the location you counted.');
    expect(await run()).toEqual([]);
  });

  it('step 2, the withheld page and S-9a: no violations', async () => {
    const { StockLocationStep } = await import('@/app/(app)/stock/StockPicker');
    const { StockFailed, StockWithheld } = await import('@/app/(app)/stock/StockStates');
    const { renderWired } = await import('./wired/harness');
    let r = renderWired(<main><StockLocationStep warehouse={{ id: W, code: 'WH-1', name: 'Main', archived_at: '2026-10-01T00:00:00Z' }} locations={[{ id: L, code: 'Q-01', kind: 'quarantine' }]} /></main>);
    expect(await run()).toEqual([]);
    r.unmount();
    r = renderWired(<main><StockWithheld missing={['storage_location.view', 'warehouse.view']} /></main>);
    expect(await run()).toEqual([]);
    r.unmount();
    const { StockItemStep } = await import('@/app/(app)/stock/StockItemStep');
    const items = { kind: 'ok', items: [{ id: L, sku: 'WID-001', name: 'Widget', unit_of_measure_code: 'EA' }], nextCursor: null, previousCursor: null, tenantHasRows: true } as const;
    r = renderWired(<main><StockItemStep initial={{ ...items, items: [...items.items] }} badAddress missing={['storage_location.view']} permission="inventory_item.view" /></main>);
    expect(await run()).toEqual([]);
    r.unmount();
    renderWired(<main><StockFailed heading="Stock on hand" body="The list of locations couldn't be loaded." unreachable={false} /></main>);
    expect(await run()).toEqual([]);
  });
});
