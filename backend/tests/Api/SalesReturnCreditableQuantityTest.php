<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use Symfony\Component\Uid\Uuid;

/**
 * **BK-58 — a return line serves `quantity_creditable`, the quantity `IssueCreditNote` takes for it now**
 * (`docs/session13/bk57-bk58-design.md` Revision 1 — FINAL, R1-2 to R1-4).
 *
 * The served value is the room — the smaller of what is open on the return line and what the shipped line billed less
 * every credit against it — when the return is a credit's to settle against a live, unpaid invoice and the line would
 * credit a positive amount at that room, else `0.000000`. It is built from the same terms the creditable predicate's line
 * arm reads (`SalesReturnReader::creditTerms()`), and it is held equal to the WRITER here, row by row: every served value is
 * issued and accepted, and one step more (`+ 0.000001`) is refused with the bound that binds. The writer's bounds are PHP
 * (`CreditNoteWriter` step 7, bccomp), not the reader's SQL, so this is the only place the two meet.
 *
 * Every shipment, invoice, return, credit and decision goes THROUGH THE API. A refused request closes the shared entity
 * manager, so each case lays its fixtures first and at most one refusal precedes a success. Reads are as `finance`
 * (`invoice.view` holder) unless stated.
 */
final class SalesReturnCreditableQuantityTest extends PurchaseOrderTestCase
{
    use InvoiceFixtures;
    use CreditFixtures;
    use CreditNoteFixtures;

    /** @return iterable<string, array{0: string}> */
    public static function servedRemainders(): iterable
    {
        yield '(a) untouched' => ['a'];
        yield '(b) partly credited' => ['b'];
        yield '(c) tie at the billed bound' => ['c'];
        yield '(d) same cover' => ['d'];
        yield '(e) zero-money remainder' => ['e'];
        yield '(f) zero-price line' => ['f'];
    }

