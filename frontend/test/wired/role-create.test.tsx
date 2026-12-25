import { StrictMode, useState } from 'react';
import { act, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import axe from 'axe-core';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh }) }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { BffProvider } from '@/app/(app)/BffProvider';
import { NewRolePage } from '@/app/(app)/admin/roles/new/NewRolePage';
import { RolePage } from '@/app/(app)/admin/roles/[id]/RolePage';
import { PERMISSIONS } from '@/components/preview/fixtures/permissions';
import { RouteFocus } from '@/components/shell/RouteFocus';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { Role } from '@/lib/api/roles';
import type { ApiCaller, ApiResult } from '@/lib/bff/apiCall';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import { roleCreate } from '@/lib/permissions/wired';
import { ROLE_A, SID, TZ, json, problem, refused, renderWired, role, stubFetch, testCaller, type Reply } from './harness';

// Create role (roles-create-red.md, builder's apply list > roles-create-design.md §3): `/admin/roles/new` sends the name and
// the description as typed and the ticked codes sorted, with a fresh Idempotency-Key per press, and lands on the new role's
// page. Every sentence is typed here independently of src/copy.

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nav.push.mockReset();
  nav.refresh.mockReset();
  takeArrivalMessage('');
});

const CLERK: Role = role(ROLE_A, 'Stock clerk', ['stock_level.view']);
const HREF = `/admin/roles/${ROLE_A}`;
const TAKEN = 'There\'s already a role named "Stock clerk", or one that differs from it only in capitals, spaces, dashes or underscores. Choose a different name.';
const CEILING = "This role would include permissions you don't have yourself, and a role can only be given permissions its creator holds. Leave those out, or ask an owner to create it.";
const NAME_HINT = 'Names count as the same if they differ only in capitals, or in whether spaces, dashes or underscores separate the same words.';
const LINE = 'You can only include permissions you have yourself.';
const lostBody = (names: string) =>
  `We can't tell whether ${names} was created. Press Create role to try again. If you're told the name is taken, open Roles in another tab before you choose a different name: this role may already be there, with the permissions you'd ticked then.`;
const doubt = (names: string) => `We couldn't tell whether ${names} was created too, so check the list of roles.`;
const MARGIN = 'People with this role can see both what goods cost and what they sell for, so they can work out your margins.';

const name = () => screen.getByRole('textbox', { name: 'Name' });
const description = () => screen.getByRole('textbox', { name: 'Description (optional)' });
const box = (label: string) => screen.getByRole('checkbox', { name: label });
const submit = () => screen.getByRole('button', { name: 'Create role' });
const show = () => renderWired(<NewRolePage permissions={PERMISSIONS} createCode="role.create" />);
const invalid = (...errors: { pointer: string; code: string; message: string }[]) => problem(422, 'validation-failed', { errors });
const offline: Reply = () => {
  throw new TypeError('offline');
};
const follows = (a: Node, b: Node) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

function fakeCaller(answer: (signal: AbortSignal | undefined) => Promise<ApiResult> | ApiResult) {
  const calls: { op: string; params: unknown; body: unknown; key: string | undefined; signal: AbortSignal | undefined }[] = [];
  const caller: ApiCaller = {
    call: async (op, params, body, options) => {
      calls.push({ op, params, body, key: options?.idempotencyKey, signal: options?.signal });
      return answer(options?.signal);
    },
    operation: async () => {
      throw new Error('not used');
    },
    file: async () => {
      throw new Error('not used');
    },
  };
  return { caller, calls };
}
const VALUES = { name: 'Stock clerk', description: '', permissionCodes: ['stock_level.view'] };

describe('roleCreate — the body and the key', () => {
  it('sends exactly name, description and the sorted codes, as typed, with a different key on each press', async () => {
    const { caller, calls } = fakeCaller(() => ({ kind: 'ok', status: 201, body: CLERK }));
    let n = 0;
    const create = roleCreate(caller, () => `key-${++n}`);
    await create({ name: '  Stock Clerk ', description: ' Counts. ', permissionCodes: ['stock_level.view', 'customer.view', 'role.view'] });
    await create({ ...VALUES, extra: true } as typeof VALUES);
    expect(calls.map((c) => c.op)).toEqual(['CreateRole', 'CreateRole']);
    expect(calls[0]!.params).toEqual({});
    expect(calls[0]!.body).toStrictEqual({ name: '  Stock Clerk ', description: ' Counts. ', permission_codes: ['customer.view', 'role.view', 'stock_level.view'] });
    expect(calls[1]!.body).toStrictEqual({ name: 'Stock clerk', description: '', permission_codes: ['stock_level.view'] });
    expect(calls.map((c) => c.key)).toEqual(['key-1', 'key-2']);
  });
});

