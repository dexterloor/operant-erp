import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { StrictMode, useState } from 'react';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Permission } from '@/lib/api/permissions';
import type { Role } from '@/lib/api/roles';
import type { SaveRoleResult } from '@/lib/permissions/results';
import { MARGIN_TAGS, MODULE_HEADINGS, PERMISSION_LABELS } from '@/copy/permissionLabels';
import { wireEnum } from '@/lib/bff/surface';
import { CUSTOM_ROLE, MARGIN_ROLE, OWNER_ROLE, PERMISSIONS, PURCHASING_MANAGER_ROLE, SAVE_REFUSALS, UNLABELLED_PERMISSION } from '@/components/preview/fixtures/permissions';
import { PermissionChecklist } from '@/components/permissions/PermissionChecklist';
import { ChecklistHarness } from './harness';

// Behaviour of the permission checklist (§5.15): design round 6 brief §2b, permission-labels.md Rev 2, ux-copy-frontend.md
// Rev 3 items 5–6, R4-1 "Checklist page", R4-4 L-7/L-10, b4-owed-copy.md Rev 2 > 1 (R1-1, R1-3, R1-4, R1-5, R1-6, R1-7).
// Copy is asserted as literal text, word for word.

/** The injected action has answered and its result is rendered (no `aria-busy` left) — b4-step3-progress.md "Flake". */
const settled = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
const box = (name: string) => screen.getByRole('checkbox', { name });
const groupOf = (heading: string) => screen.getByRole('region', { name: heading });
const role = (codes: string[], over: Partial<Role> = {}): Role => ({ ...CUSTOM_ROLE, permission_codes: codes, ...over });
/** The status regions outside every group: the after-save one (ux-confirm-b4.md §2.6), then the notice's change of words (FE-R73). */
const savedRegion = () => {
  const outside = screen.getAllByRole('status').filter((r) => r.closest('section') === null);
  expect(outside).toHaveLength(2);
  return outside[0]!;
};
const noticeRegion = () => screen.getAllByRole('status').filter((r) => r.closest('section') === null)[1]!;
const SAVED = "This role's permissions are saved.";
const MARGIN = 'People with this role can see both what goods cost and what they sell for, so they can work out your margins.';

async function save(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: 'Save changes' }));
  await settled();
}

describe('PermissionChecklist — groups, labels, counts', () => {
  it('groups by module in the sidebar order with the ruled headings; one labelled box per code', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(MODULE_HEADINGS.map((m) => m.heading));
    // One role query names every box (each accessible name computed once); a `box()` per label re-scanned all ~70
    // boxes for each of the ~60 labels and made this the slowest test in the suite (2.3 s alone, measured 2026-10-30).
    // Same check as before: every label names exactly one box.
    const names: string[] = [];
    const boxes = screen.getAllByRole('checkbox', { name: (n) => (names.push(n), true) });
    for (const code of Object.keys(PERMISSION_LABELS)) {
      const label = PERMISSION_LABELS[code]!.label;
      expect(names.filter((n) => n === label), label).toHaveLength(1);
    }
    expect(boxes).toHaveLength(PERMISSIONS.length + MODULE_HEADINGS.length);
  });

  it('header "{n} of {total} permissions" counts the served catalogue (never a typed total); groups "{n} of {m}"', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    expect(screen.getByText(`6 of ${PERMISSIONS.length} permissions`)).toBeInTheDocument();
    expect(within(groupOf('Purchasing')).getByText('2 of 8')).toBeInTheDocument();
    expect(within(groupOf('Sales')).getByText('2 of 16')).toBeInTheDocument();
    await userEvent.setup().click(box('View customers'));
    expect(screen.getByText(`7 of ${PERMISSIONS.length} permissions`)).toBeInTheDocument();
  });

  it('a smaller served catalogue gives a smaller total', () => {
    const three = PERMISSIONS.filter((p) => p.module === 'Modules\\Customers').slice(0, 3);
    render(<ChecklistHarness role={role([])} permissions={three} />);
    expect(screen.getByText('0 of 3 permissions')).toBeInTheDocument();
  });

  it('the group box is named "All {group} permissions" and shows mixed', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    expect(box('All Sales permissions')).toBePartiallyChecked();
    expect(box('All Customers permissions')).not.toBeChecked();
  });

  it('the three help lines are always shown under their box; Edit workspace settings is enabled', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    expect(box('Issue credit notes without a return')).toHaveAccessibleDescription(expect.stringContaining('Gives money back to a customer when no goods come back.'));
    expect(box('Give and take away roles')).toHaveAccessibleDescription(
      'Lets them give any built-in role except owner, even one with more access than they have. A role with owner-level permissions takes effect only once an owner confirms it.',
    );
    const owner = box('Edit workspace settings, and count as an owner');
    expect(owner).not.toHaveAttribute('aria-disabled');
    expect(owner).toHaveAccessibleDescription(expect.stringMatching(/^Anyone with this counts as an owner\. .*someone who has it\.$/));
  });

  it('a code with no label shows only the server description', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} permissions={[...PERMISSIONS, UNLABELLED_PERMISSION]} />);
    expect(within(groupOf('Forecasting')).getByRole('checkbox', { name: 'example report: view' })).toBeInTheDocument();
  });

  it('the label map holds exactly the served catalogue codes (a missing label falls back; an extra one is dead copy)', () => {
    expect(Object.keys(PERMISSION_LABELS).sort()).toEqual(PERMISSIONS.map((p) => p.code).sort());
  });
});

