import { StrictMode, createRef, useRef, useState, type ReactNode, type Ref } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Button } from '@/components/ui/Button';
import { Checkbox } from '@/components/ui/Checkbox';
import { Chip } from '@/components/ui/Chip';
import { DateTime } from '@/components/ui/DateTime';
import { Dialog } from '@/components/ui/Dialog';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { TextField } from '@/components/ui/TextField';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { PersonLifecycleActions } from '@/components/people/PersonLifecycleActions';
import type { User } from '@/lib/api/users';
import { BulkHarness } from './bulk/harness';
import { BULK_CONTENTION } from '@/components/preview/fixtures/bulk';
import { DELETE_REFUSALS, PERSON_ACTIVE, PERSON_SELF, VIEWER_ID } from '@/components/preview/fixtures/people';
import { CUSTOM_ROLE, OWNER_ROLE, SAVE_REFUSALS } from '@/components/preview/fixtures/permissions';
import { ChecklistHarness } from './permissions/harness';
import type { AssignResult } from '@/lib/roles/results';
import { JONAS, OFFERED_JONAS_BY_ADMIN, OFFERED_SELF_ADMIN, PROPOSAL_BY_OTHER, PROPOSAL_REFUSALS, ROLES, SAVE_REFUSALS as PICKER_REFUSALS, SELF_ADMIN } from '@/components/preview/fixtures/roles';
import { PickerHarness, scene as pickerScene } from './roles/harness';
import { AppShell } from '@/app/(app)/AppShell';
import { ArchivableList, ArchivedToggle, type ArchivableListHandle, type ListLoad, type PagedLoad } from '@/app/(app)/ArchivableList';
import { later, renderWired, type Reply } from './wired/harness';
import { ACCOUNT_BUTTON } from './jsdomHelpers';

// The app shell (C-8 below) reads the path and signs out through these; stubbed for this file only.
const shellIo = vi.hoisted(() => ({ signOut: vi.fn() }));
// `useRouter` for the warehouse page (step 4.1): it refreshes the router cache after a save.
vi.mock('next/navigation', () => ({ usePathname: () => '/admin/users', useRouter: () => ({ refresh: () => {} }) }));
vi.mock('@/lib/bff/authCalls', () => ({ signOut: shellIo.signOut }));

/** The injected action has answered and its result is rendered (no `aria-busy` left) — see b4-step3-progress.md "Flake". */
const settled = () => waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());


// DOM fitness (b4-architecture.md Revision 1 "Tests", RED H-5 item 3) — rendered, never grepped:
//  1. no element carries the native [disabled] attribute (ST-4e: aria-disabled only);
//  2. every [role=status] / [aria-live] region exists at first render, EMPTY (R4-4 L-2);
//  3. after each scripted action the same region nodes are present (identity) and no new region has appeared.
// Applied to the step-1 primitives here; each later B-4 step adds its surface to this file. The checker is exercised
// against planted failures below so it can be seen to go red.

const REGION = '[role="status"], [aria-live]';

function disabledViolations(root: ParentNode): string[] {
  return [...root.querySelectorAll('[disabled]')].map((el) => `[disabled] on <${el.tagName.toLowerCase()}>`);
}

/** Snapshot the regions at first render; `check()` after each action. Root defaults to `document.body` (portals). */
function trackRegions(root: ParentNode = document.body) {
  const initial = [...root.querySelectorAll(REGION)];
  const first: string[] = [...disabledViolations(root)];
  initial.forEach((el) => {
    if ((el.textContent ?? '') !== '') first.push(`region filled at first render: "${el.textContent}"`);
  });
  return {
    count: initial.length,
    firstRender: first,
    check(): string[] {
      const out = [...disabledViolations(root)];
      const now = [...root.querySelectorAll(REGION)];
      initial.forEach((el, i) => {
        if (!el.isConnected || !now.includes(el)) out.push(`region #${i} was re-mounted or removed`);
      });
      now.forEach((el) => {
        if (!initial.includes(el)) out.push(`region appeared after first render: "${el.textContent}"`);
      });
      return out;
    },
  };
}

function Primitives() {
  const live = useLiveRegion();
  const [ticked, setTicked] = useState<boolean | 'mixed'>('mixed');
  const [open, setOpen] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const h1 = useRef<HTMLHeadingElement>(null);
  return (
    <TooltipProvider delayDuration={0}>
      <h1 ref={h1} tabIndex={-1}>
        Preview
      </h1>
      <LiveRegion message={live.message} />
      <Checkbox
        label="All in Sales"
        checked={ticked}
        onCheckedChange={(next) => {
          setTicked(next);
          live.announce(next ? 'All ticked.' : 'None ticked.');
        }}
      />
      <Checkbox label="Unavailable" checked={false} onCheckedChange={() => {}} unavailable describedBy="why" />
      <p id="why">Only an owner can give this role.</p>
      <Chip tone="info">Built-in</Chip>
      {/* Revision 7 step 3: the in-app form field, with an error showing (no region, no [disabled]). */}
      <TextField id="p-code" label="Code" hint="Short and unique." error="That code is taken." />
      <DateTime value="2026-10-22T06:05:00Z" form="date" timeZone="UTC" />
      <Button unavailableReason="Select fewer.">Archive</Button>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
      <Dialog open={open} onOpenChange={setOpen} title="Archive 3 items?" description={<p>You can restore them.</p>} initialFocusRef={cancel} fallbackFocusRef={h1}>
        <Button ref={cancel} onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </Dialog>
    </TooltipProvider>
  );
}

