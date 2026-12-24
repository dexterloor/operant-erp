import { StrictMode, useState } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
const nav = vi.hoisted(() => ({ push: vi.fn(), refresh: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: nav.push, refresh: nav.refresh }) }));
import { leaveArrivalMessage, takeArrivalMessage } from '@/app/(app)/arrivalMessage';
import { BffProvider } from '@/app/(app)/BffProvider';
import { PersonPage } from '@/app/(app)/admin/users/[id]/PersonPage';
import { NewPersonPage } from '@/app/(app)/admin/users/new/NewPersonPage';
import { RouteFocus } from '@/components/shell/RouteFocus';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { User } from '@/lib/api/users';
import type { ApiCaller, ApiResult } from '@/lib/bff/apiCall';
import { ACTION_DEADLINES_MS } from '@/lib/bff/deadline';
import { personCreate } from '@/lib/people/wired';
import { ID, SID, TZ, VIEWER_ID, json, problem, refused, renderWired, stubFetch, user } from './harness';

// Add person, commit C (add-person-design.md D-1…D-7, D-10, §9 T-C1…T-C5; Revision 1 R1-C1…R1-C3 as amended by
// add-person-final-red.md M-3 and L-1): `/admin/users/new` adds a person with a fresh Idempotency-Key per press, sends the
// two fields exactly as typed and nothing else, maps every answer, and lands on the new person's page, which speaks
// "{name} was added." and shows what to tell them. Every served person sets `has_password` explicitly
// (add-person-a-commit-red.md Info-3: the harness default is `true`).

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  nav.push.mockReset();
  takeArrivalMessage('');
});

const ANN: User = user({ id: ID, email: 'ann@example.test', display_name: 'Ann Lee', has_password: false, roles: [] });
const CREATE_CODE = 'app_user.create';
const field = (name: string) => screen.getByRole('textbox', { name });
const submit = () => screen.getByRole('button', { name: 'Add person' });
const INVITATION_HINT = "We'll email them a link to choose a password. The link works for 72 hours. Roles are given on their page once they're added.";
const EMAIL_HINT = "Their invitation goes to this address. It's also the email they'll sign in with.";
const DELETED_HINT = 'If they were in this workspace before and were deleted, they can be restored from the archived people instead. Adding them again starts a new account without their history.';
const TAKEN = 'Someone in this workspace already uses this email address.';
const INACTIVE = "Your account is not active, so you can't add anyone.";

async function fill(u: ReturnType<typeof userEvent.setup>, name = 'Ann Lee', email = 'ann@example.test') {
  if (name !== '') await u.type(field('Name'), name);
  if (email !== '') await u.type(field('Email'), email);
}

/** A caller whose one call is recorded and answered by `answer` (T-C1/T-C2 drive `personCreate` without a transport). */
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

describe('T-C1 — personCreate sends the two fields as typed, and a fresh key every press', () => {
  it('the body is exactly {display_name, email} as typed (spaces and capitals kept), with a key and the deadline signal', async () => {
    const { caller, calls } = fakeCaller(() => ({ kind: 'ok', status: 201, body: ANN }));
    let n = 0;
    const create = personCreate(caller, () => `key-${++n}`);
    await create({ display_name: '  Ann Lee ', email: ' Ann@Example.TEST ' });
    await create({ display_name: 'Ann Lee', email: 'ann@example.test' });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.op).toBe('CreateUser');
    expect(calls[0]!.params).toEqual({});
    expect(calls[0]!.body).toStrictEqual({ display_name: '  Ann Lee ', email: ' Ann@Example.TEST ' });
    expect(Object.keys(calls[0]!.body as object).sort()).toEqual(['display_name', 'email']);
    expect(calls[0]!.signal).toBeInstanceOf(AbortSignal);
    // A different key on each press: the create never replays on its key, so a held key buys nothing (D-6).
    expect(calls.map((c) => c.key)).toEqual(['key-1', 'key-2']);
  });

  it('extra members a caller hands in never reach the body (copied by name, never spread)', async () => {
    const { caller, calls } = fakeCaller(() => ({ kind: 'ok', status: 201, body: ANN }));
    const values = { display_name: 'Ann Lee', email: 'ann@example.test', role_ids: ['r'], is_active: false } as unknown as { display_name: string; email: string };
    await personCreate(caller, () => 'k')(values);
    expect(calls[0]!.body).toStrictEqual({ display_name: 'Ann Lee', email: 'ann@example.test' });
  });

  it('over the BFF: one POST to the users collection, the body as typed, and an Idempotency-Key that differs per press', async () => {
    const recorded = stubFetch([refused('app_user.email_taken', TAKEN), refused('app_user.email_taken', TAKEN)]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u, 'Ann Lee ', 'Ann@Example.test');
    await u.click(submit());
    await screen.findByText(TAKEN);
    await u.click(submit());
    await waitFor(() => expect(recorded).toHaveLength(2));
    expect(recorded[0]!.method).toBe('POST');
    expect(recorded[0]!.url).toMatch(/\/bff\/api\/users$/);
    expect(JSON.parse(recorded[0]!.body!)).toStrictEqual({ display_name: 'Ann Lee ', email: 'Ann@Example.test' });
    const keys = recorded.map((r) => r.headers.get('idempotency-key'));
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[1]).toMatch(/^[0-9a-f-]{36}$/);
    expect(keys[0]).not.toBe(keys[1]);
  });
});

