<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Purchasing\ApiResource\GoodsReceiptResource;
use App\Modules\Purchasing\Infrastructure\Entity\PurchaseOrder;
use App\Platform\Http\Export\CsvExportRenderer;
use PHPUnit\Framework\Attributes\Test;

/**
 * **A large export arrives whole at the shipped memory limit (BK-73).** The suite itself runs at 512 MB, so the export runs
 * in a child process at 128 MB (`tests/Support/export_under_limit.php`). What arrives is compared with the List's own pages.
 *
 * **The size, measured 2026-12-25:** 100 receipts of 350 lines with a 1,500-character item name make a file of 63 MiB.
 * Building it reserves 34 MiB, and sending it in pieces adds 0.2. Read whole, as before the batches, the same view runs out
 * of the 128 MB. The receipts have more lines than the API's own 200, because the suite's row cap allows only 100 of them.
 * The suite reads four lines at a time, so each receipt is a batch; 5,000 was measured by hand (`RESIDUAL_GAPS.md` G-115).
 *
 * *Mutations:* all lines read in one batch → red; the rows kept in memory beside the temporary file → red; `fpassthru()` for
 * the pieces → red; the per-piece `ob_flush()` dropped → red; `Content-Length` dropped, or wrong by one → red.
 */
final class ExportMemoryTest extends PurchaseOrderTestCase
{
    private const RECEIPTS = 100;

    private const LINES = 350;

    /** The most memory building may reserve, in bytes: 96 MiB of the 128 (BK-73). */
    private const BUILDING = 96 * 1024 * 1024;

    /** Characters in the item's name, repeated on every line. */
    private const NAME = 1500;

    #[Test]
    public function aLargeExportArrivesWholeAtTheShippedMemoryLimit(): void
    {
        $warehouse = $this->seedWarehouse(self::TENANT_A, 'WH');
        $bin = $this->seedStorageLocation(self::TENANT_A, $warehouse, 'A-01');
        $order = $this->seedOrder(self::TENANT_A, 'PO-730001', $this->seedSupplier(self::TENANT_A, 'S'), $warehouse, status: PurchaseOrder::STATUS_ORDERED);
        $item = $this->seedItem(self::TENANT_A, 'SKU-MEM');
        $this->insertAsOwnerForTenant(self::TENANT_A, "UPDATE inventory_item SET name = rpad('Item ', ?, 'long name ') WHERE id = ?::uuid", [self::NAME, $item]);
        $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            INSERT INTO purchase_order_line (id, tenant_id, purchase_order_id, inventory_item_id, line_number, quantity_ordered, unit_cost, lead_time_days)
            SELECT gen_random_uuid(), ?::uuid, ?::uuid, ?::uuid, n, 1000, 1, 1 FROM generate_series(1, ?) n
            SQL, [self::TENANT_A, $order, $item, self::LINES]);
        $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            INSERT INTO goods_receipt (id, tenant_id, purchase_order_id, warehouse_id, receipt_number, received_at, idempotency_key, request_digest)
            SELECT gen_random_uuid(), ?::uuid, ?::uuid, ?::uuid, 'GR-' || lpad(n::text, 6, '0'), now(), encode(sha256(n::text::bytea), 'hex'), encode(sha256('x'), 'hex')
              FROM generate_series(1, ?) n
            SQL, [self::TENANT_A, $order, $warehouse, self::RECEIPTS]);
        $this->insertAsOwnerForTenant(self::TENANT_A, <<<'SQL'
            INSERT INTO goods_receipt_line (id, tenant_id, goods_receipt_id, purchase_order_line_id, storage_location_id, quantity_received)
            SELECT gen_random_uuid(), gr.tenant_id, gr.id, pol.id, ?::uuid, 1.5
              FROM goods_receipt gr JOIN purchase_order_line pol ON pol.purchase_order_id = gr.purchase_order_id
            SQL, [$bin]);

        $files = array_map(static fn (int $i): string => (string) tempnam(sys_get_temp_dir(), 'erp_export_'), range(1, 4));
        [$expected, $sent, $head, $errors] = $files;
        try {
            $this->writeTheListsOwnPages($expected);

            $child = proc_open(
                [\PHP_BINARY, '-d', 'variables_order=EGPCS', '-d', 'memory_limit=128M', \dirname(__DIR__).'/Support/export_under_limit.php'],
                [1 => ['file', $sent, 'w'], 2 => ['file', $errors, 'w']],
                $pipes,
                null,
                ['APP_ENV' => 'test', 'EXPORT_HEAD' => $head, 'EXPORT_BODY' => '{"resource":"goods_receipt"}',
                    'EXPORT_TOKEN' => $this->tokenFor(self::TENANT_A, (string) $this->actorId)] + getenv(),
            );
            self::assertIsResource($child);
            $exit = proc_close($child);

            $seen = json_decode((string) file_get_contents($head), true) ?? [];
            $told = \sprintf(' Exit code %d; %s; %d bytes arrived of %d; errors: %s', $exit, json_encode($seen), filesize($sent), filesize($expected),
                substr((string) file_get_contents($errors), -500));

            self::assertSame('128M', $seen['limit'] ?? null, 'The export did not run at the shipped memory limit.'.$told);
            self::assertSame(hash_file('sha256', $expected), hash_file('sha256', $sent), 'What arrived is not the list, byte for byte.'.$told);
            self::assertSame([0, 200], [$exit, $seen['status']], $told);
            self::assertSame((string) filesize($expected), $seen['length'], 'Content-Length is not the size of the file.'.$told);
            self::assertLessThan(self::BUILDING, $seen['built'], \sprintf('Building the file reserved %.0f MiB.', $seen['built'] / 1048576).$told);
            self::assertLessThan(1024 * 1024, $seen['sending'], 'Sending held more than a small piece of the file.'.$told);
        } finally {
            array_map(unlink(...), $files);
        }
    }

    /** What the file must hold, read from the List page by page and written as the renderer writes it. */
    private function writeTheListsOwnPages(string $path): void
    {
        $renderer = self::getContainer()->get(CsvExportRenderer::class);
        \assert($renderer instanceof CsvExportRenderer);
        $header = $renderer->header(GoodsReceiptResource::class);
        file_put_contents($path, CsvExportRenderer::BOM.CsvExportRenderer::line($header));

        $after = null;
        do {
            $this->send('GET', '/goods-receipts?limit=10'.(null === $after ? '' : '&after='.urlencode($after)));
            self::assertSame(200, $this->httpStatus());
            $page = $this->json();
            foreach ($page['items'] as $row) {
                file_put_contents($path, CsvExportRenderer::line(array_map(
                    static fn (string $leaf): string => CsvExportRenderer::cell($row, $leaf), $header)), \FILE_APPEND);
            }
            $after = $page['next_cursor'];
        } while (null !== $after);
    }
}