describe('PermissionChecklist — separation of duty from served sod_rows', () => {
  it('a box that would complete a split is aria-disabled with the ruled sentence; it carries its SoD markers', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const approve = box('Approve and place purchase orders');
    expect(approve).toHaveAttribute('aria-disabled', 'true');
    expect(approve).toHaveAccessibleDescription(
    "Shows what goods cost SoD-1 SoD-2 Can't be in the same role as Create purchase orders: one person could then raise purchase orders and also approve or cancel them (SoD-1).",
    );
    expect(box('Record and reverse payments')).toHaveAccessibleDescription(
      "Shows what goods sell for SoD-3 Can't be in the same role as Issue invoices: one person could then issue invoices and also record their payment, void them or credit them (SoD-3).",
    );
    await userEvent.setup().click(approve);
    expect(approve).not.toBeChecked();
  });

  it('only split boxes are refused: no box is disabled because the editor lacks a permission', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const refused = screen.getAllByRole('checkbox').filter((b) => b.getAttribute('aria-disabled') === 'true').map((b) => b.closest('label')?.textContent ?? '');
    expect(refused).toEqual([
      'Approve and place purchase orders',
      'Cancel purchase orders',
      'Receive deliveries',
      'Pick and ship orders',
      'Record and reverse payments',
      'Void invoices',
      'Issue credit notes for returns',
      'Issue credit notes without a return',
    ]);
  });

  it('unticking the cause clears the reason at once', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    await userEvent.setup().click(box('Create purchase orders'));
    const approve = box('Approve and place purchase orders');
    expect(approve).not.toHaveAttribute('aria-disabled');
    expect(screen.queryByText(/Can't be in the same role as Create purchase orders/)).toBeNull();
  });

  it('group tick: leaves out the controlled halves and says so in the group line; the group shows mixed', async () => {
    render(<ChecklistHarness role={role([])} />);
    const purchasing = groupOf('Purchasing');
    const line = within(purchasing).getByRole('status');
    expect(line).toBeEmptyDOMElement();
    await userEvent.setup().click(box('All Purchasing permissions'));
    expect(line).toHaveTextContent(
      'Left out: Approve and place purchase orders, Cancel purchase orders and Receive deliveries, because each would complete a separation-of-duty split.',
    );
    expect(box('All Purchasing permissions')).toBePartiallyChecked();
    expect(box('Create purchase orders')).toBeChecked();
    expect(box('Approve and place purchase orders')).toHaveAttribute('aria-disabled', 'true');
  });

  it('group tick: a box refused before the click stays as it was and is not listed', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const user = userEvent.setup();
    await user.click(box('All Purchasing permissions'));
    expect(within(groupOf('Purchasing')).getByRole('status')).toBeEmptyDOMElement();
    expect(box('Approve and place purchase orders')).not.toBeChecked();
    await user.click(box('All Sales permissions'));
    expect(within(groupOf('Sales')).getByRole('status')).toBeEmptyDOMElement();
  });

  it('every group line is mounted empty from first render (R4-4 L-2)', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const regions = document.querySelectorAll('section[aria-labelledby] [role="status"]');
    expect(regions).toHaveLength(MODULE_HEADINGS.length);
    for (const r of regions) expect(r).toBeEmptyDOMElement();
  });

  it('the after-save region is mounted at the root, empty, from first render (ux-confirm-b4.md §2.6)', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    expect(savedRegion()).toBeEmptyDOMElement();
    expect(savedRegion()).toBeVisible();
  });
});

