<?php

declare(strict_types=1);

namespace App\Tests\Api;

use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-40: `purchase_order.version` moves on every change to the order or a line, whoever writes it.**
 *
 * The database moves it (`Version20261223000100`), so what is checked here is the two triggers, against domains read from
 * the server: every column of both tables, and every table that points at an order. Fixture writes run as the owner, in the
 * order's workspace. What an approval does with the number is `PurchaseOrderApprovalVersionTest`'s.
 */
final class PurchaseOrderVersionTest extends PurchaseOrderTestCase
{
    /** Columns of `purchase_order` whose change is not driven, each with its reason. */
    private const ORDER_COLUMNS_NOT_DRIVEN = [
        'id' => 'the row\'s identity; its lines and receipts reference it',
        'tenant_id' => 'the workspace; row security refuses moving a row out of it',
        'version' => 'the number itself: aVersionAStatementSetsIsOverridden',
        'updated_at' => 'must NOT move it: asserted beside the recipes',
    ];

    /** The same for `purchase_order_line`. */
    private const LINE_COLUMNS_NOT_DRIVEN = [
        'id' => 'the row\'s identity',
        'tenant_id' => 'the workspace; row security refuses moving a row out of it',
        'updated_at' => 'must NOT move it: asserted beside the recipes',
    ];

    /**
     * T-1, the order half: the domain is `pg_attribute`, so a column added later with no recipe here is red.
     *
     * The order has no line, so nothing but the order's own trigger can move the number.
     */
    #[Test]
    public function everyColumnOfAnOrderMovesTheVersion(): void
    {
        $other = $this->seedDraft(self::TENANT_A, self::freshNumber('PO'));
        $person = $this->seedPrincipal(self::TENANT_A, []);
        $recipes = [
            'order_number' => ['?', [self::freshNumber('PO')]],
            'supplier_id' => ['?::uuid', [$other['supplier']]],
            'warehouse_id' => ['?::uuid', [$other['warehouse']]],
            'created_by_user_id' => ['?::uuid', [$person]],
            'status' => ["'cancelled'", []],
            'currency_code' => ["'GBP'", []],
            'total_amount' => ['12.5', []],
            'ordered_at' => ['now()', []],
            'expected_at' => ["'2026-05-01T00:00:00Z'", []],
            'created_at' => ["created_at - interval '1 day'", []],
            'deleted_at' => ['now()', []],
            'idempotency_key' => ['?', [hash('sha256', 'another key')]],
            'request_digest' => ['?', [hash('sha256', 'another digest')]],
        ];
        self::assertDomain('purchase_order', $recipes, self::ORDER_COLUMNS_NOT_DRIVEN, $this->columnsOf('purchase_order'));

        $still = [];
        foreach ($recipes as $column => [$expression, $params]) {
            $order = $this->seedDraft(self::TENANT_A, self::freshNumber('PO'))['order'];
            $before = $this->versionOf($order);
            $this->executeAsOwnerForTenant(self::TENANT_A,
                "UPDATE purchase_order SET $column = $expression WHERE id = ?::uuid", [...$params, $order]);
            if ($this->versionOf($order) <= $before) {
                $still[] = $column;
            }
        }
        self::assertSame([], $still, 'A change to these columns of purchase_order did not move its version.');

        $order = $other['order'];
        $before = $this->versionOf($order);
        $this->executeAsOwnerForTenant(self::TENANT_A,
            "UPDATE purchase_order SET updated_at = updated_at + interval '1 day' WHERE id = ?::uuid", [$order]);
        self::assertSame($before, $this->versionOf($order), 'updated_at alone moved the version: a save that changes nothing would refuse an approval.');
    }