describe('roleCreate — every answer', () => {
  const run = (answer: ApiResult) => roleCreate(fakeCaller(() => answer).caller, () => 'k')(VALUES);

  it('201 with a role → created with the served body; any other body → server-error', async () => {
    expect(await run({ kind: 'ok', status: 201, body: CLERK })).toEqual({ kind: 'created', role: CLERK });
    expect(await run({ kind: 'ok', status: 201, body: { id: ROLE_A } })).toEqual({ kind: 'server-error' });
    expect(await run({ kind: 'ok', status: 201, body: null })).toEqual({ kind: 'server-error' });
  });

  it('422: name and description to their fields; codes to the box, each distinct sentence once', async () => {
    const unknown = 'There is no permission with this code.';
    const r = await run({
      kind: 'refused',
      rule: 'too_long',
      message: 'x',
      violations: [
        { pointer: '/name', code: 'too_long', message: 'A role name can be at most 100 characters.' },
        { pointer: '/description', code: 'too_long', message: 'A description can be at most 500 characters.' },
        { pointer: '/permission_codes/0', code: 'unknown_reference', message: unknown },
        { pointer: '/permission_codes/3', code: 'unknown_reference', message: unknown },
      ],
    });
    expect(r).toEqual({
      kind: 'invalid',
      fieldErrors: { name: 'A role name can be at most 100 characters.', description: 'A description can be at most 500 characters.' },
      formErrors: [unknown],
    });
  });

  it('a 409 is passed on as sent; the rest keep their kind; a 429 or an expired key is server-error', async () => {
    expect(await run({ kind: 'refused', rule: 'role.name_taken', message: TAKEN })).toEqual({ kind: 'refused', rule: 'role.name_taken', message: TAKEN });
    for (const kind of ['forbidden', 'not-found', 'session-ended', 'unreachable', 'server-error'] as const) expect(await run({ kind })).toEqual({ kind });
    expect(await run({ kind: 'rate-limited' } as ApiResult)).toEqual({ kind: 'server-error' });
    expect(await run({ kind: 'key-expired' } as ApiResult)).toEqual({ kind: 'server-error' });
    stubFetch([problem(428, 'precondition-required')]);
    expect(await roleCreate(testCaller())(VALUES)).toEqual({ kind: 'server-error' });
  });

  it('the deadline aborts the request → unreachable', async () => {
    vi.useFakeTimers();
    const { caller } = fakeCaller((signal) => new Promise<ApiResult>((resolve) => signal?.addEventListener('abort', () => resolve({ kind: 'unreachable' }), { once: true })));
    const pending = roleCreate(caller, () => 'k')(VALUES);
    await vi.advanceTimersByTimeAsync(ACTION_DEADLINES_MS.roleCreate);
    expect(await pending).toEqual({ kind: 'unreachable' });
  });
});

