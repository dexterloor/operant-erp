<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use App\Modules\AuditLog\Application\Contract\AiQuestionResult;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/** What may be recorded about a question. Typed words passed off as a code would never be cleared, and would reach the trail. */
final class AiQuestionPartTest extends TestCase
{
    /** @param array<string, mixed> $part */
    #[Test]
    #[DataProvider('refused')]
    public function aPartThatDoesNotHoldTogetherIsRefused(array $part): void
    {
        $this->expectException(\InvalidArgumentException::class);
        new AiQuestionPart(...$part);
    }

    /** @return iterable<string, array{array<string, mixed>}> */
    public static function refused(): iterable
    {
        $unclear = ['outcome' => AiPartOutcome::Unclear];
        yield 'typed words as a listed value' => [$unclear + ['listedFilters' => ['supplier' => 'Northwind Traders']]];
        yield 'typed words as a filter\'s name' => [$unclear + ['typedFilters' => ['Northwind Traders' => 'x']]];
        yield 'typed words as a tool' => [$unclear + ['tool' => 'delete everything']];
        yield 'a code that ends in a line break' => [$unclear + ['tool' => "item_stock\n"]];
        yield 'one filter in both kinds' => [$unclear + ['listedFilters' => ['due' => 'late'], 'typedFilters' => ['due' => 'late']]];
        yield 'an empty typed filter' => [$unclear + ['typedFilters' => ['supplier' => '']]];
        yield 'a typed filter that is too long' => [$unclear + ['typedFilters' => ['supplier' => str_repeat('é', 101)]]];
        yield 'a typed filter with a null character' => [$unclear + ['typedFilters' => ['supplier' => "Northwind\0"]]];
        yield 'a typed filter that isn\'t text' => [$unclear + ['typedFilters' => ['supplier' => "\xff"]]];
        yield 'an answer with no count' => [['outcome' => AiPartOutcome::Answered]];
        yield 'an answer of no rows' => [['outcome' => AiPartOutcome::Answered, 'rowCount' => 0]];
        yield 'nothing found, yet counted' => [['outcome' => AiPartOutcome::NothingFound, 'rowCount' => 1]];
        yield 'nothing read, yet counted' => [['outcome' => AiPartOutcome::NotCovered, 'rowCount' => 0]];
        yield 'nothing read, yet cut off' => [$unclear + ['cutOff' => true]];
        yield 'refused without a code' => [['outcome' => AiPartOutcome::NotAllowed]];
        yield 'a code without a refusal' => [['outcome' => AiPartOutcome::Answered, 'rowCount' => 1, 'deniedPermission' => 'invoice.view']];
        yield 'a refusal that isn\'t a permission' => [['outcome' => AiPartOutcome::NotAllowed, 'deniedPermission' => 'invoices']];
    }

    #[Test]
    public function aTypedFilterMayHoldAHundredCharacters(): void
    {
        self::assertSame(100, mb_strlen((new AiQuestionPart(AiPartOutcome::Unclear, typedFilters: ['supplier' => str_repeat('é', 100)]))->typedFilters['supplier']));
    }

    #[Test]
    #[DataProvider('impossibleResults')]
    public function aFinishedQuestionHasOneOrTwoPartsAndNoNegativeCost(int $parts, int $cost): void
    {
        $this->expectException(\InvalidArgumentException::class);
        AiQuestionResult::finished('a-model', 1, 1, $cost, ...array_fill(0, $parts, new AiQuestionPart(AiPartOutcome::Unclear)));
    }

    /** @return iterable<string, array{int, int}> */
    public static function impossibleResults(): iterable
    {
        yield 'no part' => [0, 1];
        yield 'three parts' => [3, 1];
        yield 'a negative cost' => [1, -1];
    }
}
