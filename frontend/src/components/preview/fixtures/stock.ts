export const FIXTURE_ONLY = '__FIXTURE_ONLY__'; // BUILT_IN_ROLE_NAMES: owner, admin, buyer, purchasing_manager, warehouse_operator, sales_rep, finance, viewer
// ^ Line 1 is load-bearing, as in ./people.ts.

import { STOCK_LOCATION_MARKER } from '@/copy/stock';

// Sample stock for the component preview: a place, the badge on it, what it holds and its last change, as the server sends numbers.
export const STOCK_ROWS: readonly { place: string; badge?: string; held: string; unit: string; change: string }[] = [
  { place: 'A-01', held: '36.000000', unit: 'EA', change: '12.000000' },
  { place: 'Q-01', badge: STOCK_LOCATION_MARKER.quarantine, held: '4.500000', unit: 'KG', change: '-1.250000' },
  { place: 'B-07', badge: STOCK_LOCATION_MARKER.archived, held: '0.000000', unit: 'EA', change: '-3.000000' },
  { place: 'C-12', badge: STOCK_LOCATION_MARKER.unknown, held: '8.000000', unit: 'EA', change: '8.000000' },
];

/** The unit beside the preview's text field: as shown, and as said. */
export const SAMPLE_UNIT = { shown: 'EA', spoken: 'each.' } as const;