describe('/admin/roles/new — the form', () => {
  it('heading, the two fields, the count, the fixed line above the boxes, every permission unticked, Create role and Cancel', () => {
    show();
    expect(screen.getByRole('heading', { level: 1, name: 'New role' })).toBeInTheDocument();
    expect(name()).toHaveAccessibleDescription(NAME_HINT);
    expect(description()).toHaveValue('');
    expect(screen.getByText(`0 of ${PERMISSIONS.length} permissions`)).toBeInTheDocument();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes.length).toBeGreaterThan(PERMISSIONS.length);
    for (const b of boxes) expect(b).not.toBeChecked();
    expect(follows(screen.getByText(LINE), boxes[0]!)).toBe(true);
    // Nothing is predicted from what the viewer holds: with nothing ticked, no box is refused.
    expect(boxes.filter((b) => b.hasAttribute('aria-disabled'))).toEqual([]);
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/admin/roles');
    const form = name().closest('form')!;
    expect(form).toHaveAttribute('method', 'post');
    expect(form).not.toHaveAttribute('action');
  });

  it('sends the ticks once, sorted; an empty set is allowed', async () => {
    const calls = stubFetch([refused('role.name_taken', TAKEN), refused('role.name_taken', TAKEN)]);
    const u = userEvent.setup();
    show();
    await u.type(name(), ' Stock clerk ');
    await u.click(submit());
    await screen.findByText(TAKEN);
    await u.type(description(), 'Counts stock.');
    await u.click(box('View roles and their permissions'));
    await u.click(box('View customers'));
    expect(screen.getByText(`2 of ${PERMISSIONS.length} permissions`)).toBeInTheDocument();
    await u.click(submit());
    await waitFor(() => expect(calls).toHaveLength(2));
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toMatch(/\/bff\/api\/roles$/);
    expect(JSON.parse(calls[0]!.body!)).toStrictEqual({ name: ' Stock clerk ', description: '', permission_codes: [] });
    expect(JSON.parse(calls[1]!.body!)).toStrictEqual({ name: ' Stock clerk ', description: 'Counts stock.', permission_codes: ['customer.view', 'role.view'] });
    const keys = calls.map((c) => c.headers.get('idempotency-key'));
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).not.toBe(keys[0]);
  });

  it('Enter in a field or on a box sends nothing; Enter on the button sends once', async () => {
    const calls = stubFetch([refused('role.name_taken', TAKEN)]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk{Enter}');
    await u.type(description(), 'Counts.{Enter}');
    act(() => box('View customers').focus());
    await u.keyboard('{Enter}');
    expect(calls).toHaveLength(0);
    act(() => submit().focus());
    await u.keyboard('{Enter}');
    await screen.findByText(TAKEN);
    expect(calls).toHaveLength(1);
  });

  it('Enter is left alone while text is being composed, and on the Cancel link', () => {
    show();
    const press = (el: Element, init: object) => {
      const e = createEvent.keyDown(el, { key: 'Enter', ...init });
      fireEvent(el, e);
      return e.defaultPrevented;
    };
    expect(press(name(), {})).toBe(true);
    expect(press(name(), { isComposing: true })).toBe(false);
    expect(press(screen.getByRole('link', { name: 'Cancel' }), {})).toBe(false);
  });

  it('a name of only spaces: "Enter a name.", focus on Name, nothing sent', async () => {
    const calls = stubFetch([]);
    const u = userEvent.setup();
    show();
    await u.type(name(), '   ');
    await u.click(submit());
    expect(name()).toHaveAccessibleDescription(`${NAME_HINT} Enter a name.`);
    expect(name()).toHaveFocus();
    expect(calls).toHaveLength(0);
  });

  it('the second half of a split can\'t be ticked, and says why', async () => {
    const u = userEvent.setup();
    show();
    await u.click(box('Create purchase orders'));
    const approve = box('Approve and place purchase orders');
    expect(approve).toHaveAttribute('aria-disabled', 'true');
    expect(approve).toHaveAccessibleDescription(expect.stringContaining("Can't be in the same role as Create purchase orders"));
    await u.click(approve);
    expect(approve).not.toBeChecked();
  });

  it('a group box ticks its group and says what it left out; the next tick clears that line', async () => {
    const u = userEvent.setup();
    show();
    await u.click(box('All Purchasing permissions'));
    expect(box('Create purchase orders')).toBeChecked();
    const line = await screen.findByText(/^Left out: .*separation-of-duty split\.$/);
    await u.click(box('View customers'));
    expect(line).not.toHaveTextContent('Left out');
  });

  it('while sending, a second press and a tick change nothing', async () => {
    let release: (r: Response) => void = () => {};
    const calls = stubFetch([() => new Promise<Response>((r) => (release = r))]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await waitFor(() => expect(submit()).toHaveAttribute('aria-busy', 'true'));
    await u.click(submit());
    await u.click(box('View customers'));
    expect(calls).toHaveLength(1);
    expect(box('View customers')).not.toBeChecked();
    release(refused('role.name_taken', TAKEN));
    await screen.findByText(TAKEN);
    expect(submit()).not.toHaveAttribute('aria-busy');
  });
});