    /**
     * T-1, the line half, and the insert and the hard delete no `src/` path issues. Moving a line to another order moves
     * **both** orders.
     */
    #[Test]
    public function everyColumnOfALineMovesItsOrdersVersion(): void
    {
        $other = $this->seedDraft(self::TENANT_A, self::freshNumber('PO'));
        $recipes = [
            'purchase_order_id' => ['?::uuid', [$other['order']]],
            'inventory_item_id' => ['?::uuid', [$other['item']]],
            'line_number' => ['7', []],
            'quantity_ordered' => ['11', []],
            'quantity_received' => ['1', []],
            'unit_cost' => ['3', []],
            'lead_time_days' => ['8', []],
            'created_at' => ["created_at - interval '1 day'", []],
            'deleted_at' => ['now()', []],
            'idempotency_key' => ['?', [hash('sha256', 'another key')]],
            'request_digest' => ['?', [hash('sha256', 'another digest')]],
        ];
        self::assertDomain('purchase_order_line', $recipes, self::LINE_COLUMNS_NOT_DRIVEN, $this->columnsOf('purchase_order_line'));

        $still = [];
        $otherBefore = $this->versionOf($other['order']);
        foreach ($recipes as $column => [$expression, $params]) {
            [$order, $line] = $this->orderWithAKeyedLine();
            $before = $this->versionOf($order);
            $this->executeAsOwnerForTenant(self::TENANT_A,
                "UPDATE purchase_order_line SET $column = $expression WHERE id = ?::uuid", [...$params, $line]);
            if ($this->versionOf($order) <= $before) {
                $still[] = $column;
            }
        }
        self::assertSame([], $still, 'A change to these columns of purchase_order_line did not move its order\'s version.');
        self::assertGreaterThan($otherBefore, $this->versionOf($other['order']), 'The order a line was moved TO kept its version.');

        $draft = $this->seedDraft(self::TENANT_A, self::freshNumber('PO'));
        $before = $this->versionOf($draft['order']);
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $inserted = $this->versionOf($draft['order']);
        self::assertGreaterThan($before, $inserted, 'Adding a line did not move the version.');

        $this->executeAsOwnerForTenant(self::TENANT_A,
            "UPDATE purchase_order_line SET updated_at = updated_at + interval '1 day' WHERE id = ?::uuid", [$line]);
        self::assertSame($inserted, $this->versionOf($draft['order']), 'A line\'s updated_at alone moved the version.');

        $this->executeAsOwnerForTenant(self::TENANT_A, 'DELETE FROM purchase_order_line WHERE id = ?::uuid', [$line]);
        self::assertGreaterThan($inserted, $this->versionOf($draft['order']), 'Hard-deleting a line did not move the version.');
    }

    /** T-2: a new table that points at an order must be decided: does its content belong to what an approver reads? */
    #[Test]
    public function everyTableThatPointsAtAnOrderIsDecided(): void
    {
        $decided = [
            'goods_receipt' => 'exempt: a receipt exists only once its order is approved',
            'purchase_order_line' => 'moves the version: purchase_order_line_moves_order_version',
        ];

        self::assertSame(array_keys($decided), $this->owner()->fetchFirstColumn(<<<'SQL'
            SELECT DISTINCT c.relname
              FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
             WHERE k.contype = 'f' AND k.confrelid = 'purchase_order'::regclass
             ORDER BY 1
            SQL), 'A table points at purchase_order and nobody has decided whether a change to it moves the order\'s version.');
    }

    /** T-3: both triggers, their exact events, on every row and column, unconditional and enabled. */
    #[Test]
    public function bothTriggersAreInPlaceAndEnabled(): void
    {
        $rows = $this->owner()->fetchAllAssociative(<<<'SQL'
            SELECT t.tgname AS name, c.relname AS on_table, p.proname AS calls, t.tgtype::int AS type,
                   t.tgenabled::text AS enabled, t.tgattr::text AS columns, t.tgqual IS NULL AS unconditional
              FROM pg_trigger t
              JOIN pg_class c ON c.oid = t.tgrelid
              JOIN pg_proc p ON p.oid = t.tgfoid
             WHERE NOT t.tgisinternal
               AND p.proname IN ('purchase_order_version_moves', 'purchase_order_line_moves_order_version')
             ORDER BY t.tgname
            SQL);

        // pg_trigger.tgtype: 1 = each row, 2 = before, 4 = insert, 8 = delete, 16 = update.
        self::assertSame([
            ['name' => 'purchase_order_line_moves_order_version', 'on_table' => 'purchase_order_line',
                'calls' => 'purchase_order_line_moves_order_version', 'type' => 1 + 4 + 8 + 16,
                'enabled' => 'O', 'columns' => '', 'unconditional' => true],
            ['name' => 'purchase_order_version_moves', 'on_table' => 'purchase_order',
                'calls' => 'purchase_order_version_moves', 'type' => 1 + 2 + 16,
                'enabled' => 'O', 'columns' => '', 'unconditional' => true],
        ], $rows);
    }

