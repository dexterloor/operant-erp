<?php

declare(strict_types=1);

namespace App\Modules\Sales\ApiResource;

use ApiPlatform\Metadata\ApiProperty;

/**
 * API-23b — a foreign-key reference is returned expanded as `{id, <display field>}` and never as a bare
 * uuid.
 *
 * The display field is **derived, not chosen per resource**: the referenced table's `name` where it has
 * one, else `code`, else `sku`, else its document number. The one reference this module returns through this
 * class is the sales order's `warehouse`, which resolves to `name` (`Version20260906000100`). It served the
 * customer too until BK-48 (owner ruling Q-1(iii) of 2026-12-02): the customer now carries its code as well,
 * API-23b clause (iii), through the `Application` class `SalesCustomerRef`, served inline. A warehouse stays
 * `{id, name}` by the same ruling, so this class gains no `code`.
 *
 * **It is a third copy of a two-property DTO, and that is a boundary rather than taste.** `deptrac.yaml`
 * does not admit `PurchasingApiResource` or `InventoryApiResource` into `SalesApiResource`'s allowed list,
 * so reaching for Purchasing's identical `NamedReference` is exactly the edge `make deptrac` exists to
 * refuse. Purchasing's own docblock states that cost for the first pair — *"the generated spec therefore
 * carries two components with different names and the same two members"* — and this states it for the
 * second.
 *
 * ---------------------------------------------------------------------------
 * ⚠ Why the name is `SalesNamedReference` and not `NamedReference`
 * ---------------------------------------------------------------------------
 * **It was written as `NamedReference` first and two independent things refused it, neither of them
 * predicted by any plan.**
 *
 *   1. `PurchaseOrderRowLockTest`'s writer scan keys every method by **short class name** and raises
 *      *"Two classes in src/ share the short name in NamedReference::__construct; key the scan by FQCN"* —
 *      a deliberate guard, because two classes merged under one key would make the sales tripwire's empty
 *      result meaningless.
 *   2. API Platform names a schema component after the class's short name (`#/components/schemas/…`,
 *      pinned for `ActorReference` in `OpenApiContractTest:327`), so two `NamedReference` classes would be
 *      two different components competing for one name in the generated spec.
 *
 * **The real fix is one of two things and neither belongs in this commit:** one shared `{id, name}` DTO
 * that every module may import (a `SharedKernel` move, which changes three shipped modules' deptrac
 * entries and the spec's component names), or keying that scan by FQCN (which moves every pin in a
 * tripwire). The name here is the small honest answer, and this paragraph is what stops the next module
 * rediscovering the collision.
 *
 * **PC-12 stays out of this for the reason it stays out of the purchasing one:** expanding a warehouse on a
 * sales order discloses the warehouse's **name**, which `sales_order.view` already implies, and no other
 * warehouse column. (The customer's reference, now `SalesCustomerRef`, discloses its code and
 * name and never `credit_limit`, `payment_terms_days` or anything else `customer.view` gates.)
 *
 * **`created_by` does not come through here, and it is not withheld either** — since B1N-2 was ruled on
 * 2026-09-19 the sales order returns it through **`SalesActorReference`**, a separate class for a reason
 * this one shares: `app_user` has no `name` column, so the display-field chain above finds nothing there
 * and §4.4.3 names `display_name` explicitly. See that class for the ruling and for what its justification
 * is **not** (no SoD control runs over `sales_order`).
 */
final readonly class SalesNamedReference
{
    public function __construct(
        #[ApiProperty(required: true, schema: ['type' => 'string', 'format' => 'uuid'])]
        public string $id,
        #[ApiProperty(required: true)]
        public string $name,
    ) {
    }
}
