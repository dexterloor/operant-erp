import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HISTORY_PARTS } from '@/lib/audit/load';

// A customer's History is asked for with its contacts and addresses (G-53). The published API says only that the parameter exists, not
// which kinds of row it brings, and a row of a kind the web app doesn't accept fails the whole page. The server's list says which, so
// it is read here from the backend source and held equal to the web app's.

const MESSAGE = 'The web app asks for a History with its parts, and accepts their rows. The backend’s PARTS must be in main first, and hold the same kinds (G-53).';
const SOURCE = path.resolve(__dirname, '../../../backend/src/Modules/AuditLog/Application/RecordHistorySubjects.php');

/**
 * The keys of `public const PARTS = [...]`: each kind of record (indented 8 spaces) with its parts (12), sorted; `{}` when there is no
 * such constant. Only a quoted word that opens a list counts, so a part's column name isn't taken for a part.
 */
const partsIn = (php: string): Record<string, string[]> => {
  const list = /^ {4}public const PARTS = \[\n([\s\S]*?)^ {4}\];/m.exec(php)?.[1] ?? '';
  const parts: Record<string, string[]> = {};
  let kind = '';
  for (const [, indent, word] of list.matchAll(/^( {8}| {12})'([^']+)' => \[/gm)) {
    if (indent!.length === 8) {
      kind = word!;
      parts[kind] = [];
    } else parts[kind]?.push(word!);
  }
  for (const kinds of Object.values(parts)) kinds.sort();
  return parts;
};

const PARTS = [
  '    public const PARTS = [',
  "        'customer' => [",
  "            'customer_address' => ['customer_id', AuditEvent::CUSTOMER_ADDRESS_DELETED],",
  "            'customer_contact' => ['customer_id', AuditEvent::CUSTOMER_CONTACT_DELETED],",
  '        ],',
  '    ];',
  '',
];
/** Kinds the server gives parts for whose page has no History yet. A page that gets one takes its kind out of here. */
const NO_PAGE_YET = { supplier: ['supplier_product'] };
const CUSTOMER = { customer: ['customer_address', 'customer_contact'] };

describe('a History is asked for with the parts the server knows', () => {
  // Plants (`HISTORY_PARTS`): leave a part out → red; add one → red.
  it('the server’s kinds and their parts are the web app’s, neither more nor fewer', () => {
    expect(Object.keys(NO_PAGE_YET).filter((kind) => kind in HISTORY_PARTS)).toEqual([]);
    const ours = Object.fromEntries(Object.entries(HISTORY_PARTS).map(([kind, parts]) => [kind, [...parts].sort()]));
    expect(partsIn(readFileSync(SOURCE, 'utf8')), MESSAGE).toEqual({ ...ours, ...NO_PAGE_YET });
  });

  it('controls: the list is read as written; none, and a commented-out one, are empty', () => {
    expect(partsIn(PARTS.join('\n'))).toEqual(CUSTOMER);
    expect(partsIn("    public const TYPES = ['customer', 'customer_contact'];\n")).toEqual({});
    expect(partsIn(PARTS.map((line) => (line === '' ? line : `    // ${line.trim()}`)).join('\n'))).toEqual({});
  });

  it('controls: another part and another kind of record are seen, and a column is never taken for a part', () => {
    const more = [...PARTS.slice(0, 4), "            'customer_note' => ['customer_id', AuditEvent::CUSTOMER_NOTE_DELETED],", '        ],', "        'supplier' => [", "            'supplier_product' => ['supplier_id', AuditEvent::SUPPLIER_PRODUCT_DELETED],", '        ],', '    ];', ''];
    expect(partsIn(more.join('\n'))).toEqual({ customer: ['customer_address', 'customer_contact', 'customer_note'], supplier: ['supplier_product'] });
    expect(JSON.stringify(partsIn(more.join('\n')))).not.toContain('_id');
  });
});
