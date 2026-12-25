<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

use App\Modules\Sales\Infrastructure\Entity\Invoice;
use App\Platform\Http\Export\ExportBatches;
use App\Platform\Http\Pagination\Cursor;
use App\Platform\Security\RequestIdentity;
use App\Platform\Tenancy\CurrentTenant;
use App\Platform\Tenancy\TenantContext;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * **The read half of `/sales-returns` — `GetSalesReturn` (sales step 7 R2; built with the create so the 201's
 * `Location` answers, V2-R-4).** `FulfilmentReader`'s shape: one statement for the header, one for the lines.
 *
 * ---------------------------------------------------------------------------
 * The ONE creditable predicate (design §4.2; `SEC` L5-1 §1.4, the R2 form)
 * ---------------------------------------------------------------------------
 * A return **owes a credit** when the fulfilment has a LIVE invoice, and
 *   - its stamp is that invoice, or a VOID invoice of the same fulfilment (the reissue after an uncredited void), or
 *     NULL with `deducts = false` (Q-L (a′): a pre-invoice return nobody may deduct);
 *   - and some line would credit a positive amount, priced by `IssueCreditNote`'s own telescope (design §4.4 step 8b):
 *     `round((C + r) × p, 4) − round(C × p, 4) > 0`, with `r = the smaller of (returned − credited on this return
 *     line − recorded as already credited) and (billed − C) — the served quantity_creditable (BK-58)`, `C` = credited
 *     on the SHIPPED line, `p = unit_price > 0`, `billed = shipped − returned_before_issue` (the deducting returns of
 *     that shipped line). "Creditable" and "a credit would be positive" therefore can never disagree, and no return is
 *     creditable against an invoice credited in full.
 * It is **creditable** when it owes a credit AND the live invoice is not `paid` (`RED-3` N-3; Q-E: a paid invoice
 * cannot be credited yet); it is **blocked by payment** when it owes a credit AND the live invoice IS `paid`.
 * `credit_target` (the invoice a credit must be issued against) is the live invoice exactly when creditable, computed
 * from THIS predicate and never inline (`SEC` L5-1 FINAL item 6) — so dropping "not paid" from it moves both.
 *
 * **The credited quantity is TWO named terms since sales step 7 C0** (`SEC` L5-1 §1.4's full C0 form and its
 * CORRECTED FINAL C0 note; `output9-sales-8-c0-amendments.md` A-8). Chunk A's single `0::numeric(19,6)` stood for two
 * different quantities:
 *   - {@see self::CREDITED_ON_RETURN_LINE} — credited against THIS return line (`credit_note_line.sales_return_line_id`):
 *     the first `LEAST` position, and the line's served `quantity_credited`;
 *   - {@see self::CREDITED_ON_FULFILMENT_LINE} — credited against the SHIPPED line on the live invoice, whoever's
 *     return it was and including adjustment credits (C1b, no return line): `credited(l)` in `billed(l) − credited(l)`,
 *     the second position, and the telescope's `C`.
 * Each is a correlated scalar subquery (an aggregate cannot sit in this `WHERE`), `COALESCE(…, 0::numeric(19,6))`: a
 * bare `0` would serialize `quantity_credited` at scale 0 (`SEC` §1.4's scale trap). Pinned by
 * `SalesReturnCreditedTermsTest` (the 0.0001 rounding row and the other-return row; mutations M-8 / M-9).
 *
 * **L5-1, decided (b) by `SEC` 2026-10-01:** `credit_target` stays null unless creditable, and PC-9's third deliberate
 * exception states the four bounded facts a `sales_return.view` holder without `invoice.view` can infer from it and
 * from `creditable` membership. `credit_blocked_by_payment` — the field that NAMES payment as the cause — is served
 * only to an `invoice.view` holder and is ABSENT otherwise (`RED-4` M4-1).
 *
 * **`quantity_creditable` (BK-58, `docs/session13/bk57-bk58-design.md` Revision 1).** Each return line serves what
 * `IssueCreditNote` takes for it now: the room ({@see self::creditTerms()}, written once per line) when the return is a
 * credit's to settle against a live, unpaid invoice and the line credits a positive amount at that room, else `0.000000`.
 * The predicate's line arm and the served column read the SAME lateral and the same `lineCreditsMoney()`, so there is one
 * spelling of the room. Within one statement's snapshot, `creditable` is true exactly when some line serves
 * `quantity_creditable > 0`. The header and the lines are two statements under READ COMMITTED, so a credit or decision
 * committed between them can split one read in either direction; the next read agrees (RED L-1). Served only to an
 * `invoice.view` holder, and absent otherwise (`SEC` S-6): the lines statement carries the column only for such a caller,
 * and ONE boolean, computed once per read, gates it with the decision members (`SEC` C-1).
 *
 * **`customer` (BK-68)** is the shipment's order's, read through `fulfilment` and `sales_order` and **never through an
 * invoice**: served from `live` or `stamp` it would appear only once an invoice exists, and so tell a caller without
 * `invoice.view` that one does. Both joins are inner on `NOT NULL` keys and unfiltered, so it is never null and an archived
 * customer is still named (`SECURITY_MODEL.md` PC-9's thirteenth exception).
 */
final readonly class SalesReturnReader
{
    /** Credited against one return line `%1$s` (see the class docblock). */
    private const CREDITED_ON_RETURN_LINE = <<<'SQL'
        COALESCE((SELECT SUM(cnl.quantity) FROM credit_note_line cnl
                   WHERE cnl.tenant_id = %1$s.tenant_id AND cnl.sales_return_line_id = %1$s.id), 0::numeric(19,6))
        SQL;

    /** Credited against shipped line `%1$s` on invoice `%2$s`, adjustments and other returns included. */
    private const CREDITED_ON_FULFILMENT_LINE = <<<'SQL'
        COALESCE((SELECT SUM(cfl.quantity) FROM credit_note_line cfl
                    JOIN credit_note cfn ON cfn.tenant_id = cfl.tenant_id AND cfn.id = cfl.credit_note_id
                   WHERE cfl.tenant_id = %1$s.tenant_id AND cfl.fulfilment_line_id = %1$s.id
                     AND cfn.invoice_id = %2$s.id), 0::numeric(19,6))
        SQL;

    public function __construct(
        private TenantContext $tenants,
        private CurrentTenant $tenant,
        private RequestIdentity $identities,
        private ExportBatches $batches,
    ) {
    }

    public function get(string $id): ?SalesReturnView
    {
        if (!Uuid::isValid($id)) {
            return null;
        }

        return $this->tenants->run(
            $this->tenant->tenantId(),
            fn (EntityManagerInterface $em): ?SalesReturnView => $this->readInside($em, Uuid::fromString($id)->toRfc4122()),
        );
    }

    /** Inside a transaction the caller already holds. */
    public function readInside(EntityManagerInterface $em, string $id): ?SalesReturnView
    {
        $connection = $em->getConnection();

        $row = $connection->fetchAssociative(self::headerSql().' WHERE r.id = ?::uuid', [$id]);
        if (false === $row) {
            return null;
        }

        // `SEC` C-1: one boolean for every invoice.view-only member of this read (decisions, cover, the creditable quantity).
        $invoiceReader = $this->invoiceReader();
        $lines = $connection->fetchAllAssociative(self::linesSql($invoiceReader).' WHERE srl.sales_return_id = ?::uuid'.self::LINES_ORDER, [$id]);

        return $this->view($row, $lines, $this->decisionsByLine($em, $lines, $invoiceReader), $this->undecidedByLine($em, [$row], $lines, $invoiceReader), $invoiceReader);
    }

    /**
     * Whether the caller holds `invoice.view` — the ONE source of the boolean each read computes once and passes to
     * `linesSql()`, `decisionsByLine()`, `undecidedByLine()` and `view()` (`SEC` C-1, `docs/session13/bk57-sec.md` §3). Every
     * member withheld from a non-holder (`credit_blocked_by_payment`, `adjustment_decision_owed`, the decision members,
     * `undecided_adjustments` and `quantity_creditable`) keys on it; a second `holds()` call would be a second test of one fact.
     */
    private function invoiceReader(): bool
    {
        return $this->identities->authenticated()->holds('invoice.view');
    }

    /**
     * `adjustment_decisions[]` per return line, for an `invoice.view` holder only (M-4); `null` — the members absent —
     * for anyone else, and no statement is run.
     *
     * @param list<array<string, mixed>> $lines
     *
     * @return array<string, list<AdjustmentDecisionView>>|null
     */
    private function decisionsByLine(EntityManagerInterface $em, array $lines, bool $invoiceReader): ?array
    {
        if (!$invoiceReader) {
            return null;
        }
        $byLine = [];
        if ([] === $lines) {
            return $byLine;
        }
        foreach ($em->getConnection()->fetchAllAssociative(self::decisionsOnReturnLinesSql(),
            ['{'.implode(',', array_map(static fn (array $line): string => (string) $line['id'], $lines)).'}']) as $d) {
            $byLine[(string) $d['sales_return_line_id']][] = new AdjustmentDecisionView(
                id: (string) $d['id'],
                creditNote: new CreditNoteNumberRef((string) $d['credit_note_id'], (string) $d['credit_note_number']),
                shippedFrom: new SalesLocationRef((string) $d['shipped_from_id'], (string) $d['shipped_from_code']),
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
     * `undecided_adjustments[]` per return line (BK-70), for an `invoice.view` holder only; `null` — the member absent — for
     * anyone else, and no statement is run. Nor is one run unless a header of this read says `adjustment_decision_owed`.
     *
     * @param list<array<string, mixed>> $rows  the headers
     * @param list<array<string, mixed>> $lines every line of them
     *
     * @return array<string, list<UndecidedAdjustmentView>>|null
     */
    private function undecidedByLine(EntityManagerInterface $em, array $rows, array $lines, bool $invoiceReader): ?array
    {
        if (!$invoiceReader) {
            return null;
        }
        $owing = [];
        foreach ($rows as $row) {
            if ((bool) $row['adjustment_decision_owed']) {
                $owing[(string) $row['id']] = true;
            }
        }
        $ids = [];
        foreach ($lines as $line) {
            if (isset($owing[(string) $line['sales_return_id']])) {
                $ids[] = (string) $line['id'];
            }
        }
        $byLine = [];
        if ([] === $ids) {
            return $byLine;
        }
        // Row by row: an export asks for the lines of a whole batch at once, and nothing limits a line's credits (G-115).
        foreach ($em->getConnection()->iterateAssociative(self::servedPairsSql(), ['{'.implode(',', $ids).'}']) as $pair) {
            $onReturn = (string) $pair['open_return_line'];
            $onCredit = (string) $pair['open_adjustment_line'];
            $byLine[(string) $pair['return_line_id']][] = new UndecidedAdjustmentView(
                id: (string) $pair['credit_note_line_id'],
                creditNote: new CreditNoteNumberRef((string) $pair['credit_note_id'], (string) $pair['credit_note_number']),
                reason: (string) $pair['reason'],
                shippedFrom: new SalesLocationRef((string) $pair['shipped_from_id'], (string) $pair['shipped_from_code']),
                quantityAtMost: bccomp($onReturn, $onCredit, 6) <= 0 ? $onReturn : $onCredit,
                quantityAtLeast: (string) $pair['proven_overlap'],
            );
        }

        return $byLine;
    }

    /**
     * **`ListSalesReturns` (sales step 7 R3)** — one keyset page, `sales_return_number` newest first. Each row is
     * byte-for-byte `GetSalesReturn`'s document: the same header statement (wrapped, so the filters read the SAME
     * predicate outcomes the read serves — `creditable` IS `credit_target`'s condition, design :236-238's one-predicate
     * requirement) and the same lines statement, batched with `= ANY`.
     *
     * Filters: `fulfilment_id`, `invoice_id` (the stamp: the invoice the return was recorded against), `creditable`
     * (the credit issuer's work queue, V2-C-16), `deducts` (`finance`'s review list — a list to reconcile against goods
     * actually received, not a detector, G-24), `credit_blocked_by_payment` (G-23's queue; the provider admits it only
     * for an `invoice.view` holder) and `q` (the document number, by prefix). An id of another workspace is a predicate
     * no visible row satisfies: an empty page, never a 404.
     */
    public function list(SalesReturnListCriteria $criteria): SalesReturnPage
    {
        return $this->tenants->run($this->tenant->tenantId(), function (EntityManagerInterface $em) use ($criteria): SalesReturnPage {
            // `SEC` C-1: one boolean for every invoice.view-only member of this read.
            $invoiceReader = $this->invoiceReader();
            [$rows, $hasMore] = self::headers($em, $criteria);
            $views = $this->views($em, $rows, $invoiceReader);

            $next = $previous = null;
            if ([] !== $rows) {
                $first = new Cursor((string) $rows[0]['sales_return_number'], (string) $rows[0]['id']);
                $lastRow = $rows[array_key_last($rows)];
                $last = new Cursor((string) $lastRow['sales_return_number'], (string) $lastRow['id']);
                [$next, $previous] = $criteria->isBackwards()
                    ? [$last->encode(), $hasMore ? $first->encode() : null]
                    : [$hasMore ? $last->encode() : null, null !== $criteria->after ? $first->encode() : null];
            }

            return new SalesReturnPage(
                items: $views,
                nextCursor: $next,
                previousCursor: $previous,
                // API-22: an EXISTS probe with no filter, only when the page is empty.
                tenantHasRows: [] === $rows ? (bool) $em->getConnection()->fetchOne('SELECT EXISTS (SELECT 1 FROM sales_return)') : true,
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
     * **It runs without JIT** ({@see self::WITHOUT_JIT}): Postgres would compile the header read and every batch's lines read
     * afresh, which takes longer than running them. The setting changes speed, not results, and ends with the transaction.
     * The whole database runs without JIT (BK-75, `Version20261226000100`); this keeps the export right where that setting is
     * missing, such as a restored copy or a connection older than the migration.
     *
     * @return array{iterable<SalesReturnView>, bool} the documents in the list's order (none when there are
     *         more than `limit`), and whether there are more
     */
    public function each(SalesReturnListCriteria $criteria): array
    {
        [$rows, $hasMore] = $this->tenants->run($this->tenant->tenantId(), static function (EntityManagerInterface $em) use ($criteria): array {
            $em->getConnection()->executeStatement(self::WITHOUT_JIT);

            return self::headers($em, $criteria);
        });

        return [$hasMore ? [] : $this->inBatches($rows), $hasMore];
    }

    /**
     * @param list<array<string, mixed>> $rows
     *
     * @return \Generator<SalesReturnView>
     */
    private function inBatches(array $rows): \Generator
    {
        if ([] === $rows) {
            return;
        }
        // `SEC` C-1: one boolean for every invoice.view-only member of this read, the same for every batch.
        $invoiceReader = $this->invoiceReader();
        $tenantId = $this->tenant->tenantId();
        $lines = $this->tenants->run($tenantId, static fn (EntityManagerInterface $em): array => $em->getConnection()->fetchAllKeyValue(
            self::LINE_COUNTS,
            ['{'.implode(',', array_map(static fn (array $row): string => (string) $row['id'], $rows)).'}'],
        ));

        foreach ($this->batches->of($rows, array_map(intval(...), $lines)) as $batch) {
            yield from $this->tenants->run($tenantId, fn (EntityManagerInterface $em): array => $this->views($em, $batch, $invoiceReader));
        }
    }

    /**
     * The view's headers, one statement: at most `limit`, in the list's order, and whether there are more.
     *
     * @return array{list<array<string, mixed>>, bool}
     */
    private static function headers(EntityManagerInterface $em, SalesReturnListCriteria $criteria): array
    {
        $connection = $em->getConnection();
        // One statement, `GetSalesReturn`'s header, with the filters in its own WHERE: the derived ones are the very
        // expressions the SELECT list serves (`creditable()`, `blockedByPayment()`), never a second copy.
        $where = [];
        $parameters = [];

        if (null !== $criteria->fulfilmentId) {
            $where[] = 'r.fulfilment_id = ?::uuid';
            $parameters[] = $criteria->fulfilmentId;
        }
        if (null !== $criteria->invoiceId) {
            $where[] = 'r.invoice_id = ?::uuid';
            $parameters[] = $criteria->invoiceId;
        }
        foreach ([[self::creditable(), $criteria->creditable], ['r.deducts', $criteria->deducts],
            [self::blockedByPayment(), $criteria->creditBlockedByPayment],
            [self::adjustmentDecisionOwed(), $criteria->adjustmentDecisionOwed]] as [$expression, $value]) {
            if (null !== $value) {
                $where[] = '('.$expression.') IS '.($value ? 'TRUE' : 'FALSE');
            }
        }
        // (s-iii), the owner's review list (design §5): returns carrying a live `same`, optionally decided since.
        if ($criteria->adjustmentDecidedSame) {
            $where[] = self::hasLiveSame(null !== $criteria->decidedSince);
            if (null !== $criteria->decidedSince) {
                $parameters[] = $criteria->decidedSince;
            }
        }
        if (null !== $criteria->search) {
            $where[] = 'r.sales_return_number LIKE ?';
            $parameters[] = addcslashes($criteria->search, '%_\\').'%';
        }
        $cursor = $criteria->after ?? $criteria->before;
        if (null !== $cursor) {
            // API-18: (sort key, id) as ONE row comparison; newest first, so forward continues BELOW the cursor.
            $where[] = \sprintf('(r.sales_return_number, r.id) %s (?, ?::uuid)', $criteria->isBackwards() ? '>' : '<');
            $parameters[] = $cursor->sortKey;
            $parameters[] = $cursor->id;
        }

        $direction = $criteria->isBackwards() ? 'ASC' : 'DESC';
        $sql = self::headerSql()
            .([] === $where ? '' : ' WHERE '.implode(' AND ', $where))
            .\sprintf(' ORDER BY r.sales_return_number %s, r.id %s LIMIT ?', $direction, $direction);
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
     * @return list<SalesReturnView>
     */
    private function views(EntityManagerInterface $em, array $rows, bool $invoiceReader): array
    {
        $linesByReturn = [];
        $allLines = [];
        if ([] !== $rows) {
            foreach ($em->getConnection()->fetchAllAssociative(
                self::linesSql($invoiceReader).' WHERE srl.sales_return_id = ANY (?::uuid[])'.self::LINES_ORDER,
                ['{'.implode(',', array_map(static fn (array $row): string => (string) $row['id'], $rows)).'}'],
            ) as $line) {
                $linesByReturn[(string) $line['sales_return_id']][] = $line;
                $allLines[] = $line;
            }
        }
        $decisions = $this->decisionsByLine($em, $allLines, $invoiceReader);
        $undecided = $this->undecidedByLine($em, $rows, $allLines, $invoiceReader);

        return array_map(fn (array $row): SalesReturnView => $this->view($row, $linesByReturn[(string) $row['id']] ?? [], $decisions, $undecided, $invoiceReader), $rows);
    }

    /**
     * The header, with the predicate's two outcomes. The statuses are the entity's constants, interpolated (no
     * placeholder), so the statement binds only the id.
     */
    private static function headerSql(): string
    {
        return \sprintf(<<<'SQL'
            SELECT r.id, r.sales_return_number, r.reason, r.returned_at, r.deducts, r.created_at,
                   f.id AS fulfilment_id, f.fulfilment_number,
                   stamp.id AS invoice_id, stamp.invoice_number,
                   u.id AS recorded_by_id, u.display_name AS recorded_by_display_name,
                   live.id AS live_invoice_id, live.invoice_number AS live_invoice_number,
                   c.id AS customer_id, c.code AS customer_code, c.name AS customer_name,
                   %1$s AS creditable,
                   %2$s AS credit_blocked_by_payment,
                   %4$s AS adjustment_decision_owed
              FROM sales_return r
              JOIN fulfilment f ON f.tenant_id = r.tenant_id AND f.id = r.fulfilment_id
              JOIN sales_order rso ON rso.tenant_id = f.tenant_id AND rso.id = f.sales_order_id
              JOIN customer c ON c.tenant_id = rso.tenant_id AND c.id = rso.customer_id
              JOIN app_user u ON u.tenant_id = r.tenant_id AND u.id = r.recorded_by_user_id
              LEFT JOIN invoice stamp ON stamp.tenant_id = r.tenant_id AND stamp.id = r.invoice_id
              LEFT JOIN invoice live ON live.tenant_id = r.tenant_id AND live.fulfilment_id = r.fulfilment_id AND live.status <> '%3$s'
            SQL, self::creditable(), self::blockedByPayment(), Invoice::STATUS_VOID, self::adjustmentDecisionOwed());
    }

    /** Creditable: owes a credit, and the live invoice is not paid (`RED-3` N-3). Needs `r` and `live`. */
    public static function creditable(): string
    {
        return \sprintf("(live.id IS NOT NULL AND %s AND live.status <> '%s')", self::owesACredit(), Invoice::STATUS_PAID);
    }

    /** Blocked by payment: owes a credit, and the live invoice IS paid (Q-E; G-23's queue). Needs `r` and `live`. */
    public static function blockedByPayment(): string
    {
        return \sprintf("(live.id IS NOT NULL AND %s AND live.status = '%s')", self::owesACredit(), Invoice::STATUS_PAID);
    }

    /**
     * **The shared predicate, minus the payment split**: the return's stamp makes it a credit's to settle, and some
     * line would credit a positive amount. Needs `r` (the return) and `live` (the fulfilment's live invoice) in scope;
     * binds no placeholder. `ListSalesReturns` (R3) and `IssueCreditNote` (C1) use THIS text.
     */
    public static function owesACredit(): string
    {
        return \sprintf(<<<'SQL'
            (
                %3$s
                AND EXISTS (
                    SELECT 1
                      FROM sales_return_line rl
                      JOIN fulfilment_line rfl ON rfl.tenant_id = rl.tenant_id AND rfl.id = rl.fulfilment_line_id
                      JOIN sales_order_line rsol ON rsol.tenant_id = rfl.tenant_id AND rsol.id = rfl.sales_order_line_id
                      %1$s
                     WHERE rl.tenant_id = r.tenant_id AND rl.sales_return_id = r.id
                       AND %2$s
                )
            )
            SQL,
            self::creditTerms('rl', 'rfl', 'live', 'crt'),
            self::lineCreditsMoney('rsol', 'crt'),
            self::stampedForCredit(),
        );
    }

    /**
     * The credit terms of return line `$rl` on shipped line `$fl` against invoice `$live`, written ONCE per line (BK-58,
     * RED M-4; the planner may still evaluate each use — X-1 measures): a one-row lateral with `open_on_line`
     * (openOnReturnLine), `billed` (billed) and `credited` (C, every credit on the shipped line on that invoice). Correlates
     * on the aliases given; binds no placeholder.
     */
    public static function creditTerms(string $rl, string $fl, string $live, string $alias): string
    {
        return \sprintf('CROSS JOIN LATERAL (SELECT %1$s::numeric(19,6) AS open_on_line, %2$s::numeric(19,6) AS billed, %3$s::numeric(19,6) AS credited) %4$s',
            self::openOnReturnLine($rl), self::billed($fl), self::creditedOnFulfilmentLine($fl, $live), $alias);
    }

    /** The room: the smaller of what is open on the return line and what the shipped line billed less every credit on it. */
    private static function room(string $t): string
    {
        return \sprintf('LEAST(%1$s.open_on_line, %1$s.billed - %1$s.credited)', $t);
    }

    /** The line arm: a positive price, positive room, and a positive telescoped amount at that room (design §4.4 8b). */
    private static function lineCreditsMoney(string $sol, string $t): string
    {
        return \sprintf('(%1$s.unit_price > 0 AND %2$s > 0 AND round((%3$s.credited + %2$s) * %1$s.unit_price, 4) - round(%3$s.credited * %1$s.unit_price, 4) > 0)',
            $sol, self::room($t), $t);
    }

    /**
     * `quantity_creditable` (BK-58): the room when the return is a credit's to settle against a live, unpaid invoice and the
     * line credits money, else 0, at scale 6. Needs `r`, `live`, `$sol` and the `creditTerms` lateral `$t` in scope.
     */
    public static function quantityCreditable(string $sol, string $t): string
    {
        return \sprintf("(CASE WHEN live.id IS NOT NULL AND live.status <> '%s' AND %s AND %s THEN %s ELSE 0 END)::numeric(19,6)",
            Invoice::STATUS_PAID, self::stampedForCredit(), self::lineCreditsMoney($sol, $t), self::room($t));
    }

    /**
     * **The stamp half of the shared predicate**: the return is a credit's to settle against the fulfilment's live
     * invoice — its stamp IS that invoice, or a void invoice of the same fulfilment (the reissue after an uncredited
     * void, F-2), or it is NULL and does not deduct (Q-L (a′)). Needs `r` and `live`. `IssueCreditNote` (C1) refuses a
     * return outside it (`credit_note.return_is_against_this_invoice`) with THIS text; the line half is its bounds and
     * its positive-amount refusal, priced by the same telescope.
     */
    public static function stampedForCredit(): string
    {
        return \sprintf(<<<'SQL'
            (r.invoice_id = live.id
             OR (r.invoice_id IS NULL AND NOT r.deducts)
             OR EXISTS (SELECT 1 FROM invoice v
                         WHERE v.tenant_id = r.tenant_id AND v.id = r.invoice_id
                           AND v.fulfilment_id = r.fulfilment_id AND v.status = '%s'))
            SQL, Invoice::STATUS_VOID);
    }

    /** Credited against return line `$alias` (the first `LEAST` position; the served `quantity_credited`). */
    public static function creditedOnReturnLine(string $alias): string
    {
        return \sprintf(self::CREDITED_ON_RETURN_LINE, $alias);
    }

    /** Credited against shipped line `$lineAlias` on invoice `$invoiceAlias` — every credit, adjustments included. */
    public static function creditedOnFulfilmentLine(string $lineAlias, string $invoiceAlias): string
    {
        return \sprintf(self::CREDITED_ON_FULFILMENT_LINE, $lineAlias, $invoiceAlias);
    }

    /**
     * `returned_before_issue(l)`: the quantity of shipped line `$alias` that came back on DEDUCTING returns (Q-L (a′)),
     * which `IssueInvoice` takes off the bill (`sales_return ⋈ sales_return_line`; `deducts` is the header's column).
     */
    public static function returnedBeforeIssue(string $alias): string
    {
        return \sprintf(<<<'SQL'
            COALESCE((SELECT SUM(dl.quantity)
                        FROM sales_return_line dl
                        JOIN sales_return dr ON dr.tenant_id = dl.tenant_id AND dr.id = dl.sales_return_id
                       WHERE dl.tenant_id = %1$s.tenant_id AND dl.fulfilment_line_id = %1$s.id AND dr.deducts), 0::numeric(19,6))
            SQL, $alias);
    }

    // ---------------------------------------------------------------------------
    // G-29 / G-30 part 3 — the adjustment-decision terms, written ONCE, here (design §2.3; test 20 holds the literal
    // `adjustment_decision` to this class, AdjustmentDecisionWriter and CreditNoteWriter's INSERT). A row is LIVE while no
    // `reversal` row names it (D2 (b), §2.4). Each fragment correlates on the aliases it is given and binds no
    // placeholder; inner aliases are unique per fragment, so fragments nest.
    // ---------------------------------------------------------------------------

    /** Live (not reversed) decision row `$alias`. */
    private static function live(string $alias, string $inner): string
    {
        return \sprintf('NOT EXISTS (SELECT 1 FROM adjustment_decision %2$s WHERE %2$s.tenant_id = %1$s.tenant_id AND %2$s.reverses_id = %1$s.id)', $alias, $inner);
    }

    /** `sameOnReturnLine(rl)`: Σ live `same` quantities on return line `$rl`. */
    public static function sameOnReturnLine(string $rl): string
    {
        return \sprintf(<<<'SQL'
            COALESCE((SELECT SUM(sdr.quantity) FROM adjustment_decision sdr
                       WHERE sdr.tenant_id = %1$s.tenant_id AND sdr.sales_return_line_id = %1$s.id AND sdr.kind = 'same'
                         AND %2$s), 0::numeric(19,6))
            SQL, $rl, self::live('sdr', 'sdrx'));
    }

    /** `sameOnAdjustmentLine(cnl)`: Σ live `same` quantities on adjustment line `$cnl`. */
    public static function sameOnAdjustmentLine(string $cnl): string
    {
        return \sprintf(<<<'SQL'
            COALESCE((SELECT SUM(sda.quantity) FROM adjustment_decision sda
                       WHERE sda.tenant_id = %1$s.tenant_id AND sda.credit_note_line_id = %1$s.id AND sda.kind = 'same'
                         AND %2$s), 0::numeric(19,6))
            SQL, $cnl, self::live('sda', 'sdax'));
    }

    /** `openOnReturnLine(rl)` = returned − credited against it − recorded as already credited. */
    public static function openOnReturnLine(string $rl): string
    {
        return \sprintf('(%1$s.quantity - %2$s - %3$s)', $rl, self::creditedOnReturnLine($rl), self::sameOnReturnLine($rl));
    }

    /** `openOnAdjustmentLine(cnl)` = adjusted − recorded as returned. A bare quantity: the adjustment filter is `undecidedPair`'s. */
    public static function openOnAdjustmentLine(string $cnl): string
    {
        return \sprintf('(%1$s.quantity - %2$s)', $cnl, self::sameOnAdjustmentLine($cnl));
    }

    /** A live `distinct` row exists for the pair (`$rl`, `$cnl`). */
    public static function liveDistinctOnPair(string $rl, string $cnl): string
    {
        return \sprintf(<<<'SQL'
            EXISTS (SELECT 1 FROM adjustment_decision ldp
                     WHERE ldp.tenant_id = %1$s.tenant_id AND ldp.sales_return_line_id = %1$s.id
                       AND ldp.credit_note_line_id = %2$s.id AND ldp.kind = 'distinct' AND %3$s)
            SQL, $rl, $cnl, self::live('ldp', 'ldpx'));
    }

    /**
     * **THE definition of "the same order line in the same shipment"** (BK-71): shipped line `$part` is `$fl`, or what the
     * same order line shipped from another location in that shipment. Goods and credits are compared over these parts;
     * billing, room and rounding stay per shipped line.
     */
    public static function partOfOrderLine(string $part, string $fl): string
    {
        return \sprintf('(%1$s.tenant_id = %2$s.tenant_id AND %1$s.fulfilment_id = %2$s.fulfilment_id AND %1$s.sales_order_line_id = %2$s.sales_order_line_id)', $part, $fl);
    }

    /** Return line `$rl` and credit-note line `$cnl` are on one order line of one shipment. */
    public static function onOneOrderLine(string $rl, string $cnl): string
    {
        return \sprintf(<<<'SQL'
            EXISTS (SELECT 1 FROM fulfilment_line opa JOIN fulfilment_line opb ON %3$s
                     WHERE opa.tenant_id = %1$s.tenant_id AND opa.id = %1$s.fulfilment_line_id
                       AND opb.id = %2$s.fulfilment_line_id)
            SQL, $rl, $cnl, self::partOfOrderLine('opb', 'opa'));
    }

    /**
     * **`undecidedPair(rl, cnl)`** (J-13): `$cnl` is a line of an ADJUSTMENT (no return) on invoice `$live`, on `$rl`'s
     * order line in the shipment, whichever location each shipped from (BK-71); both have open units; and no live
     * `distinct` decides the pair. The adjustment filter is in this
     * term's own text, so a return credit's line never forms a pair (test 22, M21).
     */
    public static function undecidedPair(string $rl, string $cnl, string $live): string
    {
        return \sprintf(<<<'SQL'
            (EXISTS (SELECT 1 FROM credit_note upn
                      WHERE upn.tenant_id = %2$s.tenant_id AND upn.id = %2$s.credit_note_id
                        AND upn.sales_return_id IS NULL AND upn.invoice_id = %3$s.id)
             AND %7$s
             AND %4$s > 0
             AND %5$s > 0
             AND NOT %6$s)
            SQL, $rl, $cnl, $live, self::openOnReturnLine($rl), self::openOnAdjustmentLine($cnl), self::liveDistinctOnPair($rl, $cnl),
            self::onOneOrderLine($rl, $cnl));
    }

    /** Return line `$rl` has an undecided pair with some adjustment line on invoice `$live`: read from its order line's parts. */
    public static function hasUndecidedPair(string $rl, string $live): string
    {
        return \sprintf(<<<'SQL'
            EXISTS (SELECT 1 FROM fulfilment_line hfl
                      JOIN fulfilment_line hpt ON %3$s
                      JOIN credit_note_line hup ON hup.tenant_id = hpt.tenant_id AND hup.fulfilment_line_id = hpt.id
                     WHERE hfl.tenant_id = %1$s.tenant_id AND hfl.id = %1$s.fulfilment_line_id
                       AND %2$s)
            SQL, $rl, self::undecidedPair($rl, 'hup', $live), self::partOfOrderLine('hpt', 'hfl'));
    }

    /**
     * **`adjustment_decision_owed`** (design §5): the return is a credit's to settle against the live invoice AND some
     * line has an undecided pair. Needs `r` and `live`. Served and filtered only for an `invoice.view` holder.
     */
    public static function adjustmentDecisionOwed(): string
    {
        return \sprintf(<<<'SQL'
            (live.id IS NOT NULL AND %1$s
             AND EXISTS (SELECT 1 FROM sales_return_line orl
                          WHERE orl.tenant_id = r.tenant_id AND orl.sales_return_id = r.id AND %2$s))
            SQL, self::stampedForCredit(), self::hasUndecidedPair('orl', 'live'));
    }

    /** `billed(l)` = shipped − returned before issue (the issuer's formula; one copy, J-13). */
    public static function billed(string $fl): string
    {
        return \sprintf('(%1$s.quantity - %2$s)', $fl, self::returnedBeforeIssue($fl));
    }

    /** `billed` over every part of `$fl`'s order line in the shipment: the figure the overlap proof needs. */
    public static function billedOnOrderLine(string $fl): string
    {
        return \sprintf('(SELECT COALESCE(SUM(%s), 0::numeric(19,6)) FROM fulfilment_line bpt WHERE %s)',
            self::billed('bpt'), self::partOfOrderLine('bpt', $fl));
    }

    /** `creditedByReturns(l, live)`: Σ return-credit quantities on `$fl`'s order line in the shipment, on invoice `$live`. */
    public static function creditedByReturns(string $fl, string $live): string
    {
        return \sprintf(<<<'SQL'
            COALESCE((SELECT SUM(cbr.quantity) FROM credit_note_line cbr
                        JOIN credit_note cbrn ON cbrn.tenant_id = cbr.tenant_id AND cbrn.id = cbr.credit_note_id
                       WHERE cbr.tenant_id = %1$s.tenant_id AND cbr.fulfilment_line_id IN (SELECT cpt.id FROM fulfilment_line cpt WHERE %3$s)
                         AND cbrn.invoice_id = %2$s.id AND cbrn.sales_return_id IS NOT NULL), 0::numeric(19,6))
            SQL, $fl, $live, self::partOfOrderLine('cpt', $fl));
    }

    /** `sameOnLine(l, live)`: Σ live `same` quantities whose adjustment line is on `$fl`'s order line in the shipment and on `$live`. */
    public static function sameOnLine(string $fl, string $live): string
    {
        return \sprintf(<<<'SQL'
            COALESCE((SELECT SUM(sol2.quantity) FROM adjustment_decision sol2
                        JOIN credit_note_line soll ON soll.tenant_id = sol2.tenant_id AND soll.id = sol2.credit_note_line_id
                        JOIN credit_note soln ON soln.tenant_id = soll.tenant_id AND soln.id = soll.credit_note_id
                       WHERE sol2.tenant_id = %1$s.tenant_id AND sol2.kind = 'same'
                         AND soll.fulfilment_line_id IN (SELECT spt.id FROM fulfilment_line spt WHERE %4$s)
                         AND soln.invoice_id = %2$s.id AND %3$s), 0::numeric(19,6))
            SQL, $fl, $live, self::live('sol2', 'sol2x'), self::partOfOrderLine('spt', $fl));
    }

    /**
     * **`provenOverlap(rl, cnl)`** (FR-4) = `GREATEST(creditedByReturns(l) + sameOnLine(l) + openOnReturnLine(rl) +
     * openOnAdjustmentLine(cnl) − billedOnOrderLine(l), 0)`, `l` = shipped line `$fl`'s whole order line in the shipment (BK-71):
     * one location's figures prove nothing, because a clerk may record goods on another. `distinctIsImpossible` is `provenOverlap > 0`
     * (one copy: {@see self::distinctIsImpossible()}). The proof that an overlap of at least this many units exists is
     * design §4.4, given that the earlier records were true.
     */
    public static function provenOverlap(string $rl, string $cnl, string $fl, string $live): string
    {
        return \sprintf('GREATEST(%1$s + %2$s + %3$s + %4$s - %5$s, 0::numeric(19,6))',
            self::creditedByReturns($fl, $live), self::sameOnLine($fl, $live), self::openOnReturnLine($rl),
            self::openOnAdjustmentLine($cnl), self::billedOnOrderLine($fl));
    }

    /** `distinctIsImpossible(rl, cnl)` (J-1): the arithmetic proves overlap, so a `distinct` would be false. */
    public static function distinctIsImpossible(string $rl, string $cnl, string $fl, string $live): string
    {
        return '('.self::provenOverlap($rl, $cnl, $fl, $live).' > 0)';
    }

    /**
     * **FR-9, the joint check over live `distinct`s**, on values each read through the terms above:
     * refuse when `Cr + Same + max(open(rl) + Σ_{cnl' ∈ D(rl) ∪ {cnl}} open(cnl'), open(cnl) + Σ_{rl' ∈ D(cnl) ∪ {rl}}
     * open(rl')) > billed`. Returns the joint excess (`'0.000000'` when possible). `$adjustmentSide` is
     * `open(cnl')` for every cnl' in `D(rl) ∪ {cnl}`, `$returnSide` `open(rl')` for every rl' in `D(cnl) ∪ {rl}` — each
     * keyed by id so the union is a set.
     *
     * @param array<string, string> $adjustmentSide
     * @param array<string, string> $returnSide
     */
    public static function jointExcess(string $creditedByReturns, string $sameOnLine, string $billed,
        string $openReturnLine, string $openAdjustmentLine, array $adjustmentSide, array $returnSide): string
    {
        $a = $openReturnLine;
        foreach ($adjustmentSide as $open) {
            $a = bcadd($a, $open, 6);
        }
        $b = $openAdjustmentLine;
        foreach ($returnSide as $open) {
            $b = bcadd($b, $open, 6);
        }
        $excess = bcsub(bcadd(bcadd($creditedByReturns, $sameOnLine, 6), 1 === bccomp($a, $b, 6) ? $a : $b, 6), $billed, 6);

        return 1 === bccomp($excess, '0', 6) ? $excess : '0.000000';
    }

    /**
     * **`decisionRound(rl, cnl)`** (design §2.4, final RED R-7 (b)) = `1 + count of REVERSED kind='distinct' rows on the
     * pair` — the ONE count every `distinct` writer uses for `decision_round`, read under `InvoiceRowLock`. A writer
     * counting every `distinct` instead would mint `max + 1` beside a live row (M36).
     */
    public static function decisionRound(string $rl, string $cnl): string
    {
        return \sprintf(<<<'SQL'
            (1 + (SELECT count(*) FROM adjustment_decision drd
                   WHERE drd.tenant_id = %1$s.tenant_id AND drd.sales_return_line_id = %1$s.id
                     AND drd.credit_note_line_id = %2$s.id AND drd.kind = 'distinct' AND NOT %3$s))::smallint
            SQL, $rl, $cnl, self::live('drd', 'drdx'));
    }

    /**
     * **`pending(l, live)`** (design §2.3; G-29): Σ over the return lines on shipped line `$fl` of returns STAMPED FOR CREDIT
     * against `live`, of `GREATEST(openOnReturnLine(rl), 0)` — the units a return still owes a credit for. No billed
     * `LEAST`, and rightly (RED §4): `IssueAdjustmentCreditNote`'s step 10 compares `credited + pending + q` to billed. A
     * pre-invoice DEDUCTING return is not stamped for credit, so it is not pending (it already left the bill, M15).
     * Needs the invoice in scope as `live` (`stampedForCredit()` names it); the inner return is aliased `r` for the same
     * reason and shadows any outer `r` inside this subquery only.
     */
    public static function pending(string $fl): string
    {
        return \sprintf(<<<'SQL'
            COALESCE((SELECT SUM(GREATEST(%2$s, 0::numeric(19,6)))
                        FROM sales_return_line prl
                        JOIN sales_return r ON r.tenant_id = prl.tenant_id AND r.id = prl.sales_return_id
                       WHERE prl.tenant_id = %1$s.tenant_id AND prl.fulfilment_line_id = %1$s.id AND %3$s), 0::numeric(19,6))
            SQL, $fl, self::openOnReturnLine('prl'), self::stampedForCredit());
    }

    /**
     * **The undecided pairs of the return lines `= ANY (?::uuid[])` with an adjustment line on invoice `?`** (§4.1 8c; §4.2
     * step 10's causes (i)/(i′)): one row per pair, with both numbers, the order line, the open quantities and
     * `provenOverlap` — `distinctIsImpossible` is `proven_overlap > 0`. One copy of `undecidedPair`; the writers add none.
     */
    public static function undecidedPairsSql(): string
    {
        return self::pairsSql('live.id = ?::uuid');
    }

    /**
     * The same pairs for the read (BK-70): of the return lines `= ANY (?::uuid[])` of returns that OWE a decision, each
     * against its own shipment's live invoice, with what `undecided_adjustments[]` serves beside them. The caller passes only
     * lines of returns whose header says `adjustment_decision_owed`: that flag holds the stamp check, so it isn't repeated here.
     */
    private static function servedPairsSql(): string
    {
        return self::pairsSql(
            \sprintf("live.fulfilment_id = r.fulfilment_id AND live.status <> '%s'", Invoice::STATUS_VOID),
            ",\n       cn.id::text AS credit_note_id, cn.reason, asl.id::text AS shipped_from_id, asl.code AS shipped_from_code",
            "\n  JOIN storage_location asl ON asl.tenant_id = apt.tenant_id AND asl.id = apt.storage_location_id",
        );
    }

    /**
     * The one text of both: `$live` picks the invoice, `$columns` and `$joins` are what a caller adds.
     *
     * `OFFSET 0` keeps two steps where they are written: the return lines first, and the parts looked up from a shipped
     * line. Without it the planner joins every shipped line of the workspace to its parts first, because it expects a
     * handful of rows from that join (BK-70: 454 ms for a page of 200). So the line ids are the first parameter.
     */
    private static function pairsSql(string $live, string $columns = '', string $joins = ''): string
    {
        return \sprintf(<<<'SQL'
            SELECT r.id::text AS return_id, r.sales_return_number, rl.id::text AS return_line_id, cn.credit_note_number,
                   cnl.id::text AS credit_note_line_id, sol.line_number,
                   %1$s::numeric(19,6) AS open_return_line, %2$s::numeric(19,6) AS open_adjustment_line,
                   %3$s::numeric(19,6) AS proven_overlap%7$s
              FROM (SELECT * FROM sales_return_line WHERE id = ANY (?::uuid[]) OFFSET 0) rl
              JOIN sales_return r ON r.tenant_id = rl.tenant_id AND r.id = rl.sales_return_id
              JOIN invoice live ON live.tenant_id = rl.tenant_id AND %6$s
              JOIN fulfilment_line fl ON fl.tenant_id = rl.tenant_id AND fl.id = rl.fulfilment_line_id
              JOIN sales_order_line sol ON sol.tenant_id = fl.tenant_id AND sol.id = fl.sales_order_line_id
              CROSS JOIN LATERAL (SELECT p1.* FROM fulfilment_line p1 WHERE %5$s OFFSET 0) apt
              JOIN credit_note_line cnl ON cnl.tenant_id = apt.tenant_id AND cnl.fulfilment_line_id = apt.id
              JOIN credit_note cn ON cn.tenant_id = cnl.tenant_id AND cn.id = cnl.credit_note_id%8$s
             WHERE %4$s
             ORDER BY sol.line_number, r.sales_return_number, cn.credit_note_number, cnl.id, rl.id
            SQL,
            self::openOnReturnLine('rl'),
            self::openOnAdjustmentLine('cnl'),
            self::provenOverlap('rl', 'cnl', 'fl', 'live'),
            self::undecidedPair('rl', 'cnl', 'live'),
            self::partOfOrderLine('p1', 'fl'),
            $live,
            $columns,
            $joins,
        );
    }

    /**
     * **The pending return lines on the shipped lines `= ANY (?::uuid[])` of invoice `?`** (§4.2 step 10, whose room
     * is per shipped line): every return line stamped for credit against the invoice that still has open units, with its
     * return's number and reason. Step 11 asks {@see self::returnsToNameSql()} instead.
     */
    public static function pendingReturnLinesSql(): string
    {
        return \sprintf(<<<'SQL'
            SELECT r.id::text AS return_id, r.sales_return_number, r.reason, rl.id::text AS return_line_id,
                   rl.fulfilment_line_id::text AS fulfilment_line_id, sol.line_number, %1$s::numeric(19,6) AS open_return_line
              FROM sales_return_line rl
              JOIN sales_return r ON r.tenant_id = rl.tenant_id AND r.id = rl.sales_return_id
              JOIN invoice live ON live.tenant_id = rl.tenant_id AND live.id = ?::uuid
              JOIN fulfilment_line fl ON fl.tenant_id = rl.tenant_id AND fl.id = rl.fulfilment_line_id
              JOIN sales_order_line sol ON sol.tenant_id = fl.tenant_id AND sol.id = fl.sales_order_line_id
             WHERE rl.fulfilment_line_id = ANY (?::uuid[]) AND %1$s > 0 AND %2$s
             ORDER BY sol.line_number, r.sales_return_number, rl.id
            SQL, self::openOnReturnLine('rl'), self::stampedForCredit());
    }

    /**
     * The return lines an adjustment on invoice `?`'s shipped lines `= ANY (?::uuid[])` must name (§4.2 step 11): on any part
     * of the same order line in the shipment, stamped for credit, open, and still able to credit money on their own part. One
     * with no room left there can never be credited, so there is nothing to confirm.
     */
    public static function returnsToNameSql(): string
    {
        return \sprintf(<<<'SQL'
            SELECT r.id::text AS return_id, r.sales_return_number, r.reason, rl.id::text AS return_line_id,
                   sol.id::text AS sales_order_line_id, sol.line_number, %1$s::numeric(19,6) AS open_return_line
              FROM sales_return_line rl
              JOIN sales_return r ON r.tenant_id = rl.tenant_id AND r.id = rl.sales_return_id
              JOIN invoice live ON live.tenant_id = rl.tenant_id AND live.id = ?::uuid
              JOIN fulfilment_line fl ON fl.tenant_id = rl.tenant_id AND fl.id = rl.fulfilment_line_id
              JOIN sales_order_line sol ON sol.tenant_id = fl.tenant_id AND sol.id = fl.sales_order_line_id
              %2$s
             WHERE rl.fulfilment_line_id IN (SELECT npt.id FROM fulfilment_line apt JOIN fulfilment_line npt ON %3$s
                                              WHERE apt.id = ANY (?::uuid[]))
               AND %1$s > 0 AND %4$s AND %5$s
             ORDER BY sol.line_number, r.sales_return_number, rl.id
            SQL, self::openOnReturnLine('rl'), self::creditTerms('rl', 'fl', 'live', 'lt'), self::partOfOrderLine('npt', 'apt'),
            self::stampedForCredit(), self::lineCreditsMoney('sol', 'lt'));
    }

    /**
     * The `distinct` row a named pending return gets against a NEW adjustment line (§4.2 step 12): `decisionRound` is the
     * ONE count (R-7 (b)), read for the pair `(?, ?)`.
     */
    public static function decisionRoundSql(): string
    {
        return \sprintf('SELECT %s FROM sales_return_line rl JOIN credit_note_line cnl ON cnl.tenant_id = rl.tenant_id AND cnl.id = ?::uuid WHERE rl.id = ?::uuid',
            self::decisionRound('rl', 'cnl'));
    }

    /**
     * Every decision on the return lines `= ANY (?::uuid[])`, oldest first, with the adjustment's number, the location the
     * credited units left from (BK-70; an archived one too, so no decision disappears) and the recorder —
     * `adjustment_decisions[]` (design §5). One copy; `invoice.view` holders only.
     */
    public static function decisionsOnReturnLinesSql(): string
    {
        return <<<'SQL'
            SELECT ad.id, ad.sales_return_line_id, ad.kind, ad.quantity, ad.reverses_id, ad.created_at,
                   cn.id AS credit_note_id, cn.credit_note_number, asl.id AS shipped_from_id, asl.code AS shipped_from_code,
                   u.id AS recorded_by_id, u.display_name AS recorded_by_display_name
              FROM adjustment_decision ad
              JOIN credit_note_line cnl ON cnl.tenant_id = ad.tenant_id AND cnl.id = ad.credit_note_line_id
              JOIN credit_note cn ON cn.tenant_id = cnl.tenant_id AND cn.id = cnl.credit_note_id
              JOIN fulfilment_line afl ON afl.tenant_id = cnl.tenant_id AND afl.id = cnl.fulfilment_line_id
              JOIN storage_location asl ON asl.tenant_id = afl.tenant_id AND asl.id = afl.storage_location_id
              JOIN app_user u ON u.tenant_id = ad.tenant_id AND u.id = ad.recorded_by_user_id
             WHERE ad.sales_return_line_id = ANY (?::uuid[])
             ORDER BY ad.created_at, ad.id
            SQL;
    }

    /**
     * Every decision on the credit-note lines `= ANY (?::uuid[])`, oldest first, with the return's number and the
     * recorder — `return_decisions[]` (design §5). One copy, used by `CreditNoteReader`; `invoice.view` holders only.
     */
    public static function decisionsOnAdjustmentLinesSql(): string
    {
        return <<<'SQL'
            SELECT ad.id, ad.credit_note_line_id, ad.sales_return_line_id, ad.kind, ad.quantity, ad.reverses_id, ad.created_at,
                   r.id AS sales_return_id, r.sales_return_number, u.id AS recorded_by_id, u.display_name AS recorded_by_display_name
              FROM adjustment_decision ad
              JOIN sales_return_line rl ON rl.tenant_id = ad.tenant_id AND rl.id = ad.sales_return_line_id
              JOIN sales_return r ON r.tenant_id = rl.tenant_id AND r.id = rl.sales_return_id
              JOIN app_user u ON u.tenant_id = ad.tenant_id AND u.id = ad.recorded_by_user_id
             WHERE ad.credit_note_line_id = ANY (?::uuid[])
             ORDER BY ad.created_at, ad.id
            SQL;
    }

    /** The numbers of the adjustments with a live `same` on return line `?` — FR-7's copy (`CreditNoteWriter`). */
    public static function adjustmentsRecordedSameOnReturnLineSql(): string
    {
        return \sprintf(<<<'SQL'
            SELECT DISTINCT cn.credit_note_number
              FROM adjustment_decision asr
              JOIN credit_note_line cnl ON cnl.tenant_id = asr.tenant_id AND cnl.id = asr.credit_note_line_id
              JOIN credit_note cn ON cn.tenant_id = cnl.tenant_id AND cn.id = cnl.credit_note_id
             WHERE asr.sales_return_line_id = ?::uuid AND asr.kind = 'same' AND %s
             ORDER BY 1
            SQL, self::live('asr', 'asrx'));
    }

    /** A return line has a live `same` (the owner's review filter, (s-iii)); `decided_since` bounds by `?` when given. */
    private static function hasLiveSame(bool $since): string
    {
        return \sprintf(<<<'SQL'
            EXISTS (SELECT 1 FROM sales_return_line hsl
                      JOIN adjustment_decision hsd ON hsd.tenant_id = hsl.tenant_id AND hsd.sales_return_line_id = hsl.id
                     WHERE hsl.tenant_id = r.tenant_id AND hsl.sales_return_id = r.id AND hsd.kind = 'same' AND %s%s)
            SQL, self::live('hsd', 'hsdx'), $since ? ' AND hsd.created_at >= ?::timestamptz' : '');
    }

    /**
     * The lines statement. For an `invoice.view` holder (`$invoiceReader`, the read's ONE boolean, `SEC` C-1) it also
     * joins the return and the fulfilment's live invoice and serves `quantity_creditable` through {@see self::creditTerms()};
     * for anyone else the column is not in the statement at all (`SEC` S-6, defence in depth beside `view()`).
     */
    private static function linesSql(bool $invoiceReader): string
    {
        return \sprintf(<<<'SQL'
        SELECT srl.id, srl.sales_return_id, srl.quantity, %1$s AS quantity_credited, %2$s AS quantity_covered_by_adjustment,
               fl.id AS fulfilment_line_id, sol.id AS sales_order_line_id, sol.line_number,
               i.id AS inventory_item_id, i.sku AS inventory_item_sku, i.name AS inventory_item_name,
               i.unit_of_measure_code AS inventory_item_unit_of_measure_code,
               fsl.id AS shipped_from_id, fsl.code AS shipped_from_code,
               sl.id AS storage_location_id, sl.code AS storage_location_code%3$s
          FROM sales_return_line srl
          JOIN fulfilment_line fl ON fl.tenant_id = srl.tenant_id AND fl.id = srl.fulfilment_line_id
          JOIN sales_order_line sol ON sol.tenant_id = fl.tenant_id AND sol.id = fl.sales_order_line_id
          JOIN inventory_item i ON i.tenant_id = sol.tenant_id AND i.id = sol.inventory_item_id
          JOIN storage_location fsl ON fsl.tenant_id = fl.tenant_id AND fsl.id = fl.storage_location_id
          JOIN storage_location sl ON sl.tenant_id = srl.tenant_id AND sl.id = srl.storage_location_id%4$s
        SQL,
            self::creditedOnReturnLine('srl'),
            self::sameOnReturnLine('srl'),
            $invoiceReader ? ",\n               ".self::quantityCreditable('sol', 'lt').' AS quantity_creditable' : '',
            $invoiceReader ? \sprintf(<<<'SQL'

          JOIN sales_return r ON r.tenant_id = srl.tenant_id AND r.id = srl.sales_return_id
          LEFT JOIN invoice live ON live.tenant_id = r.tenant_id AND live.fulfilment_id = r.fulfilment_id AND live.status <> '%s'
          %s
        SQL, Invoice::STATUS_VOID, self::creditTerms('srl', 'fl', 'live', 'lt')) : '',
        );
    }

    /** `LOCAL`: it ends with the transaction, so under PgBouncer's transaction pooling no later request inherits it. */
    private const WITHOUT_JIT = 'SET LOCAL jit = off';

    /** How many lines each document has, read before the lines themselves (BK-73). */
    private const LINE_COUNTS = 'SELECT sales_return_id, count(*) FROM sales_return_line WHERE sales_return_id = ANY (?::uuid[]) GROUP BY sales_return_id';

    private const LINES_ORDER = ' ORDER BY sol.line_number, fl.storage_location_id, srl.id';

    /**
     * @param array<string, mixed>                               $row
     * @param list<array<string, mixed>>                         $lines
     * @param array<string, list<AdjustmentDecisionView>>|null   $decisions null: the caller lacks `invoice.view`
     * @param array<string, list<UndecidedAdjustmentView>>|null  $undecided null: the same
     * @param bool                                               $invoiceReader the read's ONE `invoice.view` boolean (`SEC` C-1)
     */
    private function view(array $row, array $lines, ?array $decisions, ?array $undecided, bool $invoiceReader): SalesReturnView
    {
        $creditable = (bool) $row['creditable'];

        return new SalesReturnView(
            id: (string) $row['id'],
            salesReturnNumber: (string) $row['sales_return_number'],
            reason: (string) $row['reason'],
            returnedAt: (string) SalesOrderRow::timestamp($row['returned_at']),
            fulfilment: new FulfilmentRef((string) $row['fulfilment_id'], (string) $row['fulfilment_number']),
            invoice: null === $row['invoice_id'] ? null : new InvoiceNumberRef((string) $row['invoice_id'], (string) $row['invoice_number']),
            creditTarget: $creditable ? new InvoiceNumberRef((string) $row['live_invoice_id'], (string) $row['live_invoice_number']) : null,
            deducts: (bool) $row['deducts'],
            recordedBy: new SalesActorRef((string) $row['recorded_by_id'], (string) $row['recorded_by_display_name']),
            createdAt: (string) SalesOrderRow::timestamp($row['created_at']),
            lines: array_map(static fn (array $line): SalesReturnLineView => new SalesReturnLineView(
                id: (string) $line['id'],
                fulfilmentLine: new ShippedLineRef(
                    (string) $line['fulfilment_line_id'],
                    new SalesLineRef((string) $line['sales_order_line_id'], (int) $line['line_number']),
                    new SalesItemRef((string) $line['inventory_item_id'], (string) $line['inventory_item_sku'], (string) $line['inventory_item_name']),
                    new SalesLocationRef((string) $line['shipped_from_id'], (string) $line['shipped_from_code']),
                ),
                inventoryItem: new SalesItemRef((string) $line['inventory_item_id'], (string) $line['inventory_item_sku'], (string) $line['inventory_item_name']),
                quantity: (string) $line['quantity'],
                unitOfMeasureCode: (string) $line['inventory_item_unit_of_measure_code'],
                storageLocation: new SalesLocationRef((string) $line['storage_location_id'], (string) $line['storage_location_code']),
                quantityCredited: (string) $line['quantity_credited'],
                // G-29 / G-30 part 3 (M-4): decision members are an `invoice.view` holder's alone, absent otherwise.
                quantityCoveredByAdjustment: $invoiceReader ? (string) $line['quantity_covered_by_adjustment'] : null,
                adjustmentDecisions: $invoiceReader ? ($decisions[(string) $line['id']] ?? []) : null,
                // BK-58 (`SEC` S-6): the creditable quantity is an `invoice.view` holder's alone, absent otherwise.
                quantityCreditable: $invoiceReader ? (string) $line['quantity_creditable'] : null,
                // BK-70: and so is what the line still has to be compared with; `[]` says it owes nothing.
                undecidedAdjustments: $invoiceReader ? ($undecided[(string) $line['id']] ?? []) : null,
            ), $lines),
            customer: new SalesCustomerRef((string) $row['customer_id'], (string) $row['customer_code'], (string) $row['customer_name']),
            // M4-1: the field that names payment as the cause is an `invoice.view` holder's alone.
            creditBlockedByPayment: $invoiceReader ? (bool) $row['credit_blocked_by_payment'] : null,
            adjustmentDecisionOwed: $invoiceReader ? (bool) $row['adjustment_decision_owed'] : null,
        );
    }
}
