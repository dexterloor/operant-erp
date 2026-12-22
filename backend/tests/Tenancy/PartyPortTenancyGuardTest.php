<?php

declare(strict_types=1);

namespace App\Tests\Tenancy;

use App\Modules\Inventory\Application\InventoryHeldStock;
use App\Modules\Inventory\Application\Port\Purchasing\ItemPurchaseLines;
use App\Modules\Purchasing\Application\ItemOpenPurchaseOrdersAnswer;
use App\Modules\Purchasing\Application\ItemPurchaseLinesAnswer;
use App\Modules\Purchasing\Application\SupplierOpenPurchaseOrders;
use App\Modules\Purchasing\Application\WarehouseOpenPurchaseOrdersCount;
use App\Modules\Sales\Application\CustomerOpenSalesWork;
use App\Modules\Sales\Application\ItemOpenSalesOrdersAnswer;
use App\Modules\Sales\Application\ItemSalesLinesAnswer;
use App\Modules\Sales\Application\WarehouseOpenSalesOrdersCount;
use App\Modules\Suppliers\Application\ItemCatalogueEntriesAnswer;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **The two party ports refuse to answer outside a tenancy transaction** (`docs/session13/owed-arch-c5.md` follow-up B,
 * condition B, and RED L-5).
 *
 * `SupplierOpenWork` and `CustomerOpenWork` are what stop `DeleteSupplier` / `DeleteCustomer` archiving a party with open
 * work, and their answer FAILS OPEN: outside `TenantContext::run()`, or inside a transaction that set no tenant, RLS's
 * predicate is NULL, every row is hidden, the count is 0, and the archive goes through. Both shipped callers are correct
 * (they run inside `tenants->run`); these tests make the "call it inside your transaction" sentence a refusal. Each port is
 * driven three ways against the real database, as `erp_app`:
 *   1. at nesting level 0 → `\LogicException`;
 *   2. in an open transaction with no `app.tenant_id` → `\LogicException` (L-5: a level-only check misses this);
 *   3. **positive control**, inside `TenantContext::run()` → a number, so the guard does not refuse everything.
 * **Mutations:** delete either guard in either port → its test 1 or 2 is red (the call returns 0 instead of throwing).
 *
 * **Warehouse/location delete-restore C3 (2026-10-20):** `WarehouseHeldStock` (Inventory answers, `InventoryHeldStock`)
 * joins them — it is what stops `DeleteStorageLocation` archiving a location that holds stock (owner Q-1), and it fails
 * open the same way (mutation M19). **C4 (2026-10-20):** its warehouse question and the two open-order ports
 * `DeleteWarehouse` asks (`WarehouseOpenPurchaseOrders`, `WarehouseOpenSalesOrders`) join them, the same three drives each.
 *
 * **Items batch C3 (2026-11-10, BK-24):** Inventory's three unit-in-use ports (`ItemPurchaseLines`, `ItemSalesLines`,
 * `ItemCatalogueEntries`) join them, driven by one provider. They fail open the same way: `false` lets a used item's unit
 * change.
 *
 * **BK-62 (2026-12-22):** the two open-order ports `DeleteItem` asks (`ItemOpenPurchaseOrders`, `ItemOpenSalesOrders`) join
 * them. Zero would let an item an open order still needs be deleted.
 */