    /**
     * **T-1.** One fresh shipment per case. Each case asserts the served literal per line and the invariant
     * `credit_target !== null ⇔ some line > 0.000000`; then (except (e)) the twin `+ 0.000001` is refused with the named
     * bound and the served set is accepted.
     *
     * Case (c) proves maximality at the tie (`O = 7 = B − C`); it cannot kill a served bare `open_on_line` (M-Q1), because
     * at the tie both positions are equal. That is T-4's undecided-overlap row.
     */
    #[Test]
    #[DataProvider('servedRemainders')]
    public function theServedRemainderIsWhatIssueCreditNoteAcceptsAndNoMore(string $case): void
    {
        $i = $this->invoicedShipment('CQ-'.strtoupper($case), 'f' === $case
            ? [['5', '10.0000', '5'], ['5', '0.0000', '5']]
            : ('e' === $case ? [['1', '0.0001', '1']] : [['10', '10.0000', '10']]));
        $this->actAsRole(DefaultRoles::OWNER);

        switch ($case) {
            case 'a':
                $r = $this->returnOf($i, [[0, '3']]);
                [$served, $issue, $twin, $rule] = [['3.000000'], [[0, '3']], [[0, '3.000001']], 'credit_note.quantity_within_returned'];
                break;
            case 'b':
                $r = $this->returnOf($i, [[0, '3']]);
                $this->actAsRole(DefaultRoles::FINANCE);
                $this->credit($i, $r, [[0, '1']]);
                self::assertSame(201, $this->httpStatus(), 'Fixture: the first credit. '.(string) $this->client()->getResponse()->getContent());
                [$served, $issue, $twin, $rule] = [['2.000000'], [[0, '2']], [[0, '2.000001']], 'credit_note.quantity_within_returned'];
                break;
            case 'c':
                [, $adjustmentLine] = $this->adjustment($i, '3');
                $r1 = $this->returnOf($i, [[0, '3']]);
                $r1Line = (string) $this->json()['lines'][0]['id'];
                $this->actAsRole(DefaultRoles::FINANCE);
                $this->decide($r1, $r1Line, $adjustmentLine, '3');
                $this->actAsRole(DefaultRoles::OWNER);
                $r = $this->returnOf($i, [[0, '7']]);
                $this->actAsRole(DefaultRoles::FINANCE);
                self::assertSame(['0.000000'], $this->served($r1), 'R1: every unit recorded as already credited, so nothing is open.');
                [$served, $issue, $twin, $rule] = [['7.000000'], [[0, '7']], [[0, '7.000001']], 'credit_note.quantity_within_billed'];
                break;
            case 'd':
                [, $adjustmentLine] = $this->adjustment($i, '2');
                $r = $this->returnOf($i, [[0, '3']]);
                $returnLine = (string) $this->json()['lines'][0]['id'];
                $this->actAsRole(DefaultRoles::FINANCE);
                $this->decide($r, $returnLine, $adjustmentLine, '2');
                [$served, $issue, $twin, $rule] = [['1.000000'], [[0, '1']], [[0, '1.000001']], 'credit_note.quantity_within_returned'];
                break;
            case 'e':
                // L-6: the 0.5 is an owner's adjustment issued BEFORE the return, so no pending bound applies. The room is
                // 0.5 and the telescope prices it to round(1.0 × p) − round(0.5 × p) = 0: nothing to send, so no issue step.
                $this->adjustment($i, '0.5');
                $r = $this->returnOf($i, [[0, '1']]);
                $served = ['0.000000'];
                [$issue, $twin, $rule] = [null, null, null];
                break;
            default:
                $r = $this->returnOf($i, [[0, '2'], [1, '2']]);
                [$served, $issue, $twin, $rule] = [['2.000000', '0.000000'], [[0, '2']], [[0, '2'], [1, '0.000001']], 'credit_note.line_is_creditable'];
        }

        $this->actAsRole(DefaultRoles::FINANCE);
        $body = $this->read($r);
        self::assertSame($served, array_column($body['lines'], 'quantity_creditable'), 'The served remainder per line.');
        self::assertInvariant($body);

        if ('e' === $case) {
            self::assertNull($body['credit_target'], 'A zero-money remainder is not creditable.');
            self::assertTrue($body['adjustment_decision_owed'], 'The 0.5 adjustment and the return form an undecided pair.');

            return;
        }

        $this->credit($i, $r, $twin);
        self::assertSame([409, $rule], [$this->httpStatus(), $this->json()['rule'] ?? null],
            'One step past the served value is accepted: the served value is not maximal. '.(string) $this->client()->getResponse()->getContent());
        $this->credit($i, $r, $issue);
        self::assertSame(201, $this->httpStatus(), 'The served value is refused. '.(string) $this->client()->getResponse()->getContent());
    }