describe('PermissionChecklist — built-in and read-only', () => {
  it('built-in owner: every box ticked and read-only, described by the built-in line; markers, no conflict reason', async () => {
    render(<ChecklistHarness role={OWNER_ROLE} />);
    expect(screen.getByText('Built-in')).toBeInTheDocument();
    expect(screen.getByText("Built-in role. It can't be changed or deleted.")).toBeInTheDocument();
    for (const b of screen.getAllByRole('checkbox')) {
      expect(b).toHaveAttribute('aria-disabled', 'true');
      expect(b).toHaveAccessibleDescription(expect.stringContaining("Built-in role. It can't be changed or deleted."));
    }
    expect(box('Approve and place purchase orders')).toBeChecked();
    expect(box('Create purchase orders')).toBeChecked();
    expect(box('Approve and place purchase orders')).toHaveAccessibleDescription("Shows what goods cost SoD-1 SoD-2 Built-in role. It can't be changed or deleted.");
    expect(screen.queryByText(/Can't be in the same role/)).toBeNull();
    const user = userEvent.setup();
    await user.click(box('Approve and place purchase orders'));
    await user.click(box('All Sales permissions'));
    expect(box('Approve and place purchase orders')).toBeChecked();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('built-in purchasing_manager holds both halves of SoD-1: both ticked, no reason on any box (the built-in line is the one cause)', () => {
    render(<ChecklistHarness role={PURCHASING_MANAGER_ROLE} />);
    expect(box('Create purchase orders')).toBeChecked();
    expect(box('Approve and place purchase orders')).toBeChecked();
    expect(screen.queryByText(/Can't be in the same role/)).toBeNull();
    expect(box('Receive deliveries')).toHaveAccessibleDescription("SoD-2 Built-in role. It can't be changed or deleted.");
  });

  it('without role.edit no box is offered: each group lists the role\'s permissions', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} canEdit={false} />);
    expect(screen.queryAllByRole('checkbox')).toHaveLength(0);
    // Label and BK-7 tag read separately (the tag is its own span, never joined into the label string; N-BK7-1).
    const row = (li: HTMLElement) => ({ label: li.firstChild?.textContent, tag: li.querySelector('span')?.textContent?.trim() ?? null });
    expect(within(groupOf('Purchasing')).getAllByRole('listitem').map(row)).toEqual([
      { label: 'View purchase orders', tag: 'Shows what goods cost' },
      { label: 'Create purchase orders', tag: 'Shows what goods cost' },
    ]);
    expect(within(groupOf('Sales')).getAllByRole('listitem').map(row)).toEqual([
      { label: 'View invoices and credit notes', tag: 'Shows what goods sell for' },
      { label: 'Issue invoices', tag: 'Shows what goods sell for' },
    ]);
    // A `none` code has no tag.
    expect(within(groupOf('Inventory')).getAllByRole('listitem').map(row)).toEqual([{ label: 'View items', tag: null }]);
    // The after-save region is mounted in every mode (restore-role-design.md R1 M-5: a restore turns this list editable
    // without a new node), and stays empty while nothing can be saved.
    expect(savedRegion()).toHaveTextContent('');
  });
});

describe('PermissionChecklist — dirty bar and save', () => {
  it('"1 change" / "{n} changes" · Discard · Save changes; Discard puts the saved set back', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    const user = userEvent.setup();
    await user.click(box('View customers'));
    expect(screen.getByText('1 change')).toBeInTheDocument();
    await user.click(box('View items'));
    expect(screen.getByText('2 changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(box('View items')).toBeChecked();
    expect(box('View customers')).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('Save sends the whole set, sorted; on success the bar goes and focus goes to the page heading', async () => {
    const sent: (readonly string[])[] = [];
    render(<ChecklistHarness role={CUSTOM_ROLE} onSave={(c) => sent.push(c)} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(sent).toEqual([[...CUSTOM_ROLE.permission_codes, 'customer.view'].sort()]);
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(box('View customers')).toBeChecked();
  });

  it('margin: no banner before save, whatever is ticked; after save it follows the served margin_exposure (L-10)', async () => {
    const margin = 'People with this role can see both what goods cost and what they sell for, so they can work out your margins.';
    render(<ChecklistHarness role={role(['purchase_order.view'])} answer={(codes) => ({ kind: 'saved', role: role([...codes], { margin_exposure: true }) })} />);
    const user = userEvent.setup();
    await user.click(box('View sales orders'));
    expect(screen.queryByText(margin)).toBeNull();
    await save(user);
    expect(screen.getByText(margin)).toBeInTheDocument();
  });

  it('margin from the 200 alone, before any re-read; and on load when the read role says so', async () => {
    const margin = 'People with this role can see both what goods cost and what they sell for, so they can work out your margins.';
    const { unmount } = render(<ChecklistHarness role={role(['purchase_order.view'])} reread={false} answer={(codes) => ({ kind: 'saved', role: role([...codes], { margin_exposure: true }) })} />);
    const user = userEvent.setup();
    await user.click(box('View sales orders'));
    await save(user);
    expect(screen.getByText(margin)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
    unmount();
    render(<ChecklistHarness role={MARGIN_ROLE} />);
    expect(screen.getByText(margin)).toBeInTheDocument();
  });

  it('L-8: after a 200 the root region says the changes are saved, after focus moves to the h1; nothing about the margin when it did not appear', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(savedRegion().textContent).toBe(SAVED);
  });

  it('L-8: the margin sentence is appended only when the save made the warning appear', async () => {
    const { unmount } = render(<ChecklistHarness role={role(['purchase_order.view'])} answer={(codes) => ({ kind: 'saved', role: role([...codes], { margin_exposure: true }) })} />);
    const user = userEvent.setup();
    await user.click(box('View sales orders'));
    await save(user);
    expect(savedRegion().textContent).toBe(`${SAVED} ${MARGIN}`);
    unmount();
    render(<ChecklistHarness role={MARGIN_ROLE} answer={(codes) => ({ kind: 'saved', role: { ...MARGIN_ROLE, permission_codes: [...codes] } })} />);
    await user.click(box('View customers'));
    await save(user);
    expect(savedRegion().textContent).toBe(SAVED);
  });

  it('M-4: two saves in a row both announce — the region is empty while the second runs, and holds the sentence again after', async () => {
    let release: () => void = () => {};
    let first = true;
    render(
      <ChecklistHarness
        role={CUSTOM_ROLE}
        answer={(codes) => {
          const saved = { kind: 'saved' as const, role: { ...CUSTOM_ROLE, permission_codes: [...codes] } };
          if (first) {
            first = false;
            return saved;
          }
          return new Promise((r) => (release = () => r(saved)));
        }}
      />,
    );
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(savedRegion().textContent).toBe(SAVED);
    await user.click(box('View items'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save changes' })).toHaveAttribute('aria-busy', 'true'));
    expect(savedRegion()).toBeEmptyDOMElement();
    release();
    await settled();
    expect(savedRegion().textContent).toBe(SAVED);
  });

  it('M-4: the saved sentence goes on the next tick, the next group tick and on Discard', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(savedRegion().textContent).toBe(SAVED);
    await user.click(box('View items'));
    expect(savedRegion()).toBeEmptyDOMElement();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    await user.click(box('View items'));
    await save(user);
    expect(savedRegion().textContent).toBe(SAVED);
    await user.click(box('All Customers permissions'));
    expect(savedRegion()).toBeEmptyDOMElement();
    await user.click(box('All Customers permissions'));
    await save(user);
    expect(savedRegion().textContent).toBe(SAVED);
    await user.click(box('View customers'));
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(savedRegion()).toBeEmptyDOMElement();
  });

  it('a refused save says nothing in the root region', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} answer={SAVE_REFUSALS[0]!} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(savedRegion()).toBeEmptyDOMElement();
  });

  for (const refusal of SAVE_REFUSALS) {
    it(`refused (${refusal.rule}): "Not saved", the server's sentence, focus on the heading; the changes stay`, async () => {
      render(<ChecklistHarness role={CUSTOM_ROLE} answer={refusal} />);
      const user = userEvent.setup();
      await user.click(box('Correct stock levels by a count, and move stock between locations'));
      await save(user);
      const heading = screen.getByText('Not saved');
      await waitFor(() => expect(heading).toHaveFocus());
      expect(screen.getByText(refusal.message)).toBeInTheDocument();
      expect(screen.getByText('1 change')).toBeInTheDocument();
      expect(box('Correct stock levels by a count, and move stock between locations')).toBeChecked();
    });
  }

  it('a refusal with no message: R1-7 step 5', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} answer={{ kind: 'refused', rule: 'idempotency-key-conflict', message: '' }} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(screen.getByText("This change wasn't made. Reload the page to see where things stand, then try again.")).toBeInTheDocument();
  });

  const interrupted = "Your changes may not have been saved. They're still here: press Save changes to send them again.";
  for (const [label, answer, heading] of [
    ['unreachable', { kind: 'unreachable' }, "We couldn't reach the server."],
    ['thrown', 'throw', "We couldn't reach the server."],
    ['5xx', { kind: 'server-error' }, 'Something went wrong on our side.'],
  ] as const) {
    it(`interrupted (${label}): R1-1 heading, R1-3 body; the dirty bar and its count stay`, async () => {
      render(<ChecklistHarness role={CUSTOM_ROLE} answer={answer} />);
      const user = userEvent.setup();
      await user.click(box('View customers'));
      await save(user);
      await waitFor(() => expect(screen.getByText(heading)).toHaveFocus());
      expect(screen.getByText(interrupted)).toBeInTheDocument();
      expect(screen.queryByText('Not saved')).toBeNull();
      expect(screen.getByText('1 change')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'Save changes' })).toBeInTheDocument();
    });
  }

  it('403: "Not saved" and the fixed permission name in emphasis (R1-5)', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} answer={{ kind: 'forbidden' }} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    const em = screen.getByText('Edit roles', { selector: 'em' });
    expect(em.parentElement).toHaveTextContent('This needs the Edit roles permission, which you no longer have. Your workspace administrator can grant it.');
  });

  it('404: "Not saved" with the ST-5 sentences (R1-6)', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} answer={{ kind: 'not-found' }} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(screen.getByText("We couldn't find that. It may have been deleted, or you may not have access.")).toBeInTheDocument();
  });

  it('401: no in-page copy (R1-4)', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} answer={{ kind: 'session-ended' }} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    expect(screen.queryByText('Not saved')).toBeNull();
    expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
  });

  it('a repeated refusal moves focus to the heading again', async () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} answer={SAVE_REFUSALS[0]} />);
    const user = userEvent.setup();
    await user.click(box('View customers'));
    await save(user);
    await waitFor(() => expect(screen.getByText('Not saved')).toHaveFocus());
    await user.click(box('View items'));
    await save(user);
    await waitFor(() => expect(screen.getByText('Not saved')).toHaveFocus());
  });

  it('a new role resets the edits (derived reset), also under StrictMode', async () => {
    const { rerender } = render(
      <StrictMode>
        <ChecklistHarness key="a" role={CUSTOM_ROLE} />
      </StrictMode>,
    );
    await userEvent.setup().click(box('View customers'));
    expect(screen.getByText('1 change')).toBeInTheDocument();
    rerender(
      <StrictMode>
        <ChecklistHarness key="b" role={MARGIN_ROLE} />
      </StrictMode>,
    );
    expect(screen.queryByText('1 change')).toBeNull();
    expect(box('View customers')).not.toBeChecked();
  });

  it('no shipped server sentence is stored in src/copy or src/components/permissions', () => {
    const root = path.resolve(__dirname, '../../src');
    const read = (dir: string) => readdirSync(path.join(root, dir)).map((f) => readFileSync(path.join(root, dir, f), 'utf8')).join('\n');
    const src = read('copy') + read('components/permissions');
    for (const r of SAVE_REFUSALS) expect(src.includes(r.message), r.rule).toBe(false);
  });
});