final class PartyPortTenancyGuardTest extends TenancyTestCase
{
    #[Test]
    public function theSupplierPortRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('SupplierOpenWork needs the caller\'s open tenancy transaction');
        (new SupplierOpenPurchaseOrders())->openPurchaseOrderCountInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theSupplierPortRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('SupplierOpenWork was called in a transaction with no tenant set');
            (new SupplierOpenPurchaseOrders())->openPurchaseOrderCountInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theSupplierPortAnswersInsideATenancyTransaction(): void
    {
        self::assertSame(0, $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em): int =>
            (new SupplierOpenPurchaseOrders())->openPurchaseOrderCountInside($em, Uuid::v4()->toRfc4122())));
    }

    #[Test]
    public function theCustomerPortRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('CustomerOpenWork needs the caller\'s open tenancy transaction');
        (new CustomerOpenSalesWork())->openWorkInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theCustomerPortRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('CustomerOpenWork was called in a transaction with no tenant set');
            (new CustomerOpenSalesWork())->openWorkInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theCustomerPortAnswersInsideATenancyTransaction(): void
    {
        $count = $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em) =>
            (new CustomerOpenSalesWork())->openWorkInside($em, Uuid::v4()->toRfc4122()));

        self::assertSame([0, 0, 0, 0], [$count->openSalesOrders, $count->unbilledShipments, $count->unpaidInvoices, $count->owedCredits]);
    }

    #[Test]
    public function theWarehouseHeldStockPortRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('WarehouseHeldStock needs the caller\'s open tenancy transaction');
        (new InventoryHeldStock())->stockedLocationCountInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theWarehouseHeldStockPortRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('WarehouseHeldStock was called in a transaction with no tenant set');
            (new InventoryHeldStock())->stockedLocationCountInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theWarehouseHeldStockPortAnswersInsideATenancyTransaction(): void
    {
        $held = $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em) =>
            (new InventoryHeldStock())->stockedLocationCountInside($em, Uuid::v4()->toRfc4122()));

        self::assertSame([0, 0], [$held->stocked, $held->archivedItemStocked]);
    }

    #[Test]
    public function theWarehouseOpenPurchaseOrdersPortRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('WarehouseOpenPurchaseOrders needs the caller\'s open tenancy transaction');
        (new WarehouseOpenPurchaseOrdersCount())->openPurchaseOrderCountInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theWarehouseOpenPurchaseOrdersPortRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('WarehouseOpenPurchaseOrders was called in a transaction with no tenant set');
            (new WarehouseOpenPurchaseOrdersCount())->openPurchaseOrderCountInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theWarehouseOpenPurchaseOrdersPortAnswersInsideATenancyTransaction(): void
    {
        self::assertSame(0, $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em): int =>
            (new WarehouseOpenPurchaseOrdersCount())->openPurchaseOrderCountInside($em, Uuid::v4()->toRfc4122())));
    }

    #[Test]
    public function theWarehouseOpenSalesOrdersPortRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('WarehouseOpenSalesOrders needs the caller\'s open tenancy transaction');
        (new WarehouseOpenSalesOrdersCount())->openSalesOrderCountInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theWarehouseOpenSalesOrdersPortRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('WarehouseOpenSalesOrders was called in a transaction with no tenant set');
            (new WarehouseOpenSalesOrdersCount())->openSalesOrderCountInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theWarehouseOpenSalesOrdersPortAnswersInsideATenancyTransaction(): void
    {
        self::assertSame(0, $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em): int =>
            (new WarehouseOpenSalesOrdersCount())->openSalesOrderCountInside($em, Uuid::v4()->toRfc4122())));
    }

    #[Test]
    public function theWarehouseHeldStockWarehouseQuestionRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('WarehouseHeldStock needs the caller\'s open tenancy transaction');
        (new InventoryHeldStock())->stockedLocationCountInWarehouseInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theWarehouseHeldStockWarehouseQuestionRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('WarehouseHeldStock was called in a transaction with no tenant set');
            (new InventoryHeldStock())->stockedLocationCountInWarehouseInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theWarehouseHeldStockWarehouseQuestionAnswersInsideATenancyTransaction(): void
    {
        $held = $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em) =>
            (new InventoryHeldStock())->stockedLocationCountInWarehouseInside($em, Uuid::v4()->toRfc4122()));

        self::assertSame([0, 0], [$held->stocked, $held->archivedItemStocked]);
    }

    #[Test]
    public function theItemOpenPurchaseOrdersPortRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('ItemOpenPurchaseOrders needs the caller\'s open tenancy transaction');
        (new ItemOpenPurchaseOrdersAnswer())->openOrdersInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theItemOpenPurchaseOrdersPortRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('ItemOpenPurchaseOrders was called in a transaction with no tenant set');
            (new ItemOpenPurchaseOrdersAnswer())->openOrdersInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theItemOpenPurchaseOrdersPortAnswersInsideATenancyTransaction(): void
    {
        $open = $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em) =>
            (new ItemOpenPurchaseOrdersAnswer())->openOrdersInside($em, Uuid::v4()->toRfc4122()));

        self::assertSame([0, []], [$open->count, $open->firstNumbers]);
    }

    #[Test]
    public function theItemOpenSalesOrdersPortRefusesOutsideATransaction(): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage('ItemOpenSalesOrders needs the caller\'s open tenancy transaction');
        (new ItemOpenSalesOrdersAnswer())->openOrdersInside($this->em(), Uuid::v4()->toRfc4122());
    }

    #[Test]
    public function theItemOpenSalesOrdersPortRefusesATransactionWithNoTenant(): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage('ItemOpenSalesOrders was called in a transaction with no tenant set');
            (new ItemOpenSalesOrdersAnswer())->openOrdersInside($em, Uuid::v4()->toRfc4122());
        });
    }

    #[Test]
    public function theItemOpenSalesOrdersPortAnswersInsideATenancyTransaction(): void
    {
        $open = $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em) =>
            (new ItemOpenSalesOrdersAnswer())->openOrdersInside($em, Uuid::v4()->toRfc4122()));

        self::assertSame([0, []], [$open->count, $open->firstNumbers]);
    }

    /**
     * A transaction opened directly on the application connection, never through `TenantContext`, with the tenant setting
     * checked empty first — the state a careless caller would put the port in. Always rolled back.
     *
     * @param callable(EntityManagerInterface): void $work
     */
    private function inATransactionWithNoTenant(callable $work): void
    {
        $em = $this->em();
        $connection = $em->getConnection();
        $connection->beginTransaction();
        try {
            self::assertNull($connection->fetchOne(SupplierOpenPurchaseOrders::TENANT_GUC), 'Precondition: no tenant is set.');
            self::assertSame(1, $connection->getTransactionNestingLevel());
            $work($em);
        } finally {
            $connection->rollBack();
        }
    }
    /** @return iterable<string, array{class-string, string}> */
    public static function unitInUsePorts(): iterable
    {
        yield 'ItemPurchaseLines' => [ItemPurchaseLinesAnswer::class, 'ItemPurchaseLines'];
        yield 'ItemSalesLines' => [ItemSalesLinesAnswer::class, 'ItemSalesLines'];
        yield 'ItemCatalogueEntries' => [ItemCatalogueEntriesAnswer::class, 'ItemCatalogueEntries'];
    }

    /** @param class-string<ItemPurchaseLines> $answer */
    #[Test]
    #[DataProvider('unitInUsePorts')]
    public function aUnitInUsePortRefusesOutsideATransaction(string $answer, string $port): void
    {
        self::assertSame(0, $this->em()->getConnection()->getTransactionNestingLevel(), 'Precondition: no transaction is open.');

        $this->expectException(\LogicException::class);
        $this->expectExceptionMessage($port.' needs the caller\'s open tenancy transaction');
        (new $answer())->namesItemInside($this->em(), Uuid::v4()->toRfc4122());
    }

    /** @param class-string<ItemPurchaseLines> $answer */
    #[Test]
    #[DataProvider('unitInUsePorts')]
    public function aUnitInUsePortRefusesATransactionWithNoTenant(string $answer, string $port): void
    {
        $this->inATransactionWithNoTenant(function (EntityManagerInterface $em) use ($answer, $port): void {
            $this->expectException(\LogicException::class);
            $this->expectExceptionMessage($port.' was called in a transaction with no tenant set');
            (new $answer())->namesItemInside($em, Uuid::v4()->toRfc4122());
        });
    }

    /** @param class-string<ItemPurchaseLines> $answer */
    #[Test]
    #[DataProvider('unitInUsePorts')]
    public function aUnitInUsePortAnswersInsideATenancyTransaction(string $answer, string $port): void
    {
        self::assertFalse($this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em): bool =>
            (new $answer())->namesItemInside($em, Uuid::v4()->toRfc4122())), $port);
    }
}
