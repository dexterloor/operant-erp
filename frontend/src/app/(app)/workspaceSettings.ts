import { cache } from 'react';
import { serverRead } from '@/lib/bff/server/reads';
import type { Session } from '@/lib/bff/server/session';
import { loadSettings } from '@/lib/settings/load';

// The request's one settings read, beside `currentViewer` and not in it, so that other pages don't reach `lib/settings`. Only
// the layout and the settings page import this file (R21-1). The workspace's display name reaches the frame only from
// GetSettings, through the layout (D14); any failure or delay shows the sign-in name the person typed. The name is never sent
// back and nothing is decided from it.

/** React `cache` lasts one request: the layout and the settings page, given the same session object, share one read. */
export const readWorkspaceSettings = cache((session: Session) => loadSettings(serverRead(session)));

/** The frame never waits longer than this for an optional label. */
export const LABEL_WAIT_MS = 2_000;

/** The display name for the top bar, or null when it can't be read in time. Never throws. */
export async function workspaceDisplayName(session: Session): Promise<string | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), LABEL_WAIT_MS);
  });
  try {
    const r = await Promise.race([readWorkspaceSettings(session), late]);
    return r?.kind === 'ok' ? r.settings.display_name : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