async function script() {
  const user = userEvent.setup();
  const steps: Array<() => Promise<void>> = [
    () => user.click(screen.getByRole('checkbox', { name: 'All in Sales' })),
    () => user.click(screen.getByRole('checkbox', { name: 'Unavailable' })),
    () => user.click(screen.getByRole('button', { name: 'Open dialog' })),
    () => user.keyboard('{Escape}'),
    () => user.tab(),
    () => user.click(screen.getByRole('checkbox', { name: 'All in Sales' })),
  ];
  return steps;
}

async function runFitness(ui: ReactNode) {
  render(ui);
  const tracker = trackRegions();
  const failures = [...tracker.firstRender];
  for (const step of await script()) {
    await step();
    await settled();
    failures.push(...tracker.check());
  }
  return { failures, count: tracker.count };
}

describe('DOM fitness — step-1 primitives', () => {
  it('no [disabled]; one region, empty at first render, the same node after every action', async () => {
    const { failures, count } = await runFitness(<Primitives />);
    expect(count).toBe(1);
    expect(failures).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent('None ticked.');
  });

  it('the same under StrictMode (effects double-run)', async () => {
    const { failures, count } = await runFitness(
      <StrictMode>
        <Primitives />
      </StrictMode>,
    );
    expect(count).toBe(1);
    expect(failures).toEqual([]);
  });
});

describe('DOM fitness — the checker goes red on planted failures', () => {
  it('a native [disabled] attribute', () => {
    render(<input type="checkbox" disabled aria-label="x" />);
    expect(trackRegions().firstRender).toEqual(['[disabled] on <input>']);
  });

  it('a region already filled at first render', () => {
    render(<div role="status">Saved</div>);
    expect(trackRegions().firstRender).toEqual(['region filled at first render: "Saved"']);
  });

  it('a region inside a branch that swaps (re-mounted node)', async () => {
    function Swapping() {
      const [done, setDone] = useState(false);
      // Two different branch wrappers, so React cannot reuse the region node (an unwrapped fragment would let it).
      return done ? (
        <section>
          <div role="status">Deleted.</div>
        </section>
      ) : (
        <article>
          <div role="status" />
          <button type="button" onClick={() => setDone(true)}>
            Go
          </button>
        </article>
      );
    }
    render(<Swapping />);
    const tracker = trackRegions();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Go' }));
    expect(tracker.check()).toEqual(['region #0 was re-mounted or removed', 'region appeared after first render: "Deleted."']);
  });

  it('an aria-live region without a role that appears only after an action', async () => {
    function Late() {
      const [shown, setShown] = useState(false);
      return (
        <>
          {shown ? <p aria-live="polite">Done.</p> : null}
          <button type="button" onClick={() => setShown(true)}>
            Go
          </button>
        </>
      );
    }
    render(<Late />);
    const tracker = trackRegions();
    expect(tracker.count).toBe(0);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Go' }));
    expect(tracker.check()).toEqual(['region appeared after first render: "Done."']);
  });
});

// B-4 step 2: the person surface. The script crosses the delete → archived branch swap and back (restore), with a
// refusal in between, then switches the account off and on (person-switch-design.md T2-15), so the one after-message region
// must be the same node throughout (R4-4 L-2, RED M-6).
function PersonSurface({ initial }: { initial: User }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  const [person, setPerson] = useState(initial);
  const [refuseNext, setRefuseNext] = useState(true);
  return (
    <TooltipProvider delayDuration={0}>
      <h1 ref={h1} tabIndex={-1}>
        {person.display_name}
      </h1>
      <PersonLifecycleActions
        person={person}
        viewerId={VIEWER_ID}
        canDelete
        canAssign
        onGiveRole={() => undefined}
        onPageTookOver={() => undefined}
        fallbackFocusRef={h1}
        timeZone="UTC"
        deletePerson={async () => {
          if (refuseNext) {
            setRefuseNext(false);
            return DELETE_REFUSALS[0]!;
          }
          setPerson((p) => ({ ...p, archived_at: '2026-10-27T03:00:00Z' }));
          return { kind: 'deleted' };
        }}
        restorePerson={async () => {
          const restored = { ...person, archived_at: null };
          setPerson(restored);
          return { kind: 'restored', person: restored };
        }}
        switchAccount={{
          editCode: 'app_user.edit',
          run: async (isActive) => {
            const switched = { ...person, is_active: isActive, roles: isActive ? person.roles : [] };
            setPerson(switched);
            return { kind: 'switched', person: switched, sentAsOf: 0 };
          },
        }}
      />
    </TooltipProvider>
  );
}

async function personScript() {
  const user = userEvent.setup();
  const confirm = (name: string) => () => user.click(screen.getAllByRole('button', { name }).at(-1)!);
  return [
    () => user.click(screen.getByRole('button', { name: 'Delete person' })),
    confirm('Delete person'), // refused inside the dialog
    confirm('Delete person'), // deleted: the branch swaps to the archived banner
    () => user.click(screen.getByRole('button', { name: 'Restore person' })),
    confirm('Restore person'), // restored: swaps back
    () => user.click(screen.getByRole('button', { name: 'Dismiss message' })),
    () => user.click(screen.getByRole('button', { name: 'Switch off account' })),
    confirm('Switch off account'),
    () => user.click(screen.getByRole('button', { name: 'Switch on account' })),
    confirm('Switch on account'),
  ];
}