describe('T-C2 — personCreate maps every answer', () => {
  const run = async (answer: ApiResult) => personCreate(fakeCaller(() => answer).caller, () => 'k')({ display_name: 'Ann Lee', email: 'ann@example.test' });

  it('201 with a person → created, carrying the served body', async () => {
    expect(await run({ kind: 'ok', status: 201, body: ANN })).toEqual({ kind: 'created', person: ANN });
  });

  it('201 whose body is not a person → server-error', async () => {
    expect(await run({ kind: 'ok', status: 201, body: { id: ID } })).toEqual({ kind: 'server-error' });
    expect(await run({ kind: 'ok', status: 201, body: null })).toEqual({ kind: 'server-error' });
  });

  it('422 → invalid: both pointers placed on their fields, an unknown pointer at form level, all verbatim', async () => {
    const r = await run({
      kind: 'refused',
      rule: 'blank',
      message: 'Enter a name.',
      violations: [
        { pointer: '/display_name', code: 'blank', message: 'Enter a name.' },
        { pointer: '/email', code: 'invalid_email', message: "This isn't an email address." },
        { pointer: '/role_ids', code: 'x', message: 'Out of form.' },
      ],
    });
    expect(r).toEqual({ kind: 'invalid', fieldErrors: { display_name: 'Enter a name.', email: "This isn't an email address." }, formErrors: ['Out of form.'] });
  });

  it.each([
    ['app_user.email_taken', TAKEN],
    ['user_role.actor_is_inactive', INACTIVE],
  ])('409 %s → refused, the message byte for byte (no rule is compared)', async (rule, message) => {
    expect(await run({ kind: 'refused', rule, message })).toEqual({ kind: 'refused', rule, message });
  });

  it('403 → forbidden; 404 → not-found; unreachable → unreachable; 5xx → server-error; 401 → session-ended', async () => {
    expect(await run({ kind: 'forbidden' })).toEqual({ kind: 'forbidden' });
    expect(await run({ kind: 'not-found' })).toEqual({ kind: 'not-found' });
    expect(await run({ kind: 'unreachable' })).toEqual({ kind: 'unreachable' });
    expect(await run({ kind: 'server-error' })).toEqual({ kind: 'server-error' });
    expect(await run({ kind: 'session-ended' })).toEqual({ kind: 'session-ended' });
  });

  it('a 428, a 429 and an expired key → server-error (a 428 cannot happen while the key is always sent)', async () => {
    expect(await run({ kind: 'server-error' })).toEqual({ kind: 'server-error' });
    expect(await run({ kind: 'rate-limited' } as ApiResult)).toEqual({ kind: 'server-error' });
    expect(await run({ kind: 'key-expired' } as ApiResult)).toEqual({ kind: 'server-error' });
  });

  it('over the BFF, a 428 problem is server-error', async () => {
    stubFetch([problem(428, 'precondition-required')]);
    const { testCaller } = await import('./harness');
    expect(await personCreate(testCaller())({ display_name: 'Ann Lee', email: 'ann@example.test' })).toEqual({ kind: 'server-error' });
  });

  it('the 30 s deadline aborts the request → unreachable', async () => {
    vi.useFakeTimers();
    const { caller, calls } = fakeCaller(
      (signal) =>
        new Promise<ApiResult>((resolve) => {
          signal?.addEventListener('abort', () => resolve({ kind: 'unreachable' }), { once: true });
        }),
    );
    const pending = personCreate(caller, () => 'k')({ display_name: 'Ann Lee', email: 'ann@example.test' });
    await vi.advanceTimersByTimeAsync(ACTION_DEADLINES_MS.personCreate - 1);
    expect(calls[0]!.signal!.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(await pending).toEqual({ kind: 'unreachable' });
    expect(ACTION_DEADLINES_MS.personCreate).toBe(30_000);
  });
});

describe('T-C3 — the form (PersonCreateForm on /admin/users/new)', () => {
  it('h1 Add person; Name then Email; the email hint and the deleted-person hint under Email; the invitation hint before the button; Cancel to the list', () => {
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    expect(screen.getByRole('heading', { level: 1, name: 'Add person' })).toBeInTheDocument();
    expect(screen.getAllByRole('textbox').map((i) => i.getAttribute('name'))).toEqual(['display_name', 'email']);
    expect(field('Name')).not.toHaveAccessibleDescription();
    expect(field('Email')).toHaveAccessibleDescription(`${EMAIL_HINT} ${DELETED_HINT}`);
    // Sent as typed: not an email input, whose value a browser trims.
    expect(field('Email')).toHaveAttribute('type', 'text');
    expect(field('Email')).toHaveAttribute('inputmode', 'email');
    const hint = screen.getByText(INVITATION_HINT);
    expect(hint.compareDocumentPosition(submit()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(field('Email').compareDocumentPosition(hint) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Cancel' })).toHaveAttribute('href', '/admin/users');
    const form = field('Name').closest('form')!;
    expect(form).toHaveAttribute('method', 'post');
    expect(form).not.toHaveAttribute('action');
  });

  it('the client checks: a name or email that is only spaces is refused beside its field, nothing is sent, focus on the first', async () => {
    const recorded = stubFetch([]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u, '   ', '  ');
    await u.click(submit());
    expect(field('Name')).toHaveAttribute('aria-invalid', 'true');
    expect(field('Name')).toHaveAccessibleDescription('Enter a name.');
    expect(field('Email')).toHaveAccessibleDescription(expect.stringContaining('Enter an email address.'));
    expect(field('Name')).toHaveFocus();
    expect(recorded).toHaveLength(0);
  });

  it('only the email empty: its sentence and focus there, nothing sent', async () => {
    const recorded = stubFetch([]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u, 'Ann Lee', '');
    await u.click(submit());
    expect(field('Email')).toHaveFocus();
    expect(field('Name')).not.toHaveAttribute('aria-invalid');
    expect(recorded).toHaveLength(0);
  });

  it('busy while sending: a second press sends nothing', async () => {
    let release: (r: Response) => void = () => {};
    const recorded = stubFetch([() => new Promise<Response>((r) => (release = r))]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(submit()).toHaveAttribute('aria-busy', 'true'));
    await u.click(submit());
    expect(recorded).toHaveLength(1);
    release(refused('app_user.email_taken', TAKEN));
    await screen.findByText(TAKEN);
    expect(submit()).not.toHaveAttribute('aria-busy');
  });

  it.each([
    ['app_user.email_taken', TAKEN],
    ['user_role.actor_is_inactive', INACTIVE],
  ])('409 %s: under "Not added", the server sentence as sent; focus on the heading', async (rule, message) => {
    stubFetch([refused(rule, message)]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u);
    await u.click(submit());
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getByText('Not added')).toHaveFocus();
    expect(nav.push).not.toHaveBeenCalled();
  });

  it('a 422 field sentence shows beside its field, not in a box; focus goes to that field', async () => {
    stubFetch([problem(422, 'validation-failed', { errors: [{ pointer: '/email', code: 'invalid_email', message: "This isn't an email address." }] })]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u, 'Ann Lee', 'ann');
    await u.click(submit());
    await waitFor(() => expect(field('Email')).toHaveAttribute('aria-invalid', 'true'));
    expect(field('Email')).toHaveFocus();
    expect(field('Email')).toHaveAccessibleDescription(expect.stringContaining("This isn't an email address."));
    expect(screen.queryByText('Not added')).toBeNull();
  });

  it('a 403 names the Add people permission, from the label of the code the page passed (B-8)', async () => {
    stubFetch([problem(403, 'permission-denied')]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u);
    await u.click(submit());
    expect(await screen.findByText(/which you no longer have/)).toHaveTextContent('This needs the Add people permission, which you no longer have. Your workspace administrator can grant it.');
    expect(screen.getByText('Not added')).toHaveFocus();
  });

  it('a lost answer: "We can\'t tell whether {name} was added. Look for {email} in the list", trimmed as typed, never "try again" alone', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('offline');
      }),
    );
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u, ' Ann Lee ', ' ann@example.test ');
    await u.click(submit());
    expect(await screen.findByText("We can't tell whether Ann Lee was added. Look for ann@example.test in the list of people before you try again.")).toBeInTheDocument();
    expect(screen.getByText("We couldn't reach the server.")).toHaveFocus();
  });

  it('a 5xx is interrupted too, under the server heading', async () => {
    stubFetch([json(503, {})]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u);
    await u.click(submit());
    expect(await screen.findByText("We can't tell whether Ann Lee was added. Look for ann@example.test in the list of people before you try again.")).toBeInTheDocument();
    expect(screen.getByText('Something went wrong on our side.')).toHaveFocus();
  });

  it('interrupted, then refused (R1-C2): both shown, the interrupted sentence first; a new key on the second press', async () => {
    const keys: (string | null)[] = [];
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_input: RequestInfo | URL, init: RequestInit = {}) => {
        keys.push(new Headers(init.headers).get('idempotency-key'));
        n += 1;
        if (n === 1) throw new TypeError('offline');
        return refused('app_user.email_taken', TAKEN);
      }),
    );
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u);
    await u.click(submit());
    const lost = await screen.findByText("We can't tell whether Ann Lee was added. Look for ann@example.test in the list of people before you try again.");
    await u.click(submit());
    const taken = await screen.findByText(TAKEN);
    expect(lost).toBeInTheDocument();
    expect(lost.compareDocumentPosition(taken) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByText('Not added')).toHaveFocus();
    expect(keys).toHaveLength(2);
    expect(keys[0]).not.toBe(keys[1]);
  });

  /** commit C RED L-2: R1-C2 on the 422 and 403 paths, which `show()` does not take. Only a 201 or leaving clears it. */
  it.each([
    ['a 422 field sentence', problem(422, 'validation-failed', { errors: [{ pointer: '/email', code: 'invalid_email', message: "This isn't an email address." }] })],
    ['a 403', problem(403, 'permission-denied')],
  ] as const)('interrupted, then %s (R1-C2): the interrupted sentence stays shown', async (_label, second) => {
    let n = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        n += 1;
        if (n === 1) throw new TypeError('offline');
        return second.clone();
      }),
    );
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u);
    await u.click(submit());
    const lost = await screen.findByText("We can't tell whether Ann Lee was added. Look for ann@example.test in the list of people before you try again.");
    await u.click(submit());
    await waitFor(() => expect(n).toBe(2));
    if (second.status === 422) {
      await waitFor(() => expect(field('Email')).toHaveAttribute('aria-invalid', 'true'));
      expect(field('Email')).toHaveAccessibleDescription(expect.stringContaining("This isn't an email address."));
    } else {
      expect(await screen.findByText(/which you no longer have/)).toBeInTheDocument();
    }
    expect(lost).toBeInTheDocument();
    expect(screen.getByText("We can't tell whether Ann Lee was added. Look for ann@example.test in the list of people before you try again.")).toBe(lost);
  });
});

