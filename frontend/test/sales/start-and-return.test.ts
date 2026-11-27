import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLES } from '@/components/preview/fixtures/roles';
import { BUILT_PAGE_HREFS, DECLARED_ROUTES, startDestination } from '@/lib/routes';
import { safeReturnPath } from '@/lib/session';

// Sales S-1a T18, T22 and T10's source half (sales-plan.md §1c-5); T10's pin moved by S-1b.

describe('T18 — Orders to pick moves no default role\'s start page (B-9)', () => {
  const defaults = ROLES.filter((r) => r.is_system);
  it('T18 the eight default roles start where they did before /pick-queue was built', () => {
    expect(defaults).toHaveLength(8);
    const before = BUILT_PAGE_HREFS.filter((h) => h !== '/pick-queue');
    for (const r of defaults) expect([r.name, startDestination(r.permission_codes)]).toEqual([r.name, startDestination(r.permission_codes, before)]);
  });
  it('T18 a composed fulfilment.create-only seat starts on /pick-queue', () => {
    expect(startDestination(['fulfilment.create'])).toBe('/pick-queue');
  });
});

describe('T22 — L-4 interim: a sign-in return from the fulfil page lands on /', () => {
  it('T22 safeReturnPath(\'/sales-orders/x/fulfil\') falls back to /', () => {
    // S-2 removes this pin: it builds /sales-orders, which declares the segment.
    expect(safeReturnPath('/sales-orders/x/fulfil', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/');
    expect(safeReturnPath('/pick-queue', { declaredRoutes: DECLARED_ROUTES, fallback: '/' })).toBe('/pick-queue');
  });
});

describe('T10 — the shipping write is named only where S-1b put it (pin moved at S-1b)', () => {
  const SRC = path.resolve(__dirname, '../../src');
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const p = path.join(dir, name);
      if (statSync(p).isDirectory()) return p === path.join(SRC, 'generated') ? [] : files(p);
      return [p];
    });
  it('T10 the files under src/ outside src/generated/ naming CreateFulfilment are exactly the S-1b set', () => {
    const all = files(SRC);
    expect(all.some((f) => f.includes(`${path.sep}sales-orders${path.sep}`))).toBe(true);
    // S-1a pinned this set empty. S-1b: the Ship action, its types and refusals, the form, the Ship page and the server
    // gate that decides whether the form exists. A new entry is a deliberate edit.
    expect(all.filter((f) => readFileSync(f, 'utf8').includes('CreateFulfilment')).map((f) => path.relative(SRC, f).split(path.sep).join('/')).sort()).toEqual([
      'app/(app)/sales-orders/[id]/fulfil/FulfilPage.tsx',
      'app/(app)/sales-orders/[id]/fulfil/ShipPage.tsx',
      'app/(app)/sales-orders/[id]/fulfil/page.tsx',
      'components/sales/FulfilForm.tsx',
      'lib/api/sales.ts',
      'lib/sales/results.ts',
      'lib/sales/wired.ts',
    ]);
  });
});