    /**
     * **T-2.** A return that is not a credit's to settle against a live, unpaid invoice serves the literal `0.000000` on
     * every line (scale 6, not a bare `0`) and a null `credit_target`: (i) no invoice yet; (ii) a deducting return of 3 of
     * 10 taken off the bill at issue (not stamped; `B = 7`, so without the stamp gate it would serve 3); (iii) the live
     * invoice paid; (iv) the invoice voided with no reissue. Reads only.
     */
    #[Test]
    public function aReturnThatIsNotCreditableServesZeroOnEveryLine(): void
    {
        // (i) A non-deducting return recorded by the shipper before any invoice exists.
        $none = $this->invoicedShipment('CQ-T2I', [['10', '10.0000', '10']], issue: false);
        $noInvoice = $this->returnOf($none, [[0, '3']]);

        // (ii) A deducting return (an owner, before issue), then the invoice.
        $deducting = $this->invoicedShipment('CQ-T2II', [['10', '10.0000', '10']], issue: false);
        $this->actAsRole(DefaultRoles::OWNER);
        $deducted = $this->returnOf($deducting, [[0, '3']]);
        self::assertTrue($this->json()['deducts'], 'Fixture: the return does not deduct.');
        $this->issueOn($deducting);

        // (iii) The live invoice paid past the return.
        $paid = $this->invoicedShipment('CQ-T2III', [['10', '10.0000', '10']]);
        $this->actAsRole(DefaultRoles::OWNER);
        $onPaid = $this->returnOf($paid, [[0, '3']]);
        $this->actAsRole(DefaultRoles::FINANCE);
        $this->send('POST', '/invoices/'.$paid['invoice'].'/payment', ['acknowledged_return_ids' => [$onPaid]]);
        self::assertSame(200, $this->httpStatus(), 'Fixture: the payment. '.(string) $this->client()->getResponse()->getContent());

        // (iv) The invoice voided, no reissue.
        $voided = $this->invoicedShipment('CQ-T2IV', [['10', '10.0000', '10']]);
        $this->actAsRole(DefaultRoles::OWNER);
        $onVoid = $this->returnOf($voided, [[0, '3']]);
        $this->send('POST', '/invoices/'.$voided['invoice'].'/void', ['reason' => 'Wrong customer.']);
        self::assertSame(200, $this->httpStatus(), 'Fixture: the void. '.(string) $this->client()->getResponse()->getContent());

        $this->actAsRole(DefaultRoles::FINANCE);
        foreach (['(i) no invoice' => $noInvoice, '(ii) deducting' => $deducted, '(iii) paid' => $onPaid, '(iv) voided' => $onVoid] as $label => $returnId) {
            $body = $this->read($returnId);
            self::assertSame(['0.000000'], array_column($body['lines'], 'quantity_creditable'), $label.': a line serves a creditable quantity.');
            self::assertNull($body['credit_target'], $label);
            if ('(iii) paid' === $label) {
                self::assertTrue($body['credit_blocked_by_payment'], 'B-N1: the payment is what blocks the credit, and the return says so.');
            }
        }
    }

