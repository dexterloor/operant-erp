<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-66: `sales_order.version` moves on every change to the order or a line, whoever writes it.** The sales twin of
 * {@see PurchaseOrderVersionTest}.
 *
 * The database moves it (`Version20261223000200`), so what is checked here is the two triggers, against domains read from
 * the server: every column of both tables, and every table that points at an order. Fixture writes run as the owner, in the
 * order's workspace.
 */
final class SalesOrderVersionTest extends PurchaseOrderTestCase
{
    use InvoiceFixtures;

    /** Columns of `sales_order` whose change is not driven, each with its reason. */
    private const ORDER_COLUMNS_NOT_DRIVEN = [
        'id' => 'the row\'s identity; its lines, shipments and invoices reference it',
        'tenant_id' => 'the workspace; row security refuses moving a row out of it',
        'version' => 'the number itself: aVersionAStatementSetsIsOverridden',
        'updated_at' => 'must NOT move it: asserted beside the recipes',
    ];

    /** The same for `sales_order_line`. */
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
        $other = $this->draft();
        $person = $this->seedPrincipal(self::TENANT_A, []);
        $recipes = [
            'order_number' => ['?', [self::freshNumber('SO')]],
            'customer_id' => ['?::uuid', [$other['customer']]],
            'warehouse_id' => ['?::uuid', [$other['warehouse']]],
            'created_by_user_id' => ['?::uuid', [$person]],
            'status' => ["'cancelled'", []],
            'currency_code' => ["'GBP'", []],
            'total_amount' => ['12.5', []],
            'ordered_at' => ['now()', []],
            'ship_to_line' => ["'4 Ropergate'", []],
            'ship_to_city' => ["'Pontefract'", []],
            'ship_to_postal_code' => ["'WF8 1LE'", []],
            'ship_to_country_code' => ["(SELECT code FROM country WHERE code <> 'GB' ORDER BY code LIMIT 1)", []],
            'created_at' => ["created_at - interval '1 day'", []],
            'deleted_at' => ['now()', []],
            'idempotency_key' => ['?', [hash('sha256', 'another key')]],
            'request_digest' => ['?', [hash('sha256', 'another digest')]],
        ];
        self::assertDomain('sales_order', $recipes, self::ORDER_COLUMNS_NOT_DRIVEN, $this->columnsOf('sales_order'));

        $still = [];
        foreach ($recipes as $column => [$expression, $params]) {
            $order = $this->draft()['order'];
            $before = $this->versionOf($order);
            $this->executeAsOwnerForTenant(self::TENANT_A,
                "UPDATE sales_order SET $column = $expression WHERE id = ?::uuid", [...$params, $order]);
            if ($this->versionOf($order) <= $before) {
                $still[] = $column;
            }
        }
        self::assertSame([], $still, 'A change to these columns of sales_order did not move its version.');

