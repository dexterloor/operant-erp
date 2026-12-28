import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALLOW_SHARED_NAME } from '@/lib/api/customers';

// Customers C-2b T-10 (b4-architecture.md Revision 13 R13-1 Fails-if 9): the switch's name in `lib/api/customers.ts` is a
// boolean QUERY parameter declared on exactly the create, update and restore of a customer and of a supplier in the committed
// contract (`contracts/openapi.json`, BK-47), and the value the web app sends is `true`.

const OPENAPI = path.resolve(__dirname, '../../../contracts/openapi.json');

interface Parameter {
  name?: string;
  in?: string;
  required?: boolean;
  schema?: { type?: string };
}

function operationsDeclaring(name: string): { opId: string; param: Parameter }[] {
  const spec = JSON.parse(readFileSync(OPENAPI, 'utf8')) as { paths: Record<string, Record<string, { operationId?: string; parameters?: Parameter[] }>> };
  const found: { opId: string; param: Parameter }[] = [];
  for (const item of Object.values(spec.paths)) {
    for (const op of Object.values(item)) {
      if (typeof op !== 'object' || op === null || !Array.isArray(op.parameters)) continue;
      for (const p of op.parameters) if (p.name === name) found.push({ opId: op.operationId ?? '?', param: p });
    }
  }
  return found.sort((a, b) => a.opId.localeCompare(b.opId));
}

describe('contract — the shared-name switch (R13-1 Fails-if 9)', () => {
  it('names a boolean, optional query parameter on exactly the create, update and restore of a customer and of a supplier; the value sent is true', () => {
    const got = operationsDeclaring(ALLOW_SHARED_NAME.name);
    // Control: the set is not empty (a renamed constant finds nothing and fails here, not vacuously).
    expect(got.length).toBeGreaterThan(0);
    expect(got.map((g) => g.opId)).toEqual(['CreateCustomer', 'CreateSupplier', 'RestoreCustomer', 'RestoreSupplier', 'UpdateCustomer', 'UpdateSupplier']);
    for (const g of got) {
      expect(g.param.in, g.opId).toBe('query');
      expect(g.param.schema?.type, g.opId).toBe('boolean');
      expect(g.param.required ?? false, g.opId).toBe(false);
    }
    expect(ALLOW_SHARED_NAME.value).toBe('true');
  });
});
