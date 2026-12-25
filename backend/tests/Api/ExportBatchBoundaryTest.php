<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\AuditLog\Application\ExportSources;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Modules\Sales\Application\SalesReturnListCriteria;
use App\Modules\Sales\Application\SalesReturnReader;
use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Platform\Http\Export\CsvExportRenderer;
use App\Platform\Tenancy\TenantContext;
use PHPUnit\Framework\Attributes\Test;

/**
 * **An export read in batches is the List, byte for byte (BK-73).** The suite reads four lines at a time (`services.yaml`
 * `when@test`), so each family with lines is given documents of 2, 3 and 6 lines, the last one larger than a batch, and more
 * after them. Every fixture asserts how many batches it takes, so it cannot quietly fit in one.
 *
 * *Mutations:* the last batch dropped → red in all four; the batches read in reverse → red in all four; the decisions read
 * for the first batch only → red for returns and credit notes; the undecided credits read for the first batch only → red for
 * returns.
 *
 * **The returns export also switches JIT off for itself,** the other three families and the List rely on the database's
 * setting (BK-75, `DatabaseJitTest`): the statement sent and its place here, the server's own answer in
 * {@see self::returnsAreReadWithoutJitUntilTheTransactionEnds}. *Mutations:* the statement removed → red in both; without
 * `LOCAL` → red after the transaction; after the headers → red, order; moved into `headers()` → red, the List.
 */
final class ExportBatchBoundaryTest extends PurchaseOrderTestCase
{
    use CreditNoteFixtures;
    use ExportTestSupport;
    use InvoiceFixtures;
    use SplitCreditActions;

    /** Lines per document, in the list's order: the batches are [2], [3], [6] and [1, 2]. */
    private const LINES = [2, 3, 6, 1, 2];

    /** Any statement that touches the setting, however it is written. */
    private const JIT = '/\bjit\b/i';

