'use client';

import { useLayoutEffect, useRef, useState, type FormEvent, type ReactNode, type RefObject } from 'react';
import { Banner } from '@/components/ui/Banner';
import { Button } from '@/components/ui/Button';
import { TextField } from '@/components/ui/TextField';
import { COULD_NOT_REACH, NOT_SAVED, REFUSED_WITHOUT_MESSAGE, WENT_WRONG } from '@/copy/headings';
import { PERMISSION_LABELS } from '@/copy/permissionLabels';
import { SETTINGS } from '@/copy/settings';
import type { Settings } from '@/lib/api/settings';
import type { RenameSettingsAction, RenameSettingsResult } from '@/lib/settings/results';
import styles from './Settings.module.css';

export interface WorkspaceNameFormProps {
  /** The served settings; new ones are what the field edits, unless the field holds unsaved typing. */
  settings: Settings;
  rename: RenameSettingsAction;
  /** `gateCode('UpdateSettings')`, for the lost-permission sentence's label. */
  editCode: string | null;
  /** Writes the page's status region. */
  announce: (text: string) => void;
  /** The page's `<h1>`: focus goes there after a save. */
  fallbackFocusRef: RefObject<HTMLElement | null>;
  /** Called once per Save answered `saved`, with the answer, after the sentence is written (the page refreshes the router cache). */
  onSaved: (settings: Settings) => void;
  /** Called once per Save press that will send a request, just before it: the page empties its status region. */
  onSaveStarted: () => void;
}

interface Notice {
  gen: number;
  heading: string;
  body: ReactNode;
}

/**
 * The workspace's display name, props-only, in `PersonNameForm`'s shape (settings-design.md Revision 1 R1-4;
 * settings-final-red.md M-1, L-1). Save sends the name as typed. It is `aria-disabled` with *Nothing to save.* while the name,
 * spaces at either end taken off, is the served one, EXCEPT after an answer that leaves open whether the name was changed
 * (`unsure`): the served name is then worth sending again. That ends with the next save, or when a different name is served. The
 * one client check is an empty name; the server's other rules are its own. After `saved`, the sentence and the field come from the
 * answer, and focus goes to the `<h1>`. A 422's field sentence shows beside the field, focus there; everything else shows in the
 * banner, focus on its heading. A 401 renders nothing (the caller navigates to sign-in).
 */
export function WorkspaceNameForm({ settings, rename, editCode, announce, fallbackFocusRef, onSaved, onSaveStarted }: WorkspaceNameFormProps) {
  const [loaded, setLoaded] = useState(settings);
  const [value, setValue] = useState(settings.display_name);
  const [unsure, setUnsure] = useState(false);
  const [fieldError, setFieldError] = useState<string | undefined>(undefined);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState(false);
  const [focusTarget, setFocusTarget] = useState<{ gen: number; to: 'banner' | 'h1' | 'field' } | null>(null);
  const bannerRef = useRef<HTMLHeadingElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const gen = useRef(0);

  // New served settings: the field follows their name unless it holds typing not yet saved.
  if (loaded !== settings) {
    setLoaded(settings);
    if (loaded.display_name !== settings.display_name) setUnsure(false);
    if (value === loaded.display_name) setValue(settings.display_name);
  }

  useLayoutEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget.to === 'banner') bannerRef.current?.focus();
    else if (focusTarget.to === 'h1') fallbackFocusRef.current?.focus();
    else fieldRef.current?.focus();
    // Once per target generation.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTarget]);

  // One constant for the button and the handler, so what Save says and what a press does can't differ.
  const nothing = !unsure && value.trim() === settings.display_name;

  const focus = (to: 'h1' | 'field') => {
    gen.current += 1;
    setFocusTarget({ gen: gen.current, to });
  };
  const show = (heading: string, body: ReactNode) => {
    setFieldError(undefined);
    gen.current += 1;
    setNotice({ gen: gen.current, heading, body });
    setFocusTarget({ gen: gen.current, to: 'banner' });
  };

  const settle = (r: RenameSettingsResult) => {
    switch (r.kind) {
      case 'saved':
        setUnsure(false);
        setFieldError(undefined);
        setNotice(null);
        setValue(r.settings.display_name);
        announce(SETTINGS.saved(r.settings.display_name));
        focus('h1');
        onSaved(r.settings);
        return;
      case 'invalid':
        if (r.formErrors.length > 0) {
          show(
            NOT_SAVED,
            r.formErrors.map((m, i) => <p key={i}>{m}</p>),
          );
          setFieldError(r.fieldErrors.display_name);
          return;
        }
        setNotice(null);
        setFieldError(r.fieldErrors.display_name);
        focus('field');
        return;
      case 'refused':
        show(NOT_SAVED, <p>{r.message !== '' ? r.message : REFUSED_WITHOUT_MESSAGE}</p>);
        return;
      case 'forbidden': {
        const label = (editCode !== null ? PERMISSION_LABELS[editCode]?.label : undefined) ?? '';
        show(
          NOT_SAVED,
          <p>
            {SETTINGS.forbidden.before}
            <em>{label}</em>
            {SETTINGS.forbidden.after}
          </p>,
        );
        return;
      }
      case 'unreachable':
        setUnsure(true);
        show(COULD_NOT_REACH, <p>{SETTINGS.interrupted}</p>);
        return;
      case 'server-error':
        setUnsure(true);
        show(WENT_WRONG, <p>{SETTINGS.interrupted}</p>);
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
      setFieldError(SETTINGS.empty);
      focus('field');
      return;
    }
    onSaveStarted();
    setBusy(true);
    let r: RenameSettingsResult;
    try {
      r = await rename(value);
    } catch {
      r = { kind: 'unreachable' };
    }
    setBusy(false);
    settle(r);
  };

  return (
    <form method="post" noValidate className={styles.surface} onSubmit={(e) => void onSubmit(e)}>
      {notice ? (
        <Banner key={notice.gen} tone="danger" heading={notice.heading} ref={bannerRef}>
          {notice.body}
        </Banner>
      ) : null}
      <TextField
        ref={fieldRef}
        id="workspace-display-name"
        name="display_name"
        label={SETTINGS.displayName}
        hint={SETTINGS.displayNameHint}
        error={fieldError}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        autoComplete="off"
      />
      <div className={styles.actions}>
        <Button type="submit" variant="primary" loading={busy} unavailableReason={nothing ? SETTINGS.saveNothing : undefined}>
          {SETTINGS.save}
        </Button>
      </div>
    </form>
  );
}
