import { describe, expect, it } from 'vitest';
import type { Read } from '@/lib/bff/reads';
import { managesRolesAsOwner, ownerProposalsWaiting } from '@/lib/roles/owner';
import { readSourceTree, type SourceText } from '../sourceTree';
import { ME, OWNER_CODES, proposal, proposalsPage } from './openProposals';

// Who decides role proposals (role-requests-sec.md C1-2, C3-1, C3-2; role-requests-design.md Revision 1): the one helper, and the
// source scans that keep it the only place the rule is written.

const MARKER = 'tenant_settings' + '.edit';
const ALL = readSourceTree().filter((f) => /\.tsx?$/.test(f.file));

describe('managesRolesAsOwner', () => {
  it('needs the owner marker and the codes to list, confirm and reject', () => {
    expect(managesRolesAsOwner([MARKER, 'role.assign'])).toBe(true);
    expect(managesRolesAsOwner([MARKER])).toBe(false);
    expect(managesRolesAsOwner(['role.assign'])).toBe(false);
    expect(managesRolesAsOwner(['app_user.view', 'role.view'])).toBe(false);
    expect(managesRolesAsOwner([])).toBe(false);
  });
});

// Overview's line (role-requests-b-delta-red.md, Builder's list 6, tests 1 to 3), over the real loader.
describe('ownerProposalsWaiting', () => {
  const ask = async (items: readonly unknown[], codes: readonly string[] = OWNER_CODES) => {
    const asked: string[] = [];
    const read: Read = async (operation, request) => {
      asked.push(`${operation}?${request?.query?.toString() ?? ''}`);
      return { kind: 'ok', body: proposalsPage(items) };
    };
    return { waiting: await ownerProposalsWaiting(read, { id: ME, permissionCodes: codes }), asked };
  };
  const me = { id: ME, display_name: 'Me' };
  const LEFT_OUT = [proposal({ id: 'a', is_expired: true }), proposal({ id: 'b', user: me }), proposal({ id: 'c', proposed_by: me })];

  // Plants: drop each check in turn → red.
  it.each<[string, string[]]>([
    ['an admin, who is no owner', ['role.assign', 'app_user.view']],
    ['a viewer', ['app_user.view', 'role.view']],
    ['the owner marker without role.assign', [MARKER, 'app_user.view']],
    ["an owner who can't open people's pages", [MARKER, 'role.assign']],
  ])('%s: no, and nothing is read', async (_name, codes) => {
    expect(await ask([proposal()], codes)).toEqual({ waiting: false, asked: [] });
  });

  // Plants: drop each exclusion in turn → red.
  it.each<[string, unknown[]]>([
    ['expired', [LEFT_OUT[0]]],
    ['about the viewer', [LEFT_OUT[1]]],
    ['proposed by the viewer', [LEFT_OUT[2]]],
    ['none at all', []],
  ])('%s: no, after one read of the open ones', async (_name, items) => {
    expect(await ask(items)).toEqual({ waiting: false, asked: ['ListRoleGrantProposals?status=pending'] });
  });

  // Plant: look at the first row only → red.
  it('three that are left out, then one that counts: yes', async () => {
    expect((await ask([...LEFT_OUT, proposal()])).waiting).toBe(true);
  });
});

/** The generated contract, the label table and the component preview's sample data name every code. */
const NAMES_EVERY_CODE = /^(generated|copy|components\/preview\/fixtures)\//;
const markerFiles = (files: readonly SourceText[]) => files.filter((f) => !NAMES_EVERY_CODE.test(f.file) && (f.source.includes(MARKER) || /\bOWNER_MARKER\b/.test(f.source))).map((f) => f.file);
const helperFiles = (files: readonly SourceText[]) => files.filter((f) => f.file !== 'lib/roles/owner.ts' && /\bmanagesRolesAsOwner\s*\(|roles\/owner['"]/.test(f.source)).map((f) => f.file);
const roleNameChecks = (files: readonly SourceText[]) =>
  files.filter((f) => !f.file.startsWith('generated/') && /[=!]==?\s*(['"`])owner\1|(['"`])owner\2\s*[=!]==?|\.includes\(\s*(['"`])owner\3\s*\)/.test(f.source)).map((f) => f.file);
const accountReads = (files: readonly SourceText[]) => files.filter((f) => f.file.startsWith('app/(app)/account/') && /ListRoleGrantProposals|lib\/roles\b/.test(f.source)).map((f) => f.file);

describe('the owner rule is written once', () => {
  it('only the roles types and the helper name the owner marker', () => {
    expect(markerFiles(ALL)).toEqual(['lib/api/roles.ts', 'lib/roles/owner.ts']);
  });

  it('only three server pages ask the helper, and none is a client file', () => {
    const users = helperFiles(ALL);
    expect(users).toEqual(['app/(app)/admin/users/[id]/page.tsx', 'app/(app)/admin/users/role-proposals/page.tsx', 'app/(app)/overview/page.tsx']);
    for (const file of users) expect(ALL.find((f) => f.file === file)!.source, file).not.toMatch(/^\s*['"]use client['"]/);
  });

  it('nobody is taken for an owner by a role called owner', () => {
    expect(roleNameChecks(ALL)).toEqual([]);
  });

  it('the account pages say nothing about proposals', () => {
    expect(ALL.some((f) => f.file.startsWith('app/(app)/account/'))).toBe(true);
    expect(accountReads(ALL)).toEqual([]);
  });

  it('planted controls: each scan goes red', () => {
    const f = (file: string, source: string): SourceText => ({ file, source });
    expect(markerFiles([f('app/a.tsx', `codes.includes('${MARKER}')`), f('app/b.tsx', "import { OWNER_MARKER } from '@/lib/api/roles';")])).toEqual(['app/a.tsx', 'app/b.tsx']);
    expect(helperFiles([f('app/c.tsx', "import { managesRolesAsOwner as m } from '@/lib/roles/owner';")])).toEqual(['app/c.tsx']);
    expect(roleNameChecks([f('app/d.tsx', "role.name === 'owner'"), f('app/e.tsx', 'if ("owner" == name) x();'), f('app/f.tsx', "names.includes('owner')")])).toEqual(['app/d.tsx', 'app/e.tsx', 'app/f.tsx']);
    expect(accountReads([f('app/(app)/account/x.tsx', "read('ListRoleGrantProposals')"), f('app/(app)/account/y.tsx', "import { x } from '@/lib/roles/load';")])).toHaveLength(2);
  });
});
