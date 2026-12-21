import { useEffect, useRef, useState } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { WorkspaceNameForm } from '@/app/(app)/admin/settings/WorkspaceNameForm';
import { TooltipProvider } from '@/components/ui/Tooltip';
import { SETTINGS } from '@/copy/settings';
import type { Settings } from '@/lib/api/settings';
import type { RenameSettingsResult } from '@/lib/settings/results';

// Workspace settings T-3 to T-7 (settings-design.md Revision 1 R1-4; settings-final-red.md M-1, L-1, L-2): the display-name form,
// props only. The harness keeps the settings as the page does: `onSaved` replaces them. Copy is literal text, word for word.

const ACME: Settings = { display_name: 'Acme Trading Ltd', workspace: 'acme', default_currency_code: 'PHP' };
const named = (display_name: string): Settings => ({ ...ACME, display_name });
const HINT = "Shown at the top of the page to people who can view settings. Changing it doesn't change what anyone types to sign in.";
const INTERRUPTED = "We can't tell whether the display name was changed. Press Save display name to try again.";
const NOT_SAVED = 'Not saved';
const COULD_NOT_REACH = "We couldn't reach the server.";
const WENT_WRONG = 'Something went wrong on our side.';

type Answer = RenameSettingsResult | 'throw' | (() => Promise<RenameSettingsResult>);

function setup(...answers: Answer[]) {
  const queue = [...answers];
  const rename = vi.fn(async (name: string): Promise<RenameSettingsResult> => {
    void name;
    const a = queue.shift();
    if (a === undefined || a === 'throw') throw new Error('network');
    return typeof a === 'function' ? a() : a;
  });
  const order: string[] = [];
  const announce = vi.fn((text: string) => void order.push(`announce:${text}`));
  const onSaved = vi.fn((s: Settings) => void order.push(`saved:${s.display_name}`));
  const onSaveStarted = vi.fn(() => void order.push('started'));
  const page: { serve: (s: Settings) => void } = { serve: () => {} };
  function Harness() {
    const h1 = useRef<HTMLHeadingElement>(null);
    const [settings, setSettings] = useState(ACME);
    useEffect(() => {
      page.serve = setSettings;
    }, []);
    return (
      <TooltipProvider delayDuration={0}>
        <h1 ref={h1} tabIndex={-1}>
          Settings
        </h1>
        <WorkspaceNameForm
          settings={settings}
          rename={rename}
          editCode="tenant_settings.edit"
          announce={announce}
          fallbackFocusRef={h1}
          onSaved={(s) => {
            onSaved(s);
            setSettings(s);
          }}
          onSaveStarted={onSaveStarted}
        />
      </TooltipProvider>
    );
  }
  render(<Harness />);
  const u = userEvent.setup();
  const field = () => screen.getByRole('textbox', { name: 'Workspace display name' });
  const save = () => screen.getByRole('button', { name: 'Save display name' });
  const type = async (name: string) => {
    await u.clear(field());
    await u.type(field(), name);
  };
  return { u, rename, announce, onSaved, onSaveStarted, order, field, save, type, serve: (s: Settings) => act(() => page.serve(s)) };
}
const unavailable = (b: HTMLElement) => b.getAttribute('aria-disabled') === 'true';

describe('WorkspaceNameForm — at rest (T-3)', () => {
  it('the field holds the served name, with its hint joined to it', () => {
    const { field } = setup();
    expect(field()).toHaveValue('Acme Trading Ltd');
    expect(field()).toHaveAccessibleDescription(HINT);
    expect(field()).not.toHaveAttribute('aria-invalid');
  });

  it('Save is unavailable with its reason while nothing changed, also with spaces around the name; a press sends nothing', async () => {
    const { u, field, save, rename } = setup();
    expect(unavailable(save())).toBe(true);
    expect(save()).toHaveAccessibleDescription('Nothing to save.');
    await u.type(field(), '  ');
    expect(unavailable(save())).toBe(true);
    await u.click(save());
    await u.type(field(), '{Enter}');
    expect(rename).not.toHaveBeenCalled();
    await u.type(field(), 'x');
    expect(unavailable(save())).toBe(false);
    expect(screen.queryByText('Nothing to save.')).toBeNull();
  });
});