describe('DOM fitness — B-4 step 2 person surface', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; one region, empty at first render, the same node across delete → archived → restored → switched off → on${strict ? ' (StrictMode)' : ''}`, async () => {
      const ui = <PersonSurface initial={PERSON_ACTIVE} />;
      render(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const seen: string[] = [];
      for (const step of await personScript()) {
        await step();
        await settled();
    await settled();
        failures.push(...tracker.check());
        seen.push(screen.getByRole('status').textContent ?? '');
      }
      expect(tracker.count).toBe(1);
      expect(failures).toEqual([]);
      expect(seen).toEqual([
        '',
        '',
        "Sample Person was deleted. They're now in the archived people.",
        "Sample Person was deleted. They're now in the archived people.",
        'Sample Person was restored. Give them a role so they can work.',
        '',
        '',
        "Sample Person's account is switched off.",
        "Sample Person's account is switched off.",
        "Sample Person's account is switched on. Give them a role so they can work.",
      ]);
    });
  }

  it('own page: the aria-disabled Delete person and Switch off account carry no [disabled]', () => {
    render(<PersonSurface initial={PERSON_SELF} />);
    expect(trackRegions().firstRender).toEqual([]);
  });
});

// B-4 step 3: the bulk surface. The script selects, is refused inside the Delete dialog, deletes (the selection clears
// and the bar goes), dismisses, switches to the Archived view, restores and is refused in the banner zone, then
// restores — so the one after-message region, rendered by the list outside the bar (RED M-6), must be the same node
// throughout, mounted empty from first render.
describe('DOM fitness — B-4 step 3 bulk surface', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; one region, empty at first render, the same node while the bar comes and goes${strict ? ' (StrictMode)' : ''}`, async () => {
      const answers = [BULK_CONTENTION, { kind: 'done' as const, requested: 2, applied: 2 }, BULK_CONTENTION, { kind: 'done' as const, requested: 3, applied: 3 }];
      const ui = <BulkHarness run={async () => answers.shift()!} maxMembers={3} />;
      render(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const user = userEvent.setup();
      const status = () => document.querySelector('[role="status"]')?.textContent ?? null;
      const seen: Array<string | null> = [];
      const steps: Array<() => Promise<void>> = [
        () => user.click(screen.getByRole('checkbox', { name: 'Select Sample Supplier A' })),
        () => user.click(screen.getByRole('checkbox', { name: 'Select every row on this page' })), // 4 > cap 3
        () => user.click(screen.getByRole('checkbox', { name: 'Select Sample Supplier D' })),
        () => user.click(screen.getByRole('checkbox', { name: 'Select Sample Supplier C' })),
        () => user.click(screen.getByRole('button', { name: 'Delete' })),
        () => user.click(screen.getAllByRole('button', { name: 'Delete' }).at(-1)!), // refused in the dialog
        () => user.click(screen.getAllByRole('button', { name: 'Delete' }).at(-1)!), // done: the bar goes
        () => user.click(screen.getByRole('button', { name: 'Dismiss message' })),
        () => user.click(screen.getByRole('button', { name: 'Scope: archived' })),
        () => user.click(screen.getByRole('checkbox', { name: 'Select every row on this page' })),
        () => user.click(screen.getByRole('button', { name: 'Restore' })), // refused in the banner zone
        () => user.click(screen.getByRole('button', { name: 'Restore' })), // done
      ];
      for (const step of steps) {
        await step();
        await settled();
    await settled();
        failures.push(...tracker.check());
        seen.push(status());
      }
      expect(tracker.count).toBe(1);
      expect(failures).toEqual([]);
      expect(seen).toEqual(['', '', '', '', '', '', '2 of 2 deleted.', '', '', '', '', '3 of 3 restored.']);
    });
  }
});

