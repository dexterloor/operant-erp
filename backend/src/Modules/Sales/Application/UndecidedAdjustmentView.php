<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * **One credit given without a return that a return line still has to be compared with** (`undecided_adjustments[]`; BK-70):
 * one open pair of the return line and a credit note line on the same order line of the shipment. It leaves the list once
 * its units are recorded as the same goods or as different ones. Served ONLY to an `invoice.view` holder, as
 * {@see AdjustmentDecisionView} is; the whole list is ABSENT otherwise.
 *
 * - `id`: the credit note line's own id, as `CreditNote.lines[].id`. `CreateAdjustmentDecision` takes it as
 *   `credit_note_line_id`. One credit note can credit two locations of one order line, so its number names no entry.
 * - `reason`: one of `CreditNoteWriter::ADJUST_REASONS`.
 * - `shipped_from`: the location the credited units left from, which may not be where the returned ones did.
 * - `quantity_at_most`: the smaller of the two open quantities, numeric(19,6), above zero: the most that can be recorded as
 *   the same goods. Not to be added up: one credit can be listed under two lines.
 * - `quantity_at_least`: `provenOverlap` for this pair, numeric(19,6), given that the earlier records are true. Above zero, a
 *   `distinct` is refused. It is about this pair alone: with other pairs, decided or not, a `distinct` can still be refused
 *   at `0.000000` (G-114).
 */
final readonly class UndecidedAdjustmentView
{
    public function __construct(
        public string $id,
        #[SerializedName('credit_note')]
        public CreditNoteNumberRef $creditNote,
        public string $reason,
        #[SerializedName('shipped_from')]
        public SalesLocationRef $shippedFrom,
        #[SerializedName('quantity_at_most')]
        public string $quantityAtMost,
        #[SerializedName('quantity_at_least')]
        public string $quantityAtLeast,
    ) {
    }
}
