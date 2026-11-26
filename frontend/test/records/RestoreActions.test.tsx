import { useRef } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RestoreActions, type RestoreActionsCopy } from '@/components/records/RestoreActions';
import { TooltipProvider } from '@/components/ui/Tooltip';
import type { RestoreResult } from '@/lib/results';

// The shared archived banner and Restore action, props only (Revision 8 R8-3; items I-0a RED M-1). Every copy field is a
// distinct sentinel and the payload is synthetic, so a branch that renders the wrong field, or reads the wrong part of the
// payload, cannot pass. No family copy or type is imported.

interface Payload {
  thing: { code: string };
}

const COPY: RestoreActionsCopy<Payload> = {
  archivedBefore: 'ARCH-B ',
  archivedAfter: ' ARCH-A',
  action: 'ACTION',
  after: (r) => `AFTER:${r.thing.code}`,
  interrupted: 'INTERRUPTED',
  forbidden: { before: 'F-BEFORE ', after: ' F-AFTER' },
};

const CODE = 'warehouse.delete';

function Harness({ restore, spoken }: { restore: () => Promise<RestoreResult<Payload>>; spoken: string[] }) {
  const h1 = useRef<HTMLHeadingElement>(null);
  return (
    <TooltipProvider>
      <h1 ref={h1} tabIndex={-1}>
        Page
      </h1>
      <RestoreActions archivedAt="2026-09-02T10:00:00Z" copy={COPY} canRestore restore={restore} restoreCode={CODE} timeZone="UTC" announce={(m) => spoken.push(m)} fallbackFocusRef={h1} />
    </TooltipProvider>
  );
}

async function press(r: RestoreResult<Payload>) {
  const spoken: string[] = [];
  const u = userEvent.setup();
  render(<Harness restore={async () => r} spoken={spoken} />);
  await u.click(screen.getByRole('button', { name: 'ACTION' }));
  return spoken;
}

// FE-R9 (fe-r9-red.md M-1): every press that sends empties the region first (`announce('')`, after the guard, before the
// request), so each spoken list starts with that ''. The answer itself is never ''.
describe('components/records/RestoreActions — each branch renders its own copy field (RED M-1)', () => {
  it('the banner is archivedBefore + date + archivedAfter; the button is action', () => {
    render(<Harness restore={async () => ({ kind: 'unreachable' })} spoken={[]} />);
    expect(screen.getByText(/ARCH-B/)).toHaveTextContent(/^ARCH-B .*2026.* ARCH-A$/);
    expect(screen.getByRole('button', { name: 'ACTION' })).toBeInTheDocument();
  });

  it('restored: speaks after(payload) and moves focus to the heading', async () => {
    const spoken = await press({ kind: 'restored', thing: { code: 'K1' } });
    await waitFor(() => expect(spoken).toEqual(['', 'AFTER:K1']));
    expect(screen.getByRole('heading', { name: 'Page' })).toHaveFocus();
  });

  it('already-live with a sentence: speaks the sentence as sent', async () => {
    const spoken = await press({ kind: 'already-live', thing: { code: 'K2' }, message: 'X-planted it is live' });
    await waitFor(() => expect(spoken).toEqual(['', 'X-planted it is live']));
  });

  it("already-live with an empty sentence: speaks after(payload), never ''", async () => {
    const spoken = await press({ kind: 'already-live', thing: { code: 'K3' }, message: '' });
    await waitFor(() => expect(spoken).toEqual(['', 'AFTER:K3']));
  });

  it('a 403 is before + the permission label in <em> + after, as one sentence, under Not restored', async () => {
    await press({ kind: 'forbidden' });
    const em = await screen.findByText('Delete and restore warehouses');
    expect(em.tagName).toBe('EM');
    expect(em.parentElement).toHaveTextContent(/^F-BEFORE Delete and restore warehouses F-AFTER$/);
    expect(screen.getByText('Not restored')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ACTION' })).toBeInTheDocument();
  });

  it.each([
    ['unreachable', "We couldn't reach the server."],
    ['server-error', 'Something went wrong on our side.'],
  ] as const)('%s: the interrupted field under its heading; the button stays', async (kind, heading) => {
    const spoken = await press({ kind });
    expect(await screen.findByText('INTERRUPTED')).toBeInTheDocument();
    expect(screen.getByText(heading, { exact: false })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'ACTION' })).toBeInTheDocument();
    expect(spoken).toEqual(['']);
  });
});

