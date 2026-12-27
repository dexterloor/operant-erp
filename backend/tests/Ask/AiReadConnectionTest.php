<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AiReadConnection;
use App\Modules\Ai\Application\AskDeadline;
use App\Modules\Ai\Application\AskOutOfTime;
use App\Modules\Ai\Application\AskStatement;
use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Platform\Tenancy\DatabaseRoles;
use App\Platform\Tenancy\SchemaManifest;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Driver;
use Doctrine\DBAL\Driver\Connection as DriverConnection;
use Doctrine\DBAL\Exception as DatabaseException;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Clock\MockClock;

/** The one way Ask reads: whose rows, on which login, for how long, and that it can't write. */
final class AiReadConnectionTest extends AskToolTestCase
{
    /**
     * Two workspaces have an item, a supplier and a customer of the same name. Each person sees their own.
     *
     * *Mutation:* leave out `establishOn()` → red.
     */
    #[Test]
    public function eachWorkspaceSeesOnlyItsOwn(): void
    {
        foreach ([self::TENANT_A => '3', self::TENANT_B => '8'] as $tenant => $point) {
            $supplier = $this->seedSupplier($tenant, 'Northwind');
            $same = $this->managedItem('SAME-1', (string) (2 * (int) $point), '1', $supplier, $tenant, 'Same widget');
            $item = $this->seedItem($tenant, 'SAME-2');
            $warehouse = $this->seedWarehouse($tenant, 'Main '.$point);
            $this->onTheWay('PO-90000'.$point, $supplier, $warehouse, $item, tenant: $tenant);
            $this->stock($same, $this->seedStorageLocation($tenant, $warehouse, 'A-01'), $point, $tenant);
            $order = $this->seedSalesOrder($tenant, 'SO-90000'.$point, $this->seedCustomer($tenant, 'Alder'), $warehouse, SalesOrder::STATUS_CONFIRMED, '2026-01-02T10:00:00Z');
            $this->seedSalesOrderLine($tenant, $order, $item);
        }

        foreach ([self::TENANT_A => '3', self::TENANT_B => '8'] as $tenant => $point) {
            $this->actAs($tenant);
            $reorder = $this->askOne('What do I reorder from Northwind?', self::call('items_to_reorder', ['supplier' => 'Northwind']));
            self::assertSame([(2 * (int) $point).'.000000'], array_column($reorder->rows, 'reorderPoint'));
            $coming = $this->askOne('What is coming from Northwind?', self::call('purchases_on_the_way', ['supplier' => 'Northwind', 'due' => 'any']));
            self::assertSame(['PO-90000'.$point], array_column($coming->rows, 'orderNumber'));
            self::assertSame(1, $coming->part->rowCount);
            $stock = $this->askOne('How many of the Same widget are there?', self::call('item_stock', ['item' => 'Same widget']));
            self::assertSame([['Main '.$point => $point.'.000000'], 1, $point.'.000000'], [array_column($stock->rows, 'onHand', 'warehouse'), $stock->part->rowCount, $stock->stock?->onHand]);
            $sales = $this->askOne('What is left for Alder?', self::call('sales_to_ship', ['customer' => 'Alder']));
            self::assertSame([['SO-90000'.$point], 1], [array_column($sales->rows, 'orderNumber'), $sales->part->rowCount]);
        }
    }