// B-4 step 4: the permission checklist. One "Left out" region per group, plus the checklist's own after-save region at
// its root (ux-confirm-b4.md §2.6), all mounted empty from first render (R4-4 L-2).
// The script ticks, ticks a group (a Left-out line appears), is refused, is interrupted, discards, ticks a group again
// and saves — the dirty bar and the Not saved banner come and go, and every group region must be the same node
// throughout; no box ever carries [disabled] (refused boxes are aria-disabled).
describe('DOM fitness — B-4 step 4 permission checklist', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; one region per group and one at the root, empty at first render, the same nodes through save, refusal and discard${strict ? ' (StrictMode)' : ''}`, { timeout: 30_000 }, async () => {
      const answers = [SAVE_REFUSALS[0]!, { kind: 'unreachable' as const }];
      const ui = (
        <ChecklistHarness
          role={{ ...CUSTOM_ROLE, permission_codes: ['inventory_item.view'] }}
          answer={(codes) => answers.shift() ?? { kind: 'saved', role: { ...CUSTOM_ROLE, permission_codes: [...codes] } }}
        />
      );
      render(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const user = userEvent.setup();
      const purchasingLine = () => document.querySelectorAll('[role="status"]')[3]?.textContent ?? null;
      const seen: Array<string | null> = [];
      const steps: Array<() => Promise<void>> = [
        () => user.click(screen.getByRole('checkbox', { name: 'View customers' })),
        () => user.click(screen.getByRole('checkbox', { name: 'All Purchasing permissions' })),
        () => user.click(screen.getByRole('button', { name: 'Save changes' })), // refused
        () => user.click(screen.getByRole('button', { name: 'Save changes' })), // interrupted
        () => user.click(screen.getByRole('button', { name: 'Discard' })),
        () => user.click(screen.getByRole('checkbox', { name: 'All Purchasing permissions' })),
        () => user.click(screen.getByRole('button', { name: 'Save changes' })), // saved
      ];
      for (const step of steps) {
        await step();
        await settled();
        failures.push(...tracker.check());
        seen.push(purchasingLine());
      }
      const leftOut = 'Left out: Approve and place purchase orders, Cancel purchase orders and Receive deliveries, because each would complete a separation-of-duty split.';
      // 11 group regions + the root after-save region (ux-confirm-b4.md §2.6) + the hidden one that says a save's answer is unknown
      // (FE-R73 (c)); index [3] is still Purchasing's line.
      expect(tracker.count).toBe(13);
      expect(failures).toEqual([]);
      expect(seen).toEqual(['', leftOut, leftOut, leftOut, '', leftOut, '']);
    });
  }

  it('a built-in role: every box aria-disabled, none [disabled]', () => {
    render(<ChecklistHarness role={OWNER_ROLE} />);
    expect(trackRegions().firstRender).toEqual([]);
  });
});

describe('DOM fitness — B-4 step 5 role picker + Waiting group', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; two status regions (the picker's status line + the Waiting group's after-message, gaps Rev 1 P-4 / RED L-3), empty at first render, the same nodes through ticks, save, refusal, interruption and a group action${strict ? ' (StrictMode)' : ''}`, { timeout: 30_000 }, async () => {
      const assigns: AssignResult[] = [PICKER_REFUSALS.assignProposalPending, { kind: 'unreachable' }];
      const ui = (
        <PickerHarness
          scene={pickerScene(JONAS, OFFERED_JONAS_BY_ADMIN, [PROPOSAL_BY_OTHER])}
          assign={() => assigns.shift() ?? { kind: 'given', role: ROLES[0]! }}
          viewerId={PROPOSAL_BY_OTHER.proposed_by.id}
          withdraw={PROPOSAL_REFUSALS.notTheProposer}
        />
      );
      render(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const user = userEvent.setup();
      const steps: Array<() => Promise<void>> = [
        () => user.click(screen.getByRole('checkbox', { name: 'finance' })),
        () => user.click(screen.getByRole('checkbox', { name: 'finance' })),
        () => user.click(screen.getByRole('checkbox', { name: 'viewer' })),
        () => user.click(screen.getByRole('button', { name: 'Save roles' })), // refused
        () => user.click(screen.getByRole('button', { name: 'Save roles' })), // interrupted
        () => user.click(screen.getByRole('button', { name: 'Withdraw' })), // refused after the click
        () => user.click(screen.getByRole('button', { name: 'Save roles' })), // given
      ];
      for (const step of steps) {
        await step();
        await settled();
        failures.push(...tracker.check());
      }
      // 2, not 1: RoleProposals now has its own polite region at its always-rendered root for "Proposal …" messages
      // (b4-step5-gaps.md Rev 1 P-4, RED L-3). The picker's status line is the other.
      expect(tracker.count).toBe(2);
      expect(failures).toEqual([]);
    });
  }

  it('own page: every option and Save aria-disabled, none [disabled]', () => {
    render(<PickerHarness scene={pickerScene(SELF_ADMIN, OFFERED_SELF_ADMIN)} showProposals={false} />);
    expect(trackRegions().firstRender).toEqual([]);
    expect(document.querySelectorAll('[aria-disabled="true"]').length).toBeGreaterThan(5);
  });
});

// b3b-followup C-8 (final-red M-3): a failed sign-out shows a banner that takes focus and has NO live role, so no region
// appears and none is re-mounted; the frame's own regions stay the same nodes; nothing is [disabled].
describe('DOM fitness — the app shell after a failed sign-out (b3b-followup C-8)', () => {
  it('no region appears or is re-mounted, and nothing is disabled', async () => {
    shellIo.signOut.mockImplementation(() => new Promise((r) => setTimeout(() => r({ kind: 'server-error' }), 20)));
    render(
      <AppShell viewer={{ displayName: 'Sample Person', email: 'person@example.com', permissionCodes: ['app_user.view'] }} workspaceSignInName="acme" reload={() => {}}>
        <h1>Page</h1>
      </AppShell>,
    );
    const regions = trackRegions();
    expect(regions.firstRender).toEqual([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: ACCOUNT_BUTTON }));
    await user.click(await screen.findByRole('menuitem', { name: 'Sign out' }));
    expect(await screen.findByText('You may still be signed in on this device. Open your account menu and press Sign out again.')).toBeInTheDocument();
    expect(regions.check()).toEqual([]);
  });
});

