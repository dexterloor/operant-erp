<?php

declare(strict_types=1);

namespace App\Tests\Ask;

use App\Modules\Ai\Application\AskAnswerer;
use App\Modules\Ai\Application\AskBlock;
use App\Modules\Ai\Application\AskCall;
use App\Modules\Ai\Application\AskInterpreter;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Tests\Api\PurchaseOrderTestCase;
use App\Tests\Support\SqlRecorder;
use App\Tests\Support\UtcMidnight;
use Symfony\Component\Uid\Uuid;

/** What the tests of Ask's lookups share: asking as a person with given permissions, and the stock and orders to ask about. */
abstract class AskToolTestCase extends PurchaseOrderTestCase
{
    /** Longer than any test here takes, in seconds. */
    private const DAY_BUDGET_SECONDS = 30;

    protected function setUp(): void
    {
        parent::setUp();
        // "Late" is a matter of UTC days, so no test may cross UTC midnight.
        $nowUtc = new \DateTimeImmutable((string) $this->owner()->fetchOne("SELECT to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD\"T\"HH24:MI:SS.US\"+00:00\"')"));
        $wait = UtcMidnight::secondsToWaitClearOfUtcMidnight($nowUtc, self::DAY_BUDGET_SECONDS);
        if ($wait > 0) {
            sleep($wait);
        }
    }

    /**
     * @param array<string, mixed>|false|null $arguments
     */
    protected static function call(string $tool, array|false|null $arguments = []): AskCall
    {
        return new AskCall($tool, $arguments);
    }

    /** @return non-empty-list<AskBlock> asked as whoever `actAs()` last made the person */
    protected function ask(string $question, AskCall ...$calls): array
    {
        $interpreter = self::getContainer()->get('test.ask.interpreter');
        \assert($interpreter instanceof AskInterpreter);
        $answerer = self::getContainer()->get('test.ask.answerer');
        \assert($answerer instanceof AskAnswerer);

        return $answerer->answer($interpreter->understand($question, array_values($calls)));
    }

    protected function askOne(string $question, AskCall $call): AskBlock
    {
        $blocks = $this->ask($question, $call);
        self::assertCount(1, $blocks);

        return $blocks[0];
    }

    /** @return list<string> every statement sent on the `erp_ai` login while `$work` ran */
    protected function sentWhile(callable $work): array
    {
        $recorder = self::getContainer()->get('test.sql_recorder.ai');
        \assert($recorder instanceof SqlRecorder);
        $before = \count($recorder->statements());
        $recorder->start();
        try {
            $work();
        } finally {
            $recorder->stop();
        }

        return \array_slice($recorder->statements(), $before);
    }

    protected function managedItem(string $sku, string $point = '0', string $quantity = '0', ?string $supplier = null, string $tenant = self::TENANT_A, ?string $name = null): string
    {
        $item = $this->seedItem($tenant, $sku, $supplier);
        $this->insertAsOwnerForTenant($tenant, 'UPDATE inventory_item SET reorder_point = ?::numeric, reorder_quantity = ?::numeric, name = ? WHERE id = ?::uuid', [$point, $quantity, $name ?? $sku, $item]);

        return $item;
    }

    protected function stock(string $item, string $bin, string $quantity, string $tenant = self::TENANT_A): void
    {
        $this->insertAsOwnerForTenant($tenant,
            'INSERT INTO stock_level (id, tenant_id, inventory_item_id, storage_location_id, qty_on_hand) VALUES (?::uuid, ?::uuid, ?::uuid, ?::uuid, ?::numeric)',
            [Uuid::v4()->toRfc4122(), $tenant, $item, $bin, $quantity]);
    }

    /** An order that was placed, with one line. `$expectedInDays` counts from today, UTC; null for no expected day. */
    protected function onTheWay(string $number, string $supplier, string $warehouse, string $item, ?int $expectedInDays = 3, string $quantity = '10.000000', string $received = '0.000000', string $status = PurchaseOrder::STATUS_ORDERED, string $tenant = self::TENANT_A): string
    {
        $order = $this->seedOrder($tenant, $number, $supplier, $warehouse, null, $status, null, null === $expectedInDays ? null : $this->day($expectedInDays).'T12:00:00+00:00');
        $this->seedLine($tenant, $order, $item, 1, $quantity, quantityReceived: $received);

        return $order;
    }

    protected function day(int $fromToday): string
    {
        return (string) $this->owner()->fetchOne("SELECT ((now() AT TIME ZONE 'UTC')::date + ?::int)::text", [$fromToday]);
    }

    protected function archive(string $table, string $id, string $tenant = self::TENANT_A): void
    {
        $this->insertAsOwnerForTenant($tenant, 'UPDATE '.$table.' SET deleted_at = now() WHERE id = ?::uuid', [$id]);
    }
}