    /** The login is `erp_ai`, and what is sent before the statement makes the transaction read-only and short. */
    #[Test]
    public function aStatementRunsReadOnlyWithATimeLimitInThePersonsWorkspace(): void
    {
        $this->actAs(self::TENANT_A);
        $sent = $this->sentWhile(fn () => $this->data()->rows(AskStatement::OnOrder));

        $sent = array_values(array_filter($sent, static fn (string $sql): bool => 1 !== preg_match('/^\W*(BEGIN|START TRANSACTION|COMMIT|ROLLBACK)\W*$/i', $sql)));
        self::assertSame([AiReadConnection::READ_ONLY, AiReadConnection::TIME_LIMIT, "SELECT set_config('app.tenant_id', ?, true)", AskStatement::OnOrder->value], $sent);
        self::assertFalse($this->ai()->isTransactionActive(), 'The transaction was left open.');
        self::assertContains($this->ai()->fetchOne("SELECT current_setting('app.tenant_id', true)"), [null, ''], 'The workspace outlived the statement.');
        self::assertSame(DatabaseRoles::AI, $this->ai()->fetchOne('SELECT current_user'));
        self::assertNotSame('3s', $this->ai()->fetchOne('SHOW statement_timeout'), 'The time limit outlived the statement.');
    }

    /** A statement that waits is cancelled, and the connection can be used again. */
    #[Test]
    public function aSlowStatementIsCancelled(): void
    {
        $this->actAs(self::TENANT_A);
        $blocker = $this->freshOwnerClient();
        $blocker->beginTransaction();
        // Lets go by itself, so that this test fails, and doesn't hang, if the time limit is ever lost.
        $blocker->executeStatement("SET LOCAL idle_in_transaction_session_timeout = '8s'");
        $blocker->executeStatement('LOCK TABLE purchase_order IN ACCESS EXCLUSIVE MODE');
        $started = hrtime(true);
        try {
            $this->data()->rows(AskStatement::OnOrder);
            self::fail('The statement was not cancelled.');
        } catch (DatabaseException $cancelled) {
            self::assertStringContainsString('57014', $cancelled->getMessage());
        } finally {
            $blocker->close();
        }
        $seconds = (hrtime(true) - $started) / 1e9;
        self::assertGreaterThan(2.5, $seconds);
        self::assertLessThan(8.0, $seconds, 'The lock let go before the time limit did.');
        self::assertSame([], $this->data()->rows(AskStatement::OnOrder));
    }

    /**
     * Whatever our code does, the database refuses a write from this login, on every table.
     *
     * *Mutation:* `GRANT INSERT ON warehouse TO erp_ai` → red.
     */
    #[Test]
    public function theLoginCannotWrite(): void
    {
        $tables = SchemaManifest::allTables();
        self::assertGreaterThan(30, \count($tables));
        foreach ($tables as $table) {
            try {
                $this->ai()->executeStatement('INSERT INTO '.$table.' DEFAULT VALUES');
                self::fail('erp_ai wrote to '.$table.'.');
            } catch (DatabaseException $refused) {
                self::assertStringContainsString('42501', $refused->getMessage(), $table);
            }
        }
    }

    /** The last guard: a lookup that forgot a permission gets a failure, not rows, and nothing is sent. */
    #[Test]
    public function aStatementIsNotRunForAPersonWithoutItsPermissions(): void
    {
        foreach (AskStatement::cases() as $statement) {
            foreach ($statement->permissions() as $missing) {
                $this->actAs(self::TENANT_A, array_values(array_diff($statement->permissions(), [$missing])));
                $sent = $this->sentWhile(function () use ($statement, $missing): void {
                    try {
                        $this->data()->rows($statement);
                        self::fail($statement->name.' ran without '.$missing.'.');
                    } catch (\LogicException $refused) {
                        self::assertStringContainsString($missing, $refused->getMessage());
                    }
                });
                self::assertSame([], $sent, $statement->name);
            }
        }
    }