// Revision 7 A-17 (Rev 1 M-2; R3-1, R3-2): a Locations-style SECTION on the list core (no h1, an h2 named by headingId, no
// search, never in the address). A TEST fixture call site — no warehouses code exists yet. One status region, empty at first
// render, the same node through a switch and a reread; and after a failed first load then Retry, the same region node with
// no new region, the section h2 present and aria-labelledby resolving to it.
interface Loc {
  id: string;
  archived_at: string | null;
  code: string;
}
function LocationsSection({ initial, load, controller }: { initial: ListLoad<Loc>; load: () => Promise<ListLoad<Loc>>; controller?: Ref<ArchivableListHandle> }) {
  return (
    <ArchivableList<Loc>
      initial={initial}
      load={load}
      controller={controller}
      columns={() => [{ header: 'Code', cell: (l) => l.code }]}
      copy={{ heading: null, archived: 'Archived', loadFailed: "The locations couldn't be loaded.", shown: (n, _q, archived) => `${n} locations shown.${archived ? ' Archived.' : ''}` }}
      headingId="loc-h"
      search={false}
      empty={({ archived }) => ({ heading: archived ? 'No archived locations.' : 'No locations in this warehouse yet.' })}
      archivedView={{ order: 'as-served', rows: 'struck' }}
      denied={<p>Denied.</p>}
      header={({ archived, busy, loaded, switchTo, viewControlRef }) => (
        <>
          <h2 id="loc-h" tabIndex={-1}>
            {archived ? 'Archived locations' : 'Locations'}
          </h2>
          {loaded && archived ? (
            <Button ref={viewControlRef} onClick={() => switchTo(false)}>
              Back to locations
            </Button>
          ) : null}
          {loaded && !archived ? <ArchivedToggle ref={viewControlRef} archived={archived} busy={busy} onClick={() => switchTo(true)} label="Archived" /> : null}
        </>
      )}
    />
  );
}
const LIVE_LOC: Loc = { id: 'l1', archived_at: null, code: 'A-01' };
const GONE_LOC: Loc = { id: 'l2', archived_at: '2026-01-01T00:00:00Z', code: 'Z-99' };

describe('DOM fitness — Revision 7 list core, Locations section', () => {
  it('no [disabled]; one region, empty at first render, the same node after a switch and a reread', async () => {
    const answers: ListLoad<Loc>[] = [{ kind: 'ok', items: [GONE_LOC] }, { kind: 'ok', items: [GONE_LOC] }];
    const controller = createRef<ArchivableListHandle>();
    renderWired(<LocationsSection initial={{ kind: 'ok', items: [LIVE_LOC] }} load={async () => answers.shift()!} controller={controller} />);
    const regions = trackRegions();
    expect(regions.count).toBe(1);
    expect(regions.firstRender).toEqual([]);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Archived' }));
    expect(await screen.findByText('Z-99')).toBeInTheDocument();
    expect(regions.check()).toEqual([]);
    await act(async () => void (await controller.current!.reread()));
    expect(regions.check()).toEqual([]);
    expect(screen.getByRole('status')).toHaveTextContent('1 locations shown. Archived.');
  });

  it('a failed first load, then Retry: the same region node, no new region; the h2 is present and aria-labelledby resolves to it', async () => {
    renderWired(<LocationsSection initial={{ kind: 'unreachable' }} load={async () => ({ kind: 'ok', items: [LIVE_LOC] })} />);
    const regions = trackRegions();
    expect(regions.count).toBe(1);
    expect(regions.firstRender).toEqual([]);
    const labelled = () => document.getElementById(document.querySelector('section[aria-labelledby]')!.getAttribute('aria-labelledby')!);
    expect(labelled()).toBe(screen.getByRole('heading', { level: 2, name: 'Locations' }));
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByText('A-01')).toBeInTheDocument();
    expect(regions.check()).toEqual([]);
    expect(labelled()).toBe(screen.getByRole('heading', { level: 2, name: 'Locations' }));
    await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 locations shown.'));
  });
});

// Items I-0b (Revision 8 R8-1): the paged list core. A page change and a reread keep the one region node, empty at first
// render; no [disabled] on the pager.
function PagedThings({ initial, load, controller }: { initial: PagedLoad<Loc>; load: () => Promise<PagedLoad<Loc>>; controller?: Ref<ArchivableListHandle> }) {
  return (
    <ArchivableList<Loc>
      initial={initial}
      load={load}
      controller={controller}
      paging={{
        pager: () => ({ previous: 'Previous', next: 'Next' }),
        pageShown: (rows) => `${rows.length} shown, ${rows[0]!.code} to ${rows[rows.length - 1]!.code}.`,
        noMore: () => ({ heading: 'There are no more here.', body: 'The list changed.', action: 'Back to the first page' }),
      }}
      columns={() => [{ header: 'Code', cell: (l) => l.code }]}
      copy={{ heading: 'Things', archived: 'Archived', loadFailed: "The things couldn't be loaded.", shown: (n) => `${n} shown.` }}
      search={{ label: 'Search', placeholder: 'Start' }}
      empty={() => ({ heading: 'None.' })}
      archivedView={{ order: 'as-served', caption: 'Most recently archived first', rows: 'struck' }}
      denied={<p>Denied.</p>}
    />
  );
}

