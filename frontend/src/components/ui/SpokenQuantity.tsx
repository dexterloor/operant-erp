import { unitSpoken } from '@/copy/units';
import { renderQuantity } from '@/lib/format/quantity';

/**
 * A served quantity with its unit, said once for everyone (R15-4). QR-2's rendering, a space, then the unit code shown on
 * screen but hidden from assistive technology, and the unit's spoken word read in its place. Nothing is computed:
 * `served` is the server's decimal string and `unit` its unit code. Every page that shows a quantity with its unit uses
 * this; a hand-written copy of the markup elsewhere is red.
 */
export function SpokenQuantity({ served, unit }: { served: string; unit: string }) {
  return (
    <>
      {renderQuantity(served)} <span aria-hidden="true">{unit}</span>
      <span className="visually-hidden">{unitSpoken(unit)}</span>
    </>
  );
}
