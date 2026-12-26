<?php

declare(strict_types=1);

namespace App\Modules\Purchasing\Application;

use App\Modules\Purchasing\Application\Contract\OpenPurchaseLinesSql;
use App\Modules\Purchasing\Application\Contract\OpenPurchaseSupply;
use App\Platform\Tenancy\CurrentTenant;
use App\Platform\Tenancy\TenantContext;
use Doctrine\ORM\EntityManagerInterface;

/** The one implementation of {@see OpenPurchaseSupply} (remaining-ops G3-C1). As `erp_app`, under RLS. */
final readonly class OpenPurchaseSupplyReader implements OpenPurchaseSupply
{
    /** S2 (design §2.3), in the contract. Public here so the plan test explains the statement this reader issues. */
    public const ON_ORDER = OpenPurchaseLinesSql::ON_ORDER;

    public function __construct(
        private TenantContext $tenants,
        private CurrentTenant $tenant,
    ) {
    }

    public function onOrderByItem(): array
    {
        return $this->tenants->run($this->tenant->tenantId(), static function (EntityManagerInterface $em): array {
            $supply = [];
            foreach ($em->getConnection()->fetchAllAssociative(self::ON_ORDER) as $row) {
                $quantity = bcadd((string) $row['on_order'], '0', 6);
                if (1 === bccomp($quantity, '0', 6)) {
                    $supply[(string) $row['item']] = $quantity;
                }
            }

            return $supply;
        });
    }
}
