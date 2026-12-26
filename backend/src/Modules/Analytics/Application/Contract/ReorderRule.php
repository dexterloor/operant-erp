<?php

declare(strict_types=1);

namespace App\Modules\Analytics\Application\Contract;

/**
 * **When an item is due to be reordered, and how much to buy** (owner ruling RO-R1 (c): the stored reorder point, net of open
 * purchase-order supply). Pure calculation, written once: `ReorderSuggester` uses it for the API and Ask's reorder tool for its
 * answer, so the two can't give one person different figures.
 *
 * ```
 * projected = on hand + on order
 * due       iff projected <= max(point, 0)                                  ("at or below", F-4 step 1)
 * suggested = max(max(quantity, 0), max(point, 0) - projected, minimum order)
 * ```
 *
 * A stored value ≤ 0 is unset (F-L3), so a suggestion is never negative. The minimum order comes only from the catalogue entry of
 * a live preferred supplier; the caller passes null otherwise. Every quantity is a decimal string at scale 6, never a float.
 */
final class ReorderRule
{
    public const SCALE = 6;

    public static function isDue(string $onHand, string $onOrder, string $reorderPoint): bool
    {
        return bccomp(self::projected($onHand, $onOrder), self::positive($reorderPoint), self::SCALE) <= 0;
    }

    public static function suggestedQuantity(string $onHand, string $onOrder, string $reorderPoint, string $reorderQuantity, ?string $minimumOrder): string
    {
        $suggested = self::max(self::positive($reorderQuantity), bcsub(self::positive($reorderPoint), self::projected($onHand, $onOrder), self::SCALE));

        return null === $minimumOrder ? $suggested : self::max($suggested, $minimumOrder);
    }

    /** A quantity as it is shown: scale 6, and 0 for none. A database sum is rendered here, never cast in SQL, where it could overflow. */
    public static function quantity(?string $value): string
    {
        return bcadd($value ?? '0', '0', self::SCALE);
    }

    private static function projected(string $onHand, string $onOrder): string
    {
        return bcadd($onHand, $onOrder, self::SCALE);
    }

    private static function positive(string $value): string
    {
        return 1 === bccomp($value, '0', self::SCALE) ? self::quantity($value) : self::quantity(null);
    }

    private static function max(string $a, string $b): string
    {
        return self::quantity(bccomp($a, $b, self::SCALE) >= 0 ? $a : $b);
    }
}