describe('/admin/roles/new — refusals keep everything', () => {
  it.each([
    ['role.name_taken', TAKEN],
    ['role.exceeds_actor_permissions', CEILING],
  ])('409 %s: "Not created" with the sentence as sent, focus on the heading, text and ticks kept', async (rule, message) => {
    stubFetch([refused(rule, message)]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(box('View customers'));
    await u.click(submit());
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText('Not created')).toHaveFocus();
    expect(name()).toHaveValue('Stock clerk');
    expect(box('View customers')).toBeChecked();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('a 422 on the name shows beside Name, not in a box; a code sentence shows in the box', async () => {
    const unknown = 'There is no permission with this code.';
    stubFetch([
      invalid({ pointer: '/name', code: 'too_long', message: 'A role name can be at most 100 characters.' }),
      invalid({ pointer: '/permission_codes/0', code: 'unknown_reference', message: unknown }, { pointer: '/permission_codes/1', code: 'unknown_reference', message: unknown }),
    ]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await waitFor(() => expect(name()).toHaveAttribute('aria-invalid', 'true'));
    expect(name()).toHaveFocus();
    expect(name()).toHaveAccessibleDescription(`${NAME_HINT} A role name can be at most 100 characters.`);
    expect(screen.queryByText('Not created')).toBeNull();
    await u.click(submit());
    expect(await screen.findByText(unknown)).toBeInTheDocument();
    expect(screen.getByText('Not created')).toHaveFocus();
    expect(name()).not.toHaveAttribute('aria-invalid');
  });

  it('a 403 names Create roles', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    expect(await screen.findByText(/which you no longer have/)).toHaveTextContent('This needs the Create roles permission, which you no longer have. Your workspace administrator can grant it.');
  });
});

describe('/admin/roles/new — a lost answer must not lead to a second role (RED H-4)', () => {
  it.each([
    ['no connection', offline, "We couldn't reach the server."],
    ['a 5xx', json(503, {}), 'Something went wrong on our side.'],
  ] as const)('%s: the sentence names the role and says to look before choosing another name; text and ticks kept', async (_n, reply, heading) => {
    stubFetch([reply]);
    const u = userEvent.setup();
    show();
    await u.type(name(), ' Stock clerk ');
    await u.click(box('View customers'));
    await u.click(submit());
    expect(await screen.findByText(lostBody('Stock clerk'))).toBeInTheDocument();
    expect(screen.getByText(heading)).toHaveFocus();
    expect(name()).toHaveValue(' Stock clerk ');
    expect(box('View customers')).toBeChecked();
  });

  it.each([
    ['name_taken', refused('role.name_taken', TAKEN), () => screen.findByText(TAKEN)],
    ['a 422 on the name', invalid({ pointer: '/name', code: 'blank', message: 'Server says no.' }), () => screen.findByText('Server says no.')],
  ] as const)('then %s: the lost-answer box stays, above it', async (_n, second, find) => {
    stubFetch([offline, second.clone()]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await screen.findByText(lostBody('Stock clerk'));
    await u.click(submit());
    const refusal = await find();
    expect(follows(screen.getByText(lostBody('Stock clerk')), refusal)).toBe(true);
  });

  it('then a blank name: the lost-answer box stays', async () => {
    stubFetch([offline]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await screen.findByText(lostBody('Stock clerk'));
    await u.clear(name());
    await u.click(submit());
    await screen.findByText('Enter a name.');
    expect(screen.getByText(lostBody('Stock clerk'))).toBeInTheDocument();
  });

  it('two names without an answer: the box names both, each once', async () => {
    stubFetch([offline, offline, offline]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await screen.findByText(lostBody('Stock clerk'));
    await u.click(submit());
    await waitFor(() => expect(submit()).not.toHaveAttribute('aria-busy'));
    await u.clear(name());
    await u.type(name(), 'Counter');
    await u.click(submit());
    expect(await screen.findByText(lostBody('Stock clerk or Counter'))).toBeInTheDocument();
  });

  it('then another name succeeds: the arrival message says the first may exist too', async () => {
    stubFetch([offline, refused('role.name_taken', TAKEN), json(201, { ...CLERK, name: 'Counter' })]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await screen.findByText(lostBody('Stock clerk'));
    await u.click(submit());
    await screen.findByText(TAKEN);
    await u.clear(name());
    await u.type(name(), 'Counter');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(HREF));
    expect(takeArrivalMessage(HREF)).toBe(`Counter was created. ${doubt('Stock clerk')}`);
  });

  it('every unanswered name is kept, not only the last', async () => {
    stubFetch([offline, offline, json(201, { ...CLERK, name: 'Third' })]);
    const u = userEvent.setup();
    show();
    for (const n of ['First', 'Second']) {
      await u.clear(name());
      await u.type(name(), n);
      await u.click(submit());
      await screen.findByText(lostBody(n === 'First' ? 'First' : 'First or Second'));
    }
    await u.clear(name());
    await u.type(name(), 'Third');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(takeArrivalMessage(HREF)).toBe(`Third was created. ${doubt('First or Second')}`);
  });

  it('then the same name succeeds: no doubt is left', async () => {
    stubFetch([offline, json(201, CLERK)]);
    const u = userEvent.setup();
    show();
    await u.type(name(), ' Stock clerk ');
    await u.click(submit());
    await screen.findByText(lostBody('Stock clerk'));
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(takeArrivalMessage(HREF)).toBe('Stock clerk was created.');
  });
});

describe('/admin/roles/new — no doubt about a name the server would have refused (review L-1)', () => {
  const created = async (lostName: string, name2: string) => {
    stubFetch([offline, json(201, { ...CLERK, name: name2 })]);
    const u = userEvent.setup();
    show();
    fireEvent.change(name(), { target: { value: lostName } });
    await u.click(submit());
    await screen.findByText(lostBody(lostName));
    fireEvent.change(name(), { target: { value: name2 } });
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    return takeArrivalMessage(HREF);
  };

  it('capitals and separators only: no doubt', async () => {
    expect(await created('Stock clerk', 'stock-clerk')).toBe('stock-clerk was created.');
  });

  it('a different name: the doubt stays', async () => {
    expect(await created('Stock clerk', 'Stockclerk')).toBe(`Stockclerk was created. ${doubt('Stock clerk')}`);
  });
});

describe('/admin/roles/new — created', () => {
  it('leaves the served name for the new role\'s page and goes there; no second press', async () => {
    const calls = stubFetch([json(201, CLERK)]);
    const u = userEvent.setup();
    show();
    await u.type(name(), '  Stock clerk  ');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(HREF));
    expect(takeArrivalMessage(HREF)).toBe('Stock clerk was created.');
    await u.click(submit());
    expect(calls).toHaveLength(1);
    expect(nav.push).toHaveBeenCalledTimes(1);
  });

  it('the margin sentence follows only when the served role says so', async () => {
    stubFetch([json(201, { ...CLERK, margin_exposure: true })]);
    const u = userEvent.setup();
    show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    expect(takeArrivalMessage(HREF)).toBe(`Stock clerk was created. ${MARGIN}`);
  });
});

describe.each([
  ['plain', false],
  ['StrictMode', true],
] as const)('the role page a create lands on (%s)', (_n, strict) => {
  let go: (path: string) => void = () => {};
  function Frame({ r }: { r: Role }) {
    const [path, setPath] = useState('/admin/roles/new');
    go = setPath;
    return (
      <>
        <main id="main-content">{path === HREF ? <RolePage initial={{ role: r, permissions: PERMISSIONS }} canEdit canRestore={false} /> : <h1 tabIndex={-1}>New role</h1>}</main>
        <RouteFocus routeKey={path} />
      </>
    );
  }
  const mount = (r: Role = CLERK) => {
    const tree = (
      <TooltipProvider>
        <BffProvider session={{ sid: SID, tz: TZ }} reload={() => {}}>
          <Frame r={r} />
        </BffProvider>
      </TooltipProvider>
    );
    return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
  };
  const spoken = () => [...document.querySelectorAll('section > .visually-hidden[role="status"]')].map((r) => r.textContent);

  it('speaks the message once focus is on the h1; the region is the last of the page', async () => {
    mount();
    leaveArrivalMessage(HREF, 'Stock clerk was created.');
    act(() => go(HREF));
    await waitFor(() => expect(spoken()).toEqual(['Stock clerk was created.']));
    expect(screen.getByRole('heading', { level: 1, name: 'Stock clerk' })).toHaveFocus();
    const regions = screen.getAllByRole('status');
    expect(regions[regions.length - 1]).toHaveTextContent('Stock clerk was created.');
    expect(screen.queryByText(/so check the list of roles/)).toBeNull();
  });

  it('shows the doubt about another name on screen too, not only to a screen reader', async () => {
    mount();
    leaveArrivalMessage(HREF, `Stock clerk was created. ${doubt('Counter')}`, doubt('Counter'));
    act(() => go(HREF));
    await waitFor(() => expect(spoken()).toEqual([`Stock clerk was created. ${doubt('Counter')}`]));
    const shown = screen.getByText(doubt('Counter'));
    expect(shown.closest('.visually-hidden')).toBeNull();
    expect(shown.closest('[role="status"], [role="alert"]')).toBeNull();
  });
});

describe('the whole path: a lost answer, then another name', () => {
  it('the new role\'s page shows the doubt', async () => {
    stubFetch([offline, json(201, { ...CLERK, name: 'Counter' })]);
    const u = userEvent.setup();
    const first = show();
    await u.type(name(), 'Stock clerk');
    await u.click(submit());
    await screen.findByText(lostBody('Stock clerk'));
    await u.clear(name());
    await u.type(name(), 'Counter');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(HREF));
    first.unmount();
    renderWired(<RolePage initial={{ role: { ...CLERK, name: 'Counter' }, permissions: PERMISSIONS }} canEdit canRestore={false} />);
    expect(await screen.findByText(doubt('Stock clerk'))).toBeInTheDocument();
  });
});

describe('an arrival message taken late (review M-1)', () => {
  const openLate = async (shown?: string) => {
    leaveArrivalMessage(HREF, `Stock clerk was created.${shown ? ` ${shown}` : ''}`, shown);
    const later = Date.now() + 11_000;
    const clock = vi.spyOn(Date, 'now').mockImplementation(() => later);
    try {
      renderWired(<RolePage initial={{ role: CLERK, permissions: PERMISSIONS }} canEdit canRestore={false} />);
      // Past the queued write.
      await act(() => new Promise((r) => setTimeout(r, 20)));
    } finally {
      clock.mockRestore();
    }
    return [...document.querySelectorAll('section > .visually-hidden[role="status"]')].map((r) => r.textContent);
  };

  it('with a part to show: shown and spoken, however late', async () => {
    expect(await openLate(doubt('Counter'))).toEqual([`Stock clerk was created. ${doubt('Counter')}`]);
    expect(screen.getByText(doubt('Counter'))).toBeInTheDocument();
  });

  it('without one: dropped after 10 seconds, as before', async () => {
    expect(await openLate()).toEqual(['']);
  });

  it('with a part to show, it is still for its own page only, and gone once taken', () => {
    leaveArrivalMessage(HREF, 'a', 'b');
    expect(takeArrivalMessage('/admin/roles/other')).toBeNull();
    expect(takeArrivalMessage(HREF)).toBeNull();
  });
});

describe('the role page — its description', () => {
  it('is a line under the heading, and nothing when empty or only spaces', () => {
    const { container, unmount } = renderWired(<RolePage initial={{ role: { ...CLERK, description: 'Counts stock.' }, permissions: PERMISSIONS }} canEdit={false} canRestore={false} />);
    expect(within(container.querySelector('header')!).getByText('Counts stock.')).toBeInTheDocument();
    unmount();
    const again = renderWired(<RolePage initial={{ role: CLERK, permissions: PERMISSIONS }} canEdit={false} canRestore={false} />);
    expect(again.container.querySelector('header')!.textContent).toBe('Stock clerk');
    again.unmount();
    const spaces = renderWired(<RolePage initial={{ role: { ...CLERK, description: '  ' }, permissions: PERMISSIONS }} canEdit={false} canRestore={false} />);
    expect(spaces.container.querySelector('header')!.children).toHaveLength(1);
  });
});

describe('axe', () => {
  it('the form with a lost-answer box, a refusal and a refused box has no violations', async () => {
    stubFetch([offline, refused('role.name_taken', TAKEN)]);
    const u = userEvent.setup();
    const { container } = show();
    await u.type(name(), 'Stock clerk');
    await u.click(box('Create purchase orders'));
    await u.click(submit());
    await screen.findByText(lostBody('Stock clerk'));
    await u.click(submit());
    await screen.findByText(TAKEN);
    const result = await axe.run(container, { rules: { 'color-contrast': { enabled: false }, region: { enabled: false } } });
    expect(result.violations.map((v) => `${v.id}: ${v.help}`)).toEqual([]);
  });
});
