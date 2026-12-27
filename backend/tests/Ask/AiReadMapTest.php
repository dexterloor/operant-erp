<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskStatement;
use App\Modules\Ai\Application\AskTools;
use App\Modules\UserManagement\Domain\MarginSources;
use App\Platform\Tenancy\DatabaseRoles;
use App\Platform\Tenancy\SchemaManifest;
use App\Tests\Tenancy\TenancyTestCase;
use Doctrine\DBAL\Exception\DriverException;
use PHPUnit\Framework\AssertionFailedError;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;

/**
 * **`SECURITY_MODEL.md` PC-8's map: every table and column Ask reads, and the permission that allows it.** It is here and not in
 * `src/`, so that a lookup can't widen its own permission. Three things must be equal: this map, what each statement declares, and
 * what PostgreSQL says the statement uses in any clause.
 */
final class AiReadMapTest extends TenancyTestCase
{
    /**
     * SECURITY_MODEL.md PC-8. Adding a table or column here is a SEC decision, written in PC-8 in the same commit.
     *
     * `statements` run for everybody who has the lookup's `codes`. Those under `with` run only for a person who has that code too.
     */
    private const MAP = [
        'items_to_reorder' => [
            'codes' => ['forecast.view', 'inventory_item.view', 'purchase_order.view', 'stock_level.view', 'supplier.view', 'supplier_product.view'],
            'statements' => [
                'ManagedItems' => [
                    'inventory_item' => ['deleted_at', 'id', 'name', 'reorder_point', 'reorder_quantity', 'sku', 'supplier_id', 'tenant_id', 'unit_of_measure_code'],
                    'stock_level' => ['inventory_item_id', 'qty_on_hand', 'storage_location_id', 'tenant_id'],
                    'storage_location' => ['deleted_at', 'id', 'kind', 'tenant_id', 'warehouse_id'],
                    'warehouse' => ['deleted_at', 'id', 'tenant_id'],
                ],
                'OnOrder' => [
                    'purchase_order' => ['deleted_at', 'id', 'status', 'tenant_id'],
                    'purchase_order_line' => ['deleted_at', 'inventory_item_id', 'purchase_order_id', 'quantity_ordered', 'quantity_received', 'tenant_id'],
                ],
                'PreferredSuppliers' => [
                    'supplier' => ['code', 'deleted_at', 'id', 'name', 'tenant_id'],
                    'supplier_product' => ['inventory_item_id', 'lead_time_days', 'min_order_quantity', 'supplier_id', 'tenant_id'],
                ],
                'FindSupplier' => ['supplier' => ['code', 'name']],
            ],
            'with' => [],
        ],
        // The location only leads from the stock to its warehouse: no code, no kind, nothing about it is returned (G-47).
        'item_stock' => [
            'codes' => ['inventory_item.view', 'stock_level.view'],
            'statements' => [
                'ItemStock' => [
                    'inventory_item' => ['deleted_at', 'id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
                    'stock_level' => ['inventory_item_id', 'qty_on_hand', 'storage_location_id', 'tenant_id'],
                    'storage_location' => ['id', 'tenant_id', 'warehouse_id'],
                    'warehouse' => ['id', 'name', 'tenant_id'],
                ],
                'FindItem' => ['inventory_item' => ['name', 'sku']],
            ],
            'with' => [],
        ],
        'purchases_on_the_way' => [
            'codes' => ['purchase_order.view'],
            'statements' => [
                'PurchaseLines' => [
                    'inventory_item' => ['id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
                    'purchase_order' => ['deleted_at', 'expected_at', 'id', 'order_number', 'ordered_at', 'status', 'tenant_id', 'warehouse_id'],
                    'purchase_order_line' => ['deleted_at', 'id', 'inventory_item_id', 'line_number', 'purchase_order_id', 'quantity_ordered', 'quantity_received', 'tenant_id'],
                    'warehouse' => ['id', 'name', 'tenant_id'],
                ],
            ],
            'with' => [
                'supplier.view' => [
                    'PurchaseLinesWithSupplier' => [
                        'inventory_item' => ['id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
                        'purchase_order' => ['deleted_at', 'expected_at', 'id', 'order_number', 'ordered_at', 'status', 'supplier_id', 'tenant_id', 'warehouse_id'],
                        'purchase_order_line' => ['deleted_at', 'id', 'inventory_item_id', 'line_number', 'purchase_order_id', 'quantity_ordered', 'quantity_received', 'tenant_id'],
                        'supplier' => ['code', 'id', 'name', 'tenant_id'],
                        'warehouse' => ['id', 'name', 'tenant_id'],
                    ],
                    'FindSupplier' => ['supplier' => ['code', 'name']],
                ],
                'inventory_item.view' => [
                    'FindItem' => ['inventory_item' => ['name', 'sku']],
                ],
            ],
        ],
        // The two sales tables under this code and no other: not the picking permissions, whose own reads are never a lookup.
        'sales_to_ship' => [
            'codes' => ['sales_order.view'],
            'statements' => [
                'SalesLines' => [
                    'inventory_item' => ['id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
                    'sales_order' => ['deleted_at', 'id', 'order_number', 'ordered_at', 'status', 'tenant_id', 'warehouse_id'],
                    'sales_order_line' => ['deleted_at', 'id', 'inventory_item_id', 'line_number', 'quantity', 'quantity_fulfilled', 'sales_order_id', 'tenant_id'],
                    'warehouse' => ['id', 'name', 'tenant_id'],
                ],
            ],
            'with' => [
                'customer.view' => [
                    'SalesLinesWithCustomer' => [
                        'customer' => ['code', 'id', 'name', 'tenant_id'],
                        'inventory_item' => ['id', 'name', 'sku', 'tenant_id', 'unit_of_measure_code'],
                        'sales_order' => ['customer_id', 'deleted_at', 'id', 'order_number', 'ordered_at', 'status', 'tenant_id', 'warehouse_id'],
                        'sales_order_line' => ['deleted_at', 'id', 'inventory_item_id', 'line_number', 'quantity', 'quantity_fulfilled', 'sales_order_id', 'tenant_id'],
                        'warehouse' => ['id', 'name', 'tenant_id'],
                    ],
                    'FindCustomer' => ['customer' => ['code', 'name']],
                ],
                'inventory_item.view' => [
                    'FindItem' => ['inventory_item' => ['name', 'sku']],
                ],
            ],
        ],
    ];

    /**
     * Every column `erp_ai` can read that says who did something (M-15). None is in the map; a new one must be ruled on.
     *
     * @var list<string>
     */
    private const ACTOR_COLUMNS = [
        'adjustment_decision.recorded_by_user_id', 'credit_note.issued_by_user_id', 'fulfilment.shipped_by_user_id', 'goods_receipt.received_by_user_id',
        'invoice.issued_by_user_id', 'invoice.paid_by_user_id', 'purchase_order.created_by_user_id', 'sales_order.created_by_user_id',
        'sales_return.recorded_by_user_id',
    ];

    /** The tables that hold who may do what. No lookup reads them, and `erp_ai` can't (PC-8). */
    private const PERMISSION_TABLES = ['permission', 'role', 'role_permission', 'user_role'];

    /** @return non-empty-list<string> `table.column`, for the other tests that ask what Ask reads */
    public static function columnsRead(): array
    {
        $columns = [];
        foreach (self::statements() as $tables) {
            foreach ($tables as $table => $names) {
                foreach ($names as $name) {
                    $columns[$table.'.'.$name] = true;
                }
            }
        }
        ksort($columns);
        self::assertNotSame([], $columns);

        return array_keys($columns);
    }

    /** @return iterable<string, array{AskStatement}> */
    public static function cases(): iterable
    {
        foreach (AskStatement::cases() as $statement) {
            yield $statement->name => [$statement];
        }
    }

    /**
     * *Mutations:* `supplier.email` in a WHERE; `po.total_amount` in the select list; `stock_level.qty_reserved` in a sub-select; a
     * column added to the statement and its declaration together → red each time.
     */
    #[Test]
    #[DataProvider('cases')]
    public function aStatementReadsWhatTheMapAllowsAndNothingElse(AskStatement $statement): void
    {
        $mapped = self::statements()[$statement->name] ?? null;
        self::assertNotNull($mapped, $statement->name.' has no entry in the map.');

        self::assertSame($mapped, $statement->reads(), 'The declaration isn\'t the map.');
        self::assertSame($mapped, $this->usedBy($statement->value), 'PostgreSQL says the statement uses something else.');
    }

    /** The question put to PostgreSQL sees a column that is only in a WHERE, a join or a sub-select, and a whole row. */
    #[Test]
    public function theServerNamesEveryColumnWhereverItIsUsed(): void
    {
        self::assertSame(['purchase_order' => ['supplier_id', 'warehouse_id'], 'stock_level' => ['qty_reserved'], 'supplier' => ['code', 'email', 'id']], $this->usedBy(
            "SELECT s.code, (SELECT max(sl.qty_reserved) FROM stock_level sl) AS r FROM supplier s JOIN purchase_order po ON po.supplier_id = s.id WHERE s.email = CAST(:x AS text) ORDER BY po.warehouse_id",
        ));

        foreach (['SELECT s AS everything FROM supplier s', 'SELECT s.code, CAST(s AS text) AS x FROM supplier s', 'SELECT s.code FROM supplier s WHERE CAST(s AS text) IS NOT NULL'] as $statement) {
            $wholeRow = null;
            try {
                $wholeRow = $this->usedBy($statement);
            } catch (AssertionFailedError) {
            }
            self::assertNull($wholeRow, 'A whole row passed: '.$statement);
        }
        self::assertSame(['supplier' => []], array_map(static fn (): array => [], $this->usedBy('SELECT COUNT(*) AS n, min(s.code) AS c FROM supplier s')), 'Control: COUNT(*) is not a whole row.');

        // It also refuses a statement that writes.
        $this->expectExceptionMessageMatches('/data-modifying/');
        $this->usedBy("WITH x AS (INSERT INTO country (code) VALUES ('ZZ') RETURNING code) SELECT code FROM x");
    }

    /** Which codes each lookup needs, and which each statement needs beyond them. *Mutation:* take a code from either → red. */
    #[Test]
    public function eachStatementNeedsTheCodesTheMapGivesIt(): void
    {
        $tools = array_filter(AskTools::definitions(), static fn ($tool): bool => [] !== $tool->statements);
        self::assertSame(array_keys(self::MAP), array_keys($tools));

        foreach (self::MAP as $name => $entry) {
            self::assertSame($entry['codes'], $tools[$name]->permissions);
            $extra = [];
            foreach ($tools[$name]->statements as $statement) {
                $beyond = array_values(array_diff($statement->permissions(), $tools[$name]->permissions));
                self::assertLessThanOrEqual(1, \count($beyond));
                $extra[$beyond[0] ?? ''][] = $statement->name;
            }
            self::assertSame(array_keys($entry['statements']), $extra[''] ?? []);
            unset($extra['']);
            self::assertEquals(array_map(array_keys(...), $entry['with']), $extra);
        }
    }

    /** No money, no request plumbing, nobody's name, and nothing about who may do what. */
    #[Test]
    public function theMapHasNoMoneyNoActorAndNoPermissionTable(): void
    {
        self::assertSame([], array_values(array_intersect(self::columnsRead(), array_keys(MarginSources::columns()))));

        $actors = $this->actorColumns();
        self::assertSame(self::ACTOR_COLUMNS, $actors, 'An actor column was added or removed. SEC rules on it (PC-8, M-15) before it is listed here.');
        self::assertSame([], array_values(array_intersect(self::columnsRead(), $actors)));

        $tables = array_unique(array_map(static fn (string $column): string => explode('.', $column)[0], self::columnsRead()));
        self::assertSame([], array_values(array_intersect($tables, self::PERMISSION_TABLES)));
    }

    /**
     * On the login Ask reads on. `GrantFootprintTest` compares the database with `SchemaManifest`, so it stays green when a table is
     * left out of both the migration and the manifest; this doesn't.
     *
     * *Mutations:* one table left out of both; `GRANT SELECT ON role TO PUBLIC`; a grant on one column → red.
     */
    #[Test]
    #[DataProvider('permissionTables')]
    public function theLoginCannotReadWhoMayDoWhat(string $table): void
    {
        // The application's login reads it, so the refusal below isn't about the table or the statement.
        self::assertIsNumeric($this->app()->fetchOne('SELECT count(*) FROM '.$table));

        $ai = self::getContainer()->get('test.doctrine.dbal.ai_connection');
        self::assertSame(DatabaseRoles::AI, $ai->fetchOne('SELECT current_user'));
        self::assertIsNumeric($ai->fetchOne('SELECT count(*) FROM supplier'), 'Control: this login reads something.');
        // count(*) is allowed to anyone who may read a single column.
        try {
            $ai->fetchOne('SELECT count(*) FROM '.$table);
            self::fail('erp_ai can read '.$table.'.');
        } catch (DriverException $e) {
            self::assertSame('42501', $e->getSQLState());
        }
    }

    /** @return iterable<string, array{string}> */
    public static function permissionTables(): iterable
    {
        foreach (self::PERMISSION_TABLES as $table) {
            yield $table => [$table];
        }
    }

    /**
     * `erp_ai`'s address is in the API because it gives a stolen process nothing new: `erp_app` can read every column `erp_ai` can
     * (`ARCHITECTURE.md` C-3). If this fails, that decision must be made again.
     */
    #[Test]
    public function thisLoginReadsNothingTheApplicationCannot(): void
    {
        $more = $this->owner()->fetchFirstColumn(<<<'SQL'
            SELECT c.relname || '.' || a.attname
              FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
             WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p', 'v', 'm')
               AND has_column_privilege(?, c.oid, a.attnum, 'SELECT') AND NOT has_column_privilege(?, c.oid, a.attnum, 'SELECT')
            SQL, [DatabaseRoles::AI, DatabaseRoles::APP]);
        self::assertSame([], $more);
        self::assertTrue((bool) $this->owner()->fetchOne("SELECT has_table_privilege(?, 'supplier', 'SELECT')", [DatabaseRoles::AI]), 'Control: erp_ai reads something.');
        self::assertContains('supplier', SchemaManifest::allTables());
    }

    /** @return array<string, array<string, list<string>>> statement => table => columns */
    private static function statements(): array
    {
        $statements = [];
        foreach (self::MAP as $entry) {
            foreach ([$entry['statements'], ...array_values($entry['with'])] as $group) {
                foreach ($group as $name => $tables) {
                    self::assertSame($tables, $statements[$name] ?? $tables, 'The map has two answers for '.$name.'.');
                    $statements[$name] = $tables;
                }
            }
        }

        return $statements;
    }

    /**
     * What a statement uses, as PostgreSQL records it for a view. The view never outlives the transaction.
     *
     * @return array<string, list<string>> sorted
     */
    private function usedBy(string $statement): array
    {
        $probe = preg_replace('/(?<!:):[a-z_]+/', 'NULL', $statement);
        $c = $this->owner();
        $c->beginTransaction();
        try {
            $c->executeStatement('CREATE VIEW ask_probe AS '.$probe);
            // A whole row beside a named column leaves no trace in the dependencies, but PostgreSQL prints it as `s.*`.
            self::assertStringNotContainsString('.*', (string) $c->fetchOne("SELECT pg_get_viewdef('ask_probe'::regclass)"), 'The statement uses a whole row.');
            $rows = $c->fetchAllAssociative(<<<'SQL'
                SELECT DISTINCT c.relname, a.attname
                  FROM pg_rewrite r
                  JOIN pg_depend d ON d.classid = 'pg_rewrite'::regclass AND d.objid = r.oid AND d.refclassid = 'pg_class'::regclass
                  JOIN pg_class c ON c.oid = d.refobjid
                  LEFT JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = d.refobjsubid AND a.attnum > 0
                 WHERE r.ev_class = 'ask_probe'::regclass AND c.oid <> r.ev_class
                SQL);
        } finally {
            $c->rollBack();
        }

        $used = [];
        foreach ($rows as ['relname' => $table, 'attname' => $column]) {
            $used[$table] ??= [];
            if (null !== $column) {
                $used[$table][] = $column;
            }
        }
        ksort($used);
        foreach ($used as $table => $columns) {
            self::assertNotSame([], $columns, 'The statement uses '.$table.' as a whole row, so its columns can\'t be named.');
            sort($used[$table]);
        }

        return $used;
    }

    /** @return list<string> `table.column`: each column that points at a person, or is named as if it did */
    private function actorColumns(): array
    {
        return $this->owner()->fetchFirstColumn(<<<'SQL'
            SELECT DISTINCT c.relname || '.' || a.attname AS col
              FROM pg_class c
              JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
              LEFT JOIN pg_constraint k ON k.conrelid = c.oid AND k.contype = 'f' AND k.confrelid = 'app_user'::regclass AND a.attnum = ANY(k.conkey)
             WHERE c.relnamespace = 'public'::regnamespace AND c.relkind IN ('r', 'p') AND NOT c.relispartition
               AND has_column_privilege(?, c.oid, a.attnum, 'SELECT') AND a.attname <> 'tenant_id'
               AND (k.oid IS NOT NULL OR a.attname LIKE '%\_by' OR a.attname LIKE '%\_by\_%')
             ORDER BY 1
            SQL, [DatabaseRoles::AI]);
    }
}
