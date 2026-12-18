import type { Settings } from '../api/settings';
import type { FieldErrors, Forbidden, Refused, ServerError, SessionEnded, Unreachable } from '../results';

// What Save display name can answer (settings-design.md Revision 1 R1-4). There is no `not-found`: the settings are one record
// with no id, so a 404 is an unexpected status (`server-error`).

export type RenameSettingsResult =
  /** `settings` is the 200's body: the form builds its sentence and its field from it, never from what was typed. */
  | { kind: 'saved'; settings: Settings }
  | { kind: 'invalid'; fieldErrors: FieldErrors<'display_name'>; formErrors: string[] }
  | Refused
  | Forbidden
  | SessionEnded
  | Unreachable
  | ServerError;

/** Sends the name as typed, spaces kept: the server's trim is the one rule. */
export type RenameSettingsAction = (name: string) => Promise<RenameSettingsResult>;