// b4-step4-gaps.md Revision 2 (FINAL), G-c (RED F-1): a served SoD id with no clause in copy/sod.ts behaves exactly as a
// known id — refused, marked, left out by a group tick — and only the reason WORDING falls back (confirmed by
// ux-confirm-b4.md), with one dev warning per id. `SoD-9` is a test-only row: today it is never served (version-skew guard).
describe('PermissionChecklist — an SoD id with no clause (G-c)', () => {
  const SKEW: Permission[] = [
    { code: 'zz_prep.create', module: 'Modules\\Inventory', description: 'zz prep: create', sod_rows: [{ id: 'SoD-9', half: 'preparing' }], margin_side: 'none' },
    { code: 'zz_ctl.approve', module: 'Modules\\Inventory', description: 'zz ctl: approve', sod_rows: [{ id: 'SoD-9', half: 'controlled' }], margin_side: 'none' },
  ];
  const withSkew = [...PERMISSIONS, ...SKEW];
  const fallback = "Can't be in the same role as zz prep: create: together they would complete a separation-of-duty split (SoD-9).";

  it('(1) the box is refused with the fallback sentence; one dev warning per id', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { rerender } = render(<ChecklistHarness key="x" role={role(['zz_prep.create'])} permissions={withSkew} />);
    const box9 = box('zz ctl: approve');
    expect(box9).toHaveAttribute('aria-disabled', 'true');
    expect(box9).toHaveAccessibleDescription(`SoD-9 ${fallback}`);
    rerender(<ChecklistHarness key="y" role={role(['zz_prep.create'])} permissions={withSkew} />);
    expect(warn.mock.calls.filter((c) => String(c[0]).includes('SoD-9'))).toHaveLength(1);
    warn.mockRestore();
  });

  it('(2) its SoD id marker renders and is in aria-describedby', () => {
    render(<ChecklistHarness role={role([])} permissions={withSkew} />);
    const b = box('zz prep: create');
    const ids = (b.getAttribute('aria-describedby') ?? '').split(' ');
    expect(ids.map((id) => document.getElementById(id)?.textContent)).toContain('SoD-9');
    expect(within(groupOf('Inventory')).getAllByText('SoD-9')).toHaveLength(2);
  });

  it('(3) a group tick leaves out its controlled half and announces it', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    render(<ChecklistHarness role={role([])} permissions={withSkew} />);
    await userEvent.setup().click(box('All Inventory permissions'));
    expect(within(groupOf('Inventory')).getByRole('status')).toHaveTextContent('Left out: zz ctl: approve, because each would complete a separation-of-duty split.');
    expect(box('zz prep: create')).toBeChecked();
    expect(box('zz ctl: approve')).not.toBeChecked();
    vi.restoreAllMocks();
  });
});

