// Role proposals as `ListRoleGrantProposals` serves them, for the tests of Overview's line.

export const ME = 'viewer-id-from-the-server';
/** What an owner who manages roles and may open a person's page holds, as far as the line asks. */
export const OWNER_CODES = ['tenant_settings' + '.edit', 'role.assign', 'app_user.view'];

export const proposal = (over: Record<string, unknown> = {}) => ({
  id: 'proposal-1',
  user: { id: 'person-1', display_name: 'Mara Santos' },
  role: { id: 'role-1', name: 'Finance' },
  proposed_by: { id: 'person-2', display_name: 'Jonas Reyes' },
  proposed_at: '2026-12-20T02:00:00Z',
  expires_at: '2027-01-03T02:00:00Z',
  is_expired: false,
  ...over,
});
export const proposalsPage = (items: readonly unknown[]) => ({ items, next_cursor: null, previous_cursor: null, tenant_has_rows: items.length > 0 });
