<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskNotice;
use App\Modules\Ai\Application\AskTools;
use App\Modules\AuditLog\Application\Contract\AiPartOutcome;
use App\Modules\UserManagement\Domain\DefaultRoles;
use PHPUnit\Framework\Attributes\Test;

/** Who may ask what, and that a refusal says nothing it shouldn't. */
final class AskAnswererTest extends AskToolTestCase
{
    /**
     * With any one of a lookup's codes missing, the topic is refused, the code is named, and nothing is read.
     *
     * *Mutation:* take a code out of the lookup's list → red.
     */
    #[Test]
    public function eachPermissionIsNeededAndARefusalReadsNothing(): void
    {
        $needed = [
            'items_to_reorder' => ['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view', 'supplier_product.view'],
            'purchases_on_the_way' => ['purchase_order.view'],
        ];
        $arguments = ['items_to_reorder' => [], 'purchases_on_the_way' => ['due' => 'any']];

        foreach ($needed as $tool => $codes) {
            self::assertSame($codes, AskTools::definitions()[$tool]->permissions);
            foreach ($codes as $missing) {
                $this->actAs(self::TENANT_A, array_values(array_diff($codes, [$missing])));
                $block = null;
                $sent = $this->sentWhile(function () use (&$block, $tool, $arguments): void {
                    $block = $this->askOne('?', self::call($tool, $arguments[$tool]));
                });
                self::assertSame([AskNotice::NotAllowed, AiPartOutcome::NotAllowed, $missing, null, $tool, []], [$block?->notice, $block?->part->outcome, $block?->part->deniedPermission, $block?->part->rowCount, $block?->part->tool, $block?->rows], $missing);
                self::assertSame([], $sent, 'A refused topic read something.');
            }
            $this->actAs(self::TENANT_A, $codes);
            self::assertSame(AskNotice::NothingMatches, $this->askOne('?', self::call($tool, $arguments[$tool]))->notice, 'Control: with every code it is answered.');
        }

        $this->actAs(self::TENANT_A, ['ai_assistant.use']);
        self::assertSame('forecast.view', $this->askOne('?', self::call('items_to_reorder'))->part->deniedPermission, 'The first missing code in byte order is the one named. Permission to use Ask is not permission to read.');
    }

    /**
     * A supplier filter without `supplier.view` is refused, not dropped, before anything is read, and the whole answer is the same
     * for a real name and an invented one.
     *
     * *Mutations:* drop the filter; look the supplier up first → red.
     */
    #[Test]
    public function aFilterThePersonMayNotUseIsRefusedWithoutAHint(): void
    {
        $this->seedSupplier(self::TENANT_A, 'Northwind');
        $this->actAs(self::TENANT_A, ['purchase_order.view', 'inventory_item.view']);
        $blocks = [];
        $sent = $this->sentWhile(function () use (&$blocks): void {
            foreach (['Northwind', 'Nosuchwind'] as $typed) {
                $blocks[] = $this->askOne('Is '.$typed.' late?', self::call('purchases_on_the_way', ['supplier' => $typed, 'due' => 'late']));
            }
        });

        self::assertSame([AskNotice::NotAllowed, 'supplier.view', ['due' => 'late']], [$blocks[0]->notice, $blocks[0]->part->deniedPermission, $blocks[0]->part->listedFilters]);
        self::assertEquals($blocks[0], $blocks[1]);
        self::assertStringNotContainsStringIgnoringCase('wind', serialize($blocks));
        self::assertSame([], $sent);

        $this->actAs(self::TENANT_A, ['inventory_item.view']);
        self::assertSame('purchase_order.view', $this->askOne('Is Northwind late?', self::call('purchases_on_the_way', ['supplier' => 'Northwind', 'due' => 'late']))->part->deniedPermission, 'The lookup\'s own code comes first.');
        self::assertSame('purchase_order.view', $this->askOne('What is late?', self::call('purchases_on_the_way', ['supplier' => 'Invented', 'due' => 'late']))->part->deniedPermission, 'Permission is checked before the arguments.');
    }

