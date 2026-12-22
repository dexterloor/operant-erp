<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

use App\Modules\Inventory\Application\Port\Sales\ItemOpenSalesOrders;
use App\Modules\Inventory\Application\Port\Sales\OpenSalesOrders;
use Doctrine\ORM\EntityManagerInterface;

/**
 * **Sales's answer to {@see ItemOpenSalesOrders}** (BK-62): the live `sales_order` rows in an open status with a live
 * line that names the item and still has some of it to ship. The open statuses are {@see
 * WarehouseOpenSalesOrdersCount::OPEN_STATUSES}, the module's one list, bound from the entity's constants (API-15). One
 * statement, inside the caller's transaction; it reads only Sales's tables (A-2), and RLS bounds it to the workspace.
 * **It locks nothing** (W-5, the item row amendment).
 *
 * **By line, not by order** (`PO` TO CONFIRM): a line shipped in full can move no more of the item, so it does not count
 * even while the rest of its order is open. Either item index can serve it, `sales_order_line_tenant_item_idx` (live
 * lines) or `sales_order_line_tenant_item_all_idx` (every line); the plan is measured, not assumed (`DATA`).
 */
final readonly class ItemOpenSalesOrdersAnswer implements ItemOpenSalesOrders
{
    /**
     * Public so a test reads the statement it pins, never a transcription. The window count is taken before `LIMIT`, so it
     * counts every matching order; `EXISTS` counts an order once however many of its lines match. No row means zero.
     */
    public const OPEN = <<<'SQL'
        SELECT so.order_number, count(*) OVER () AS open_orders
          FROM sales_order so
         WHERE so.deleted_at IS NULL AND so.status = ANY(?::text[])
           AND EXISTS (SELECT 1 FROM sales_order_line sol
                        WHERE sol.tenant_id = so.tenant_id AND sol.sales_order_id = so.id
                          AND sol.inventory_item_id = ?::uuid AND sol.deleted_at IS NULL
                          AND sol.quantity_fulfilled < sol.quantity)
         ORDER BY so.order_number LIMIT 3
        SQL;

    /** `SupplierOpenPurchaseOrders::TENANT_GUC`'s reason: the answer FAILS OPEN. Public so the refusal tests name it. */
    public const TENANT_GUC = "SELECT NULLIF(current_setting('app.tenant_id', true), '')";

    public function openOrdersInside(EntityManagerInterface $em, string $itemId): OpenSalesOrders
    {
        self::refuseOutsideATenancyTransaction($em, 'ItemOpenSalesOrders');

        $rows = $em->getConnection()->fetchAllAssociative(self::OPEN, ['{'.implode(',', WarehouseOpenSalesOrdersCount::OPEN_STATUSES).'}', $itemId]);

        return new OpenSalesOrders(
            count: (int) ($rows[0]['open_orders'] ?? 0),
            firstNumbers: array_map(static fn (array $row): string => (string) $row['order_number'], $rows),
        );
    }

    /** The party ports' guard, copied (each module answers for itself; A-2): nesting level 0, then an empty tenant setting. */
    private static function refuseOutsideATenancyTransaction(EntityManagerInterface $em, string $port): void
    {
        // Through the EntityManager, never a typed `Connection` (A-10; the caller's own connection, S-7(b)).
        $connection = $em->getConnection();
        if (0 === $connection->getTransactionNestingLevel()) {
            throw new \LogicException($port.' needs the caller\'s open tenancy transaction: outside one, RLS hides every row and the answer is zero, which lets an item an open order still needs be deleted.');
        }
        $tenant = $connection->fetchOne(self::TENANT_GUC);
        if (null === $tenant || false === $tenant) {
            throw new \LogicException($port.' was called in a transaction with no tenant set: RLS would hide every row and the answer would be zero, which lets an item an open order still needs be deleted.');
        }
    }
}