// b4-architecture.md Revision 13 R13-1c (r13-red §3, Q-1 option A): the optional, code-blind confirm step. A fake family
// kind (`needs-confirm`) and a fake dialog stand in for any family: nothing here imports a customer file. Focus is read
// at speak time (inside `announce`), never after a timer (r13-red M-3).
describe('components/records/RestoreActions — the optional confirm step (R13-1c)', () => {
  type Needs = { kind: 'needs-confirm' };
  interface Step {
    open: boolean;
    busy: boolean;
    onConfirm: () => void;
    onCancel: () => void;
  }

  function ConfirmHarness({ first, resend, spoken, steps }: { first: () => Promise<RestoreResult<Payload> | Needs>; resend: () => Promise<RestoreResult<Payload>>; spoken: { text: string; focus: string }[]; steps: Step[] }) {
    const h1 = useRef<HTMLHeadingElement>(null);
    return (
      <TooltipProvider>
        <h1 ref={h1} tabIndex={-1}>
          Page
        </h1>
        <RestoreActions<Payload, Needs>
          archivedAt="2026-09-02T10:00:00Z"
          copy={COPY}
          canRestore
          restore={first}
          confirm={{
            needs: (r): r is Needs => r.kind === 'needs-confirm',
            dialog: (step) => {
              steps.push(step);
              return step.open ? (
                <div role="dialog" aria-label="CONFIRM-DIALOG">
                  {step.busy ? null : <button onClick={step.onCancel}>CANCEL</button>}
                  <button onClick={step.onConfirm}>CONFIRM</button>
                </div>
              ) : null;
            },
            resend,
          }}
          restoreCode={CODE}
          timeZone="UTC"
          announce={(m) => spoken.push({ text: m, focus: (document.activeElement as HTMLElement | null)?.textContent ?? '' })}
          fallbackFocusRef={h1}
        />
      </TooltipProvider>
    );
  }

  const setup = (first: RestoreResult<Payload> | Needs, resend: () => Promise<RestoreResult<Payload>>) => {
    const spoken: { text: string; focus: string }[] = [];
    const steps: Step[] = [];
    let firstCalls = 0;
    render(
      <ConfirmHarness
        first={async () => {
          firstCalls += 1;
          return first;
        }}
        resend={resend}
        spoken={spoken}
        steps={steps}
      />,
    );
    return { spoken, steps, firstCalls: () => firstCalls };
  };

  it('a first answer the family names opens its dialog, with no notice; confirm sends one resend and its answer goes through the ordinary switch (focus to the h1, then the after-sentence)', async () => {
    let resends = 0;
    const t = setup({ kind: 'needs-confirm' }, async () => {
      resends += 1;
      return { kind: 'restored', thing: { code: 'K1' } };
    });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'ACTION' }));
    expect(await screen.findByRole('dialog', { name: 'CONFIRM-DIALOG' })).toBeInTheDocument();
    expect(t.steps.at(-1)).toMatchObject({ open: true, busy: false });
    expect(screen.queryByText('Not restored')).toBeNull();
    expect(t.spoken).toEqual([{ text: '', focus: 'ACTION' }]);
    await u.click(screen.getByRole('button', { name: 'CONFIRM' }));
    await waitFor(() => expect(t.spoken.map((s) => s.text)).toEqual(['', 'AFTER:K1']));
    expect(t.spoken[1]!.focus).toBe('Page');
    expect(resends).toBe(1);
    expect(t.firstCalls()).toBe(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Cancel sends nothing, shows nothing, and leaves the banner and the button', async () => {
    let resends = 0;
    const t = setup({ kind: 'needs-confirm' }, async () => {
      resends += 1;
      return { kind: 'restored', thing: { code: 'K1' } };
    });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'ACTION' }));
    await u.click(await screen.findByRole('button', { name: 'CANCEL' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(resends).toBe(0);
    expect(t.firstCalls()).toBe(1);
    expect(screen.queryByText('Not restored')).toBeNull();
    expect(screen.getByRole('button', { name: 'ACTION' })).toBeInTheDocument();
    expect(t.spoken).toEqual([{ text: '', focus: 'ACTION' }]);
  });

  it('confirm pressed twice while the resend is held: one resend, busy (no Cancel) for the span', async () => {
    let resends = 0;
    let release: (r: RestoreResult<Payload>) => void = () => undefined;
    const t = setup({ kind: 'needs-confirm' }, () => {
      resends += 1;
      return new Promise((res) => (release = res));
    });
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'ACTION' }));
    await u.click(await screen.findByRole('button', { name: 'CONFIRM' }));
    await u.click(screen.getByRole('button', { name: 'CONFIRM' }));
    expect(resends).toBe(1);
    expect(t.steps.at(-1)).toMatchObject({ open: true, busy: true });
    expect(screen.queryByRole('button', { name: 'CANCEL' })).toBeNull();
    release({ kind: 'refused', rule: 'x.y', message: 'SERVER-SENTENCE' });
    expect(await screen.findByText('SERVER-SENTENCE')).toBeInTheDocument();
    expect(screen.getByText('Not restored', { selector: 'p' })).toBeInTheDocument();
    expect(resends).toBe(1);
  });

  it('a resend refused shows the ordinary Not restored notice with the sentence as sent, and never reopens the dialog', async () => {
    const t = setup({ kind: 'needs-confirm' }, async () => ({ kind: 'refused', rule: 'x.y', message: 'SERVER-SENTENCE' }));
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'ACTION' }));
    await u.click(await screen.findByRole('button', { name: 'CONFIRM' }));
    expect(await screen.findByText('SERVER-SENTENCE')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('Not restored', { selector: 'p' })).toHaveFocus());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(t.steps.filter((s) => s.open).length).toBeGreaterThan(0);
    expect(t.steps.at(-1)!.open).toBe(false);
  });

  it('an ordinary first answer never opens the dialog, with or without the prop', async () => {
    const t = setup({ kind: 'refused', rule: 'x.y', message: 'SERVER-SENTENCE' }, async () => ({ kind: 'restored', thing: { code: 'K1' } }));
    const u = userEvent.setup();
    await u.click(screen.getByRole('button', { name: 'ACTION' }));
    expect(await screen.findByText('SERVER-SENTENCE')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(t.steps.every((s) => !s.open)).toBe(true);
  });
});

