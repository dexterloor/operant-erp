<?php

declare(strict_types=1);

namespace App\Tests\Domain;

use App\Modules\Analytics\Application\Contract\ReorderRule;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/** The reorder arithmetic on its own. What the API makes of it is `ReorderSuggestionTest`. */
final class ReorderRuleTest extends TestCase
{
    /** @return iterable<string, array{string, string, string, string, ?string, bool, string}> on hand, on order, point, quantity, minimum order; due, suggested */
    public static function items(): iterable
    {
        yield 'under the point' => ['3.000000', '0.000000', '10.000000', '0.000000', null, true, '7.000000'];
        yield 'at the point' => ['4.000000', '6.000000', '10.000000', '0.000000', null, true, '0.000000'];
        yield 'just over the point' => ['4.000001', '6.000000', '10.000000', '5.000000', null, false, '5.000000'];
        yield 'the usual quantity is more than the shortfall' => ['9.000000', '0.000000', '10.000000', '5.000000', null, true, '5.000000'];
        yield 'the shortfall is more than the usual quantity' => ['1.000000', '0.000000', '10.000000', '5.000000', null, true, '9.000000'];
        yield 'the minimum order is more than both' => ['1.000000', '0.000000', '10.000000', '5.000000', '40.000000', true, '40.000000'];
        yield 'a minimum order that is less' => ['1.000000', '0.000000', '10.000000', '5.000000', '2.000000', true, '9.000000'];
        yield 'no point and no stock' => ['0.000000', '0.000000', '0.000000', '7.000000', null, true, '7.000000'];
        yield 'negative values are unset' => ['0.000000', '0.000000', '-5.000000', '-7.000000', null, true, '0.000000'];
        yield 'more digits than a float holds' => ['0.000001', '0.000000', '1234567890123.000000', '0.000000', null, true, '1234567890122.999999'];
    }

    #[Test]
    #[DataProvider('items')]
    public function whenAndHowMuch(string $onHand, string $onOrder, string $point, string $quantity, ?string $minimum, bool $due, string $suggested): void
    {
        self::assertSame($due, ReorderRule::isDue($onHand, $onOrder, $point));
        self::assertSame($suggested, ReorderRule::suggestedQuantity($onHand, $onOrder, $point, $quantity, $minimum));
    }

    #[Test]
    public function aQuantityHasSixDecimals(): void
    {
        self::assertSame(['0.000000', '7.000000', '12345678901234567890.500000'], array_map(ReorderRule::quantity(...), [null, '7', '12345678901234567890.5']));
    }
}