        $order = $other['order'];
        $before = $this->versionOf($order);
        $this->executeAsOwnerForTenant(self::TENANT_A,
            "UPDATE sales_order SET updated_at = updated_at + interval '1 day' WHERE id = ?::uuid", [$order]);
        self::assertSame($before, $this->versionOf($order), 'updated_at alone moved the version: a save that changes nothing would refuse a confirmation.');
    }

    /**
     * T-1, the line half, and the insert and the hard delete no `src/` path issues. Moving a line to another order moves
     * **both** orders.
     */
    #[Test]
    public function everyColumnOfALineMovesItsOrdersVersion(): void
    {
        $other = $this->draft();
        $recipes = [
            'sales_order_id' => ['?::uuid', [$other['order']]],
            'inventory_item_id' => ['?::uuid', [$other['item']]],
            'line_number' => ['7', []],
            'quantity' => ['11', []],
            'quantity_fulfilled' => ['1', []],
            'unit_price' => ['3', []],
            'created_at' => ["created_at - interval '1 day'", []],
            'deleted_at' => ['now()', []],
            'idempotency_key' => ['?', [hash('sha256', 'another key')]],
            'request_digest' => ['?', [hash('sha256', 'another digest')]],
        ];
        self::assertDomain('sales_order_line', $recipes, self::LINE_COLUMNS_NOT_DRIVEN, $this->columnsOf('sales_order_line'));

        $still = [];
        $otherBefore = $this->versionOf($other['order']);
        foreach ($recipes as $column => [$expression, $params]) {
            [$order, $line] = $this->orderWithAKeyedLine();
            $before = $this->versionOf($order);
            $this->executeAsOwnerForTenant(self::TENANT_A,
                "UPDATE sales_order_line SET $column = $expression WHERE id = ?::uuid", [...$params, $line]);
            if ($this->versionOf($order) <= $before) {
                $still[] = $column;
            }
        }
        self::assertSame([], $still, 'A change to these columns of sales_order_line did not move its order\'s version.');
        self::assertGreaterThan($otherBefore, $this->versionOf($other['order']), 'The order a line was moved TO kept its version.');

        $draft = $this->draft();
        $before = $this->versionOf($draft['order']);
        $line = $this->seedSalesOrderLine(self::TENANT_A, $draft['order'], $draft['item']);
        $inserted = $this->versionOf($draft['order']);
        self::assertGreaterThan($before, $inserted, 'Adding a line did not move the version.');

        $this->executeAsOwnerForTenant(self::TENANT_A,
            "UPDATE sales_order_line SET updated_at = updated_at + interval '1 day' WHERE id = ?::uuid", [$line]);
        self::assertSame($inserted, $this->versionOf($draft['order']), 'A line\'s updated_at alone moved the version.');

        $this->executeAsOwnerForTenant(self::TENANT_A, 'DELETE FROM sales_order_line WHERE id = ?::uuid', [$line]);
        self::assertGreaterThan($inserted, $this->versionOf($draft['order']), 'Hard-deleting a line did not move the version.');
    }

    /** T-2: a new table that points at an order must be decided: does its content belong to what a person confirming reads? */
    #[Test]
    public function everyTableThatPointsAtAnOrderIsDecided(): void
    {
        $decided = [
            'fulfilment' => 'exempt: it exists only once the order is confirmed; its effect on the order is quantity_fulfilled, which moves it',
            'invoice' => 'exempt: it bills a shipment and changes nothing on the order',
            'sales_order_line' => 'moves the version: sales_order_line_moves_order_version',
        ];

        self::assertSame(array_keys($decided), $this->owner()->fetchFirstColumn(<<<'SQL'
            SELECT DISTINCT c.relname
              FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
             WHERE k.contype = 'f' AND k.confrelid = 'sales_order'::regclass
             ORDER BY 1
            SQL), 'A table points at sales_order and nobody has decided whether a change to it moves the order\'s version.');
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
               AND p.proname IN ('sales_order_version_moves', 'sales_order_line_moves_order_version')
             ORDER BY t.tgname
            SQL);

        // pg_trigger.tgtype: 1 = each row, 2 = before, 4 = insert, 8 = delete, 16 = update.
        self::assertSame([
            ['name' => 'sales_order_line_moves_order_version', 'on_table' => 'sales_order_line',
                'calls' => 'sales_order_line_moves_order_version', 'type' => 1 + 4 + 8 + 16,
                'enabled' => 'O', 'columns' => '', 'unconditional' => true],
            ['name' => 'sales_order_version_moves', 'on_table' => 'sales_order',
                'calls' => 'sales_order_version_moves', 'type' => 1 + 2 + 16,
                'enabled' => 'O', 'columns' => '', 'unconditional' => true],
        ], $rows);
    }

    /** T-12: pressing Save without a change, or sending an empty PATCH, must not refuse a colleague's confirmation. */
    #[Test]
    public function aSaveThatChangesNothingDoesNotMoveTheVersion(): void
    {
        $draft = $this->draft();
        $address = $this->seedCustomerAddress(self::TENANT_A, $draft['customer']);
        $line = $this->seedSalesOrderLine(self::TENANT_A, $draft['order'], $draft['item']);
        $order = '/sales-orders/'.$draft['order'];
        $header = ['customer_id' => $draft['customer'], 'warehouse_id' => $draft['warehouse']];
        $shipTo = ['ship_to_address_id' => $address];
        $values = ['quantity' => '10', 'unit_price' => '2.5'];

        // The first saves settle what the fixture left open: an empty shipping address, and a total of 0.
        $this->patch($order, $shipTo);
        $this->patch($order.'/lines/'.$line, $values);
        $settled = $this->versionOf($draft['order']);

        foreach ([[$order, $header], [$order, $shipTo], [$order, []], [$order.'/lines/'.$line, $values], [$order.'/lines/'.$line, []]] as [$path, $body]) {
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
        $mine = $this->draft();
        $neighbour = $this->draft();
        $theirs = $this->draft(self::TENANT_B);
        $before = [$this->versionOf($neighbour['order']), $this->versionOf($theirs['order'], self::TENANT_B)];
        $mineBefore = $this->versionOf($mine['order']);

        $this->seedSalesOrderLine(self::TENANT_A, $mine['order'], $mine['item']);

        self::assertGreaterThan($mineBefore, $this->versionOf($mine['order']));
        self::assertSame($before, [$this->versionOf($neighbour['order']), $this->versionOf($theirs['order'], self::TENANT_B)]);
    }

    /** T-14: a statement that names the column, as the application's own role, still gets the next number. */
    #[Test]
    public function aVersionAStatementSetsIsOverridden(): void
    {
        $order = $this->draft()['order'];
        $before = $this->versionOf($order);

        $this->tenantContext()->run(self::TENANT_A, static fn (EntityManagerInterface $em): int|string => $em->getConnection()
            ->executeStatement('UPDATE sales_order SET version = 99 WHERE id = ?::uuid', [$order]));

        self::assertSame($before + 1, $this->versionOf($order));
    }

    /**
     * T-16: the second partial shipment leaves the order `partially_fulfilled`, so its own row changes only in
     * `updated_at`. The line's `quantity_fulfilled` moves the number.
     */
    #[Test]
    public function aSecondPartialShipmentStillMovesTheVersion(): void
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'WH two shipments');
        $order = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), null, $warehouse, SalesOrder::STATUS_CONFIRMED, '2026-09-20T10:00:00Z');
        $item = $this->seedItem(self::TENANT_A, 'SKU-TWO-SHIPMENTS');
        $line = $this->seedSalesOrderLine(self::TENANT_A, $order, $item);
        $bin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01');
        $this->insertAsOwnerForTenant(self::TENANT_A,
            'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, 10)',
            [Uuid::v4()->toRfc4122(), self::TENANT_A, $item, $bin]);

        $versions = [$this->versionOf($order)];
        foreach (['3', '2'] as $quantity) {
            $this->send('POST', '/sales-orders/'.$order.'/fulfilments', ['lines' => [
                ['sales_order_line_id' => $line, 'quantity' => $quantity, 'storage_location_id' => $bin],
            ]], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
            self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            self::assertSame([['status' => SalesOrder::STATUS_PARTIALLY_FULFILLED]], $this->fetchAsOwnerForTenant(self::TENANT_A,
                'SELECT status FROM sales_order WHERE id = ?::uuid', [$order]), 'The premise: both shipments leave the same status.');
            $versions[] = $this->versionOf($order);
        }

        self::assertGreaterThan($versions[0], $versions[1], 'The first shipment left the version alone.');
        self::assertGreaterThan($versions[1], $versions[2], 'The second shipment left the version alone.');
    }

    /** T-17: an invoice bills a shipment. It changes nothing on the order, so it leaves the number alone. */
    #[Test]
    public function issuingAnInvoiceLeavesTheVersionAlone(): void
    {
        $shipment = $this->shipped('INVOICED', [['5', '2.0000', '3']]);
        $before = $this->versionOf($shipment['order']);

        $this->issue($shipment['fulfilment']);

        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame($before, $this->versionOf($shipment['order']));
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
        $rows = $this->fetchAsOwnerForTenant($tenant, 'SELECT version FROM sales_order WHERE id = ?::uuid', [$order]);
        self::assertCount(1, $rows);

        return (int) $rows[0]['version'];
    }

    /**
     * A draft with one line that carries a retry key and digest, so each of the two can be changed on its own
     * (`sales_order_line_request_digest_with_key` allows both or neither).
     *
     * @return array{string, string} the order, its line
     */
    private function orderWithAKeyedLine(): array
    {
        $draft = $this->draft();
        $line = $this->seedSalesOrderLine(self::TENANT_A, $draft['order'], $draft['item']);
        $this->executeAsOwnerForTenant(self::TENANT_A,
            'UPDATE sales_order_line SET idempotency_key = ?, request_digest = ? WHERE id = ?::uuid',
            [hash('sha256', 'key '.$line), hash('sha256', 'digest '.$line), $line]);

        return [$draft['order'], $line];
    }

    /**
     * A draft with no line, and an item to put on one.
     *
     * @return array{order: string, customer: string, warehouse: string, item: string}
     */
    private function draft(string $tenant = self::TENANT_A): array
    {
        $number = self::freshNumber('SO');
        $customer = $this->seedCustomer($tenant, 'Customer '.$number);
        $warehouse = $this->seedWarehouse($tenant, 'WH '.$number);

        return [
            'order' => $this->seedSalesOrder($tenant, $number, $customer, $warehouse),
            'customer' => $customer,
            'warehouse' => $warehouse,
            'item' => $this->seedItem($tenant, 'SKU-'.$number),
        ];
    }

    /** @param array<string, string> $body */
    private function patch(string $path, array $body): void
    {
        $this->send('PATCH', $path, $body);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }
}
