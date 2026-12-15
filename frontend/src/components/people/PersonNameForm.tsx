'use client';

import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { PERSON_FORBIDDEN, PERSON_NAME } from '@/copy/people';
import { PAGE_STATES } from '@/copy/shell';
import type { User } from '@/lib/api/users';
import { marksAnyField } from '@/lib/forms/fieldErrors';
import type { RenamePersonAction, RenamePersonResult } from '@/lib/people/results';
import styles from './People.module.css';

export interface PersonNameFormProps {
  /** The served person (`GetUser`); a new one is what the field edits, unless the field holds unsaved typing (red L-3). */
  person: User;
  /** The viewer's own page: the hint and the sentences speak to "you". */
  own: boolean;
  rename: RenamePersonAction;
  /** `gateCode('UpdateUser')`, for the lost-permission sentence's label (B-8, red L-4). */
  editCode: string | null;
  /**
   * Writes the page's status region. `sentAsOf` is the stamp taken when that Save was sent: the page does not speak it
   * when it committed a deleted person after that (red L-3, the items page's UX M-3 rule).
   */
  announce: (text: string, sentAsOf: number) => void;
  /** The page's `<h1>`: focus goes there after a save. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Save answered `saved`, after the message is written (the page refreshes the router cache). */
  onSaved?: () => void;
  /** Called once per Save press that will send a request, just before it (FE-R6): the page empties its status region. */
  onSaveStarted?: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * Edit person, rename only (edit-person-rename-design.md D-1…D-12 as corrected by edit-person-rename-red.md), props-only:
 * one Name field and *Save name*, the house inline-editor shape (`WarehouseForm`). Save sends the name as typed, and
 * nothing else (red M-4, L-1); it is `aria-disabled` with *Nothing to save.* while the name, spaces at either end taken
 * off, is the served one, and refused here with *Enter a name.* when nothing is left (the one client check; no length or
 * character rule is copied from the server). After `saved` the sentence is built from the answer, never from the field
 * (D-7): the name shown when Save was pressed, then the 200's name; focus goes to the `<h1>`. A 422's field sentence
 * shows beside the field (focus there), its others in the banner; every other refusal shows in the banner under
 * **Not saved**, the server's sentence as sent (ST-3), focus on the banner. `refused-archived` is the page's to show (it
 * has turned to the deleted person, and this form is gone). A 401 renders nothing (the caller navigates to sign-in).
 */
export function PersonNameForm({ person, own, rename, editCode, announce, fallbackFocusRef, onSaved, onSaveStarted }: PersonNameFormProps) {
  const [loaded, setLoaded] = useState(person);
  const [value, setValue] = useState(person.display_name);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: 'banner' | 'h1' | 'field' } | null>(null);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);

  // A new served person: the field follows its name unless it holds typing not yet saved (red L-3).
  if (loaded !== person) {
    setLoaded(person);
    if (value === loaded.display_name) setValue(person.display_name);
  }

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget.to === 'banner') bannerRef.current?.focus();
    else if (focusTarget.to === 'h1') fallbackFocusRef.current?.focus();
    else fieldRef.current?.focus();
    // Once per target generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  const nothing = value.trim() === person.display_name;

  const focus = (to: 'banner' | 'h1' | 'field') => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  const show = (heading: string, body: ReactNode) => {
    setFieldError(undefined);
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'banner' });
  };

  const settle = (r: RenamePersonResult, before: string) => {
    switch (r.kind) {
      case 'saved': {
        const after = r.person.display_name;
        setFieldError(undefined);
        setNotice(null);
        setValue(after);
        announce(after === before ? PERSON_NAME.unchanged(after) : own ? PERSON_NAME.savedOwn(after) : PERSON_NAME.saved(before, after), r.sentAsOf);
        focus('h1');
        onSaved?.();
        return;
      }
      case 'invalid':
        if (r.formErrors.length > 0) {
          show(
            NOT_SAVED,
            <>
              {r.formErrors.map((m, i) => (
                <p key={i}>{m}</p>
              ))}
              {marksAnyField(r.fieldErrors) ? <p key="mixed">{MIXED_FIELDS_TOO}</p> : null}
            </>,
          );
          setFieldError(r.fieldErrors.display_name);
          return;
        }
        setNotice(null);
        setFieldError(r.fieldErrors.display_name);
        focus('field');
        return;
      case 'refused':
        show(NOT_SAVED, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'refused-archived':
        // The page has turned to the deleted person and shows the sentence itself; this form is unmounting.
        return;
      case 'forbidden': {
        const label = (editCode !== null ? PERMISSION_LABELS[editCode]?.label : undefined) ?? '';
        show(
          NOT_SAVED,
          <p>
            {PERSON_FORBIDDEN.before}
            <em>{label}</em>
            {PERSON_FORBIDDEN.after}
          </p>,
        );
        return;
      }
      case 'not-found':
        // The page swaps to ST-5; this is said only if it has not.
        show(NOT_SAVED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        show(COULD_NOT_REACH, own ? PERSON_NAME.interruptedOwn : PERSON_NAME.interrupted(before));
        return;
      case 'server-error':
        show(WENT_WRONG, own ? PERSON_NAME.interruptedOwn : PERSON_NAME.interrupted(before));
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || nothing) return;
    if (value.trim() === '') {
      setNotice(null);
      setFieldError(PERSON_NAME.empty);
      focus('field');
      return;
    }
    const before = person.display_name;
    onSaveStarted?.();
    setBusy(true);
    let r: RenamePersonResult;
    try {
      r = await rename(value);
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    settle(r, before);
  };

  const headingId = 'person-name-heading';
  return (
    <section className={styles.surface} aria-labelledby={headingId}>
      <h2 id={headingId}>{PERSON_NAME.heading}</h2>
      <form method="post" noValidate className={styles.surface} onSubmit={(e) => void onSubmit(e)}>
        {notice ? (
          <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
            {typeof notice.body === 'string' ? <p>{notice.body}</p> : notice.body}
          </Banner>
        ) : null}
        <TextField
          ref={fieldRef}
          id="person-name"
          name="display_name"
          label={PERSON_NAME.label}
          hint={own ? PERSON_NAME.hintOwn : PERSON_NAME.hintOther}
          error={fieldError}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoComplete="off"
        />
        <div className={styles.actions}>
          <Button type="submit" variant="primary" loading={busy} unavailableReason={nothing ? PERSON_NAME.saveNothing : undefined}>
            {PERSON_NAME.save}
          </Button>
        </div>
      </form>
    </section>
  );
}
