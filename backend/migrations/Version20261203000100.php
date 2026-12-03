<?php

declare(strict_types=1);

namespace DoctrineMigrations;

use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

/**
 * **"Has this draft ever had a line that is now deleted?" gets an index** (BK-36, 2026-12-03;
 * `docs/design/bk7-bk36/recommendation.md` Revision 1 — FINAL item 3, option (a); `red.md` M-3 and FL-2).
 *
 * `UpdatePurchaseOrder` refuses moving a draft to another supplier once the draft has had a line, live or deleted
 * (`PurchaseOrderWriter::SUPPLIER_FIXED_RULE`). It asks in two probes: live lines first, served by `purchase_order_line_unique`
 * (partial on `deleted_at IS NULL`), then — only if none — deleted lines, served by this index. No shipped index leads with
 * `(tenant_id, purchase_order_id)` over deleted rows, so without it the second probe reads the workspace's whole line table:
 * measured as `erp_app` under forced RLS after ANALYZE, 171,430 seeded lines, a parallel sequential scan
 * (`docs/session13/bk36-bk7-build-progress.md`). Partial on deleted rows only, so it stays small.
 * `SchemaQueryPlanTest::theSupplierMoveLineProbesUseTheirPartialIndexes` pins both probes' plans and this index's predicate.
 *
 * Plain `CREATE INDEX` in a transactional migration, `Version20261110000100`'s precedent: no real-volume tenant exists; a
 * hosted deployment at volume would use `CONCURRENTLY` with `isTransactional(): false` (trigger: the first non-demo tenant,
 * unmechanised). No grant. The ORM mirror is on `PurchaseOrderLine` (`DoctrineMappingTest`).
 */
final class Version20261203000100 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'BK-36: index an order\'s deleted lines by order';
    }

    public function up(Schema $schema): void
    {
        $this->addSql('CREATE INDEX purchase_order_line_tenant_order_deleted_idx ON purchase_order_line (tenant_id, purchase_order_id) WHERE deleted_at IS NOT NULL');
    }

    public function down(Schema $schema): void
    {
        $this->addSql('DROP INDEX purchase_order_line_tenant_order_deleted_idx');
    }
}
