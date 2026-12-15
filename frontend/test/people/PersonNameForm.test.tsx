import { useRef, useState } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { PersonNameForm } from '@/components/people/PersonNameForm';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { REFUSED_WITHOUT_MESSAGE } from '@/copy/headings';
import type { User } from '@/lib/api/users';
import type { RenamePersonResult } from '@/lib/people/results';

// Edit person, rename only: edit-person-rename-design.md T-1 as corrected by edit-person-rename-red.md (L-1 the name is
// sent as typed; M-2/M-3 final strings; L-3 the WarehouseForm props). Copy is asserted as literal text, word for word.

const ADA: User = { id: 'p-1', email: 'ada@example.test', display_name: 'Ada Lovelace', is_active: true, archived_at: null, roles: [], margin_exposure: false };
const EDIT_LABEL = 'Rename people and switch their accounts off and on (switching off takes away all their roles)';

type Answer = RenamePersonResult | (() => Promise<RenamePersonResult>) | 'throw';

function setup({ answer = { kind: 'saved', person: { ...ADA, display_name: 'Ada King' }, sentAsOf: 3 } as Answer, own = false, person = ADA } = {}) {
  const rename = vi.fn(async (name: string) => {
    void name;
    if (answer === 'throw') throw new Error('network');
    return typeof answer === 'function' ? answer() : answer;
  });
  const announce = vi.fn();
  const onSaved = vi.fn();
  const onSaveStarted = vi.fn();
  function Harness() {
    const h1 = useRef<HTMLHeadingElement>(null);
    const [p] = useState(person);
    return (
      <TooltipProvider delayDuration={0}>
        <h1 ref={h1} tabIndex={-1}>
          {p.display_name}
        </h1>
        <PersonNameForm person={p} own={own} rename={rename} editCode="app_user.edit" announce={announce} fallbackFocusRef={h1} onSaved={onSaved} onSaveStarted={onSaveStarted} />
      </TooltipProvider>
    );
  }
  render(<Harness />);
  const field = () => screen.getByRole('textbox', { name: 'Name' });
  const save = () => screen.getByRole('button', { name: 'Save name' });
  return { rename, announce, onSaved, onSaveStarted, field, save, u: userEvent.setup() };
}

async function typeName(u: ReturnType<typeof userEvent.setup>, field: HTMLElement, name: string) {
  await u.clear(field);
  await u.type(field, name);
}

