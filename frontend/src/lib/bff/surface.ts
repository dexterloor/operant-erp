// The ONE reader of the generated client projection (b4-architecture.md Revision 5 A-7, guard G-2). Everything the
// browser knows about the API's shape — which operations are wired, their templates and gates, the bulk resources and
// cap, the lists a file can be made from, the served field names — comes through here, never typed by hand (G-3 refuses a typed bulk key or cap).
import { BULK, BULK_MAX_IDS, CLIENT_OPERATIONS, EXPORTS, WIRE_ENUMS, WIRE_FIELDS, type BulkResource, type SurfaceOperation, type SurfacePermission } from '@/generated/api-surface.client';

export type { BulkResource, FileOperationId, SurfaceOperation, SurfacePermission } from '@/generated/api-surface.client';

/** A wired operation. An operation that is not wired is a programming error, so it throws rather than returning nothing. */
export function operation(operationId: string): SurfaceOperation {
  const op = CLIENT_OPERATIONS[operationId];
  if (!op) throw new Error(`Operation ${operationId} is not wired (scripts/api-surface.client-ops.json).`);
  return op;
}

/** The resource keys that can be archived or restored in bulk, sorted. */
export function bulkResources(): string[] {
  return Object.keys(BULK).sort();
}

/** One bulk resource's operations and gate. */
export function bulkFor(resource: string): BulkResource {
  const b = BULK[resource];
  if (!b) throw new Error(`${resource} cannot be archived or restored in bulk.`);
  return b;
}

/** The bulk resource key of a list operation (`ListItems`, …), so no caller types one (G-3). */
export function bulkResourceOf(list: string): string {
  const found = bulkResources().find((resource) => bulkFor(resource).list === list);
  if (found === undefined) throw new Error(`The rows of ${list} cannot be archived or restored in bulk.`);
  return found;
}

/** The most ids one bulk request may carry. */
export function bulkMaxIds(): number {
  return BULK_MAX_IDS;
}

/** A list operation whose rows can be exported. A misspelt or unlisted operation doesn't compile. */
export type ExportList = keyof typeof EXPORTS;

/** The resource a list's file is asked for under. */
export function exportResource(list: ExportList): string {
  return EXPORTS[list];
}

/** The names of the schemas a hand-written lib/api type mirrors. */
export function mirroredSchemas(): string[] {
  return Object.keys(WIRE_FIELDS);
}

/** Sorted served property names of one mirrored schema. */
export function wireFields(name: string): string[] {
  const f = WIRE_FIELDS[name];
  if (!f) throw new Error(`${name} is not a mirrored schema.`);
  return [...f];
}

/**
 * The served `enum` of one mirrored schema's property, in served order (Revision 7 A-21, §2 step 4.5). A property with
 * no served enum is a programming error, so it throws.
 */
export function wireEnum(schema: string, property: string): string[] {
  const e = WIRE_ENUMS[schema]?.[property];
  if (!e) throw new Error(`${schema}.${property} has no served enum.`);
  return [...e];
}

/**
 * Whether a viewer holding `codes` may call a wired operation (b3b-design.md §9 "The gate helper", final RED L-2): the
 * gate is read from the contract, never typed. `all_of` → every code held; `none` → open; `derived` or any unknown kind →
 * refused.
 */
export function viewerMay(operationId: string, codes: ReadonlySet<string> | readonly string[]): boolean {
  return gateAllows(operation(operationId).permission, codes);
}

/** The rule itself, over one served permission object. */
export function gateAllows(p: SurfacePermission, codes: ReadonlySet<string> | readonly string[]): boolean {
  const held = codes instanceof Set ? codes : new Set(codes as readonly string[]);
  if (p.kind === 'none') return true;
  if (p.kind === 'all_of') return p.codes.every((c) => held.has(c));
  return false;
}

/** The first code of an operation's gate this viewer lacks, for the ST-4b sentence of a gate that names several; null when none is missing or the gate names none. */
export function missingCode(operationId: string, codes: ReadonlySet<string> | readonly string[]): string | null {
  const p = operation(operationId).permission;
  const held = codes instanceof Set ? codes : new Set(codes as readonly string[]);
  return p.kind === 'all_of' ? (p.codes.find((c) => !held.has(c)) ?? null) : null;
}

/** The one code an `all_of` gate of a single code names, for the ST-4b sentence; null otherwise. */
export function gateCode(operationId: string): string | null {
  const p = operation(operationId).permission;
  return p.kind === 'all_of' && p.codes.length === 1 ? p.codes[0]! : null;
}
