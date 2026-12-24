import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ONE_PER_WORKSPACE } from '@/lib/audit/load';

// The settings page asks for the workspace's History by kind, with no id (G-62). The published API can't show whether the server
// answers that: the parameter was never marked required, because it is refused only after the permission check. The server's list of
// such kinds shows it, so it is read here from the backend source and held equal to the one kind the web app treats so.

const MESSAGE = "The settings page asks for the workspace's History without an id. The backend that answers it must be in main first (G-62).";
const SOURCE = path.resolve(__dirname, '../../../backend/src/Modules/AuditLog/Application/RecordHistorySubjects.php');

/** The quoted kinds of `public const ONE_PER_WORKSPACE = [...]`; none when there is no such constant. */
const onePerWorkspace = (php: string): string[] => {
  const list = /^\s*public const ONE_PER_WORKSPACE = \[([^\]]*)\];/m.exec(php);
  return list === null ? [] : [...list[1]!.matchAll(/'([^']*)'/g)].map((m) => m[1]!);
};

describe('the workspace’s History is answered without an id', () => {
  it('the server’s kinds that need no id are the one the web app asks for without one', () => {
    expect(onePerWorkspace(readFileSync(SOURCE, 'utf8')), MESSAGE).toEqual([ONE_PER_WORKSPACE]);
  });

  it('controls: a source without the list, and one with a second kind, are told from it', () => {
    expect(onePerWorkspace("    public const TYPES = ['tenant_settings'];\n")).toEqual([]);
    expect(onePerWorkspace("    // public const ONE_PER_WORKSPACE = ['tenant_settings'];\n")).toEqual([]);
    expect(onePerWorkspace("    public const ONE_PER_WORKSPACE = ['tenant_settings', 'tenant'];\n")).toEqual(['tenant_settings', 'tenant']);
    expect(onePerWorkspace("    public const ONE_PER_WORKSPACE = [\n        'tenant_settings',\n    ];\n")).toEqual([ONE_PER_WORKSPACE]);
  });
});
