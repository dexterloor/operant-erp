<?php

declare(strict_types=1);

namespace App\Modules\Inventory\Application\Port\Purchasing;

use Doctrine\ORM\EntityManagerInterface;

/**
 * **How many open purchase orders still have some of an item to receive** (BK-62). `DeleteItem`
 * (`ItemWriter::archive()`) asks it; **Purchasing answers it**, because only Purchasing may read its order tables (A-2).
 * It is not {@see ItemPurchaseLines}'s question: that one is about the item's unit and counts any line, deleted ones
 * included.
 *
 * Call it inside your own tenancy transaction (the implementation refuses at nesting level 0 or with no tenant set,
 * `PartyPortTenancyGuardTest`: its answer FAILS OPEN — outside one, RLS hides every row, the answer is zero, and an item an
 * open order still needs would be deleted), AFTER taking `ItemWriter::DELETE_LOCK` on the item: every new line reads the
 * item `FOR KEY SHARE`, so this later statement sees everything committed and nothing new can arrive. **The answerer locks
 * nothing**: one plain statement, no write.
 */
interface ItemOpenPurchaseOrders
{
    /**
     * The live, open orders with a live line that names the item and is not complete. An order counts once, however many of
     * its lines name the item.
     *
     * @param string $itemId canonical RFC 4122
     */
    public function openOrdersInside(EntityManagerInterface $em, string $itemId): OpenPurchaseOrders;
}
