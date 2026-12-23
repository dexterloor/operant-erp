import { describe, expect, it } from 'vitest';
import { isSameRoleName } from '@/lib/permissions/roleName';

// The server's rule (RoleDefinitionFields::LIVE_NAME_COLLISION): NFKC, lower case, a run of [ _-] as one space, trimmed.

describe('isSameRoleName', () => {
  it.each([
    ['Owner', 'OWNER'],
    ['purchasing manager', 'Purchasing-Manager'],
    ['purchasing_manager', 'purchasing - manager'],
    [' Stock clerk ', 'Stock clerk'],
    ['-Stock clerk_', 'Stock clerk'],
    ['Stock\u00a0clerk', 'Stock clerk'],
    ['\uff33tock clerk', 'Stock clerk'],
  ])('%j and %j are the same', (a, b) => {
    expect(isSameRoleName(a, b)).toBe(true);
    expect(isSameRoleName(b, a)).toBe(true);
  });

  it.each([
    ['Stock clerk', 'Stockclerk'],
    ['Stock clerk', 'Stock clerk 2'],
    ['Stock clerk', 'Stock.clerk'],
    ['Caf\u00e9', 'Cafe'],
    // The database lower-cases a final capital sigma to \u03c3, never to \u03c2.
    ['\u039f\u0394\u039f\u03a3', '\u03bf\u03b4\u03bf\u03c2'],
  ])('%j and %j are different', (a, b) => {
    expect(isSameRoleName(a, b)).toBe(false);
  });
});
