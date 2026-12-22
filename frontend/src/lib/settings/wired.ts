import type { UpdateSettingsInput } from '../api/settings';
import type { ApiCaller } from '../bff/apiCall';
import { ACTION_DEADLINES_MS, startDeadline } from '../bff/deadline';
import { fieldErrorsFrom } from '../forms/fieldErrors';
import { isSettings } from './load';
import type { RenameSettingsAction } from './results';

// The workspace's display name over the BFF (settings-design.md Revision 1 R1-4): one PATCH holding `display_name` and nothing
// else, built here in one place from the name as typed. No Idempotency-Key and no version: sending the same name twice leaves
// the same name, and two owners saving at once is last-write-wins. No re-read: the 200 is the settings.

/** The field a 422 can name (`fieldErrorsFrom`'s field list). */
const SETTINGS_FIELDS = ['display_name'] as const;

export function settingsActions(caller: ApiCaller): { renameSettings: RenameSettingsAction } {
  const renameSettings: RenameSettingsAction = async (name) => {
    const deadline = startDeadline(ACTION_DEADLINES_MS.settingsSave);
    try {
      const r = await caller.call('UpdateSettings', {}, { display_name: name } satisfies UpdateSettingsInput, { signal: deadline.signal });
      switch (r.kind) {
        case 'ok':
          return isSettings(r.body) ? { kind: 'saved', settings: r.body } : { kind: 'server-error' };
        case 'refused':
          return r.violations !== undefined && r.violations.length > 0 ? { kind: 'invalid', ...fieldErrorsFrom(r.violations, SETTINGS_FIELDS) } : r;
        case 'forbidden':
        case 'session-ended':
        case 'unreachable':
          return { kind: r.kind };
        default:
          // A 404, a 429, an expired key or a 5xx: none has words of its own here.
          return { kind: 'server-error' };
      }
    } finally {
      deadline.cancel();
    }
  };
  return { renameSettings };
}
