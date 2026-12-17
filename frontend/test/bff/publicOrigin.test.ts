// @vitest-environment node
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SIGN_IN_PATH, publicOrigin, signInAddress } from '@/lib/bff/server/publicOrigin';

// T-B5 (add-person-design.md §9, Revision 1 R1-B2): the sign-in address the no-password notice shows comes from the
// server's configuration only, by the same rules as the write gate's origin, and never from a request.

afterEach(() => vi.unstubAllEnvs());

describe('T-B5 — signInAddress()', () => {
  it.each(['http://localhost:3000', 'http://127.0.0.1:3000', 'http://[::1]:3000', 'http://localhost:3000/'])('a loopback APP_PUBLIC_ORIGIN (%s) gives its origin + /login', (raw) => {
    vi.stubEnv('APP_PUBLIC_ORIGIN', raw);
    expect(signInAddress()).toBe(`${new URL(raw).origin}/login`);
    expect(publicOrigin()).toBe(new URL(raw).origin);
  });

  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['not loopback', 'https://erp.example.com'],
    ['a loopback-looking host', 'http://localhost.evil.example'],
    ['malformed', 'nonsense'],
    ['with a path', 'http://localhost:3000/app'],
  ])('%s → null (the notice says "the web address you use to sign in")', (_case, raw) => {
    vi.stubEnv('APP_PUBLIC_ORIGIN', raw as string);
    expect(signInAddress()).toBeNull();
    expect(publicOrigin()).toBeNull();
  });

  it('takes no argument, so nothing from a request can reach it (M11)', () => {
    expect(signInAddress.length).toBe(0);
    expect(publicOrigin.length).toBe(0);
    const code = readFileSync(path.resolve(__dirname, '../../src/lib/bff/server/publicOrigin.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/^\s*\/\/.*$/gm, '');
    expect(code).toMatch(/process\.env\.APP_PUBLIC_ORIGIN/);
    expect(code).not.toMatch(/next\/headers|\bheaders\(|\bhost\b|window\.location/i);
  });

  it('the path is the sign-in page\'s: app/(auth)/login/page.tsx exists', () => {
    expect(SIGN_IN_PATH).toBe('/login');
    expect(existsSync(path.resolve(__dirname, '../../src/app/(auth)/login/page.tsx'))).toBe(true);
  });

  it('the write gate reads the same origin: origin.ts imports publicOrigin from this module', () => {
    const origin = readFileSync(path.resolve(__dirname, '../../src/lib/bff/server/origin.ts'), 'utf8');
    expect(origin).toMatch(/^import \{ publicOrigin \} from '\.\/publicOrigin';$/m);
    expect(origin).not.toMatch(/function publicOrigin\(/);
  });
});
