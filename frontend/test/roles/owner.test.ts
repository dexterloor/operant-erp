import { describe, expect, it } from 'vitest';
import { managesRolesAsOwner } from '@/lib/roles/owner';
import { readSourceTree, type SourceText } from '../sourceTree';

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

  it('only two server pages ask the helper, and neither is a client file', () => {
    const users = helperFiles(ALL);
    expect(users).toEqual(['app/(app)/admin/users/[id]/page.tsx', 'app/(app)/admin/users/role-proposals/page.tsx']);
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