describe('WorkspaceNameForm — the one client check (T-4)', () => {
  it('only spaces: the sentence beside the field, focus on the field, no request', async () => {
    const { u, field, save, type, rename, onSaveStarted } = setup();
    await type('   ');
    await u.click(save());
    expect(field()).toHaveAccessibleDescription(`${HINT} Enter a display name.`);
    expect(field()).toHaveAttribute('aria-invalid', 'true');
    expect(field()).toHaveFocus();
    expect(rename).not.toHaveBeenCalled();
    expect(onSaveStarted).not.toHaveBeenCalled();
  });
});

describe('WorkspaceNameForm — saved (T-5)', () => {
  it('the name goes as typed; the sentence and the field come from the answer; focus on the h1; onSaved once, with the answer', async () => {
    const answer = named('ACME (as stored)');
    const { u, field, save, type, rename, onSaved, order } = setup({ kind: 'saved', settings: answer });
    await type(' Acme Two ');
    await u.click(save());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(rename.mock.calls).toEqual([[' Acme Two ']]);
    expect(order).toEqual(['started', "announce:The workspace's display name is now ACME (as stored).", 'saved:ACME (as stored)']);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onSaved.mock.calls[0]![0]).toBe(answer);
    expect(field()).toHaveValue('ACME (as stored)');
    expect(unavailable(save())).toBe(true);
  });
});

// F-E1 (live-check-2026-12-21-evening-recommendation.md C1): a name that already ends a sentence is not given a second full stop.
describe('SETTINGS.saved — one full stop (F-E1)', () => {
  it.each([
    ['Acme', "The workspace's display name is now Acme."],
    ['Demo Trading Co.', "The workspace's display name is now Demo Trading Co."],
    ['Yahoo!', "The workspace's display name is now Yahoo!"],
    ['Why?', "The workspace's display name is now Why?"],
    ['Acme (UK)', "The workspace's display name is now Acme (UK)."],
    ['Co. Ltd', "The workspace's display name is now Co. Ltd."],
  ] as const)('%s', (name, sentence) => {
    expect(SETTINGS.saved(name)).toBe(sentence);
  });

  it('wired: a served name ending in a full stop is announced with one full stop', async () => {
    const { u, save, type, order } = setup({ kind: 'saved', settings: named('Demo Trading Co.') });
    await type('Demo Trading Co.');
    await u.click(save());
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveFocus());
    expect(order).toEqual(['started', "announce:The workspace's display name is now Demo Trading Co.", 'saved:Demo Trading Co.']);
  });
});