    /**
     * 19 seconds after the question began nothing more is sent; up to then it is. A lookup on its own has no limit.
     *
     * *Mutations:* `>=` for `>`; check only once the transaction is open → red.
     */
    #[Test]
    public function nothingIsSentOnceTheQuestionHasTakenTooLong(): void
    {
        $this->actAs(self::TENANT_A);
        $clock = new MockClock('2026-03-01 12:00:00');
        $deadline = new AskDeadline($clock);
        $clock->sleep(100);
        self::assertSame([], $this->data($deadline)->rows(AskStatement::OnOrder), 'There was a limit before the question began.');

        $deadline->start();
        $clock->sleep(AskDeadline::SECONDS);
        self::assertSame([], $this->data($deadline)->rows(AskStatement::OnOrder));
        $clock->sleep(1);
        $sent = $this->sentWhile(function () use ($deadline): void {
            try {
                $this->data($deadline)->rows(AskStatement::OnOrder);
                self::fail('The statement was sent.');
            } catch (AskOutOfTime) {
            }
        });
        self::assertSame([], $sent);

        // Nor does it wait in line for the connection.
        $driver = $this->createMock(Driver::class);
        $driver->expects(self::never())->method('connect');
        $this->expectException(AskOutOfTime::class);
        (new AiReadConnection(new Connection([], $driver), $this->tenantContext(), $this->identities(), $deadline))->rows(AskStatement::OnOrder);
    }

    /**
     * Getting the connection can take long too, and nothing limits that.
     *
     * *Mutation:* check only before the transaction → red.
     */
    #[Test]
    public function theTimeSpentOpeningTheTransactionCounts(): void
    {
        $this->actAs(self::TENANT_A);
        $clock = new MockClock('2026-03-01 12:00:00');
        $deadline = new AskDeadline($clock);
        $deadline->start();
        $server = $this->createMock(DriverConnection::class);
        $server->method('beginTransaction')->willReturnCallback(static fn () => $clock->sleep(AskDeadline::SECONDS + 1));
        $server->expects(self::never())->method('exec');
        $server->expects(self::never())->method('prepare');
        $server->expects(self::never())->method('query');
        $driver = $this->createStub(Driver::class);
        $driver->method('connect')->willReturn($server);

        $this->expectException(AskOutOfTime::class);
        (new AiReadConnection(new Connection([], $driver), $this->tenantContext(), $this->identities(), $deadline))->rows(AskStatement::OnOrder);
    }

    /** With nobody signed in there is no workspace to read, and an open transaction could be somebody else's. */
    #[Test]
    public function nothingRunsWithoutAPersonOrInsideAnotherTransaction(): void
    {
        $this->actAs(self::TENANT_A);
        $this->ai()->beginTransaction();
        try {
            $this->data()->rows(AskStatement::OnOrder);
            self::fail('The statement joined an open transaction.');
        } catch (\LogicException) {
            self::assertTrue($this->ai()->isTransactionActive(), 'The other transaction was ended.');
        } finally {
            $this->ai()->rollBack();
        }

        $this->actAsNobody();
        $this->expectException(\LogicException::class);
        $this->data()->rows(AskStatement::OnOrder);
    }

    /**
     * When the database can't open a transaction, the failure is passed on and the next read starts afresh.
     *
     * *Mutation:* leave the connection as it is → red: "a transaction is already open".
     */
    #[Test]
    public function aTransactionThatNeverOpenedDoesNotBlockTheNextRead(): void
    {
        $this->actAs(self::TENANT_A);
        $server = $this->createStub(DriverConnection::class);
        $server->method('beginTransaction')->willThrowException(new \RuntimeException('no server'));
        $driver = $this->createStub(Driver::class);
        $driver->method('connect')->willReturn($server);
        $data = new AiReadConnection(new Connection([], $driver), $this->tenantContext(), $this->identities(), new AskDeadline(new MockClock()));

        foreach (['first', 'second'] as $read) {
            try {
                $data->rows(AskStatement::OnOrder);
                self::fail('There was no server.');
            } catch (\RuntimeException $failed) {
                self::assertSame('no server', $failed->getMessage(), 'The '.$read.' read.');
            }
        }
    }

    private function data(?AskDeadline $deadline = null): AiReadConnection
    {
        return new AiReadConnection($this->ai(), $this->tenantContext(), $this->identities(), $deadline ?? new AskDeadline(new MockClock()));
    }

    private function ai(): Connection
    {
        $ai = self::getContainer()->get('test.doctrine.dbal.ai_connection');
        \assert($ai instanceof Connection);

        return $ai;
    }
}
