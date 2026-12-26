<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Application;

use App\Modules\Inventory\Application\Contract\ManagedItem;
use App\Modules\Inventory\Application\Contract\ManagedItemsSql;
use App\Modules\Inventory\Application\Contract\ReorderStock;
use App\Platform\Tenancy\CurrentTenant;
use App\Platform\Tenancy\TenantContext;
use Doctrine\ORM\EntityManagerInterface;

/**
 * The one implementation of {@see ReorderStock} (remaining-ops G3-C1). Like {@see PickableStockReader} it reads
 * `storage_location` and `warehouse`, tables `Modules\Warehouses` owns — the accepted A-2 residual the stock readers carry —
 * and it reads them through that reader's fragment, never a copy. Runs as `erp_app` under RLS on every table.
 */
final readonly class ReorderStockReader implements ReorderStock
{
    /** S1 (design §2.3), in the contract. Public here so the plan test explains the statement this reader issues. */
    public const MANAGED_ITEMS = ManagedItemsSql::STATEMENT;

    public function __construct(
        private TenantContext $tenants,
        private CurrentTenant $tenant,
    ) {
    }

    public function managedItems(): array
    {
        return $this->tenants->run($this->tenant->tenantId(), static function (EntityManagerInterface $em): array {
            $items = [];
            foreach ($em->getConnection()->fetchAllAssociative(self::MANAGED_ITEMS) as $row) {
                $items[] = new ManagedItem(
                    (string) $row['id'],
                    (string) $row['sku'],
                    (string) $row['name'],
                    (string) $row['unit_of_measure_code'],
                    (string) $row['reorder_point'],
                    (string) $row['reorder_quantity'],
                    null === $row['supplier_id'] ? null : (string) $row['supplier_id'],
                    // A sum of numeric(19,6) is scale 6 but unbounded in width; rendered here, never cast in SQL (a cast to
                    // numeric(19,6) could overflow and 500). No pickable stock is zero.
                    bcadd(null === $row['on_hand'] ? '0' : (string) $row['on_hand'], '0', 6),
                );
            }

            return $items;
        });
    }

    public function tenantHasItems(): bool
    {
        return $this->tenants->run($this->tenant->tenantId(), static fn (EntityManagerInterface $em): bool =>
            false !== $em->getConnection()->fetchOne('SELECT 1 FROM inventory_item LIMIT 1'));
    }
}