    /** T-12: pressing Save without a change, or sending an empty PATCH, must not refuse a colleague's approval. */
    #[Test]
    public function aSaveThatChangesNothingDoesNotMoveTheVersion(): void
    {
        $draft = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $order = '/purchase-orders/'.$draft['order'];
        $header = ['supplier_id' => $draft['supplier'], 'warehouse_id' => $draft['warehouse'], 'expected_at' => '2026-05-01T00:00:00+00:00'];
        $values = ['quantity' => '10', 'unit_cost' => '2.5'];

        // The first saves settle what the fixture left open: no expected date, and a total of 0.
        $this->patch($order, $header);
        $this->patch($order.'/lines/'.$line, $values);
        $settled = $this->versionOf($draft['order']);

        foreach ([[$order, $header], [$order, []], [$order.'/lines/'.$line, $values], [$order.'/lines/'.$line, []]] as [$path, $body]) {
            $this->patch($path, $body);
            self::assertSame($settled, $this->versionOf($draft['order']),
                'PATCH '.$path.' with '.json_encode($body).' changed nothing and moved the version.');
        }

        // The control: the same path with a changed value does move it.
        $this->patch($order.'/lines/'.$line, ['quantity' => '11']);
        self::assertGreaterThan($settled, $this->versionOf($draft['order']));
    }

    /** T-13: a line write moves its own order and no other, in this workspace or another. */
    #[Test]
    public function aLineWriteLeavesOtherOrdersAlone(): void
    {
        $mine = $this->seedDraft(self::TENANT_A, 'PO-000001');
        $neighbour = $this->seedDraft(self::TENANT_A, 'PO-000002');
        $theirs = $this->seedDraft(self::TENANT_B, 'PO-000001');
        $before = [$this->versionOf($neighbour['order']), $this->versionOf($theirs['order'], self::TENANT_B)];
        $mineBefore = $this->versionOf($mine['order']);

        $this->seedLine(self::TENANT_A, $mine['order'], $mine['item']);

        self::assertGreaterThan($mineBefore, $this->versionOf($mine['order']));
        self::assertSame($before, [$this->versionOf($neighbour['order']), $this->versionOf($theirs['order'], self::TENANT_B)]);
    }

    /** T-14: a statement that names the column, as the application's own role, still gets the next number. */
    #[Test]
    public function aVersionAStatementSetsIsOverridden(): void
    {
        $order = $this->seedDraft(self::TENANT_A, 'PO-000001')['order'];
        $before = $this->versionOf($order);

        $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em): int|string => $em->getConnection()
            ->executeStatement('UPDATE purchase_order SET version = 99 WHERE id = ?::uuid', [$order]));

        self::assertSame($before + 1, $this->versionOf($order));
    }

    /**
     * @param array<string, mixed>  $recipes
     * @param array<string, string> $notDriven
     * @param list<string>          $columns
     */
    private static function assertDomain(string $table, array $recipes, array $notDriven, array $columns): void
    {
        $accounted = [...array_keys($recipes), ...array_keys($notDriven)];
        sort($accounted);
        self::assertSame($columns, $accounted,
            "A column of $table has neither a recipe here nor a reason not to be driven, or one listed here is gone.");
    }

    /** @return list<string> */
    private function columnsOf(string $table): array
    {
        $columns = $this->owner()->fetchFirstColumn(
            'SELECT attname FROM pg_attribute WHERE attrelid = ?::regclass AND attnum > 0 AND NOT attisdropped', [$table]);
        sort($columns);

        return $columns;
    }

    private function versionOf(string $order, string $tenant = self::TENANT_A): int
    {
        $rows = $this->fetchAsOwnerForTenant($tenant, 'SELECT version FROM purchase_order WHERE id = ?::uuid', [$order]);
        self::assertCount(1, $rows);

        return (int) $rows[0]['version'];
    }

    /**
     * A draft with one line that carries a retry key and digest, so each of the two can be changed on its own
     * (`purchase_order_line_request_digest_with_key` allows both or neither).
     *
     * @return array{string, string} the order, its line
     */
    private function orderWithAKeyedLine(): array
    {
        $draft = $this->seedDraft(self::TENANT_A, self::freshNumber('PO'));
        $line = $this->seedLine(self::TENANT_A, $draft['order'], $draft['item']);
        $this->executeAsOwnerForTenant(self::TENANT_A,
            'UPDATE purchase_order_line SET idempotency_key = ?, request_digest = ? WHERE id = ?::uuid',
            [hash('sha256', 'key '.$line), hash('sha256', 'digest '.$line), $line]);

        return [$draft['order'], $line];
    }

    /** @param array<string, string> $body */
    private function patch(string $path, array $body): void
    {
        $this->send('PATCH', $path, $body, ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }
}
