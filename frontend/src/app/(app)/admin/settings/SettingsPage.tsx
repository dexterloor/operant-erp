'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LiveRegion, useLiveRegion } from '@/components/ui/LiveRegion';
import { SETTINGS } from '@/copy/settings';
import type { Settings } from '@/lib/api/settings';
import { gateCode } from '@/lib/bff/surface';
import { settingsActions } from '@/lib/settings/wired';
import { useApiCaller } from '../../BffProvider';
import { HistorySection, type PageHistory } from '../../HistorySection';
import { WorkspaceNameForm } from './WorkspaceNameForm';
import styles from './Settings.module.css';

/**
 * Administration > Settings (settings-design.md Revision 1 R1-4). The display name is a form for a viewer who may change it and
 * text for anyone else; the sign-in name and the default currency are text for everyone. The page owns the status region for its
 * own saves (the History has its own, for paging) and the settings it shows: a save replaces them with the answer, and a new prop
 * (the refresh) replaces them again. The workspace's History stands last. It needs no `useStateRefresh`: the settings reach this
 * page only from the server's render, which reads the History after them, or from its own save, which refreshes. Read them in the
 * browser and it needs the hook.
 */
export function SettingsPage({
  settings: served,
  canEdit,
  history,
  viewerId,
}: {
  settings: Settings;
  canEdit: boolean;
  /** Null for a viewer who may not read it: the page then says nothing about it. */
  history: PageHistory | null;
  viewerId: string;
}) {
  const router = useRouter();
  const caller = useApiCaller();
  const { renameSettings } = useMemo(() => settingsActions(caller), [caller]);
  const h1 = useRef<HTMLHeadingElement>(null);
  const status = useLiveRegion();

  const [loaded, setLoaded] = useState(served);
  const [settings, setSettings] = useState(served);
  if (loaded !== served) {
    setLoaded(served);
    setSettings(served);
  }

  // One refresh per save, after the commit that shows its sentence: the top bar's label and the History are server-rendered.
  const [savedGen, setSavedGen] = useState(0);
  const onSaved = useCallback((s: Settings) => {
    setSettings(s);
    setSavedGen((g) => g + 1);
  }, []);
  useEffect(() => {
    if (savedGen > 0) router.refresh();
    // Once per save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedGen]);

  return (
    <section className={styles.page}>
      <h1 ref={h1} tabIndex={-1}>
        {SETTINGS.heading}
      </h1>
      <LiveRegion message={status.message} visuallyHidden />
      {canEdit ? (
        <WorkspaceNameForm
          settings={settings}
          rename={renameSettings}
          editCode={gateCode('UpdateSettings')}
          announce={status.announce}
          fallbackFocusRef={h1}
          onSaved={onSaved}
          onSaveStarted={status.clear}
        />
      ) : null}
      <dl className={styles.fields}>
        {canEdit ? null : (
          <>
            <dt>{SETTINGS.displayName}</dt>
            <dd>{settings.display_name}</dd>
          </>
        )}
        <dt>{SETTINGS.signInName}</dt>
        <dd>
          {settings.workspace}
          <p className={styles.hint}>{SETTINGS.signInNameHint}</p>
        </dd>
        <dt>{SETTINGS.currency}</dt>
        <dd>
          {settings.default_currency_code}
          <p className={styles.hint}>{SETTINGS.currencyHint}</p>
        </dd>
      </dl>
      {canEdit ? null : <p>{SETTINGS.readOnly}</p>}
      {history !== null ? <HistorySection history={history} recordRead="GetSettings" viewerId={viewerId} /> : null}
    </section>
  );
}
