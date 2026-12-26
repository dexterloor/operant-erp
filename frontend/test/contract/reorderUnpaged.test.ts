import { describe, expect, it } from 'vitest';
// @ts-expect-error — plain ESM script without type declarations
import { readInputs } from '../../scripts/api-surface-lib.mjs';

// Overview O-2 test 5 (overview-o2-build-brief.md §10): Overview reads the reorder list as one whole answer and counts it, and the
// new purchase order started from it reads it the same way. The loader refuses an answer that says there is more, so a list that
// gains pages would show an error on both. This goes red first.

const PAGED =
  "The reorder list now has pages. Overview, and the new purchase order started from it, each read it as one whole answer. Change both first (G-60). When both can page, remove this test and `OwedAmendmentTripwireTest`'s check in the same commit.";

interface Operation {
  operationId?: string;
  parameters?: { name: string; in: string }[];
}
interface Contract {
  paths: Record<string, Record<string, Operation>>;
}

const operationOf = (contract: Contract, operationId: string): Operation => {
  const found = Object.values(contract.paths)
    .flatMap((path) => Object.values(path))
    .find((o) => o.operationId === operationId);
  if (found === undefined) throw new Error(`${operationId} is not in the contract.`);
  return found;
};
const queryParameters = (contract: Contract, operationId: string): string[] => (operationOf(contract, operationId).parameters ?? []).filter((p) => p.in === 'query').map((p) => p.name);

const { openapi } = readInputs() as { openapi: Contract };

describe('the reorder list has no pages (test 5)', () => {
  it('ListReorderSuggestions declares no query parameter', () => {
    expect(queryParameters(openapi, 'ListReorderSuggestions'), PAGED).toEqual([]);
  });

  it('positive controls: a paged list shows its parameters, and so does one planted on the reorder list', () => {
    expect(queryParameters(openapi, 'ListItems')).toContain('limit');
    const planted = structuredClone(openapi);
    operationOf(planted, 'ListReorderSuggestions').parameters = [{ name: 'limit', in: 'query' }];
    expect(queryParameters(planted, 'ListReorderSuggestions')).toEqual(['limit']);
  });
});