describe('DOM fitness — Items I-0b paged list core', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; one region, empty at first render, the same node across a page change and a reread${strict ? ' (StrictMode)' : ''}`, async () => {
      const answers: PagedLoad<Loc>[] = [
        { kind: 'ok', items: [{ id: 'b', archived_at: null, code: 'B-01' }], nextCursor: null, previousCursor: 'p1' },
        { kind: 'ok', items: [{ id: 'b', archived_at: null, code: 'B-01' }], nextCursor: null, previousCursor: 'p1' },
      ];
      const controller = createRef<ArchivableListHandle>();
      const ui = <PagedThings initial={{ kind: 'ok', items: [LIVE_LOC], nextCursor: 'n1', previousCursor: null }} load={async () => answers.shift()!} controller={controller} />;
      renderWired(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const regions = trackRegions();
      expect(regions.count).toBe(1);
      expect(regions.firstRender).toEqual([]);
      const user = userEvent.setup();
      await user.click(screen.getByRole('button', { name: 'Next' }));
      expect(await screen.findByText('B-01')).toBeInTheDocument();
      expect(regions.check()).toEqual([]);
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('1 shown, B-01 to B-01.'));
      await act(async () => void (await controller.current!.reread()));
      expect(regions.check()).toEqual([]);
      expect(screen.getByRole('status')).toHaveTextContent('1 shown, B-01 to B-01.');
      expect(screen.getByRole('button', { name: 'Previous' })).toBeInTheDocument();
    });
  }
});

// Step 4.2: an archived warehouse's Restore warehouse. A refusal (W5, re-read still archived), then a restore that turns the page live: the one
// region stays the same node, empty at first render; no [disabled].
describe('DOM fitness — Restore warehouse (Revision 7 step 4.2)', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; one region, empty at first render, the same node through refusal and restore${strict ? ' (StrictMode)' : ''}`, async () => {
      const { WarehousePage } = await import('@/app/(app)/warehouses/[id]/WarehousePage');
      const W = { id: '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', code: 'MAIN', name: 'Main', country_code: 'GB', archived_at: null };
      const reply = (status: number, body: unknown, type = 'application/json') => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });
      const queue = [
        reply(409, { type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'warehouse.code_is_unique_per_workspace', message: "Another warehouse now uses this warehouse's code, so it can't be restored." }, 'application/problem+json'),
        // The refusal's re-read (RED H-1): still archived, so the refusal shows.
        reply(200, { ...W, archived_at: '2026-03-04T10:00:00Z' }),
        reply(200, W),
        reply(200, W),
      ];
      vi.stubGlobal('fetch', vi.fn(async () => queue.shift() ?? reply(500, {})));
      const user = userEvent.setup();
      const ui = <WarehousePage initial={{ ...W, archived_at: '2026-03-04T10:00:00Z' }} canEdit canRestore />;
      renderWired(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const steps: Array<() => Promise<void>> = [
        () => user.click(screen.getByRole('button', { name: 'Restore warehouse' })),
        () => user.click(screen.getByRole('button', { name: 'Restore warehouse' })),
      ];
      for (const step of steps) {
        await step();
        await settled();
        failures.push(...tracker.check());
      }
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('MAIN was restored.'));
      expect(tracker.count).toBe(1);
      expect(failures).toEqual([]);
      vi.unstubAllGlobals();
    });
  }
});

// Revision 7 step 4.1 (A-19 "Guards and tests affected": the warehouse form joins the rendered surfaces). The page owns
// the one region; the form writes it. Scripted: an edit, a 409 refusal, a 422 field error, a save.
describe('DOM fitness — the warehouse page and its form (Revision 7 step 4.1)', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; one region, empty at first render, the same node through refusal, field error and save${strict ? ' (StrictMode)' : ''}`, async () => {
      const { WarehousePage } = await import('@/app/(app)/warehouses/[id]/WarehousePage');
      const W = { id: '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', code: 'MAIN', name: 'Main', country_code: 'GB', archived_at: null };
      const reply = (status: number, body: unknown, type = 'application/json') => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });
      const queue = [
        reply(409, { type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'warehouse.code_is_unique_per_workspace', message: 'Another warehouse already uses this code.' }, 'application/problem+json'),
        reply(422, { type: 'urn:erp:problem:validation-failed', title: 'x', status: 422, errors: [{ pointer: '/name', code: 'blank', message: 'This field may not be blank.' }] }, 'application/problem+json'),
        reply(200, { ...W, name: 'Mainx' }),
        reply(200, { ...W, name: 'Mainx' }),
      ];
      vi.stubGlobal('fetch', vi.fn(async () => queue.shift() ?? reply(500, {})));
      const user = userEvent.setup();
      const ui = <WarehousePage initial={W} canEdit canRestore={false} />;
      renderWired(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const name = () => screen.getByRole('textbox', { name: 'Name' });
      const steps: Array<() => Promise<void>> = [
        () => user.type(name(), 'x'),
        () => user.click(screen.getByRole('button', { name: 'Save' })),
        () => user.click(screen.getByRole('button', { name: 'Save' })),
        () => user.click(screen.getByRole('button', { name: 'Save' })),
      ];
      for (const step of steps) {
        await step();
        await settled();
        failures.push(...tracker.check());
      }
      await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('MAIN was saved.'));
      expect(tracker.count).toBe(1);
      expect(failures).toEqual([]);
      vi.unstubAllGlobals();
    });
  }
});

// Revision 7 step 4.4 (A-17 M-2, A-19 "Guards and tests affected"): the real Locations section and the code-only Edit
// location dialog join the rendered surfaces. Two regions — the page's (row-action messages) and the section's (its own
// switches) — both empty at first render and the same nodes through an edit refusal, a save, a switch and a restore.
describe('DOM fitness — the Locations section and Edit location (Revision 7 step 4.4)', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; two regions, empty at first render, the same nodes through edit, refusal, save, switch and restore${strict ? ' (StrictMode)' : ''}`, async () => {
      const { WarehousePage } = await import('@/app/(app)/warehouses/[id]/WarehousePage');
      const W = { id: '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', code: 'MAIN', name: 'Main', country_code: 'GB', archived_at: null };
      const A1 = { id: '11111111-1111-4111-8111-111111111111', code: 'A1', kind: 'bin', archived_at: null };
      const B1 = { id: '44444444-4444-4444-8444-444444444444', code: 'B1', kind: 'shelf', archived_at: '2026-04-01T09:00:00Z' };
      const coll = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
      const reply = (status: number, body: unknown, type = 'application/json') => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });
      const queue = [
        reply(409, { type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'storage_location.code_is_unique_per_warehouse', message: 'Another location in this warehouse already uses this code.' }, 'application/problem+json'),
        reply(200, { ...A1, code: 'A1x' }),
        reply(200, coll([{ ...A1, code: 'A1x' }])),
        reply(200, coll([B1])),
        reply(200, { ...B1, archived_at: null }),
        reply(200, coll([])),
      ];
      vi.stubGlobal('fetch', vi.fn(async () => queue.shift() ?? reply(500, {})));
      const user = userEvent.setup();
      const ui = <WarehousePage initial={W} canEdit={false} canRestore={false} locations={{ initial: { kind: 'ok', locations: [A1] }, canEdit: true, canRestore: true, canCreate: false }} />;
      renderWired(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const steps: Array<() => Promise<void>> = [
        () => user.click(screen.getByRole('button', { name: 'Edit A1' })),
        () => user.type(screen.getByRole('textbox', { name: 'Code' }), 'x'),
        () => user.click(screen.getByRole('button', { name: 'Save' })),
        () => user.click(screen.getByRole('button', { name: 'Save' })),
        () => user.click(screen.getByRole('button', { name: 'Archived' })),
        () => user.click(screen.getByRole('button', { name: 'Restore location B1' })),
      ];
      for (const step of steps) {
        await step();
        await settled();
        failures.push(...tracker.check());
      }
      await waitFor(() => expect(screen.getByText('No archived locations in this warehouse.')).toBeInTheDocument());
      expect(tracker.count).toBe(2);
      expect(failures).toEqual([]);
      vi.unstubAllGlobals();
    });
  }
});

