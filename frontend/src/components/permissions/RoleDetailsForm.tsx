'use client';

import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, MIXED_FIELDS_TOO, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { ROLE_DETAILS } from '@/copy/roles';
import { PAGE_STATES } from '@/copy/shell';
import type { Role, UpdateRoleInput } from '@/lib/api/roles';
import { changedFields, marksAnyField } from '@/lib/forms/fieldErrors';
import { ROLE_DETAIL_FIELDS, type RoleDetailField, type SaveRoleDetailsAction, type SaveRoleDetailsResult } from '@/lib/permissions/results';
import type { FieldErrors } from '@/lib/results';
import styles from './PermissionChecklist.module.css';

export interface RoleDetailsFormProps {
  /** The served role (`GetRole`); a new one is what the fields edit, except a field that holds unsaved typing. */
  role: Role;
  save: SaveRoleDetailsAction;
  /** `gateCode('UpdateRole')`, for the lost-permission sentence's label. */
  editCode: string | null;
  /**
   * Called once per Save answered `saved`, with the sentence to say. The page moves focus to its `<h1>`, then speaks, then
   * refreshes the router cache: this form may be gone by then (the re-read can find the role deleted). `sentAsOf` is the
   * stamp taken when that Save was sent: the page does nothing when its own Delete answered 204 after that.
   */
  onSaved: (sentence: string, sentAsOf: number) => void;
}

type Values = Required<Pick<Role, RoleDetailField>>;
interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

const valuesOf = (r: Role): Values => ({ name: r.name, description: r.description });

// What counts as no change. Spaces around the name do not (the server takes them off), nor does a description of spaces
// only where there is none: it would be kept as spaces, and shown as an empty line.
const sameName = (typed: string, served: string) => typed.trim() === served;
const sameDescription = (typed: string, served: string) => typed === served || (typed.trim() === '' && served === '');

/** What a Save did, from what was sent and the 200's role, never from what was typed. `afterLost`: an earlier answer never came. */
function sentenceFor(before: string, changes: UpdateRoleInput, saved: Role, afterLost: boolean): string {
  const renamed = changes.name !== undefined && saved.name !== before;
  if (renamed) return changes.description !== undefined ? ROLE_DETAILS.savedBoth(before, saved.name) : ROLE_DETAILS.renamed(before, saved.name);
  if (changes.description !== undefined) return ROLE_DETAILS.descriptionSaved(saved.name);
  return afterLost ? ROLE_DETAILS.nameIs(saved.name) : ROLE_DETAILS.unchanged(saved.name);
}

/**
 * A custom role's name and description (roles-create-design.md §5), props only, on `PersonNameForm`'s shape. Its button is
 * *Save details*: the permission boxes under it have their own *Save changes*, and like that one it is there only while
 * there is something to save. Save sends the changed fields only, as typed (a description of spaces only as empty). After
 * a lost answer the fields it sent count as changed until the role is read again or saved: the server may hold them, so
 * putting the old value back is a change too. No permission code is ever sent from here. An empty name is refused here (the one client check). The
 * server checks the whole resulting role, so a rename can be refused over its permissions: a refusal's sentence shows as
 * sent (ST-3) and the typing stays. A 401 renders nothing (the caller navigates to sign-in).
 */
