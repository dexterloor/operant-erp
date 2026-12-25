<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

use App\Platform\Http\Export\ExportBatches;
use App\Platform\Http\Pagination\Cursor;
use App\Platform\Security\RequestIdentity;
use App\Platform\Tenancy\CurrentTenant;
use App\Platform\Tenancy\TenantContext;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * **The read half of `/credit-notes` — `GetCreditNote` and `ListCreditNotes`** (sales step 7 C1 and C2; built with `IssueCreditNote` so the 201's
 * `Location` answers, V2-R-4). `FulfilmentReader`'s shape: one statement for the header, one for the lines.
 *
 * **Joins.** All inner but the return: `invoice_id`, `issued_by_user_id` are NOT NULL under composite keys, and the
 * issuer is read with NO `deleted_at` predicate, so a user deleted since is still named (the document keeps naming
 * what it named, `paid_by`'s M-16). The return is a LEFT join: an adjustment credits no return (C1b). The customer (BK-68)
 * is the invoice's own `customer_id`, NOT NULL and equally unfiltered, so an archived customer is still named
 * (`SECURITY_MODEL.md` PC-9's thirteenth exception).
 */
final readonly class CreditNoteReader
{
    public function __construct(
        private TenantContext $tenants,
        private CurrentTenant $tenant,
        private RequestIdentity $identities,
        private ExportBatches $batches,
    ) {
    }

    public function get(string $id): ?CreditNoteView
    {
        if (!Uuid::isValid($id)) {
            return null;
        }

        return $this->tenants->run(
            $this->tenant->tenantId(),
            fn (EntityManagerInterface $em): ?CreditNoteView => $this->readInside($em, Uuid::fromString($id)->toRfc4122()),
        );
    }

    /** Inside a transaction the caller already holds. */
    public function readInside(EntityManagerInterface $em, string $id): ?CreditNoteView
    {
        $connection = $em->getConnection();

        $row = $connection->fetchAssociative(self::HEADER.' WHERE cn.id = ?::uuid', [$id]);
        if (false === $row) {
            return null;
        }

        $lines = $connection->fetchAllAssociative(self::LINES.' WHERE cnl.credit_note_id = ?::uuid'.self::LINES_ORDER, [$id]);

        return self::view($row, $lines, $this->decisionsByLine($em, $lines));
    }

    /**
     * `return_decisions[]` per credit-note line (G-29 / G-30 part 3, design §5), for an `invoice.view` holder only — the
     * PC-17 hold-test gate, so the two credit WRITES' 201 omit it for a holder of the write code alone (J-8; `SEC` S-7).
     * `null` — the member absent — otherwise, and no statement is run.
     *
     * @param list<array<string, mixed>> $lines
     *
     * @return array<string, list<ReturnDecisionView>>|null
     */
    private function decisionsByLine(EntityManagerInterface $em, array $lines): ?array
    {
        if (!$this->identities->authenticated()->holds('invoice.view')) {
            return null;
        }
        $byLine = [];
        if ([] === $lines) {
            return $byLine;
        }
        foreach ($em->getConnection()->fetchAllAssociative(SalesReturnReader::decisionsOnAdjustmentLinesSql(),
            ['{'.implode(',', array_map(static fn (array $line): string => (string) $line['id'], $lines)).'}']) as $d) {
            $byLine[(string) $d['credit_note_line_id']][] = new ReturnDecisionView(
                id: (string) $d['id'],
                salesReturn: new SalesReturnNumberRef((string) $d['sales_return_id'], (string) $d['sales_return_number']),
                kind: (string) $d['kind'],
                quantity: null === $d['quantity'] ? null : (string) $d['quantity'],
                reversesDecisionId: null === $d['reverses_id'] ? null : (string) $d['reverses_id'],
                recordedBy: new SalesActorRef((string) $d['recorded_by_id'], (string) $d['recorded_by_display_name']),
                recordedAt: (string) SalesOrderRow::timestamp($d['created_at']),
            );
        }

        return $byLine;
    }

    /**
     * **`ListCreditNotes`** (sales step 7 C2; design §4.5): ONE statement, `GetCreditNote`'s header with the filters in
     * its own WHERE, so a row is the very document `GetCreditNote` serves (the R3 shape, `SalesReturnReader::list()`).
     * `customer_id` is the invoice's own `customer_id` (the copy taken at issue, `InvoiceReader`'s filter), read through
     * the header's existing inner join. A foreign or unknown id is a predicate no visible row satisfies: an empty page,
     * never a 404 (E-2).
     */
    public function list(CreditNoteListCriteria $criteria): CreditNotePage
    {
        return $this->tenants->run($this->tenant->tenantId(), function (EntityManagerInterface $em) use ($criteria): CreditNotePage {
            [$rows, $hasMore] = self::headers($em, $criteria);
            $views = $this->views($em, $rows);

            $next = $previous = null;
            if ([] !== $rows) {
                $first = new Cursor((string) $rows[0]['credit_note_number'], (string) $rows[0]['id']);
                $lastRow = $rows[array_key_last($rows)];
                $last = new Cursor((string) $lastRow['credit_note_number'], (string) $lastRow['id']);
                [$next, $previous] = $criteria->isBackwards()
                    ? [$last->encode(), $hasMore ? $first->encode() : null]
                    : [$hasMore ? $last->encode() : null, null !== $criteria->after ? $first->encode() : null];
            }

            return new CreditNotePage(
                items: $views,
                nextCursor: $next,
                previousCursor: $previous,
                // API-22: an EXISTS probe with no filter, only when the page is empty.
                tenantHasRows: [] === $rows ? (bool) $em->getConnection()->fetchOne('SELECT EXISTS (SELECT 1 FROM credit_note)') : true,
            );
        });
    }

    /**
     * `CreateExport`'s read of the same view (BK-73): the headers in the list's ONE statement, at most `limit` of them, then
     * each document as the list serves it, the lines read in batches ({@see ExportBatches}) as the caller walks the result.
     * So a view with many lines is never held whole. Walk it once, inside the transaction that asked for it.
     *
     * The lines are read in later statements than the headers, each its own snapshot, as on the list's page but further
     * apart (`RESIDUAL_GAPS.md` G-67). A document and its lines are written together and never change, so the count read
     * first cannot miss a line.
     *
     * @return array{iterable<CreditNoteView>, bool} the documents in the list's order (none when there are
     *         more than `limit`), and whether there are more
     */
    public function each(CreditNoteListCriteria $criteria): array
    {
        [$rows, $hasMore] = $this->tenants->run($this->tenant->tenantId(), static fn (EntityManagerInterface $em): array => self::headers($em, $criteria));

        return [$hasMore ? [] : $this->inBatches($rows), $hasMore];
    }

    /**
     * @param list<array<string, mixed>> $rows
     *
     * @return \Generator<CreditNoteView>
     */
    private function inBatches(array $rows): \Generator
    {
        if ([] === $rows) {
            return;
        }
        $tenantId = $this->tenant->tenantId();
        $lines = $this->tenants->run($tenantId, static fn (EntityManagerInterface $em): array => $em->getConnection()->fetchAllKeyValue(
            self::LINE_COUNTS,
            ['{'.implode(',', array_map(static fn (array $row): string => (string) $row['id'], $rows)).'}'],
        ));

        foreach ($this->batches->of($rows, array_map(intval(...), $lines)) as $batch) {
            yield from $this->tenants->run($tenantId, fn (EntityManagerInterface $em): array => $this->views($em, $batch));
        }
    }

    /**
     * The view's headers, one statement: at most `limit`, in the list's order, and whether there are more.
     *
     * @return array{list<array<string, mixed>>, bool}
     */
    private static function headers(EntityManagerInterface $em, CreditNoteListCriteria $criteria): array
    {
        $connection = $em->getConnection();
        $where = [];
        $parameters = [];

        foreach ([['cn.invoice_id', $criteria->invoiceId], ['inv.customer_id', $criteria->customerId],
            ['cn.sales_return_id', $criteria->salesReturnId]] as [$column, $value]) {
            if (null !== $value) {
                $where[] = $column.' = ?::uuid';
                $parameters[] = $value;
            }
        }
        if (null !== $criteria->search) {
            $where[] = 'cn.credit_note_number LIKE ?';
            $parameters[] = addcslashes($criteria->search, '%_\\').'%';
        }
        $cursor = $criteria->after ?? $criteria->before;
        if (null !== $cursor) {
            // API-18: (sort key, id) as ONE row comparison; newest first, so forward continues BELOW the cursor.
            $where[] = \sprintf('(cn.credit_note_number, cn.id) %s (?, ?::uuid)', $criteria->isBackwards() ? '>' : '<');
            $parameters[] = $cursor->sortKey;
            $parameters[] = $cursor->id;
        }

        $direction = $criteria->isBackwards() ? 'ASC' : 'DESC';
        $sql = self::HEADER
            .([] === $where ? '' : ' WHERE '.implode(' AND ', $where))
            .\sprintf(' ORDER BY cn.credit_note_number %s, cn.id %s LIMIT ?', $direction, $direction);
        $parameters[] = $criteria->limit + 1;

        $rows = $connection->fetchAllAssociative($sql, $parameters);
        $hasMore = \count($rows) > $criteria->limit;
        if ($hasMore) {
            array_splice($rows, $criteria->limit);
        }
        if ($criteria->isBackwards()) {
            $rows = array_reverse($rows);
        }

        return [$rows, $hasMore];
    }

    /**
     * The documents of these headers, everything that hangs on their lines read for all of them at once.
     *
     * @param list<array<string, mixed>> $rows
     *
     * @return list<CreditNoteView>
     */
    private function views(EntityManagerInterface $em, array $rows): array
    {
        $linesByNote = [];
        $allLines = [];
        if ([] !== $rows) {
            foreach ($em->getConnection()->fetchAllAssociative(
                self::LINES.' WHERE cnl.credit_note_id = ANY (?::uuid[])'.self::LINES_ORDER,
                ['{'.implode(',', array_map(static fn (array $row): string => (string) $row['id'], $rows)).'}'],
            ) as $line) {
                $linesByNote[(string) $line['credit_note_id']][] = $line;
                $allLines[] = $line;
            }
        }
        $decisions = $this->decisionsByLine($em, $allLines);

        return array_map(static fn (array $row): CreditNoteView => self::view($row, $linesByNote[(string) $row['id']] ?? [], $decisions), $rows);
    }

    public const HEADER = <<<'SQL'
        SELECT cn.id, cn.credit_note_number, cn.reason, cn.currency_code, cn.total_amount, cn.issued_at,
               inv.id AS invoice_id, inv.invoice_number,
               sr.id AS sales_return_id, sr.sales_return_number,
               u.id AS issued_by_id, u.display_name AS issued_by_display_name,
               c.id AS customer_id, c.code AS customer_code, c.name AS customer_name
          FROM credit_note cn
          JOIN invoice inv ON inv.tenant_id = cn.tenant_id AND inv.id = cn.invoice_id
          JOIN customer c ON c.tenant_id = inv.tenant_id AND c.id = inv.customer_id
          JOIN app_user u ON u.tenant_id = cn.tenant_id AND u.id = cn.issued_by_user_id
          LEFT JOIN sales_return sr ON sr.tenant_id = cn.tenant_id AND sr.id = cn.sales_return_id
        SQL;

    /** How many lines each document has, read before the lines themselves (BK-73). */
    private const LINE_COUNTS = 'SELECT credit_note_id, count(*) FROM credit_note_line WHERE credit_note_id = ANY (?::uuid[]) GROUP BY credit_note_id';

    public const LINES = <<<'SQL'
        SELECT cnl.id, cnl.credit_note_id, cnl.quantity, cnl.amount,
               fl.id AS fulfilment_line_id, fl.quantity AS shipped_quantity,
               sol.id AS sales_order_line_id, sol.line_number,
               i.id AS inventory_item_id, i.sku AS inventory_item_sku, i.name AS inventory_item_name,
               i.unit_of_measure_code AS inventory_item_unit_of_measure_code
          FROM credit_note_line cnl
          JOIN fulfilment_line fl ON fl.tenant_id = cnl.tenant_id AND fl.id = cnl.fulfilment_line_id
          JOIN sales_order_line sol ON sol.tenant_id = fl.tenant_id AND sol.id = fl.sales_order_line_id
          JOIN inventory_item i ON i.tenant_id = sol.tenant_id AND i.id = sol.inventory_item_id
        SQL;

    public const LINES_ORDER = ' ORDER BY sol.line_number, fl.storage_location_id, cnl.id';

    /**
     * @param array<string, mixed>       $row
     * @param list<array<string, mixed>> $lines
     */
    public static function view(array $row, array $lines, ?array $decisions = null): CreditNoteView
    {
        return new CreditNoteView(
            id: (string) $row['id'],
            creditNoteNumber: (string) $row['credit_note_number'],
            reason: (string) $row['reason'],
            invoice: new InvoiceNumberRef((string) $row['invoice_id'], (string) $row['invoice_number']),
            salesReturn: null === $row['sales_return_id'] ? null : new SalesReturnNumberRef((string) $row['sales_return_id'], (string) $row['sales_return_number']),
            currencyCode: (string) $row['currency_code'],
            totalAmount: (string) $row['total_amount'],
            issuedAt: (string) SalesOrderRow::timestamp($row['issued_at']),
            issuedBy: new SalesActorRef((string) $row['issued_by_id'], (string) $row['issued_by_display_name']),
            lines: array_map(static function (array $line) use ($decisions): CreditNoteLineView {
                $item = new SalesItemRef((string) $line['inventory_item_id'], (string) $line['inventory_item_sku'], (string) $line['inventory_item_name']);

                return new CreditNoteLineView(
                    id: (string) $line['id'],
                    fulfilmentLine: new BilledLineRef(
                        (string) $line['fulfilment_line_id'],
                        new SalesLineRef((string) $line['sales_order_line_id'], (int) $line['line_number']),
                        $item,
                        (string) $line['shipped_quantity'],
                    ),
                    inventoryItem: $item,
                    quantity: (string) $line['quantity'],
                    unitOfMeasureCode: (string) $line['inventory_item_unit_of_measure_code'],
                    amount: (string) $line['amount'],
                    returnDecisions: null === $decisions ? null : ($decisions[(string) $line['id']] ?? []),
                );
            }, $lines),
            customer: new SalesCustomerRef((string) $row['customer_id'], (string) $row['customer_code'], (string) $row['customer_name']),
        );
    }
}