// customers-c2b-commit-red.md L-4 (ridden by C-3): `confirm` is optional whatever `C` is, so a family can compile a kind of
// its own without the step. Such an answer must not be swallowed after FE-R9 has emptied the region: it shows the server
// error notice (WENT_WRONG + the family's interrupted sentence), focused, and the button stays.
describe('components/records/RestoreActions — a family kind with no confirm step (C-2b commit RED L-4)', () => {
  type Needs = { kind: 'needs-confirm' };
  it('is shown as "Something went wrong on our side." + interrupted, focused; the button stays for another press', async () => {
    const spoken: string[] = [];
    function NoConfirm() {
      const h1 = useRef<HTMLHeadingElement>(null);
      return (
        <TooltipProvider>
          <h1 ref={h1} tabIndex={-1}>
            Page
          </h1>
          <RestoreActions<Payload, Needs> archivedAt="2026-09-02T10:00:00Z" copy={COPY} canRestore restore={async () => ({ kind: 'needs-confirm' })} restoreCode={CODE} timeZone="UTC" announce={(m) => spoken.push(m)} fallbackFocusRef={h1} />
        </TooltipProvider>
      );
    }
    const u = userEvent.setup();
    render(<NoConfirm />);
    await u.click(screen.getByRole('button', { name: 'ACTION' }));
    expect((await screen.findByText('INTERRUPTED')).textContent).toBe('INTERRUPTED');
    expect(screen.getByText('Something went wrong on our side.')).toHaveFocus();
    expect(screen.getByRole('button', { name: 'ACTION' })).toBeInTheDocument();
    expect(spoken).toEqual(['']);
  });
});