    #[Test]
    public function receipts(): void
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'WH');
        $bin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01');
        $order = $this->seedOrder(self::TENANT_A, 'PO-730001', $this->seedSupplier(self::TENANT_A, 'S'), $warehouse, status: PurchaseOrder::STATUS_ORDERED);
        for ($n = 1; $n <= max(self::LINES); ++$n) {
            $this->seedLine(self::TENANT_A, $order, $this->seedItem(self::TENANT_A, 'SKU-'.$n), $n, '100');
        }
        foreach (array_reverse(self::LINES) as $n => $lines) {
            $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
                WITH gr AS (
                    INSERT INTO goods_receipt (id, tenant_id, purchase_order_id, warehouse_id, receipt_number, received_at, idempotency_key, request_digest)
                    VALUES (gen_random_uuid(), ?::uuid, ?::uuid, ?::uuid, ?, now(), encode(sha256(gen_random_uuid()::text::bytea), 'hex'), encode(sha256('x'), 'hex'))
                    RETURNING id, tenant_id, purchase_order_id
                )
                INSERT INTO goods_receipt_line (id, tenant_id, goods_receipt_id, purchase_order_line_id, storage_location_id, quantity_received)
                SELECT gen_random_uuid(), gr.tenant_id, gr.id, pol.id, ?::uuid, 1.5
                  FROM gr JOIN purchase_order_line pol ON pol.purchase_order_id = gr.purchase_order_id
                 WHERE pol.line_number <= ?
                SQL, [self::TENANT_A, $order, $warehouse, \sprintf('GR-%06d', $n + 1), $bin, $lines]);
        }

        $this->assertTheExportIsTheList('goods_receipt', '/goods-receipts', self::LINES, 4);
    }

    #[Test]
    public function shipments(): void
    {
        foreach (array_reverse(self::LINES) as $n => $lines) {
            $this->shipped('BB-'.$n, array_fill(0, $lines, ['5', '10.0000', '5']));
        }

        $this->assertTheExportIsTheList('fulfilment', '/fulfilments', self::LINES, 4);
    }

    /**
     * The return of 3 lines carries a recorded decision and the last one, of 2, an undecided credit: the second batch and the
     * fourth. The same decision is on the credit note it names, in a later batch of the credit notes.
     */
    #[Test]
    public function returnsAndCreditNotes(): void
    {
        $shipments = $returns = [];
        foreach (self::LINES as $n => $lines) {
            $shipments[$n] = $this->invoicedShipment('BB-'.$n, array_fill(0, $lines, ['5', '10.0000', '5']));
        }
        $decided = $this->creditWithoutReturn($shipments[1], [[2, '1']]);
        $undecided = $this->creditWithoutReturn($shipments[4], [[1, '1']]);
        foreach (array_reverse(array_keys(self::LINES)) as $n) {
            $returns[$n] = $this->returnOf($shipments[$n], array_map(static fn (int $line): array => [$line, '2'], range(0, self::LINES[$n] - 1)));
        }
        $this->same($shipments[1], $returns[1], 2, $decided, 2, '1');
        $this->assertAccepted(200);
        foreach ([3, 2, 1, 0] as $n) {
            $this->credit($shipments[$n], $returns[$n], array_map(static fn (int $line): array => [$line, '1'], range(0, self::LINES[$n] - 1)));
            $this->assertAccepted(201);
        }

        $this->send('GET', '/sales-returns');
        $items = $this->json()['items'];
        self::assertSame([1 => 1], array_filter(array_map(static fn (array $r): int => array_sum(array_map(static fn (array $l): int => \count($l['adjustment_decisions']), $r['lines'])), $items)),
            'Fixture: the recorded decision is not on the second return.');
        self::assertSame([4 => 1], array_filter(array_map(static fn (array $r): int => array_sum(array_map(static fn (array $l): int => \count($l['undecided_adjustments']), $r['lines'])), $items)),
            'Fixture: the undecided credit is not on the last return.');
        self::assertNotSame($decided, $undecided);

        $this->actAsRole(DefaultRoles::OWNER);
        $whole = $this->assertTheExportIsTheList('sales_return', '/sales-returns', self::LINES, 4);
        // The credits of the first four returns, then the two credits without a return.
        $this->assertTheExportIsTheList('credit_note', '/credit-notes', [2, 3, 6, 1, 1, 1], 4);

        $this->actAs(self::TENANT_A, ['sales_return.view']);
        $withheld = $this->assertTheExportIsTheList('sales_return', '/sales-returns', self::LINES, 4);
        self::assertStringContainsString('undecided_adjustments', $whole);
        self::assertStringNotContainsString('undecided_adjustments', $withheld);
    }

    /**
     * What the server says, document by document: a text check alone would pass for a `SET LOCAL` sent outside a transaction,
     * which is only a warning.
     */
    #[Test]
    public function returnsAreReadWithoutJitUntilTheTransactionEnds(): void
    {
        foreach ([3, 3, 3] as $n => $lines) {
            $shipment = $this->invoicedShipment('BB-'.$n, array_fill(0, $lines, ['5', '10.0000', '5']));
            $this->actAsRole(DefaultRoles::OWNER);
            $this->returnOf($shipment, array_map(static fn (int $line): array => [$line, '2'], range(0, $lines - 1)));
        }
        // The reader is called without a request, so the caller is set here.
        $this->actAs(self::TENANT_A, ['sales_return.view', 'invoice.view']);
        $reader = self::getContainer()->get(SalesReturnReader::class);
        $tenants = self::getContainer()->get(TenantContext::class);
        \assert($reader instanceof SalesReturnReader && $tenants instanceof TenantContext);
        $jit = fn (): mixed => $this->em()->getConnection()->fetchOne("SELECT current_setting('jit')");

        try {
            // As on a database without BK-75's setting: the export must not depend on it.
            $this->em()->getConnection()->executeStatement('SET jit = on');
            self::assertSame('on', $jit(), 'JIT was not switched on first, so this test proves nothing.');
            $this->recorder()->start();
            $seen = $tenants->run(self::TENANT_A, static function () use ($reader, $jit): array {
                [$documents, $hasMore] = $reader->each(new SalesReturnListCriteria(limit: 100));
                self::assertFalse($hasMore);
                $seen = [];
                foreach ($documents as $document) {
                    $seen[] = $jit();
                }

                return $seen;
            });
            $this->recorder()->stop();

            self::assertCount(3, $this->recorder()->matching(self::linesRead('sales_return')), 'Fixture: the lines were not read in three batches.');
            self::assertSame(['off', 'off', 'off'], $seen);
            self::assertSame('on', $jit(), 'The export\'s own setting outlived the transaction.');
        } finally {
            // The pooler keeps the connection: a setting that leaked would reach the tests that follow.
            $this->em()->getConnection()->executeStatement('RESET jit');
        }
    }

    /**
     * @param list<int> $lines the lines of each document, in the list's order
     *
     * @return string the export
     */
    private function assertTheExportIsTheList(string $resource, string $path, array $lines, int $batches): string
    {
        self::assertSame(4, self::getContainer()->getParameter('app.export.line_batch'));
        $sources = self::getContainer()->get(ExportSources::class);
        \assert($sources instanceof ExportSources);
        $renderer = self::getContainer()->get(CsvExportRenderer::class);
        \assert($renderer instanceof CsvExportRenderer);
        $header = $renderer->header($sources->get($resource)->rowClass());

        $this->recorder()->start();
        $items = $this->listAll($path, ['limit' => '2']);
        $this->recorder()->stop();
        self::assertSame([], $this->recorder()->matching(self::JIT), $resource.': the List\'s own pages leave JIT to the database\'s setting.');
        self::assertSame($lines, array_map(static fn (array $item): int => \count($item['lines']), $items), $resource.': the fixture\'s documents are not in the order the batches need.');
        $expected = CsvExportRenderer::BOM.CsvExportRenderer::line($header).implode('', array_map(
            static fn (array $item): string => CsvExportRenderer::line(array_map(static fn (string $leaf): string => CsvExportRenderer::cell($item, $leaf), $header)), $items));

        $this->recorder()->start();
        $this->export(['resource' => $resource]);
        $this->recorder()->stop();
        self::assertSame(200, $this->httpStatus());
        $this->assertOnlyReturnsAreReadWithoutJit($resource);
        self::assertCount($batches, $this->recorder()->matching(self::linesRead($resource)), $resource.': the lines were not read in this many batches.');
        self::assertSame($expected, $this->exportBody(), $resource.': the export is not the list.');

        return $expected;
    }

    private function assertOnlyReturnsAreReadWithoutJit(string $resource): void
    {
        $sent = $this->recorder()->matching(self::JIT);
        if ('sales_return' !== $resource) {
            self::assertSame([], $sent, $resource.': only the returns export changes this setting.');

            return;
        }
        self::assertSame(['SET LOCAL jit = off'], $sent);
        $statements = $this->recorder()->statements();
        $headers = array_keys(array_filter($statements, static fn (string $sql): bool => 1 === preg_match('/FROM sales_return r\b/', $sql)));
        self::assertNotSame([], $headers, 'No statement read the returns\' headers.');
        self::assertLessThan($headers[0], array_search('SET LOCAL jit = off', $statements, true), 'The headers were read before the setting.');
    }

    private static function linesRead(string $resource): string
    {
        return '/\w\.'.$resource.'_id = ANY \(\?::uuid\[\]\) ORDER BY/';
    }
}
