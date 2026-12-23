'use client';

import { useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent, type ReactNode, type RefObject } from 'react';
import Link from 'next/link';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_CREATED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { CHECKLIST, PERMISSION_LABELS } from '@/copy/permissionLabels';
import { NEW_ROLE } from '@/copy/roles';
import { PAGE_STATES } from '@/copy/shell';
import type { Permission } from '@/lib/api/permissions';
import type { Role } from '@/lib/api/roles';
import { formatAlternatives } from '@/lib/format/lists';
import { marksAnyField } from '@/lib/forms/fieldErrors';
import { CREATE_ROLE_FIELDS, type CreateRoleAction, type CreateRoleResult, type RoleCreateField } from '@/lib/permissions/results';
import type { FieldErrors } from '@/lib/results';
import { PermissionBoxes } from './PermissionBoxes';
import styles from './PermissionChecklist.module.css';

export interface RoleCreateFormProps {
  /** `ListPermissions`' items, the whole served catalogue. */
  permissions: readonly Permission[];
  create: CreateRoleAction;
  /** The create's permission code (`gateCode`, passed from the server page), for the lost-permission sentence's label. */
  createCode: string | null;
  /**
   * Called once, for the press answered `created`: the served role, and every name an earlier press sent without getting an
   * answer (trimmed, each once, in order; it may hold the created role's own name).
   */
  onCreated: (role: Role, unanswered: readonly string[]) => void;
  /** The page's `<h1>`: focus goes there when no field or box can take it. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

type FocusTo = 'notice' | 'interrupted' | 'h1' | RoleCreateField;

/**
 * New role's form, props-only: Name, Description, the permission boxes. The texts are sent as typed; the one client check is
 * an empty name. Any refusal or lost answer keeps the texts and the ticks. Enter in a field or on a box doesn't submit
 * (Enter after the name would create a role with no permissions); the button still takes Enter and Space.
 *
 * A lost answer (RED H-4): the create may have worked, and pressing again is safe, because the server refuses a second live
 * role of that name. The danger is the refusal's own advice to choose another name, so this box says to look in Roles first.
 * It names every press left without an answer and stays above any later refusal: only a create or leaving the page clears it.
 *
 * Focus: a refusal beside a field takes it to the first such field; anything in a box, to the box's heading. A 201 keeps the
 * form busy, because the page is already going to the new role. A 401 renders nothing (the caller goes to sign-in).
 */
export function RoleCreateForm({ permissions, create, createCode, onCreated, fallbackFocusRef }: RoleCreateFormProps) {
  const [values, setValues] = useState<Record<RoleCreateField, string>>({ name: '', description: '' });
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [leftOut, setLeftOut] = useState<Record<string, string>>({});
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<RoleCreateField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [interrupted, setInterrupted] = useState<{ gen: number; heading: string; names: readonly string[] } | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: FocusTo } | null>(null);
  const noticeRef = useRef<HTMLHeadingElement>(null);
  const interruptedRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    const target = { notice: noticeRef, interrupted: interruptedRef, h1: fallbackFocusRef, name: nameRef, description: descriptionRef }[focusTarget.to].current;
    (target ?? fallbackFocusRef.current)?.focus();
    // Once per target generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  const focus = (to: FocusTo) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  const show = (body: ReactNode, errors: FieldErrors<RoleCreateField> = {}) => {
    setFieldErrors(errors);
    focus('notice');
    setNotice({ gen: gen.current, heading: NOT_CREATED, body });
  };
  const lost = (heading: string, sentName: string) => {
    setFieldErrors({});
    setNotice(null);
    focus('interrupted');
    const names = interrupted?.names ?? [];
    setInterrupted({ gen: gen.current, heading, names: names.includes(sentName) ? names : [...names, sentName] });
  };

  const settle = (r: CreateRoleResult, sentName: string) => {
    switch (r.kind) {
      case 'created':
        onCreated(r.role, interrupted?.names ?? []);
        return;
      case 'invalid':
        if (r.formErrors.length > 0) {
          show(
            <>
              {r.formErrors.map((m) => (
                <p key={m}>{m}</p>
              ))}
              {marksAnyField(r.fieldErrors) ? <p>{MIXED_FIELDS_TOO}</p> : null}
            </>,
            r.fieldErrors,
          );
          return;
        }
        setNotice(null);
        setFieldErrors(r.fieldErrors);
        focus(CREATE_ROLE_FIELDS.find((f) => r.fieldErrors[f] !== undefined) ?? 'h1');
        return;
      case 'refused':
        show(<p>{r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE}</p>);
        return;
      case 'forbidden':
        show(
          <p>
            {NEW_ROLE.forbidden.before}
            <em>{(createCode !== null ? PERMISSION_LABELS[createCode]?.label : undefined) ?? ''}</em>
            {NEW_ROLE.forbidden.after}
          </p>,
        );
        return;
      case 'not-found':
        show(<p>{PAGE_STATES.notFoundInline}</p>);
        return;
      case 'unreachable':
        lost(COULD_NOT_REACH, sentName);
        return;
      case 'server-error':
        lost(WENT_WRONG, sentName);
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy) return;
    const sentName = values.name.trim();
    if (sentName === '') {
      setNotice(null);
      setFieldErrors({ name: NEW_ROLE.nameEmpty });
      focus('name');
      return;
    }
    setBusy(true);
    let r: CreateRoleResult;
    try {
      r = await create({ ...values, permissionCodes: [...ticked] });
    } catch {
      r = { kind: 'unreachable' };
    }
    if (r.kind !== 'created') setBusy(false);
    settle(r, sentName);
  };

  const onKeyDown = (e: KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.target instanceof HTMLInputElement) e.preventDefault();
  };

  const inCatalogue = permissions.filter((p) => ticked.has(p.code)).length;

  return (
    <form method="post" noValidate className={styles.checklist} onSubmit={(e) => void onSubmit(e)} onKeyDown={onKeyDown}>
      {interrupted ? (
        <Banner key={`i${interrupted.gen}`} tone="danger" heading={interrupted.heading} ref={interruptedRef}>
          <p>{NEW_ROLE.interrupted(formatAlternatives(interrupted.names))}</p>
        </Banner>
      ) : null}
      {notice ? (
        <Banner key={`n${notice.gen}`} tone="danger" heading={notice.heading} ref={noticeRef}>
          {notice.body}
        </Banner>
      ) : null}
      <div className={styles.createFields}>
        <TextField
          ref={nameRef}
          id="role-create-name"
          name="name"
          label={NEW_ROLE.nameLabel}
          hint={NEW_ROLE.nameHint}
          error={fieldErrors.name}
          value={values.name}
          onChange={(e) => setValues((cur) => ({ ...cur, name: e.target.value }))}
          autoComplete="off"
        />
        <TextField
          ref={descriptionRef}
          id="role-create-description"
          name="description"
          label={NEW_ROLE.descriptionLabel}
          error={fieldErrors.description}
          value={values.description}
          onChange={(e) => setValues((cur) => ({ ...cur, description: e.target.value }))}
          autoComplete="off"
        />
      </div>
      <div className={styles.header}>
        <span className={styles.total}>{CHECKLIST.headerCount(inCatalogue, permissions.length)}</span>
        <p className={styles.createLine}>{NEW_ROLE.ceiling}</p>
      </div>
      <PermissionBoxes
        permissions={permissions}
        ticked={ticked}
        mode="edit"
        busy={busy}
        leftOut={leftOut}
        onChange={(next, out) => {
          setTicked(next);
          setLeftOut(out);
        }}
      />
      <div className={styles.dirtyBar}>
        <Link href="/admin/roles">{NEW_ROLE.cancel}</Link>
        <Button type="submit" variant="primary" loading={busy}>
          {NEW_ROLE.submit}
        </Button>
      </div>
    </form>
  );
}
