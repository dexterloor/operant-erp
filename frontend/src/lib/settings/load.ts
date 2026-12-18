import type { Settings } from '../api/settings';
import type { Read, ReadFailure } from '../bff/reads';

// The workspace settings' one read (settings-design.md Revision 1 R1-2), pure: the frame's label and the settings page both run it.

export type SettingsLoad = { readonly kind: 'ok'; readonly settings: Settings } | { readonly kind: ReadFailure };

/** True for an answer that holds the three strings. Anything else is a failed read, never a name. */
export function isSettings(body: unknown): body is Settings {
  const b = body as Partial<Record<keyof Settings, unknown>> | null | undefined;
  return typeof b?.display_name === 'string' && typeof b.workspace === 'string' && typeof b.default_currency_code === 'string';
}

export async function loadSettings(read: Read, signal?: AbortSignal): Promise<SettingsLoad> {
  const a = await read('GetSettings', { signal });
  if (a.kind !== 'ok') return a;
  return isSettings(a.body) ? { kind: 'ok', settings: a.body } : { kind: 'server-error' };
}