    /** What each default role can ask, as the design promised. */
    #[Test]
    public function whatEachDefaultRoleMayAsk(): void
    {
        $answers = [];
        foreach (DefaultRoles::all() as $role => $codes) {
            $this->actAs(self::TENANT_A, $codes);
            [$reorder, $coming] = $this->ask('?', self::call('items_to_reorder'), self::call('purchases_on_the_way', ['due' => 'any']));
            $answers[$role] = [AskNotice::NotAllowed !== $reorder->notice, AskNotice::NotAllowed !== $coming->notice, $coming->suppliersHidden];
        }
        ksort($answers);

        self::assertSame([
            'admin' => [true, true, false],
            'buyer' => [true, true, false],
            'finance' => [false, false, false],
            'owner' => [true, true, false],
            'purchasing_manager' => [true, true, false],
            'sales_rep' => [false, false, false],
            'viewer' => [false, false, false],
            'warehouse_operator' => [false, true, true],
        ], $answers);
    }

    #[Test]
    public function oneTopicCanBeRefusedWhileTheOtherIsAnswered(): void
    {
        $this->onTheWay('PO-900001', $this->seedSupplier(self::TENANT_A, 'Northwind'), $this->seedWarehouse(self::TENANT_A), $this->seedItem(self::TENANT_A, 'P-1'), -1);
        $this->actAs(self::TENANT_A, ['purchase_order.view']);
        [$reorder, $late] = $this->ask('What do I reorder, and what is late?', self::call('items_to_reorder'), self::call('purchases_on_the_way', ['due' => 'late']));

        self::assertSame([AiPartOutcome::NotAllowed, []], [$reorder->part->outcome, $reorder->rows]);
        self::assertSame([AiPartOutcome::Answered, ['PO-900001']], [$late->part->outcome, array_column($late->rows, 'orderNumber')]);
    }

    /** Nothing is read for a question that isn't about something Ask can look up, whoever asks. */
    #[Test]
    public function whatCannotBeAnsweredReadsNothing(): void
    {
        $this->actAs(self::TENANT_A);
        $late = self::call('purchases_on_the_way', ['due' => 'late']);
        $cases = [
            [AskNotice::NotCovered, AiPartOutcome::NotCovered, 'cannot_answer', ['reason' => 'money'], [self::call('cannot_answer', ['reason' => 'money'])]],
            [AskNotice::OneOrTwoAtATime, AiPartOutcome::NotCovered, null, [], [$late, self::call('purchases_on_the_way', ['due' => 'any']), self::call('items_to_reorder')]],
            [AskNotice::OneOrTwoAtATime, AiPartOutcome::NotCovered, null, [], []],
            [AskNotice::NotUnderstood, AiPartOutcome::Unclear, null, [], [self::call('sales_to_ship')]],
            [AskNotice::NotUnderstood, AiPartOutcome::Unclear, 'purchases_on_the_way', [], [self::call('purchases_on_the_way', ['due' => 'northwind'])]],
            [AskNotice::NameNotInQuestion, AiPartOutcome::Unclear, 'items_to_reorder', [], [self::call('items_to_reorder', ['supplier' => 'Northwind'])]],
        ];
        foreach ($cases as [$notice, $outcome, $tool, $listed, $calls]) {
            $block = null;
            $sent = $this->sentWhile(function () use (&$block, $calls): void {
                [$block] = $this->ask('What is late?', ...$calls);
            });
            self::assertSame([$notice, $outcome, $tool, $listed, [], null, []], [$block?->notice, $block?->part->outcome, $block?->part->tool, $block?->part->listedFilters, $block?->part->typedFilters, $block?->part->rowCount, $sent], $notice->name);
        }
    }
}