describe('PersonNameForm — T-1', () => {
  it('the Name field carries the served name; the hint is joined to it (aria-describedby); others and own wording', () => {
    const { field } = setup();
    expect(screen.getByRole('heading', { level: 2, name: 'Name' })).toBeInTheDocument();
    expect(field()).toHaveValue('Ada Lovelace');
    expect(field()).toHaveAccessibleDescription('Older documents that name this person will show the new name too.');
  });

  it('own page: the hint speaks to "you"', () => {
    const { field } = setup({ own: true });
    expect(field()).toHaveAccessibleDescription('Older documents that name you will show your new name too.');
  });

  it('Save is unavailable with "Nothing to save." while the name (ends trimmed) is the served one; a press sends nothing', async () => {
    const { save, field, rename, u } = setup();
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await typeName(u, field(), 'Ada Lovelace  ');
    expect(save()).toHaveAttribute('aria-disabled', 'true');
    await u.click(save());
    expect(rename).not.toHaveBeenCalled();
    expect(screen.getAllByText('Nothing to save.').length).toBeGreaterThan(0);
  });

  it('empty once trimmed → "Enter a name." beside the field, focus on it, no request', async () => {
    const { save, field, rename, u } = setup();
    await typeName(u, field(), '   ');
    await u.click(save());
    expect(rename).not.toHaveBeenCalled();
    expect(field()).toHaveAccessibleDescription(expect.stringContaining('Enter a name.'));
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveFocus();
  });

  it('one press → one call with the name AS TYPED; onSaveStarted first; saved → the sentence from the answer, announced with sentAsOf, focus on the h1, onSaved once after it', async () => {
    const { save, field, rename, announce, onSaved, onSaveStarted, u } = setup();
    const order: string[] = [];
    onSaveStarted.mockImplementation(() => order.push('started'));
    announce.mockImplementation((t: string) => order.push(`announce:${t}`));
    onSaved.mockImplementation(() => order.push('saved'));
    await typeName(u, field(), ' Ada King ');
    await u.click(save());
    expect(rename).toHaveBeenCalledTimes(1);
    expect(rename).toHaveBeenCalledWith(' Ada King ');
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Ada Lovelace is now called Ada King.', 3));
    expect(order).toEqual(['started', 'announce:Ada Lovelace is now called Ada King.', 'saved']);
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(field()).toHaveValue('Ada King');
  });

  it('own page, saved → "Your name is now {after}."', async () => {
    const { save, field, announce, u } = setup({ own: true });
    await typeName(u, field(), 'Ada King');
    await u.click(save());
    await waitFor(() => expect(announce).toHaveBeenCalledWith('Your name is now Ada King.', 3));
  });

  it('T-5: the server answers the old name (it trimmed what was typed down to it) → "The name is still …", never "now called"', async () => {
    const { save, field, announce, u } = setup({ answer: { kind: 'saved', person: ADA, sentAsOf: 1 } });
    await typeName(u, field(), 'Ada Lovelace\u0085');
    await u.click(save());
    await waitFor(() => expect(announce).toHaveBeenCalledWith('The name is still Ada Lovelace. Nothing was changed.', 1));
    expect(announce.mock.calls.flat().join(' ')).not.toMatch(/now called/);
  });

  it('busy: a second press while the first is in flight sends nothing', async () => {
    let release!: (r: RenamePersonResult) => void;
    const { save, field, rename, u } = setup({ answer: () => new Promise<RenamePersonResult>((r) => (release = r)) });
    await typeName(u, field(), 'Ada King');
    await u.click(save());
    await u.click(save());
    expect(rename).toHaveBeenCalledTimes(1);
    release({ kind: 'saved', person: { ...ADA, display_name: 'Ada King' }, sentAsOf: 1 });
    await waitFor(() => expect(save()).not.toHaveAttribute('aria-busy', 'true'));
  });

  it('invalid → the server sentence beside the field, focus on the field; typed value kept', async () => {
    const { save, field, announce, u } = setup({ answer: { kind: 'invalid', fieldErrors: { display_name: 'A name can be at most 100 characters.' }, formErrors: [] } });
    await typeName(u, field(), 'Ada King');
    await u.click(save());
    await waitFor(() => expect(field()).toHaveAccessibleDescription(expect.stringContaining('A name can be at most 100 characters.')));
    expect(field()).toHaveFocus();
    expect(field()).toHaveValue('Ada King');
    expect(announce).not.toHaveBeenCalled();
  });

  it.each([
    ['refused (server sentence verbatim)', { kind: 'refused', rule: 'transaction.contention', message: 'Someone else was changing this. Try again.' }, 'Not saved', 'Someone else was changing this. Try again.'],
    ['refused, no message', { kind: 'refused', rule: 'x.y', message: '' }, 'Not saved', REFUSED_WITHOUT_MESSAGE],
    ['unreachable', { kind: 'unreachable' }, "We couldn't reach the server.", "We can't tell whether Ada Lovelace's name was changed. Press Save name to try again."],
    ['server-error', { kind: 'server-error' }, 'Something went wrong on our side.', "We can't tell whether Ada Lovelace's name was changed. Press Save name to try again."],
  ] as const)('%s → banner, focus on its heading, field keeps the typed value, nothing announced', async (_n, answer, heading, body) => {
    const { save, field, announce, onSaved, u } = setup({ answer: answer as RenamePersonResult });
    await typeName(u, field(), 'Ada King');
    await u.click(save());
    const h = await screen.findByText(heading); // the banner's heading line (a focusable <p>)
    await waitFor(() => expect(h).toHaveFocus());
    expect(screen.getByText(body)).toBeInTheDocument();
    expect(field()).toHaveValue('Ada King');
    expect(announce).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
    expect(document.body.textContent).not.toMatch(/now called|Your name is now/);
  });

  it('own page, interrupted → "We can\'t tell whether your name was changed…"', async () => {
    const { save, field, u } = setup({ own: true, answer: 'throw' });
    await typeName(u, field(), 'Ada King');
    await u.click(save());
    expect(await screen.findByText("We can't tell whether your name was changed. Press Save name to try again.")).toBeInTheDocument();
  });

  it('forbidden → the B-8 sentence with the app_user.edit label in <em>', async () => {
    const { save, field, u } = setup({ answer: { kind: 'forbidden' } });
    await typeName(u, field(), 'Ada King');
    await u.click(save());
    const em = await screen.findByText(EDIT_LABEL);
    expect(em.tagName).toBe('EM');
    expect(em.parentElement!.textContent).toBe(`This needs the ${EDIT_LABEL} permission, which you no longer have. Your workspace administrator can grant it.`);
  });
});