export function RoleDetailsForm({ role, save, editCode, onSaved }: RoleDetailsFormProps) {
  const [loaded, setLoaded] = useState(role);
  const [values, setValues] = useState<Values>(() => valuesOf(role));
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<RoleDetailField>>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  // What was sent by saves whose answer never came. A refusal does not empty it: the earlier request may have gone through.
  const [lost, setLost] = useState<UpdateRoleInput | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: 'banner' | RoleDetailField } | null>(null);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const descriptionRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);

  // A new served role: each field follows it unless that field holds typing not yet saved. A field put back after a lost
  // answer is such typing. The new role says what the lost save did.
  if (loaded !== role) {
    setLoaded(role);
    setLost(null);
    if (lost !== null) setNotice(null);
    setValues({
      name: lost?.name === undefined && sameName(values.name, loaded.name) ? role.name : values.name,
      description: lost?.description === undefined && sameDescription(values.description, loaded.description) ? role.description : values.description,
    });
  }

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget.to === 'banner') bannerRef.current?.focus();
    else ({ name: nameRef, description: descriptionRef })[focusTarget.to].current?.focus();
  }, [focusTarget]);

  const now: Values = {
    name: sameName(values.name, role.name) ? role.name : values.name,
    description: sameDescription(values.description, role.description) ? role.description : values.description.trim() === '' ? '' : values.description,
  };
  const changes: UpdateRoleInput = changedFields<UpdateRoleInput, RoleDetailField>(ROLE_DETAIL_FIELDS, valuesOf(role), now);
  for (const f of ROLE_DETAIL_FIELDS) if (lost?.[f] !== undefined) changes[f] = now[f];
  const nothing = Object.keys(changes).length === 0;
  // With nothing to save there is no button, so nothing may say to press it or to mend a field, now or when typing resumes.
  if (nothing && !busy && (notice !== null || Object.keys(fieldErrors).length > 0)) {
    setNotice(null);
    setFieldErrors({});
  }

  const focus = (to: 'banner' | RoleDetailField) => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  // A banner clears the field sentences first, so an earlier 422's sentence never stays under a banner about something else.
  const show = (heading: string, body: ReactNode) => {
    setFieldErrors({});
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    focus('banner');
  };

  const settle = (r: SaveRoleDetailsResult, before: string, sent: UpdateRoleInput, typed: Values, afterLost: boolean) => {
    switch (r.kind) {
      case 'saved':
        setFieldErrors({});
        setNotice(null);
        setLost(null);
        // The server may have tidied what was typed: show what it kept, unless the field has been typed in since.
        setValues((cur) => ({
          name: cur.name === typed.name ? r.role.name : cur.name,
          description: cur.description === typed.description ? r.role.description : cur.description,
        }));
        onSaved(sentenceFor(before, sent, r.role, afterLost), r.sentAsOf);
        return;
      case 'invalid': {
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
          setFieldErrors(r.fieldErrors);
          return;
        }
        setNotice(null);
        setFieldErrors(r.fieldErrors);
        const first = ROLE_DETAIL_FIELDS.find((f) => r.fieldErrors[f] !== undefined);
        if (first) focus(first);
        return;
      }
      case 'refused':
        show(NOT_SAVED, r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE);
        return;
      case 'forbidden': {
        const label = (editCode !== null ? PERMISSION_LABELS[editCode]?.label : undefined) ?? '';
        show(
          NOT_SAVED,
          <p>
            {ROLE_DETAILS.forbidden.before}
            <em>{label}</em>
            {ROLE_DETAILS.forbidden.after}
          </p>,
        );
        return;
      }
      case 'not-found':
        show(NOT_SAVED, PAGE_STATES.notFoundInline);
        return;
      case 'unreachable':
        setLost((cur) => ({ ...cur, ...sent }));
        show(COULD_NOT_REACH, ROLE_DETAILS.interrupted(before));
        return;
      case 'server-error':
        setLost((cur) => ({ ...cur, ...sent }));
        show(WENT_WRONG, ROLE_DETAILS.interrupted(before));
        return;
      case 'session-ended':
        return;
    }
  };

  const onSubmit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (busy || nothing) return;
    if (values.name.trim() === '') {
      setNotice(null);
      setFieldErrors({ name: ROLE_DETAILS.nameEmpty });
      focus('name');
      return;
    }
    setBusy(true);
    let r: SaveRoleDetailsResult;
    try {
      r = await save(changes);
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    settle(r, role.name, changes, values, lost !== null);
  };

  return (
    <form method="post" noValidate className={styles.details} onSubmit={(e) => void onSubmit(e)}>
      {notice ? (
        <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
          {typeof notice.body === 'string' ? <p>{notice.body}</p> : notice.body}
        </Banner>
      ) : null}
      <TextField ref={nameRef} id="role-name" name="name" label={ROLE_DETAILS.name} hint={ROLE_DETAILS.nameHint} error={fieldErrors.name} value={values.name} onChange={(e) => setValues((cur) => ({ ...cur, name: e.target.value }))} autoComplete="off" />
      <TextField ref={descriptionRef} id="role-description" name="description" label={ROLE_DETAILS.description} error={fieldErrors.description} value={values.description} onChange={(e) => setValues((cur) => ({ ...cur, description: e.target.value }))} autoComplete="off" />
      {nothing && !busy ? null : (
        <div>
          <Button type="submit" variant="primary" loading={busy}>
            {ROLE_DETAILS.save}
          </Button>
        </div>
      )}
    </form>
  );
}