describe('T-C4 — on created: the served name and id', () => {
  it('leaves "{served name} was added." for /admin/users/<served id> and navigates there', async () => {
    // The server normalises: the served name is not what was typed.
    stubFetch([json(201, { ...ANN, display_name: 'Ann Lee' })]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u, '  Ann   Lee  ', 'ann@example.test');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith(`/admin/users/${ID}`));
    expect(nav.push).toHaveBeenCalledTimes(1);
    expect(takeArrivalMessage(`/admin/users/${ID}`)).toBe('Ann Lee was added.');
  });

  it('the form stays busy after a 201 (a press before the next page lands would be refused as a duplicate)', async () => {
    const recorded = stubFetch([json(201, ANN)]);
    const u = userEvent.setup();
    renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u);
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalled());
    await u.click(submit());
    expect(recorded).toHaveLength(1);
  });
});

const GATES = { delete: true, assign: false, view: false, confirm: false, edit: false };

describe.each([
  ['plain', false],
  ['StrictMode', true],
] as const)('T-C5 — the person page speaks the arrival message once, after the h1 has focus (%s)', (_name, strict) => {
  let go: (path: string) => void = () => {};
  function Frame() {
    const [path, setPath] = useState('/admin/users/new');
    go = setPath;
    return (
      <>
        <main id="main-content">
          {path === '/admin/users/new' ? (
            <h1 tabIndex={-1}>Add person</h1>
          ) : (
            <PersonPage initial={{ person: ANN, access: null, catalogue: null }} viewerId={VIEWER_ID} gates={GATES} showAuditLog={false} workspaceSignInName="Acme Trading" signInAddress="http://localhost:3000/login" />
          )}
        </main>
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

  it('the region holds the sentence once, and the h1 is the active element when it does', async () => {
    mount();
    leaveArrivalMessage(`/admin/users/${ID}`, 'Ann Lee was added.');
    const seen: { text: string; focusedH1: boolean }[] = [];
    const observer = new MutationObserver(() => {
      for (const r of document.querySelectorAll('[role="status"]')) {
        if ((r.textContent ?? '') === 'Ann Lee was added.') seen.push({ text: r.textContent ?? '', focusedH1: document.activeElement?.tagName === 'H1' });
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true });
    act(() => go(`/admin/users/${ID}`));
    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 20));
    observer.disconnect();
    expect(seen).toEqual([{ text: 'Ann Lee was added.', focusedH1: true }]);
  });

  it('a later visit (nothing left for this address) says nothing', async () => {
    mount();
    leaveArrivalMessage('/admin/users/someone-else', 'Bo was added.');
    act(() => go(`/admin/users/${ID}`));
    await new Promise((r) => setTimeout(r, 20));
    for (const r of document.querySelectorAll('[role="status"]')) expect(r.textContent ?? '').not.toMatch(/was added/);
  });
});

describe('T-C11 — the chain: Add person → the new person page shows the arrival sentence and what to tell them', () => {
  const STOP = "and it stops working if they're deleted or switched off first.";

  async function addThenLand(signInAddress: string | null) {
    stubFetch([json(201, ANN)]);
    const u = userEvent.setup();
    const first = renderWired(<NewPersonPage createCode={CREATE_CODE} />);
    await fill(u, 'Ann Lee', 'ANN@example.test');
    await u.click(submit());
    await waitFor(() => expect(nav.push).toHaveBeenCalledTimes(1));
    const target = nav.push.mock.calls[0]![0] as string;
    expect(target).toBe(`/admin/users/${ANN.id}`);
    first.unmount();
    vi.unstubAllGlobals();
    // The page at that target, with the same served body, a viewer who may read people and is not the person.
    renderWired(<PersonPage initial={{ person: ANN, access: null, catalogue: null }} viewerId={VIEWER_ID} gates={GATES} showAuditLog={false} workspaceSignInName="Acme Trading" signInAddress={signInAddress} />);
    await waitFor(() => expect([...document.querySelectorAll('[role="status"]')].some((r) => r.textContent === 'Ann Lee was added.')).toBe(true));
    return within(screen.getByRole('note', { name: "Ann Lee hasn't got a password yet" }));
  }

  it('with a sign-in address: the served email, the workspace, the address, body1 with its stop clause, body2\'s phrases', async () => {
    const n = await addThenLand('http://localhost:3000/login');
    expect(n.getByText('their email: ann@example.test')).toBeInTheDocument();
    expect(n.queryByText(/ANN@example\.test/)).toBeNull();
    expect(n.getByText('the workspace sign-in name: Acme Trading')).toBeInTheDocument();
    expect(n.getByText('the sign-in address: http://localhost:3000/login')).toBeInTheDocument();
    expect(n.getByText(/^So they can't sign in yet\./)).toHaveTextContent(`The link we send when someone is added works for 72 hours, ${STOP}`);
    const body2 = n.getByText(/^Once their account is switched on/);
    expect(body2).toHaveTextContent('works for 30 minutes');
    expect(body2).toHaveTextContent('at most three links');
    expect(body2).toHaveTextContent('in 24 hours');
  });

  it('with no configured address: the first item is addressUnknown', async () => {
    const n = await addThenLand(null);
    expect(n.getByText('the web address you use to sign in')).toBeInTheDocument();
    expect(n.queryByText(/null|undefined/)).toBeNull();
  });
});
