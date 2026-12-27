<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskParameter;
use App\Modules\Ai\Application\AskStatement;
use App\Modules\Ai\Application\AskTools;
use App\Modules\Ai\Application\BoundValue;
use App\Modules\Ai\Application\Tool\ItemStock;
use App\Modules\Ai\Application\Tool\ItemsToReorder;
use App\Modules\Ai\Application\Tool\PurchaseRow;
use App\Modules\Ai\Application\Tool\PurchasesOnTheWay;
use App\Modules\Ai\Application\Tool\ReorderRow;
use App\Modules\Ai\Application\Tool\SalesRow;
use App\Modules\Ai\Application\Tool\SalesToShip;
use App\Modules\Ai\Application\Tool\StockRow;
use App\Modules\AuditLog\Application\Contract\AiQuestionPart;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/** The list of lookups: what the model is told, what each may take, and what each may give back. */
final class AskToolsTest extends TestCase
{
    private const CLASSES = [
        ItemsToReorder::NAME => ItemsToReorder::class,
        ItemStock::NAME => ItemStock::class,
        PurchasesOnTheWay::NAME => PurchasesOnTheWay::class,
        SalesToShip::NAME => SalesToShip::class,
    ];

    /**
     * What was measured is what ships: the same names, descriptions and arguments that the trial sent, in the same order.
     *
     * *Mutation:* change one word of a description → red.
     */
    #[Test]
    public function theModelIsToldWhatTheTrialTold(): void
    {
        /** @var array{tools: list<array{type: string, function: array<string, mixed>}>} $file */
        $file = json_decode((string) file_get_contents(\dirname(__DIR__).'/Fixtures/ai/tools.json'), true, 512, \JSON_THROW_ON_ERROR);
        $measured = array_map(static fn (array $tool): array => ['type' => $tool['type'], 'function' => $tool['function']], $file['tools']);

        self::assertCount(5, $measured);
        self::assertEquals($measured, AskTools::schemas());
        self::assertSame(['items_to_reorder', 'item_stock', 'purchases_on_the_way', 'sales_to_ship', 'cannot_answer'], array_keys(AskTools::definitions()));
        self::assertSame(array_values(array_diff(array_keys(AskTools::definitions()), ['cannot_answer'])), array_keys(self::CLASSES), 'The checks below look at every lookup.');
        foreach (AskTools::definitions() as $name => $tool) {
            self::assertSame($name, $tool->name);
        }
    }

    /**
     * AI-3: a lookup takes an int, a bool, an enum, or text marked `#[BoundValue]`, and exactly the arguments the model is told of.
     *
     * *Mutation:* remove `#[BoundValue]` from a parameter → red.
     */
    #[Test]
    public function aLookupTakesOnlyFixedValuesAndMarkedText(): void
    {
        foreach (self::CLASSES as $name => $class) {
            $told = AskTools::definitions()[$name]->parametersByName();
            $takes = [];
            foreach ((new \ReflectionMethod($class, 'rows'))->getParameters() as $parameter) {
                $type = $parameter->getType();
                self::assertInstanceOf(\ReflectionNamedType::class, $type, $class.'::$'.$parameter->getName());
                $marked = [] !== $parameter->getAttributes(BoundValue::class);
                $takes[$parameter->getName()] = true;
                if ('string' === $type->getName()) {
                    self::assertTrue($marked, $class.'::$'.$parameter->getName().' is text and isn\'t marked as a bound value.');
                    self::assertFalse($told[$parameter->getName()]->isListed());
                } else {
                    self::assertTrue(enum_exists($type->getName()) || \in_array($type->getName(), ['int', 'bool'], true), $class.'::$'.$parameter->getName());
                    self::assertSame($type->getName(), get_debug_type(array_values($told[$parameter->getName()]->values)[0] ?? null));
                }
            }
            ksort($told);
            ksort($takes);
            self::assertSame(array_keys($told), array_keys($takes), $class);
        }
    }

    /** Every lookup with a permission of its own lists its codes in byte order, which is the order they are checked in. */
    #[Test]
    public function permissionsAreCheckedInByteOrder(): void
    {
        foreach (AskTools::definitions() as $name => $tool) {
            $sorted = $tool->permissions;
            sort($sorted, \SORT_STRING);
            self::assertSame($sorted, $tool->permissions, $name);
            self::assertSame([] === $tool->statements, [] === $tool->permissions, $name.' reads without a permission, or needs one to read nothing.');
        }
    }

    /** A statement that no lookup lists would be missing from every other check of what a lookup reads. */
    #[Test]
    public function everyStatementBelongsToALookup(): void
    {
        $listed = [];
        foreach (AskTools::definitions() as $tool) {
            foreach ($tool->statements as $statement) {
                $listed[$statement->name] = true;
            }
        }
        foreach (AskStatement::cases() as $statement) {
            self::assertArrayHasKey($statement->name, $listed);
        }
    }

    /**
     * What a row can hold, by name. A column that is only an input (a bin, a minimum order, an archived date) must not come back
     * under another name.
     *
     * *Mutations:* add `minimumOrder` to `ReorderRow`; add `locations` to `StockRow` → red.
     */
    #[Test]
    public function aRowHoldsOnlyWhatWasRuled(): void
    {
        $fields = static fn (string $class): array => array_map(static fn (\ReflectionProperty $property): string => $property->getName(), (new \ReflectionClass($class))->getProperties());

        self::assertSame(['sku', 'itemName', 'unit', 'onHandPickable', 'onOrder', 'reorderPoint', 'reorderQuantity', 'suggestedQuantity', 'preferredSupplier', 'leadTimeDays'], $fields(ReorderRow::class));
        self::assertSame(['orderNumber', 'status', 'supplier', 'warehouse', 'orderedDay', 'expectedDay', 'daysLate', 'sku', 'itemName', 'quantityOutstanding', 'unit'], $fields(PurchaseRow::class));
        self::assertSame(['sku', 'itemName', 'unit', 'warehouse', 'onHand'], $fields(StockRow::class));
        self::assertSame(['orderNumber', 'status', 'customerCode', 'customer', 'warehouse', 'sku', 'itemName', 'quantityOutstanding', 'unit'], $fields(SalesRow::class));
    }

    #[Test]
    public function typedTextIsAsLongAsTheRecordAllows(): void
    {
        self::assertSame(AiQuestionPart::TYPED_FILTER_MAX_LENGTH, AskParameter::TEXT_MAX_LENGTH);
    }
}