describe('WorkspaceNameForm — every other answer (T-6)', () => {
  const rows: [string, Answer, string, string][] = [
    ['422 elsewhere', { kind: 'invalid', fieldErrors: {}, formErrors: ['This field is not accepted.'] }, NOT_SAVED, 'This field is not accepted.'],
    ['409', { kind: 'refused', rule: 'transaction.contention', message: 'Nothing was saved; try again.' }, NOT_SAVED, 'Nothing was saved; try again.'],
    ['a refusal with no sentence', { kind: 'refused', rule: '', message: '' }, NOT_SAVED, "This change wasn't made. Reload the page to see where things stand, then try again."],
    ['a server error', { kind: 'server-error' }, WENT_WRONG, INTERRUPTED],
    ['no answer', { kind: 'unreachable' }, COULD_NOT_REACH, INTERRUPTED],
    ['a thrown action', 'throw', COULD_NOT_REACH, INTERRUPTED],
  ];
  it.each(rows)('%s: heading, sentence, focus on the heading, typed text kept, nothing announced', async (_, answer, heading, sentence) => {
    const { u, field, save, type, announce, onSaved } = setup(answer);
    await type('Acme Two');
    await u.click(save());
    await waitFor(() => expect(screen.getByText(heading)).toHaveFocus());
    expect(screen.getByText(sentence)).toBeInTheDocument();
    expect(screen.getByText(heading).closest('[role="alert"], [role="status"], [aria-live]')).toBeNull();
    expect(field()).toHaveValue('Acme Two');
    expect(field()).not.toHaveAttribute('aria-invalid');
    expect(announce).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('422 on the field: the server’s sentence beside it, focus on it, no banner', async () => {
    const { u, field, save, type } = setup({ kind: 'invalid', fieldErrors: { display_name: 'A workspace name can be at most 100 characters.' }, formErrors: [] });
    await type('Acme Two');
    await u.click(save());
    await waitFor(() => expect(field()).toHaveFocus());
    expect(field()).toHaveAccessibleDescription(`${HINT} A workspace name can be at most 100 characters.`);
    expect(field()).toHaveValue('Acme Two');
    expect(screen.queryByText(NOT_SAVED)).toBeNull();
  });

  it('422 on both: the banner with no extra line, and the sentence beside the field', async () => {
    const { u, field, save, type } = setup({ kind: 'invalid', fieldErrors: { display_name: 'Too long.' }, formErrors: ['This field is not accepted.'] });
    await type('Acme Two');
    await u.click(save());
    await waitFor(() => expect(screen.getByText(NOT_SAVED)).toHaveFocus());
    expect(field()).toHaveAccessibleDescription(`${HINT} Too long.`);
    expect(screen.queryByText('Check the marked fields below too.')).toBeNull();
  });

  it('403: the permission by its label, and that only an owner can give it back; the form and the text stay', async () => {
    const { u, field, save, type } = setup({ kind: 'forbidden' });
    await type('Acme Two');
    await u.click(save());
    await waitFor(() => expect(screen.getByText(NOT_SAVED)).toHaveFocus());
    const sentence = screen.getByText(/^This needs the /);
    expect(sentence).toHaveTextContent('This needs the Edit workspace settings, and count as an owner permission, which you no longer have. Only an owner can give it back.');
    expect(sentence).not.toHaveTextContent(/administrator/i);
    expect(field()).toHaveValue('Acme Two');
  });

  it('401: nothing is shown (the caller goes to sign-in)', async () => {
    const { u, field, save, type, announce, rename } = setup({ kind: 'session-ended' });
    await type('Acme Two');
    await u.click(save());
    await waitFor(() => expect(save()).not.toHaveAttribute('aria-busy'));
    expect(rename).toHaveBeenCalledTimes(1);
    for (const h of [NOT_SAVED, COULD_NOT_REACH, WENT_WRONG]) expect(screen.queryByText(h)).toBeNull();
    expect(field()).toHaveValue('Acme Two');
    expect(announce).not.toHaveBeenCalled();
  });

  it.each([
    ['unreachable', COULD_NOT_REACH],
    ['server-error', WENT_WRONG],
  ] as const)('after %s the name may have changed: the served name typed again can be saved, and a press sends it; after the 200 nothing is left to save', async (kind, heading) => {
    const { u, field, save, type, rename } = setup({ kind }, { kind: 'saved', settings: named('Acme Trading Ltd') });
    await type('Acme Two');
    await u.click(save());
    await waitFor(() => expect(screen.getByText(heading)).toHaveFocus());
    await type('Acme Trading Ltd');
    expect(unavailable(save())).toBe(false);
    await u.click(save());
    await waitFor(() => expect(rename.mock.calls).toEqual([['Acme Two'], ['Acme Trading Ltd']]));
    await waitFor(() => expect(unavailable(save())).toBe(true));
    expect(screen.queryByText(heading)).toBeNull();
    expect(field()).toHaveValue('Acme Trading Ltd');
  });
});

describe('WorkspaceNameForm — in flight, and a new served name (T-7)', () => {
  it('a second press while the first is in flight sends nothing', async () => {
    let release!: (r: RenameSettingsResult) => void;
    const { u, field, save, type, rename, onSaveStarted } = setup(() => new Promise<RenameSettingsResult>((r) => (release = r)));
    await type('Acme Two');
    await u.click(save());
    await u.click(save());
    await u.type(field(), '{Enter}');
    expect(rename).toHaveBeenCalledTimes(1);
    expect(onSaveStarted).toHaveBeenCalledTimes(1);
    await act(async () => release({ kind: 'saved', settings: named('Acme Two') }));
    expect(save()).not.toHaveAttribute('aria-busy');
  });

  it('a new served name replaces an untouched field, and leaves an edited one', async () => {
    const { field, type, serve } = setup();
    serve(named('Acme Three'));
    expect(field()).toHaveValue('Acme Three');
    await type('My typing');
    serve(named('Acme Four'));
    expect(field()).toHaveValue('My typing');
  });

  it('after a lost answer, new settings with the same name leave Save available; a different name ends that', async () => {
    const { u, save, type, serve } = setup({ kind: 'unreachable' });
    await type('Acme Two');
    await u.click(save());
    await waitFor(() => expect(screen.getByText(COULD_NOT_REACH)).toHaveFocus());
    await type('Acme Trading Ltd');
    serve(named('Acme Trading Ltd'));
    expect(unavailable(save())).toBe(false);
    serve(named('Acme Two'));
    await type('Acme Two');
    expect(unavailable(save())).toBe(true);
  });
});
