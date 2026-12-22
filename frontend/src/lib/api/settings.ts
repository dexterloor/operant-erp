// The workspace settings' wire shape, hand-written and held equal to the served schema by test/contract/wireParity.test.ts (C-1).
// This file imports nothing.

/** `GET /api/v1/settings` (`tenant_settings.view`). */
export interface Settings {
  /** A label only: nothing signs in with it and nothing is decided from it. */
  display_name: string;
  /** What people type in the Workspace box to sign in. No operation changes it. */
  workspace: string;
  /** No operation changes it. */
  default_currency_code: string;
}

/** `PATCH /api/v1/settings` (`UpdateSettings`; who may call it comes from src/generated/, read by the page through viewerMay). */
export interface UpdateSettingsInput {
  display_name: string;
}
