<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-57 — every credit-family line serves the item's unit beside a reference that does not**
 * (`docs/session13/bk57-bk58-design.md` Revision 1 — FINAL, R1-1 and R1-4 T-8; `SECURITY_MODEL.md` PC-9's ninth exception).
 *
 * `SalesReturn.lines[]` and `CreditNote.lines[]` carry `unit_of_measure_code`, the item's current unit, on all eight
 * serving responses: `CreateSalesReturn`, `CreateAdjustmentDecision`, `IssueCreditNote`, `IssueAdjustmentCreditNote`,
 * `GetSalesReturn`, `ListSalesReturns`, `GetCreditNote` and `ListCreditNotes`. The reads are made as `finance`, the one
 * default seat that holds the serving codes without `inventory_item.view` — the audience the exception names. The
 * `inventory_item` reference, on the line and on its `fulfilment_line`, stays exactly `{id, sku, name}` (PC-15). An
 * archived item is still read (the line's join names no `deleted_at`).
 *
 * Everything goes THROUGH THE API; only the item's unit is set as the owner (`TenancyTestCase::seedItem` seeds `EA`).
 */
final class CreditFamilyUnitTest extends PurchaseOrderTestCase
{
    use InvoiceFixtures;
    use CreditFixtures;
    use CreditNoteFixtures;

    #[Test]
    public function everyCreditFamilyLineServesTheItemsUnitBesideAReferenceThatDoesNot(): void
    {
        self::assertNotContains('inventory_item.view', DefaultRoles::codesFor(DefaultRoles::FINANCE),
            'Premise: finance must lack inventory_item.view, or this test reads the unit through the item code.');

        $i = $this->invoicedShipment('CFU-1', [['10', '10.0000', '10']]);
        $item = (string) $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT inventory_item_id::text AS i FROM sales_order_line WHERE sales_order_id = ?::uuid', [$i['order']])[0]['i'];
        $this->executeAsOwnerForTenant(self::TENANT_A, "UPDATE inventory_item SET unit_of_measure_code = 'KG' WHERE id = ?::uuid", [$item]);

        $responses = [];

        // The owner's adjustment of 2 (IssueAdjustmentCreditNote, 201).
        $this->actAsRole(DefaultRoles::OWNER);
        $this->send('POST', '/invoices/'.$i['invoice'].'/credit-note-adjustments', [
            'reason' => 'damaged_goods_kept',
            'lines' => [['fulfilment_line_id' => $i['lines'][0], 'quantity' => '2']],
        ], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), 'IssueAdjustmentCreditNote. '.(string) $this->client()->getResponse()->getContent());
        $responses['IssueAdjustmentCreditNote'] = $this->json()['lines'];
        $adjustment = (string) $this->json()['id'];
        $adjustmentLine = (string) $this->json()['lines'][0]['id'];

        // A return of 4 by the warehouse (CreateSalesReturn, 201).
        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);
        $return = $this->returnOf($i, [[0, '4']]);
        $responses['CreateSalesReturn'] = $this->json()['lines'];
        $returnLine = (string) $this->json()['lines'][0]['id'];

        // Finance records `same` 2 (CreateAdjustmentDecision, 200), then credits the open 2 (IssueCreditNote, 201).
        $this->actAsRole(DefaultRoles::FINANCE);
        $this->send('POST', '/sales-returns/'.$return.'/adjustment-decisions',
            ['kind' => 'same', 'sales_return_line_id' => $returnLine, 'credit_note_line_id' => $adjustmentLine, 'quantity' => '2'],
            ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(200, $this->httpStatus(), 'CreateAdjustmentDecision. '.(string) $this->client()->getResponse()->getContent());
        $responses['CreateAdjustmentDecision'] = $this->json()['lines'];
        $this->credit($i, $return, [[0, '2']]);
        self::assertSame(201, $this->httpStatus(), 'IssueCreditNote. '.(string) $this->client()->getResponse()->getContent());
        $responses['IssueCreditNote'] = $this->json()['lines'];
        $credit = (string) $this->json()['id'];

        // The four reads, as finance.
        $this->send('GET', '/sales-returns/'.$return);
        $responses['GetSalesReturn'] = $this->json()['lines'];
        $responses['ListSalesReturns'] = $this->linesOf('/sales-returns', $return);
        $this->send('GET', '/credit-notes/'.$credit);
        $responses['GetCreditNote'] = $this->json()['lines'];
        $this->send('GET', '/credit-notes/'.$adjustment);
        $responses['GetCreditNote (adjustment)'] = $this->json()['lines'];
        $responses['ListCreditNotes'] = array_merge($this->linesOf('/credit-notes', $credit), $this->linesOf('/credit-notes', $adjustment));

        foreach ($responses as $operation => $lines) {
            self::assertNotSame([], $lines, $operation.' serves no line, so nothing was compared.');
            foreach ($lines as $line) {
                self::assertSame('KG', $line['unit_of_measure_code'] ?? null, $operation.': the line does not serve the item\'s unit.');
                self::assertSame(['id', 'sku', 'name'], array_keys($line['inventory_item']), $operation.': the line\'s item reference grew (PC-15).');
                self::assertSame(['id', 'sku', 'name'], array_keys($line['fulfilment_line']['inventory_item']),
                    $operation.': the shipped line\'s item reference grew (PC-15).');
                self::assertArrayNotHasKey('unit_of_measure_code', $line['fulfilment_line'], $operation.': the unit is on the shipped line object.');
            }
        }

        // Archived since: the line still names the unit. The return put 4 back, and `DeleteItem` refuses an item that still
        // holds stock (G-51's closing work, 2026-12-14), so every non-zero row of it is counted to 0 first, through the API.
        $this->actAsRole(DefaultRoles::OWNER);
        $held = $this->fetchAsOwnerForTenant(self::TENANT_A,
            'SELECT storage_location_id::text AS l, version FROM stock_level WHERE inventory_item_id = ?::uuid AND qty_on_hand <> 0', [$item]);
        self::assertNotSame([], $held, 'Fixture: the return put no stock back, so the delete below proves nothing about it.');
        foreach ($held as $row) {
            $this->send('POST', '/stock-movements/adjustments', ['inventory_item_id' => $item, 'storage_location_id' => $row['l'],
                'counted_quantity' => '0', 'version' => (int) $row['version'], 'note' => 'Cleared for the archive'], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
            self::assertSame(201, $this->httpStatus(), 'Fixture: counting the item to 0. '.(string) $this->client()->getResponse()->getContent());
        }
        $this->send('DELETE', '/items/'.$item);
        self::assertSame(204, $this->httpStatus(), 'Fixture: archiving the item. '.(string) $this->client()->getResponse()->getContent());
        $this->actAsRole(DefaultRoles::FINANCE);
        foreach (['/sales-returns/'.$return, '/credit-notes/'.$credit] as $path) {
            $this->send('GET', $path);
            self::assertSame(200, $this->httpStatus(), $path);
            self::assertSame(['KG'], array_column($this->json()['lines'], 'unit_of_measure_code'), $path.': an archived item lost its unit.');
        }
    }

    /**
     * The lines of the row `$id` in the first page of `$path` (unfiltered, newest first; this class books few documents).
     *
     * @return list<array<string, mixed>>
     */
    private function linesOf(string $path, string $id): array
    {
        $this->send('GET', $path);
        self::assertSame(200, $this->httpStatus(), $path.': '.(string) $this->client()->getResponse()->getContent());
        foreach ($this->json()['items'] as $row) {
            if ($row['id'] === $id) {
                return $row['lines'];
            }
        }
        self::fail($path.' does not list '.$id.'.');
    }
}
