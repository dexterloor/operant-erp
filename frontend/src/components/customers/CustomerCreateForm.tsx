'use client';

import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import Link from 'next/link';
import { SharedNameDialog } from '@/components/records/SharedNameDialog';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_CREATED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { CUSTOMER_FORBIDDEN, CUSTOMER_PAGE, NEW_CUSTOMER, SHARED_NAME } from '@/copy/customers';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { PAGE_STATES } from '@/copy/shell';
import type { Customer } from '@/lib/api/customers';
import { CREATE_CUSTOMER_FIELDS, type CreateCustomerAction, type CreateCustomerField, type CreateCustomerResult, type CreateCustomerValues, type ResendCustomerCreate } from '@/lib/customers/results';
import { marksAnyField } from '@/lib/forms/fieldErrors';
import type { FieldErrors } from '@/lib/results';
import styles from './Customers.module.css';

export interface CustomerCreateFormProps {
  create: CreateCustomerAction;
  /** **Create anyway**: the first send's values again, with the switch (never `shared-name`). */
  createAnyway: ResendCustomerCreate;
  /** `gateCode('CreateCustomer')`, for the lost-permission sentence's label (CUSTOMER_FORBIDDEN). */
  createCode: string | null;
  /** Called once per send answered `created` (the page leaves the arrival message and navigates). */
  onCreated: (customer: Customer) => void;
  /** The page's `<h1>`, the dialog's fallback focus target. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

interface Notice {
  gen: number;
  body: ReactNode;
  heading: string;
}

/** The fields caught here when exactly empty (D-11); Payment terms is optional on create (U-1), so it has none. */
const REQUIRED: Partial<Record<CreateCustomerField, string>> = {
  code: CUSTOMER_PAGE.codeRequired,
  name: CUSTOMER_PAGE.nameRequired,
  country_code: CUSTOMER_PAGE.countryRequired,
  currency_code: CUSTOMER_PAGE.currencyRequired,
};

/**
 * `/customers/new`'s form (Customers C-3: `customers-c3-design.md` Revision 1 over Revision 0 as fixed by its RED; the
 * `SupplierCreateForm` shape plus the ST-9a dialog, `CustomerForm`'s C-2b wiring), props-only. Code and Name are sent as
 * typed, Country and Currency upper-cased as typed. Payment terms starts EMPTY and may stay empty (U-1: the column default
 * is stored, and the screen does not state it). An exactly-empty Code, Name, Country or Currency is caught on every press
 * and nothing is sent; every such field shows its sentence and focus goes to the first. A first send refused
 * `customer.name_is_shared` opens `SharedNameDialog` with the Name as sent; **Create anyway** resends the values captured at
 * the press, with the switch, once; **Cancel** sends nothing and keeps the values. A 422's field sentences show beside
 * their fields and its others in the banner; a 409 (R1 code taken, P1, …) and every other failure show in the banner under
 * **Not created**, the server's sentence as sent (D-1). A lost answer says the interrupted sentence, never "try again"
 * (F-5). After `invalid`, focus goes to the first field with an error; after a banner, to its heading. A 201 keeps the form
 * busy (the page navigates). A 401 renders nothing.
 */
export function CustomerCreateForm({ create, createAnyway, createCode, onCreated, fallbackFocusRef }: CustomerCreateFormProps) {
  const [values, setValues] = useState<CreateCustomerValues>({ code: '', name: '', country_code: '', currency_code: '', payment_terms_days: '' });
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<CreateCustomerField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: 'banner' | CreateCustomerField } | null>(null);
  // The dialog holds the values the refused send SENT (never recomputed from the form, D-3) and the Name in them; `sending`
  // is the one resend's busy span, guarded against a second press.
  const [shared, setShared] = useState<{ sent: CreateCustomerValues; sending: boolean } | null>(null);
  const resending = useRef(false);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const codeRef = useRef<HTMLInputElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const countryRef = useRef<HTMLInputElement>(null);
  const currencyRef = useRef<HTMLInputElement>(null);
  const termsRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget.to === 'banner') bannerRef.current?.focus();
    else ({ code: codeRef, name: nameRef, country_code: countryRef, currency_code: currencyRef, payment_terms_days: termsRef })[focusTarget.to].current?.focus();
  }, [focusTarget]);

  const focusField = (f: CreateCustomerField) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to: f });
  };

  // Every banner clears the field sentences first.
  const show = (heading: string, body: ReactNode) => {
    setFieldErrors({});
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'banner' });
  };

  // The interrupted sentence names the code as sent; one that is empty after trimming names none.
  const interrupted = (code: string) => (code.trim() !== '' ? NEW_CUSTOMER.interrupted(code) : NEW_CUSTOMER.interruptedNoCode);

  const settle = (r: Exclude<CreateCustomerResult, { kind: 'shared-name' }>, code: string) => {
    switch (r.kind) {
      case 'created':
        setFieldErrors({});
        setNotice(null);
        onCreated(r.customer);
        return;
      case 'invalid': {
        const first = CREATE_CUSTOMER_FIELDS.find((f) => r.fieldErrors[f] !== undefined);
        if (r.formErrors.length > 0) {
          show(
            NOT_CREATED,
            <>
              {r.formErrors.map((m, i) => <p key={i}>{m}</p>)}
              {marksAnyField(r.fieldErrors) ? <p key="mixed">{MIXED_FIELDS_TOO}</p> : null}
            </>,
          );
          setFieldErrors(r.fieldErrors);
          return;
        }
        setFieldErrors(r.fieldErrors);
        setNotice(null);
        if (first) focusField(first);
        return;
      }
      case 'refused':
        show(NOT_CREATED, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (createCode !== null ? PERMISSION_LABELS[createCode]?.label : undefined) ?? '';
        show(
          NOT_CREATED,
          <p>
            {CUSTOMER_FORBIDDEN.before}
            <em>{label}</em>
            {CUSTOMER_FORBIDDEN.after}
          </p>,
        );
        return;
      }
      case 'not-found':
        show(NOT_CREATED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        show(COULD_NOT_REACH, interrupted(code));
        return;
      case 'server-error':
        show(WENT_WRONG, interrupted(code));
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || shared !== null) return;
    // An exactly-empty required field is the person's own unfinished input, caught on every press; nothing is sent. Only
    // the empty field: spaces, a shape or a range are the server's (D-11, ST-4f).
    const empty: FieldErrors<CreateCustomerField> = {};
    for (const f of CREATE_CUSTOMER_FIELDS) {
      const sentence = REQUIRED[f];
      if (sentence !== undefined && values[f] === '') empty[f] = sentence;
    }
    const firstEmpty = CREATE_CUSTOMER_FIELDS.find((f) => empty[f] !== undefined);
    if (firstEmpty !== undefined) {
      setNotice(null);
      setFieldErrors(empty);
      focusField(firstEmpty);
      return;
    }
    setBusy(true);
    const sent = { ...values };
    let r: CreateCustomerResult;
    try {
      r = await create(sent);
    } catch {
      r = { kind: 'unreachable' };
    }
    // A 201 keeps the form busy: the page is already navigating, and a second press would only meet R1.
    if (r.kind !== 'created') setBusy(false);
    if (r.kind === 'shared-name') {
      // ST-9a: no notice; the dialog opens with the Name as sent. The values stay.
      setNotice(null);
      setFieldErrors({});
      setShared({ sent, sending: false });
      return;
    }
    settle(r, sent.code);
  };

  // **Create anyway**: the captured values once more, with the switch, once per press.
  const onCreateAnyway = async () => {
    if (shared === null || resending.current) return;
    resending.current = true;
    const { sent } = shared;
    setShared({ ...shared, sending: true });
    let r: Exclude<CreateCustomerResult, { kind: 'shared-name' }>;
    try {
      r = await createAnyway(sent);
    } catch {
      r = { kind: 'unreachable' };
    }
    resending.current = false;
    // The dialog's close is committed first, then the ordinary outcome moves focus and speaks (FE-D1).
    flushSync(() => setShared(null));
    if (r.kind === 'created') setBusy(true);
    settle(r, sent.code);
  };

  const set = (f: CreateCustomerField, v: string) => setValues((cur) => ({ ...cur, [f]: v }));

  return (
    <form method="post" noValidate className={styles.form} onSubmit={(e) => void onSubmit(e)}>
      {notice ? (
        <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
          {typeof notice.body === 'string' ? <p>{notice.body}</p> : notice.body}
        </Banner>
      ) : null}
      <TextField ref={codeRef} id="customer-code" name="code" label={CUSTOMER_PAGE.code} hint={CUSTOMER_PAGE.codeHint} error={fieldErrors.code} value={values.code} onChange={(e) => set('code', e.target.value)} autoComplete="off" spellCheck={false} />
      {/* No name hint on create: the page's speaks of renaming (D-11). */}
      <TextField ref={nameRef} id="customer-name" name="name" label={CUSTOMER_PAGE.name} error={fieldErrors.name} value={values.name} onChange={(e) => set('name', e.target.value)} autoComplete="off" />
      <TextField
        ref={countryRef}
        id="customer-country"
        name="country_code"
        label={CUSTOMER_PAGE.country}
        hint={NEW_CUSTOMER.countryHint}
        error={fieldErrors.country_code}
        value={values.country_code}
        onChange={(e) => set('country_code', e.target.value.toUpperCase())}
        maxLength={2}
        autoComplete="off"
        spellCheck={false}
      />
      <TextField
        ref={currencyRef}
        id="customer-currency"
        name="currency_code"
        label={CUSTOMER_PAGE.currency}
        hint={CUSTOMER_PAGE.currencyHint}
        error={fieldErrors.currency_code}
        value={values.currency_code}
        onChange={(e) => set('currency_code', e.target.value.toUpperCase())}
        maxLength={3}
        autoComplete="off"
        spellCheck={false}
      />
      <TextField
        ref={termsRef}
        id="customer-payment-terms"
        name="payment_terms_days"
        label={CUSTOMER_PAGE.paymentTerms}
        hint={NEW_CUSTOMER.termsHint}
        error={fieldErrors.payment_terms_days}
        value={values.payment_terms_days}
        onChange={(e) => set('payment_terms_days', e.target.value)}
        // Never type="number" (locale-mangled, spinner, `e` notation): text, with a digit keypad on touch.
        inputMode="numeric"
        autoComplete="off"
        spellCheck={false}
      />
      <div className={styles.actions}>
        <Button type="submit" variant="primary" loading={busy}>
          {NEW_CUSTOMER.submit}
        </Button>
        <Link href="/customers">{NEW_CUSTOMER.cancel}</Link>
      </div>
      <SharedNameDialog
        open={shared !== null}
        copy={SHARED_NAME}
        name={shared?.sent.name ?? ''}
        action="create"
        busy={shared?.sending ?? false}
        onConfirm={() => void onCreateAnyway()}
        onCancel={() => {
          // Cancel sends nothing and changes no value.
          if (!resending.current) setShared(null);
        }}
        fallbackFocusRef={fallbackFocusRef}
      />
    </form>
  );
}
