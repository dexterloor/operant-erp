'use client';

import { useId } from 'react';
import { Info } from 'lucide-react';
import { NO_PASSWORD } from '@/copy/people';
import styles from './People.module.css';

export interface NoPasswordNoticeProps {
  /** The served display name. */
  name: string;
  /** The served (stored) email, never a typed one. */
  email: string;
  /** The workspace name as the viewer typed it at sign-in (`session.workspaceTyped`). */
  workspace: string;
  /** The sign-in address from the server's configuration, or null when it is not configured. */
  address: string | null;
  /** The served `is_active` is false: the note says `body1Off` in place of `body1` (live-check-2026-12-21-red.md M-1). */
  switchedOff: boolean;
}

/**
 * add-person-design.md D-8 / D-9 / §4.2: what to tell a person who hasn't got a password yet. Props only; the person page
 * decides when it shows (a live person, not your own page, served `has_password` exactly false). A note, not a live
 * region: nothing is spoken on load. Every value is plain text, never a link. UX/a11y TO CONFIRM the `role="note"`.
 * For a switched-off person it says that no link works while off, in place of `body1` (`switchedOff`, required so every
 * caller has to say it).
 */
export function NoPasswordNotice({ name, email, workspace, address, switchedOff }: NoPasswordNoticeProps) {
  const headingId = useId();
  return (
    <div role="note" aria-labelledby={headingId} className={styles.noPassword} data-surface="no-password">
      <Info aria-hidden="true" width={16} height={16} strokeWidth={1.5} className={styles.noPasswordIcon} />
      <div className={styles.noPasswordText}>
        <p id={headingId} className={styles.noPasswordHeading}>
          {NO_PASSWORD.heading(name)}
        </p>
        <p>{switchedOff ? NO_PASSWORD.body1Off : NO_PASSWORD.body1}</p>
        <ul className={styles.noPasswordFacts}>
          <li>{address === null ? NO_PASSWORD.addressUnknown : NO_PASSWORD.address(address)}</li>
          <li>{NO_PASSWORD.workspace(workspace)}</li>
          <li>{NO_PASSWORD.email(email)}</li>
        </ul>
        <p>{NO_PASSWORD.body2}</p>
      </div>
    </div>
  );
}
