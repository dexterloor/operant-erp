'use client';

import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_ADDED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { NEW_PERSON, PERSON_FORBIDDEN, PERSON_NAME } from '@/copy/people';
import { PAGE_STATES } from '@/copy/shell';
import type { User } from '@/lib/api/users';
import { marksAnyField } from '@/lib/forms/fieldErrors';
import { CREATE_PERSON_FIELDS, type CreatePersonAction, type CreatePersonResult, type CreatePersonValues, type PersonCreateField } from '@/lib/people/results';
import type { FieldErrors } from '@/lib/results';
import styles from './People.module.css';

export interface PersonCreateFormProps {
  create: CreatePersonAction;
  /** The create's permission code (`gateCode`, passed from the server page), for the lost-permission sentence's label (B-8). */
  createCode: string | null;
  /** Called once per press answered `created`, with the served person (the page leaves the arrival message and navigates). */
  onCreated: (person: User) => void;
  /** The page's `<h1>`: focus goes there when no field or box can take it. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

type FocusTo = 'notice' | 'interrupted' | 'h1' | PersonCreateField;

/**
 * Add person's form (add-person-design.md D-3…D-7, D-10; Revision 1 R1-C1, R1-C2), props-only. Name, then Email, both
 * sent exactly as typed (no trim, no lower-casing: the server's normalisation is the one rule); nothing else is in the
 * body (`lib/people/wired.ts` builds it). The one client check per field is "empty once spaces at either end are
 * removed", which sends nothing. A 422's field sentences show beside their fields and its others in a **Not added** box;
 * every 409 and every other refusal shows under **Not added**, the server's sentence as sent (ST-3). A lost answer, a 5xx
 * or the deadline shows the interrupted sentence: "we can't tell whether … was added; look for {email} in the list". It
 * never says "try again" by itself, because the create does not replay: pressing again after a lost 201 is refused by the
 * email rule. That sentence stays above any later **Not added** box in this form (R1-C2, UX TO CONFIRM): only a 201 or
 * leaving the page clears it, so a refusal after an interruption cannot hide that the first press may have added them.
 * Focus: the first field with an error, else the newest box's heading, else the page's `<h1>`. The button is busy while
 * sending and a second press is ignored. A 401 renders nothing (the caller navigates to sign-in).
 */
export function PersonCreateForm({ create, createCode, onCreated, fallbackFocusRef }: PersonCreateFormProps) {
  const [values, setValues] = useState<CreatePersonValues>({ display_name: '', email: '' });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<PersonCreateField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [interrupted, setInterrupted] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: FocusTo } | null>(null);
  const noticeRef = useRef<HTMLHeadingElement>(null);
  const interruptedRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const target =
      focusTarget.to === 'notice' ? noticeRef.current : focusTarget.to === 'interrupted' ? interruptedRef.current : focusTarget.to === 'h1' ? null : { display_name: nameRef, email: emailRef }[focusTarget.to].current;
    (target ?? fallbackFocusRef.current)?.focus();
    // Once per target generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  const focus = (to: FocusTo) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  // Every box clears the field sentences first (the house rule, step 4.1 RED L-3).
  const show = (heading: string, body: ReactNode) => {
    setFieldErrors({});
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'notice' });
  };
  const lost = (heading: string, sent: CreatePersonValues) => {
    const name = sent.display_name.trim();
    const email = sent.email.trim();
    setFieldErrors({});
    setNotice(null);
    gen.current += 1;
    setInterrupted({ gen: gen.current, heading, body: name !== '' && email !== '' ? NEW_PERSON.interrupted(name, email) : NEW_PERSON.interruptedNoName });
    setFocusTarget({ gen: gen.current, to: 'interrupted' });
  };

  const settle = (r: CreatePersonResult, sent: CreatePersonValues) => {
    switch (r.kind) {
      case 'created':
        setFieldErrors({});
        setNotice(null);
        setInterrupted(null);
        onCreated(r.person);
        return;
      case 'invalid': {
        const first = CREATE_PERSON_FIELDS.find((f) => r.fieldErrors[f] !== undefined);
        if (r.formErrors.length > 0) {
          show(
            NOT_ADDED,
            <>
              {r.formErrors.map((m, i) => (
                <p key={i}>{m}</p>
              ))}
              {marksAnyField(r.fieldErrors) ? <p key="mixed">{MIXED_FIELDS_TOO}</p> : null}
            </>,
          );
          setFieldErrors(r.fieldErrors);
          return;
        }
        setNotice(null);
        setFieldErrors(r.fieldErrors);
        focus(first ?? 'h1');
        return;
      }
      case 'refused':
        show(NOT_ADDED, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (createCode !== null ? PERMISSION_LABELS[createCode]?.label : undefined) ?? '';
        show(
          NOT_ADDED,
          <p>
            {PERSON_FORBIDDEN.before}
            <em>{label}</em>
            {PERSON_FORBIDDEN.after}
          </p>,
        );
        return;
      }
      case 'not-found':
        show(NOT_ADDED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        lost(COULD_NOT_REACH, sent);
        return;
      case 'server-error':
        lost(WENT_WRONG, sent);
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const sent = { ...values };
    // D-4: the two client checks, each "empty once spaces at either end are removed". They send nothing.
    const empty: FieldErrors<PersonCreateField> = {};
    if (sent.display_name.trim() === '') empty.display_name = PERSON_NAME.empty;
    if (sent.email.trim() === '') empty.email = NEW_PERSON.emailEmpty;
    const firstEmpty = CREATE_PERSON_FIELDS.find((f) => empty[f] !== undefined);
    if (firstEmpty !== undefined) {
      setNotice(null);
      setFieldErrors(empty);
      focus(firstEmpty);
      return;
    }
    setBusy(true);
    let r: CreatePersonResult;
    try {
      r = await create(sent);
    } catch {
      r = { kind: 'unreachable' };
    }
    // A 201 keeps the form busy: the page is already navigating to the new person, and a press before it lands would be
    // refused by the email rule under "Not added" (the suppliers-s2-red.md L-1 precedent). Every other answer gives it back.
    if (r.kind !== 'created') setBusy(false);
    settle(r, sent);
  };

  const set = (f: PersonCreateField, v: string) => setValues((cur) => ({ ...cur, [f]: v }));

  return (
    <form method="post" noValidate className={styles.createForm} onSubmit={(e) => void onSubmit(e)}>
      {interrupted ? (
        <Banner key={`i${interrupted.gen}`} tone="danger" heading={interrupted.heading} ref={interruptedRef}>
          {typeof interrupted.body === 'string' ? <p>{interrupted.body}</p> : interrupted.body}
        </Banner>
      ) : null}
      {notice ? (
        <Banner key={`n${notice.gen}`} tone="danger" heading={notice.heading} ref={noticeRef}>
          {typeof notice.body === 'string' ? <p>{notice.body}</p> : notice.body}
        </Banner>
      ) : null}
      <TextField
        ref={nameRef}
        id="person-create-name"
        name="display_name"
        label={NEW_PERSON.nameLabel}
        error={fieldErrors.display_name}
        value={values.display_name}
        onChange={(e) => set('display_name', e.target.value)}
        autoComplete="off"
      />
      <TextField
        ref={emailRef}
        id="person-create-email"
        name="email"
        // Not type="email": a browser strips spaces at either end of an email input's value, and this form sends what was
        // typed (D-3). The keyboard still offers the @ key.
        inputMode="email"
        label={NEW_PERSON.emailLabel}
        hint={`${NEW_PERSON.emailHint} ${NEW_PERSON.deletedHint}`}
        error={fieldErrors.email}
        value={values.email}
        onChange={(e) => set('email', e.target.value)}
        autoComplete="off"
        spellCheck={false}
      />
      <p className={styles.createNote}>{NEW_PERSON.invitationHint}</p>
      <div className={styles.actions}>
        <Button type="submit" variant="primary" loading={busy}>
          {NEW_PERSON.submit}
        </Button>
        <Link href="/admin/users">{NEW_PERSON.cancel}</Link>
      </div>
    </form>
  );
}