    /** **T-3.** After the last credit every line reads `0.000000`, and the return leaves the creditable queue. */
    #[Test]
    public function afterTheLastCreditEveryLineReadsZero(): void
    {
        $i = $this->invoicedShipment('CQ-T3', [['10', '10.0000', '10']]);
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returnOf($i, [[0, '4']]);
        $this->actAsRole(DefaultRoles::FINANCE);
        self::assertSame(['4.000000'], $this->served($r));
        $this->send('GET', '/sales-returns?creditable=true');
        self::assertContains($r, array_column($this->json()['items'], 'id'), 'Control: the return is in the queue before the credit.');

        $this->credit($i, $r, [[0, '4']]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        $body = $this->read($r);
        self::assertSame(['0.000000'], array_column($body['lines'], 'quantity_creditable'));
        self::assertNull($body['credit_target']);
        $this->send('GET', '/sales-returns?creditable=true');
        self::assertNotContains($r, array_column($this->json()['items'], 'id'), 'A fully credited return stays in the creditable queue.');
    }

    /** @return iterable<string, array{0: string}> */
    public static function decisionOwedRows(): iterable
    {
        yield 'undecided overlap' => ['undecided'];
        yield 'decided' => ['decided'];
    }

    /**
     * **T-4 (design D-3, TO CONFIRM `PO`).** A line with an undecided adjustment pair still serves its room, and
     * `IssueCreditNote` refuses it at step 8c while `adjustment_decision_owed` is true.
     *  - **undecided overlap** (RED H-1): billed 10, the owner adjusts 9, return 3. The room is `1.000000` (`B − C`, the
     *    second position); a served bare `open_on_line` would be `3.000000` (kills M-Q1).
     *  - **decided** (RED M-1): billed 10, adjust 2, return 3 → `3.000000`, refused at 8c; finance records `same` 2 →
     *    `1.000000`, no decision owed, and issuing it is accepted.
     */
    #[Test]
    #[DataProvider('decisionOwedRows')]
    public function aDecisionOwedLineServesItsRoomAndIssueRefusesUntilDecided(string $row): void
    {
        $i = $this->invoicedShipment('CQ-T4-'.strtoupper($row), [['10', '10.0000', '10']]);
        $this->actAsRole(DefaultRoles::OWNER);
        [, $adjustmentLine] = $this->adjustment($i, 'undecided' === $row ? '9' : '2');
        $r = $this->returnOf($i, [[0, '3']]);
        $returnLine = (string) $this->json()['lines'][0]['id'];

        $this->actAsRole(DefaultRoles::FINANCE);
        $body = $this->read($r);
        $before = 'undecided' === $row ? '1.000000' : '3.000000';
        self::assertSame([$before], array_column($body['lines'], 'quantity_creditable'));
        self::assertTrue($body['adjustment_decision_owed']);
        self::assertInvariant($body);

        $this->credit($i, $r, [[0, rtrim(rtrim($before, '0'), '.')]]);
        self::assertSame([409, 'credit_note.adjustment_decision_owed'], [$this->httpStatus(), $this->json()['rule'] ?? null],
            (string) $this->client()->getResponse()->getContent());
        if ('undecided' === $row) {
            return;
        }

        $this->decide($r, $returnLine, $adjustmentLine, '2');
        $body = $this->read($r);
        self::assertSame(['1.000000'], array_column($body['lines'], 'quantity_creditable'));
        self::assertFalse($body['adjustment_decision_owed']);
        self::assertInvariant($body);
        $this->credit($i, $r, [[0, '1']]);
        self::assertSame(201, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }

    // -----------------------------------------------------------------------

    /** The invariant within one statement's snapshot: `credit_target` is set exactly when some line serves more than 0. */
    private static function assertInvariant(array $body): void
    {
        $some = [] !== array_filter(array_column($body['lines'], 'quantity_creditable'), static fn (string $q): bool => 1 === bccomp($q, '0', 6));
        self::assertSame($some, null !== $body['credit_target'], 'credit_target and quantity_creditable disagree.');
    }

    /** @return array<string, mixed> */
    private function read(string $returnId): array
    {
        $this->send('GET', '/sales-returns/'.$returnId);
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());

        return $this->json();
    }

    /** @return list<string> */
    private function served(string $returnId): array
    {
        return array_column($this->read($returnId)['lines'], 'quantity_creditable');
    }

    /**
     * `IssueAdjustmentCreditNote` (`damaged_goods_kept`) on line 0 as the current actor; returns `[note id, line id]`.
     *
     * @param array{invoice: string, lines: list<string>} $shipment
     *
     * @return array{0: string, 1: string}
     */
    private function adjustment(array $shipment, string $quantity): array
    {
        $this->send('POST', '/invoices/'.$shipment['invoice'].'/credit-note-adjustments', [
            'reason' => 'damaged_goods_kept',
            'lines' => [['fulfilment_line_id' => $shipment['lines'][0], 'quantity' => $quantity]],
        ], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(201, $this->httpStatus(), 'Fixture: the adjustment. '.(string) $this->client()->getResponse()->getContent());

        return [(string) $this->json()['id'], (string) $this->json()['lines'][0]['id']];
    }

    /** A `same` decision as the current actor, asserted accepted. */
    private function decide(string $returnId, string $returnLine, string $adjustmentLine, string $quantity): void
    {
        $this->send('POST', '/sales-returns/'.$returnId.'/adjustment-decisions',
            ['kind' => 'same', 'sales_return_line_id' => $returnLine, 'credit_note_line_id' => $adjustmentLine, 'quantity' => $quantity],
            ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        self::assertSame(200, $this->httpStatus(), 'Fixture: the decision. '.(string) $this->client()->getResponse()->getContent());
    }
}
