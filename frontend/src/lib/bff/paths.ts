import { operation, type SurfaceOperation } from './surface';

// The ONE client-side builder of /bff/api paths (b3b-design.md §3 rule R-A6; RED M-7). Every path parameter must be a
// canonical lowercase UUID before it is encoded, so a bad id fails before any request; `/api/v1/auth/*` never maps.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const API_PREFIX = '/api/v1/';

/** A canonical lowercase UUID: the only form a record id in a path may take. */
export function isRecordId(s: string): boolean {
  return UUID.test(s);
}

type AddressQuery = Readonly<Record<string, string | string[] | undefined>>;
/** The one customer or supplier an address filters a register by: none, one record id, or a value the page can't use. */
export type AddressedParty = { readonly kind: 'none' } | { readonly kind: 'party'; readonly id: string } | { readonly kind: 'invalid' };

/**
 * The party an address names under the served parameter's own name (`customer_id`, `supplier_id`). An empty, repeated or malformed
 * value is `invalid`, and so is a party together with the Archived view, which the server refuses. An invalid one is never read as
 * "no filter": that would show everyone's documents to a person who asked for one party's.
 */
export function addressedParty(query: AddressQuery, name: string): AddressedParty {
  const id = query[name];
  if (id === undefined) return { kind: 'none' };
  if (typeof id !== 'string' || !isRecordId(id) || query.archived === 'true') return { kind: 'invalid' };
  return { kind: 'party', id };
}

/** Tells one party's register from another's, from the whole one and from an unusable address: the page starts a new list when it changes. */
export function partyKey(party: AddressedParty): string {
  return party.kind === 'party' ? `party:${party.id}` : party.kind;
}

/** The browser path of one surface operation. Throws on a missing, extra or malformed parameter. */
export function bffPathFor(op: SurfaceOperation, params: Readonly<Record<string, string>>): string {
  if (!op.template.startsWith(API_PREFIX) || op.template.startsWith(`${API_PREFIX}auth/`)) throw new Error(`${op.template} is not a proxied path.`);
  const given = Object.keys(params);
  if (given.length !== op.pathParams.length || given.some((k) => !op.pathParams.includes(k))) throw new Error(`Wrong parameters for ${op.template}.`);
  let path = op.template;
  for (const name of op.pathParams) {
    const v = params[name];
    if (typeof v !== 'string' || !UUID.test(v)) throw new Error(`Parameter ${name} is not a record id.`);
    path = path.replace(`{${name}}`, encodeURIComponent(v));
  }
  return `/bff/api/${path.slice(API_PREFIX.length)}`;
}

/** The browser path of a wired operation, by operationId. */
export function bffPath(operationId: string, params: Readonly<Record<string, string>> = {}): string {
  return bffPathFor(operation(operationId), params);
}
