<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\Sales\Infrastructure\Entity\SalesOrder;
use App\Modules\UserManagement\Domain\DefaultRoles;
use PHPUnit\Framework\Attributes\Test;

/**
 * **BK-69: `invoice.version` moves on every change to the invoice, whoever writes it.** {@see SalesOrderVersionTest} without
 * its lines.
 *
 * The database moves it (`Version20261223000300`), so what is checked here is the trigger, against domains read from the
 * server: every column of the table, and every table that points at an invoice. Fixture writes run as the owner, in the
 * invoice's workspace. That `erp_app` can neither insert nor update the column is `GrantFootprintTest`'s.
 */
final class InvoiceVersionTest extends PurchaseOrderTestCase
{
    use CreditFixtures;
    use InvoiceFixtures;

    /** Columns whose change is not driven, each with its reason. */
    private const COLUMNS_NOT_DRIVEN = [
        'id' => 'the row\'s identity; its credit notes and returns reference it',
        'tenant_id' => 'the workspace; row security refuses moving a row out of it',
        'version' => 'the number itself: aVersionAStatementSetsIsOverridden',
        'updated_at' => 'must NOT move it: asserted beside the recipes',
    ];

    /** The domain is `pg_attribute`, so a column added later with no recipe here is red. */
    #[Test]
    public function everyColumnOfAnInvoiceMovesTheVersion(): void
    {
        $person = $this->seedPrincipal(self::TENANT_A, []);
        $customer = $this->seedCustomer(self::TENANT_A, 'Another Customer');
        $order = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), $customer);
        // column => [the stored status it is changed on, the new value, its parameters]
        $recipes = [
            'sales_order_id' => ['issued', '?::uuid', [$order]],
            'customer_id' => ['issued', '?::uuid', [$customer]],
            'fulfilment_id' => ['issued', '?::uuid', [$this->seedBareFulfilment($order)]],
            'issued_by_user_id' => ['issued', '?::uuid', [$person]],
            'invoice_number' => ['issued', '?', [self::freshNumber('INV')]],
            'status' => ['issued', "'void'", []],
            'currency_code' => ['issued', "'GBP'", []],
            'total_amount' => ['issued', '12.5', []],
            'issued_at' => ['issued', "issued_at - interval '1 day'", []],
            'due_at' => ['issued', "due_at + interval '1 day'", []],
            'paid_at' => ['paid', "paid_at + interval '1 hour'", []],
            'paid_by_user_id' => ['paid', '?::uuid', [$person]],
            'payment_reversed_at' => ['issued', "issued_at + interval '2 days'", []],
            'created_at' => ['issued', "created_at - interval '1 day'", []],
        ];

        $columns = $this->owner()->fetchFirstColumn(
            "SELECT attname FROM pg_attribute WHERE attrelid = 'invoice'::regclass AND attnum > 0 AND NOT attisdropped");
        $accounted = [...array_keys($recipes), ...array_keys(self::COLUMNS_NOT_DRIVEN)];
        sort($columns);
        sort($accounted);
        self::assertSame($columns, $accounted, 'A column of invoice has neither a recipe here nor a reason not to be driven, or one listed here is gone.');

        $still = [];
        foreach ($recipes as $column => [$status, $expression, $params]) {
            $invoice = $this->seededInvoice($status);
            $before = $this->versionOf($invoice);
            $this->executeAsOwnerForTenant(self::TENANT_A, "UPDATE invoice SET $column = $expression WHERE id = ?::uuid", [...$params, $invoice]);
            if ($this->versionOf($invoice) <= $before) {
                $still[] = $column;
            }
        }
        self::assertSame([], $still, 'A change to these columns of invoice did not move its version.');

        $invoice = $this->seededInvoice();
        $before = $this->versionOf($invoice);
        $this->executeAsOwnerForTenant(self::TENANT_A, "UPDATE invoice SET updated_at = updated_at + interval '1 day' WHERE id = ?::uuid", [$invoice]);
        self::assertSame($before, $this->versionOf($invoice), 'updated_at alone moved the version.');
    }

    /** A new table that points at an invoice must be decided: does it change what a person paying or reversing reads? */
    #[Test]
    public function everyTableThatPointsAtAnInvoiceIsDecided(): void
    {
        $decided = [
            'credit_note' => 'exempt: paying what is left after a part credit is legal, and the amount due is worked out on read',
            'sales_return' => 'exempt: an uncredited return stops a payment by a rule of its own (invoice.has_no_uncredited_return)',
        ];

        self::assertSame(array_keys($decided), $this->owner()->fetchFirstColumn(<<<'SQL'
            SELECT DISTINCT c.relname
              FROM pg_constraint k JOIN pg_class c ON c.oid = k.conrelid
             WHERE k.contype = 'f' AND k.confrelid = 'invoice'::regclass
             ORDER BY 1
            SQL), 'A table points at invoice and nobody has decided whether a change to it moves the invoice\'s version.');
    }

    /** The exact event, on every row and column, unconditional and enabled. */
    #[Test]
    public function theTriggerIsInPlaceAndEnabled(): void
    {
        // pg_trigger.tgtype: 1 = each row, 2 = before, 16 = update.
        self::assertSame([
            ['name' => 'invoice_version_moves', 'on_table' => 'invoice', 'type' => 1 + 2 + 16, 'enabled' => 'O', 'columns' => '', 'unconditional' => true],
        ], $this->owner()->fetchAllAssociative(<<<'SQL'
            SELECT t.tgname AS name, c.relname AS on_table, t.tgtype::int AS type,
                   t.tgenabled::text AS enabled, t.tgattr::text AS columns, t.tgqual IS NULL AS unconditional
              FROM pg_trigger t
              JOIN pg_class c ON c.oid = t.tgrelid
              JOIN pg_proc p ON p.oid = t.tgfoid
             WHERE NOT t.tgisinternal AND p.proname = 'invoice_version_moves'
            SQL));
    }

    /** Even a statement that names the column gets the next number. */
    #[Test]
    public function aVersionAStatementSetsIsOverridden(): void
    {
        $invoice = $this->seededInvoice();
        $before = $this->versionOf($invoice);

        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE invoice SET version = 99 WHERE id = ?::uuid', [$invoice]);

        self::assertSame($before + 1, $this->versionOf($invoice));
    }

    /** The number only rises, so one read before a payment and its reversal never comes back. */
    #[Test]
    public function payingAndReversingNeverReturnsToAnEarlierVersion(): void
    {
        $invoice = $this->issuedInvoice('RISING')['invoice'];
        $versions = [$this->versionOf($invoice)];
        foreach (['/payment', '/payment-reversal', '/payment', '/payment-reversal'] as $action) {
            $this->actAsRole(DefaultRoles::FINANCE);
            $this->send('POST', '/invoices/'.$invoice.$action, '/payment' === $action ? [] : ['reason' => 'Recorded in error.']);
            self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
            $versions[] = $this->versionOf($invoice);
        }

        $rising = array_unique($versions);
        sort($rising);
        self::assertSame($rising, $versions, 'A version did not rise.');
    }

    /** A payment moves its own invoice and no other. */
    #[Test]
    public function aPaymentLeavesOtherInvoicesAlone(): void
    {
        $other = $this->seededInvoice();
        $before = $this->versionOf($other);
        $invoice = $this->issuedInvoice('ALONE')['invoice'];
        $own = $this->versionOf($invoice);
        $this->actAsRole(DefaultRoles::FINANCE);

        $this->send('POST', '/invoices/'.$invoice.'/payment', []);

        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertGreaterThan($own, $this->versionOf($invoice));
        self::assertSame($before, $this->versionOf($other));
    }

    private function versionOf(string $invoice): int
    {
        $rows = $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT version FROM invoice WHERE id = ?::uuid', [$invoice]);
        self::assertCount(1, $rows);

        return (int) $rows[0]['version'];
    }

    /** An invoice written as the owner on an order and a shipment of its own. */
    private function seededInvoice(string $status = 'issued'): string
    {
        $order = $this->seedSalesOrder(self::TENANT_A, self::freshNumber('SO'), null, null, SalesOrder::STATUS_CONFIRMED, '2026-07-01T00:00:00Z');

        return $this->seedInvoiceRow($this->seedBareFulfilment($order), self::freshNumber('INV'), $status, '10.0000');
    }
}