// Revision 7 step 4.5: Add location (from the empty state) and the Kind select join the rendered surfaces. Same two
// regions, the same nodes through an add refusal, an add, and an Edit kind change; no [disabled] anywhere (ST-4e).
describe('DOM fitness — Add location and the Kind select (Revision 7 step 4.5)', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; two regions, the same nodes through an add refusal, an add and a kind change${strict ? ' (StrictMode)' : ''}`, async () => {
      const { WarehousePage } = await import('@/app/(app)/warehouses/[id]/WarehousePage');
      const { wireEnum } = await import('@/lib/bff/surface');
      const kinds = wireEnum('StorageLocation', 'kind');
      const W = { id: '6a1b2c3d-4e5f-4a6b-8c7d-9e0f1a2b3c4d', code: 'MAIN', name: 'Main', country_code: 'GB', archived_at: null };
      const C1 = { id: '11111111-1111-4111-8111-111111111111', code: 'C1', kind: kinds[0]!, archived_at: null };
      const coll = (items: unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: true });
      const reply = (status: number, body: unknown, type = 'application/json') => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });
      const queue = [
        reply(409, { type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'storage_location.code_is_unique_per_warehouse', message: 'Another location in this warehouse already uses this code. Choose a different code.' }, 'application/problem+json'),
        reply(201, C1),
        reply(200, coll([C1])),
        reply(200, { ...C1, kind: kinds[1]! }),
        reply(200, coll([{ ...C1, kind: kinds[1]! }])),
      ];
      vi.stubGlobal('fetch', vi.fn(async () => queue.shift() ?? reply(500, {})));
      const user = userEvent.setup();
      const ui = <WarehousePage initial={W} canEdit={false} canRestore={false} locations={{ initial: { kind: 'ok', locations: [] }, canEdit: true, canRestore: true, canCreate: true }} />;
      renderWired(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const steps: Array<() => Promise<void>> = [
        () => user.click(screen.getAllByRole('button', { name: 'Add location' })[1]!),
        () => user.type(screen.getByRole('textbox', { name: 'Code' }), 'C1'),
        // The no-choice client refusal (beside Kind, no request), then a chosen kind.
        () => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add location' })),
        () => user.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), kinds[0]!),
        () => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add location' })),
        () => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add location' })),
        () => user.click(screen.getByRole('button', { name: 'Edit C1' })),
        () => user.selectOptions(screen.getByRole('combobox', { name: 'Kind' }), kinds[1]!),
        () => user.click(screen.getByRole('button', { name: 'Save' })),
      ];
      for (const step of steps) {
        await step();
        await settled();
        failures.push(...tracker.check());
      }
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(tracker.count).toBe(2);
      expect(failures).toEqual([]);
      vi.unstubAllGlobals();
    });
  }
});

// Items I-2 (items-i2-design.md Revision 1 — FINAL T-7, Final RED FR-L4): `/items/new`. The page renders no LiveRegion
// of its own (as `/warehouses/new`) and Banner's `live` defaults to 'none', so the region count is MEASURED, not assumed:
// it is 0, so the regions half of this case is vacuous here, and the case pins what it can: no [disabled] anywhere
// (`<option>` included) and no region appearing through a client refusal, a 422 and a 409.
describe('DOM fitness — /items/new (items I-2)', () => {
  for (const strict of [false, true]) {
    it(`no [disabled] (options included); no region appears through a client refusal, a 422 and a 409${strict ? ' (StrictMode)' : ''}`, async () => {
      const { NewItemPage } = await import('@/app/(app)/items/new/NewItemPage');
      const { wireEnum } = await import('@/lib/bff/surface');
      const units = wireEnum('Item.CreateItemInput', 'unit_of_measure_code');
      const reply = (status: number, body: unknown, type = 'application/problem+json') => new Response(JSON.stringify(body), { status, headers: { 'content-type': type } });
      const queue = [
        reply(422, { type: 'urn:erp:problem:validation-failed', title: 'x', status: 422, errors: [{ pointer: '/name', code: 'blank', message: 'This field may not be blank.' }] }),
        reply(409, { type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'inventory_item.sku_is_unique_per_workspace', message: 'Another live item in this workspace already uses this SKU.' }),
      ];
      vi.stubGlobal('fetch', vi.fn(async () => queue.shift() ?? reply(500, {})));
      const user = userEvent.setup();
      renderWired(strict ? <StrictMode><NewItemPage /></StrictMode> : <NewItemPage />);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      expect(document.querySelectorAll('option').length).toBe(units.length + 1);
      const create = () => user.click(screen.getByRole('button', { name: 'Create item' }));
      const steps: Array<() => Promise<void>> = [
        // The client refusal: nothing chosen, no request.
        create,
        () => user.type(screen.getByRole('textbox', { name: 'SKU' }), 'A-1'),
        () => user.selectOptions(screen.getByRole('combobox', { name: 'Unit of measure' }), units[0]!),
        // 422 beside Name, then 409 in the banner.
        create,
        () => user.type(screen.getByRole('textbox', { name: 'Name' }), 'Bolt'),
        create,
      ];
      for (const step of steps) {
        await step();
        await settled();
        failures.push(...tracker.check());
      }
      expect(await screen.findByText('Another live item in this workspace already uses this SKU.')).toBeInTheDocument();
      expect(tracker.count).toBe(0);
      expect(failures).toEqual([]);
      vi.unstubAllGlobals();
    });
  }
});

// Items I-3 T-6: Delete item on the item page. No [disabled] anywhere; the page's regions are empty at first render and
// the same nodes through a Save held past 1.5 s (FE-R6) → a refusal (P1) → Cancel → re-read → a 204 → archived → restore.
// FE-R6 (Revision 1 B-4; final RED B-4): the held Save answers after 1600 ms of REAL time (`later`, a plain setTimeout):
// this block steps with `waitFor`, which fake timers would hang. About 1.6 s per run, accepted.
describe('DOM fitness — Delete item (items I-3) and a slow Save (FE-R6)', () => {
  for (const strict of [false, true]) {
    it(`no [disabled]; two regions, empty at first render, the same nodes through a slow Save → refusal → Cancel → 204 → archived → restore${strict ? ' (StrictMode)' : ''}`, async () => {
      const { ItemPage } = await import('@/app/(app)/items/[id]/ItemPage');
      const I = { id: '7b2c3d4e-5f6a-4b7c-8d9e-0f1a2b3c4d5e', sku: 'A-1', name: 'Bolt', unit_of_measure_code: 'EA', reorder_point: '0.000000', reorder_quantity: '0.000000', safety_stock: '0.000000', supplier: null, archived_at: null, holds_stock: true };
      const A = { ...I, archived_at: '2026-03-04T10:00:00Z' };
      const reply = (status: number, body: unknown, type = 'application/json') => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': type } });
      const queue: Reply[] = [
        // FE-R6: the Save's PATCH answers after 1600 ms, then its re-read.
        later(1600, () => reply(200, { ...I, name: 'Boltx' })),
        reply(200, { ...I, name: 'Boltx' }),
        reply(409, { type: 'urn:erp:problem:business-rule-violated', title: 'x', status: 409, rule: 'transaction.contention', message: 'Some of the same records were being changed at the same moment. Nothing was saved; try again.' }, 'application/problem+json'),
        reply(200, I),
        reply(204, null),
        reply(200, A),
        reply(200, I),
        reply(200, I),
      ];
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          const next = queue.shift() ?? reply(500, {});
          return typeof next === 'function' ? next({ url: '', method: '', headers: new Headers(), body: null }) : next;
        }),
      );
      const user = userEvent.setup();
      const ui = <ItemPage initial={I} canEdit canRestore canDelete />;
      renderWired(strict ? <StrictMode>{ui}</StrictMode> : ui);
      const tracker = trackRegions();
      const failures = [...tracker.firstRender];
      const steps: Array<() => Promise<void>> = [
        () => user.type(screen.getByRole('textbox', { name: 'Name' }), 'x'),
        // FE-R6: a Save held past 1.5 s says "Saving…" in the wait region, then the page region says saved.
        async () => {
          await user.click(screen.getByRole('button', { name: 'Save' }));
          await waitFor(() => expect(screen.getAllByRole('status').at(1)).toHaveTextContent('Saving…'), { timeout: 3000 });
          await waitFor(() => expect(screen.getAllByRole('status').at(0)).toHaveTextContent('A-1 was saved.'), { timeout: 3000 });
          expect(screen.getAllByRole('status').at(1)).toBeEmptyDOMElement();
        },
        () => user.click(screen.getByRole('button', { name: 'Delete item' })),
        () => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete item' })),
        () => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' })),
        () => user.click(screen.getByRole('button', { name: 'Delete item' })),
        () => user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Delete item' })),
        () => user.click(screen.getByRole('button', { name: 'Restore item' })),
      ];
      for (const step of steps) {
        await step();
        await settled();
        await waitFor(() => expect(document.querySelector('[aria-busy="true"]')).toBeNull());
        failures.push(...tracker.check());
      }
      await waitFor(() => expect(screen.getAllByRole('status').at(0)).toHaveTextContent('A-1 was restored.'));
      expect(tracker.count).toBe(2); // FE-R6: the page's region + its wait-only region
      expect(failures).toEqual([]);
      vi.unstubAllGlobals();
    }, 15_000);
  }
});