// R-15 (r15-red.md > r15-recommendation.md §2.2, §3): every committed `saved` is reported once, after the saved message is
// on screen; the page decides whether to refresh (it knows whether its re-read was shown). Never after a non-success.
describe('PermissionChecklist — R-15, the report after a save', () => {
  const quiet = () => new Promise((r) => setTimeout(r, 30));

  it('T-12: saved → onSaved exactly once, with the saved announcement already in the region', async () => {
    const user = userEvent.setup();
    const seen: string[] = [];
    const onSaved = vi.fn(() => {
      seen.push(savedRegion().textContent ?? '');
    });
    render(<ChecklistHarness role={CUSTOM_ROLE} onSaved={onSaved} />);
    await user.click(box('View customers'));
    await save(user);
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    await quiet();
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([SAVED]);
  });

  it('T-12: refused, unreachable and forbidden → 0', async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    for (const answer of [SAVE_REFUSALS[0]!, { kind: 'unreachable' as const }, { kind: 'forbidden' as const }]) {
      const v = render(<ChecklistHarness role={CUSTOM_ROLE} onSaved={onSaved} answer={answer} />);
      await user.click(box('View customers'));
      await save(user);
      await quiet();
      v.unmount();
    }
    expect(onSaved).not.toHaveBeenCalled();
  });
});

// BK-7: the per-box margin tag from the served `margin_side` (docs/design/bk7-bk36/confirms.md U-3, U-4; recommendation.md
// Revision 1 FINAL item 10). Plain secondary text on the box's row after the label, read as the box's description, never as
// part of its name. It is a label, never the warning: the banner still follows only the served `margin_exposure`.
describe('PermissionChecklist — the margin tag (BK-7)', () => {
  const COST = 'Shows what goods cost';
  const SALE = 'Shows what goods sell for';
  const codeOfLabel = new Map(Object.entries(PERMISSION_LABELS).map(([code, l]) => [l.label, code]));
  const sideOf = new Map(PERMISSIONS.map((p) => [p.code, p.margin_side]));

  it('the two sentences, word for word, cover exactly the served sides other than none', () => {
    expect(MARGIN_TAGS).toEqual({ cost: COST, sale: SALE });
    expect(Object.keys(MARGIN_TAGS).sort()).toEqual(wireEnum('Permission', 'margin_side').filter((s) => s !== 'none').sort());
  });

  it('every box: its name is its label alone; a cost or sale box is described first by its tag, a none box has no tag', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const seen = { cost: 0, sale: 0, none: 0 };
    const boxes = screen.getAllByRole('checkbox', { name: (n) => !n.startsWith('All ') });
    expect(boxes).toHaveLength(PERMISSIONS.length);
    for (const b of boxes) {
      const name = b.closest('label')!.textContent!;
      const code = codeOfLabel.get(name)!;
      const side = sideOf.get(code)!;
      expect(b, code).toHaveAccessibleName(PERMISSION_LABELS[code]!.label);
      seen[side] += 1;
      if (side === 'none') expect(b, code).not.toHaveAccessibleDescription(/Shows what goods/);
      else expect(b, code).toHaveAccessibleDescription(expect.stringMatching(new RegExp(`^${side === 'cost' ? COST : SALE}( |$)`)));
    }
    // Not an empty domain: the fixture's sides as served (8 cost, 12 sale; fe-mergeback-red.md item 1).
    expect(seen).toEqual({ cost: 8, sale: 12, none: PERMISSIONS.length - 20 });
  });

  it('the tag is plain text on the box row after the label: no icon, no alert or status role, inside no label', () => {
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    const tags = [...screen.getAllByText(COST), ...screen.getAllByText(SALE)];
    expect(tags).toHaveLength(20);
    for (const t of tags) {
      expect(t.tagName).toBe('SPAN');
      expect(t.children).toHaveLength(0);
      expect(t.closest('label')).toBeNull();
      expect(t.closest('[role="alert"], [role="status"], [aria-live]')).toBeNull();
      // After the box's label in the same row.
      const row = t.closest('li')!;
      const label = row.querySelector('label')!;
      expect(label.compareDocumentPosition(t) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(box('View purchase orders')).toHaveAccessibleDescription(COST);
    expect(box('View invoices and credit notes')).toHaveAccessibleDescription(SALE);
    expect(box('View customers')).not.toHaveAttribute('aria-describedby');
  });

  it('the every-.view exemption: a role holding every view code is tagged on both sides and served false, so no banner (U-4)', () => {
    // OWNER_ROLE holds the whole catalogue; MarginExposure::of() answers false for it (MarginExposure.php: every catalogue
    // view code held), a state the server really serves. Both sides are tagged and ticked, and the page shows no banner.
    render(<ChecklistHarness role={OWNER_ROLE} />);
    expect(box('View purchase orders')).toBeChecked();
    expect(box('View purchase orders')).toHaveAccessibleDescription(expect.stringMatching(new RegExp(`^${COST} `)));
    expect(box('View invoices and credit notes')).toBeChecked();
    expect(box('View invoices and credit notes')).toHaveAccessibleDescription(expect.stringMatching(new RegExp(`^${SALE} `)));
    expect(screen.queryByText(MARGIN)).toBeNull();
  });

  it('the banner follows the served flag, never the tags: tagged boxes on both sides ticked with a served false show none, before or after a save', async () => {
    // A counterfactual, like the served-true case below: CUSTOM_ROLE holds purchase_order.view (cost) and invoice.view
    // (sale). Its `margin_exposure: false` is a TEST CHOICE, not the served answer (the server would serve true: it holds a
    // cost and a sale source and not every view code; tag-commit-red.md M-1). The point is only that tags never raise it.
    render(<ChecklistHarness role={CUSTOM_ROLE} />);
    expect(box('View purchase orders')).toBeChecked();
    expect(box('View invoices and credit notes')).toBeChecked();
    expect(screen.queryByText(MARGIN)).toBeNull();
    const user = userEvent.setup();
    await user.click(box('View supplier catalogues'));
    await save(user);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(savedRegion().textContent).toBe(SAVED);
    expect(screen.queryByText(MARGIN)).toBeNull();
  });

  it('no tagged box held, served margin_exposure true: the banner shows (it follows the served flag, not the tags)', () => {
    render(<ChecklistHarness role={role(['customer.view'], { margin_exposure: true })} />);
    expect(screen.getByText(MARGIN)).toBeInTheDocument();
  });

  it('a built-in role keeps the tag as the first description, before the built-in line', () => {
    render(<ChecklistHarness role={OWNER_ROLE} />);
    expect(box('View purchase orders')).toHaveAccessibleDescription(`${COST} Built-in role. It can't be changed or deleted.`);
    expect(box('Issue invoices')).toHaveAccessibleDescription(`${SALE} SoD-3 SoD-4 Built-in role. It can't be changed or deleted.`);
  });
});

describe('PermissionChecklist — what it hands to the boxes (create-role review L-2)', () => {
  it('while Save is being sent, a tick and a group tick change nothing', async () => {
    let release: () => void = () => {};
    const held = new Promise<void>((r) => (release = r));
    const user = userEvent.setup();
    render(<ChecklistHarness role={CUSTOM_ROLE} answer={async (codes) => (await held, { kind: 'saved', role: role([...codes]) })} />);
    await user.click(box('View customers'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).not.toBeNull());
    await user.click(box('View items'));
    await user.click(box('All Customers permissions'));
    expect(box('View items')).toBeChecked();
    expect(box('All Customers permissions')).toBePartiallyChecked();
    expect(screen.getByText('1 change')).toBeInTheDocument();
    release();
    await settled();
  });

  it("a \"Left out\" line goes when the role's codes change", async () => {
    const checklist = (r: Role) => <PermissionChecklist role={r} permissions={PERMISSIONS} canEdit fallbackFocusRef={{ current: null }} save={async () => ({ kind: 'unreachable' })} />;
    const { rerender } = render(checklist(role([])));
    await userEvent.setup().click(box('All Purchasing permissions'));
    const line = within(groupOf('Purchasing')).getByRole('status');
    expect(line).toHaveTextContent(/^Left out: /);
    rerender(checklist(role(['customer.view'])));
    expect(box('View customers')).toBeChecked();
    expect(line).toBeEmptyDOMElement();
  });
});

// FE-R71 and FE-R73: ticks belong to the permissions they were made over, and what is said about a lost Save stays true.
describe('PermissionChecklist — a lost Save, and permissions read again since', () => {
  const HELD = "Your changes may not have been saved. They're still here: press Save changes to send them again.";
  const NOT_HELD = "We can't tell whether your changes were saved. Reload the page to see this role's permissions as they are now.";
  const CHANGED = "We can't tell whether your changes were saved. This role's permissions have changed since. Reload the page to see them as they are now, then make any of your changes that are missing.";
  const A = ['inventory_item.view'];
  const B = ['inventory_item.view', 'supplier.view'];
  const SENT = ['inventory_item.view', 'customer.view'];
  const list = (codes: string[], answer: SaveRoleResult = { kind: 'unreachable' }) => (
    <StrictMode>
      <PermissionChecklist role={role(codes)} permissions={PERMISSIONS} canEdit fallbackFocusRef={{ current: null }} save={async () => answer} />
    </StrictMode>
  );
  /** Over A: View customers ticked, Save pressed, no answer. */
  const lost = async (answer?: SaveRoleResult) => {
    const user = userEvent.setup();
    const { rerender } = render(list(A, answer));
    await user.click(box('View customers'));
    await save(user);
    return { user, reread: (codes: string[]) => rerender(list(codes, answer)) };
  };
  /** On screen once, in the banner, and in the hidden region. */
  const saysNow = (text: string) => {
    expect(screen.getAllByText(text)).toHaveLength(2);
    expect(noticeRegion()).toHaveTextContent(text);
  };

  it('ticks made over earlier permissions never come back with them', async () => {
    const user = userEvent.setup();
    const { rerender } = render(list(A));
    await user.click(box('View customers'));
    rerender(list(B));
    expect(box('View customers')).not.toBeChecked();
    rerender(list(A));
    expect(box('View customers')).not.toBeChecked();
    expect(screen.queryByRole('button', { name: 'Save changes' })).toBeNull();
  });

  it('while what was sent is still ticked it says so, and says nothing twice', async () => {
    const { user } = await lost();
    expect(screen.getAllByText(HELD)).toHaveLength(1);
    expect(noticeRegion()).toBeEmptyDOMElement();
    // Another tick on top changes nothing about the ones sent.
    await user.click(box('View suppliers'));
    expect(screen.getAllByText(HELD)).toHaveLength(1);
    expect(noticeRegion()).toBeEmptyDOMElement();
  });

  it('unticked by hand: it can only say that it can’t tell, and says it aloud; ticked again: still here', async () => {
    const { user } = await lost();
    await user.click(box('View customers'));
    expect(screen.queryByText(HELD)).toBeNull();
    saysNow(NOT_HELD);
    await user.click(box('View customers'));
    expect(screen.getAllByText(HELD)).toHaveLength(1);
    expect(noticeRegion()).toBeEmptyDOMElement();
  });

  it('sent ticks gone and another made: the ones sent aren’t called "still here"', async () => {
    const { user } = await lost();
    await user.click(box('View customers'));
    await user.click(box('View suppliers'));
    expect(screen.queryByText(HELD)).toBeNull();
    saysNow(NOT_HELD);
  });

  it('Discard after a lost answer keeps saying that it can’t tell; after a refusal the notice goes', async () => {
    const first = await lost();
    await first.user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.getByText("We couldn't reach the server.")).toBeInTheDocument();
    saysNow(NOT_HELD);
    cleanup();
    const second = await lost(SAVE_REFUSALS[0]!);
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    await second.user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByText('Not saved')).toBeNull();
    expect(noticeRegion()).toBeEmptyDOMElement();
  });

  it('other permissions read since: said aloud, and still so when the earlier ones come back; over once the ones sent are read', async () => {
    const { reread } = await lost();
    reread(B);
    saysNow(CHANGED);
    reread(A);
    expect(screen.queryByText(HELD)).toBeNull();
    saysNow(CHANGED);
    reread(SENT);
    expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
    expect(noticeRegion()).toBeEmptyDOMElement();
    reread(A);
    expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
  });

  it('a refusal goes with the permissions it was about, for good', async () => {
    const { reread } = await lost(SAVE_REFUSALS[0]!);
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    reread(B);
    expect(screen.queryByText('Not saved')).toBeNull();
    reread(A);
    expect(screen.queryByText('Not saved')).toBeNull();
  });

  /** Lost, then another tick and a second Save that is refused. */
  const lostThenRefused = async () => {
    const answers: SaveRoleResult[] = [{ kind: 'unreachable' }, SAVE_REFUSALS[0]!];
    const save2 = async () => answers.shift()!;
    const view = (codes: string[]) => <PermissionChecklist role={role(codes)} permissions={PERMISSIONS} canEdit fallbackFocusRef={{ current: null }} save={save2} />;
    const user = userEvent.setup();
    const { rerender } = render(view(A));
    await user.click(box('View customers'));
    await save(user);
    await user.click(box('View suppliers'));
    await save(user);
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    expect(noticeRegion()).toBeEmptyDOMElement();
    return { user, reread: (codes: string[]) => rerender(view(codes)) };
  };

  it('a refusal doesn’t forget the lost answer before it: Discard brings it back', async () => {
    const { user } = await lostThenRefused();
    await user.click(screen.getByRole('button', { name: 'Discard' }));
    expect(screen.queryByText('Not saved')).toBeNull();
    saysNow(NOT_HELD);
  });

  it('so does undoing every tick by hand', async () => {
    const { user } = await lostThenRefused();
    await user.click(box('View customers'));
    expect(screen.getByText('Not saved')).toBeInTheDocument();
    await user.click(box('View suppliers'));
    expect(screen.queryByText('Not saved')).toBeNull();
    saysNow(NOT_HELD);
  });

  it('a second answer lost, other permissions read during it: the same words are said again', async () => {
    const user = userEvent.setup();
    const answers: (() => Promise<SaveRoleResult>)[] = [];
    const view = (codes: string[]) => <PermissionChecklist role={role(codes)} permissions={PERMISSIONS} canEdit fallbackFocusRef={{ current: null }} save={() => answers.shift()!()} />;
    const { rerender } = render(view(A));
    answers.push(async () => ({ kind: 'unreachable' }));
    await user.click(box('View customers'));
    await save(user);
    rerender(view(B));
    saysNow(CHANGED);
    const heard: string[] = [];
    const region = noticeRegion();
    const watch = new MutationObserver(() => heard.push(region.textContent ?? ''));
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    let release: () => void = () => {};
    answers.push(() => new Promise((done) => (release = () => done({ kind: 'unreachable' }))));
    await user.click(box('View customers'));
    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    rerender(view(A));
    release();
    await settled();
    await waitFor(() => expect(heard).toEqual(['', CHANGED]));
    watch.disconnect();
  });

  it.each([
    ['other permissions are read', B, true],
    ['the ones sent are read, so that save worked', SENT, false],
  ])('nor when %s', async (_, codes, said) => {
    const { reread } = await lostThenRefused();
    reread(codes);
    expect(screen.queryByText('Not saved')).toBeNull();
    if (said) saysNow(CHANGED);
    else {
      expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
      expect(noticeRegion()).toBeEmptyDOMElement();
    }
  });

  it('a save that works after a lost one, and reads the role before it answers: "can’t tell" is never said', async () => {
    const user = userEvent.setup();
    let n = 0;
    function Page() {
      const [r, setR] = useState(role(A));
      const [h1] = useState(() => ({ current: null }));
      const onSave = async (codes: readonly string[]): Promise<SaveRoleResult> => {
        n += 1;
        if (n === 1) return { kind: 'unreachable' };
        setR(role([...codes]));
        await new Promise((done) => setTimeout(done, 20));
        return { kind: 'saved', role: role([...codes]) };
      };
      return <PermissionChecklist role={r} permissions={PERMISSIONS} canEdit fallbackFocusRef={h1} save={onSave} />;
    }
    render(<Page />);
    await user.click(box('View customers'));
    await save(user);
    await user.click(box('View suppliers'));
    const heard: string[] = [];
    const region = noticeRegion();
    const watch = new MutationObserver(() => heard.push(region.textContent ?? ''));
    watch.observe(region, { childList: true, characterData: true, subtree: true });
    await save(user);
    await waitFor(() => expect(savedRegion()).toHaveTextContent(SAVED));
    watch.disconnect();
    expect(heard.filter((t) => t !== '')).toEqual([]);
    expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
  });

  it('a lost answer about one role says nothing about another', async () => {
    const user = userEvent.setup();
    const view = (r: Role) => <PermissionChecklist role={r} permissions={PERMISSIONS} canEdit fallbackFocusRef={{ current: null }} save={async () => ({ kind: 'unreachable' })} />;
    const { rerender } = render(view(role(A)));
    await user.click(box('View customers'));
    await save(user);
    rerender(view({ ...role(A), id: MARGIN_ROLE.id }));
    expect(screen.queryByText("We couldn't reach the server.")).toBeNull();
    expect(box('View customers')).not.toBeChecked();
  });

  it('an untick that was sent and is ticked again isn’t "still here"', async () => {
    const user = userEvent.setup();
    render(list(SENT));
    await user.click(box('View customers'));
    await save(user);
    expect(screen.getAllByText(HELD)).toHaveLength(1);
    await user.click(box('View customers'));
    saysNow(NOT_HELD);
  });
});
