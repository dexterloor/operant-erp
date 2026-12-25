<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use App\SharedKernel\ValueObject\AuditEvent;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Uid\Uuid;

/**
 * **One order line shipped from several locations** (BK-71; `RESIDUAL_GAPS.md` G-114). A return and a credit without a
 * return are compared over the ORDER LINE in the shipment, whichever location each shipped from; billing, room and
 * rounding stay per shipped line. Before, each location was compared alone, so 2 units credited on one location and
 * returned on the other were paid twice.
 *
 * A **part** is one shipped line: what one order line shipped from one location. Parts are numbered from 0. In the names
 * below A, B and C are parts 0, 1 and 2. Everything after the seeded order goes through the API.
 */
final class SplitOrderLineCreditTest extends PurchaseOrderTestCase
{
    use InvoiceFixtures;
    use CreditFixtures;
    use CreditNoteFixtures;
    use SplitShipmentFixtures;

    private const OWED = 'credit_note.adjustment_decision_owed';

    private const IMPOSSIBLE = 'adjustment_decision.distinct_is_impossible';

    // ---------------------------------------------------------------------------------------------------------------
    // The fault: goods credited on one location and returned on another.
    // ---------------------------------------------------------------------------------------------------------------

    /** Credited, then returned: the return waits for a decision, whichever location it is recorded on. */
    #[Test]
    #[TestWith([0])]
    #[TestWith([1])]
    public function aReturnAfterACreditWaitsForADecisionOnEitherPart(int $part): void
    {
        $i = $this->split('SP-1'.$part);
        $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[$part, '2']]);
        $this->actAsRole(DefaultRoles::FINANCE);

        $this->credit($i, $r, [[$part, '2']]);
        $this->assertRefused(self::OWED);
        self::assertStringNotContainsString('at least', $this->detail(), 'Nothing proves these are the same goods.');
        self::assertSame('20.0000', $this->credited(), 'Only the credit without a return exists.');
    }

    /** Returned, then credited: the credit must name the waiting return, whichever location it is recorded on. */
    #[Test]
    #[TestWith([0])]
    #[TestWith([1])]
    public function aCreditMustNameAWaitingReturnOnEitherPart(int $part): void
    {
        $i = $this->split('SP-2'.$part);
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[$part, '2']]);

        $this->adjust($i, [[0, '2']]);
        $this->assertRefused('credit_note.has_no_pending_return');
        self::assertStringContainsString($this->returnNumber($r).' brought back 2 of order line 1', $this->detail());
        self::assertSame('0', $this->credited());
    }

    /** The flag, the list filter and `PayInvoice`'s sentence follow the same comparison. */
    #[Test]
    public function aDecisionOwedAcrossPartsIsServedFilteredAndToldAtPayment(): void
    {
        [$i, $r] = $this->creditedOnAReturnedOnB('SP-3');
        $this->actAsRole(DefaultRoles::FINANCE);

        self::assertTrue($this->owed($r));
        self::assertContains($r, $this->owedQueue());
        $this->send('POST', '/invoices/'.$i['invoice'].'/payment', []);
        $this->assertRefused('invoice.has_no_uncredited_return');
        self::assertStringContainsString('A decision is owed on '.$this->returnNumber($r), $this->detail());
    }

    #[Test]
    public function goodsCreditedOnOnePartCanBeRecordedAsTheSameAsGoodsReturnedOnAnother(): void
    {
        [$i, $r, $c] = $this->creditedOnAReturnedOnB('SP-4');
        $this->actAsRole(DefaultRoles::FINANCE);

        $this->same($i, $r, 1, $c, 0, '2');
        $this->assertAccepted(200);
        self::assertFalse($this->owed($r));
        self::assertNotContains($r, $this->owedQueue());
        self::assertSame('20.0000', $this->credited(), 'Two units came back and two units are credited.');
    }

    #[Test]
    public function goodsReturnedOnAnotherPartCanBeRecordedAsDifferentAndCredited(): void
    {
        [$i, $r, $c] = $this->creditedOnAReturnedOnB('SP-5');

        $this->different($i, $r, 1, $c, 0);
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, '2']]);
        $this->assertAccepted(201);
        self::assertSame('40.0000', $this->credited());
    }

    /** Everything on A credited and everything on B returned: different goods, and the whole line is owed. */
    #[Test]
    public function aWholePartCreditedAndTheOtherReturnedAreDifferentGoods(): void
    {
        $i = $this->split('SP-6');
        $c = $this->creditWithoutReturn($i, [[0, '5']]);
        $r = $this->returned($i, [[1, '5']]);

        $this->credit($i, $r, [[1, '5']]);
        $this->assertRefused(self::OWED);
        self::assertStringNotContainsString('at least', $this->detail());
        $this->different($i, $r, 1, $c, 0);
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, '5']]);
        $this->assertAccepted(201);
        self::assertSame('100.0000', $this->credited());
    }

    #[Test]
    #[TestWith(['same'])]
    #[TestWith(['distinct'])]
    public function undoingADecisionAcrossPartsMakesItOwedAgain(string $kind): void
    {
        [$i, $r, $c] = $this->creditedOnAReturnedOnB('SP-7'.$kind);
        'same' === $kind ? $this->same($i, $r, 1, $c, 0, '2') : $this->different($i, $r, 1, $c, 0);
        $this->assertAccepted(200);
        self::assertFalse($this->owed($r));

        $this->undo($r, $this->decisionOn($r, $kind));
        $this->assertAccepted(200);
        self::assertTrue($this->owed($r));
    }

    // ---------------------------------------------------------------------------------------------------------------
    // The proof that goods cannot be different is over the whole order line, never one part.
    // ---------------------------------------------------------------------------------------------------------------

    /**
     * 4 credited on B, then 3 come back on B: 7 of the 10 billed can all be different goods, so an owner's word is
     * taken. B has room for 1; the other 2 are credited on A and recorded as the returned ones. 70.00 for 7 units.
     */
    #[Test]
    public function differentGoodsAreAcceptedWhenOnlyOnePartIsTooSmallForThem(): void
    {
        $i = $this->split('SP-8');
        $this->actAsRole(DefaultRoles::OWNER);
        $c = $this->creditWithoutReturn($i, [[1, '4']]);
        $r = $this->returned($i, [[1, '3']]);

        $this->different($i, $r, 1, $c, 1);
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, '3']]);
        $this->assertRefused('credit_note.quantity_within_billed');
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAccepted(201);
        $rest = $this->creditWithoutReturn($i, [[0, '2']]);
        self::assertTrue($this->owed($r));
        $this->same($i, $r, 1, $rest, 0, '2');
        $this->assertAccepted(200);
        self::assertFalse($this->owed($r));
        self::assertSame('70.0000', $this->credited());
    }

    /** `same` recorded on A counts for a pair on B: 0 + 4 + 5 + 4 − 10. */
    #[Test]
    public function unitsMatchedOnAnotherPartCountInTheProof(): void
    {
        $i = $this->split('SP-9');
        $onA = $this->creditWithoutReturn($i, [[0, '5']]);
        $onB = $this->creditWithoutReturn($i, [[1, '4']]);
        $first = $this->returned($i, [[0, '4']]);
        $this->same($i, $first, 0, $onA, 0, '4');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '5']]);

        $this->different($i, $r, 1, $onB, 1);
        $this->assertAtLeast('3', self::IMPOSSIBLE);
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAtLeast('3', self::OWED);
    }

    /** A return credited on A counts for a pair on B: 5 + 0 + 5 + 4 − 10. */
    #[Test]
    public function returnsCreditedOnAnotherPartCountInTheProof(): void
    {
        $i = $this->split('SP-10');
        $onB = $this->creditWithoutReturn($i, [[1, '4']]);
        $first = $this->returned($i, [[0, '5']]);
        $this->different($i, $first, 0, $onB, 1);
        $this->assertAccepted(200);
        $this->credit($i, $first, [[0, '5']]);
        $this->assertAccepted(201);
        $r = $this->returned($i, [[1, '5']]);

        $this->different($i, $r, 1, $onB, 1);
        $this->assertAtLeast('4', self::IMPOSSIBLE);
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAtLeast('4', self::OWED);
    }

    /** A pair ACROSS parts is proven to overlap too: 0 + 4 + 5 + 5 − 10. Only the second refusal reads the pair alone. */
    #[Test]
    public function aPairAcrossPartsIsProvenToOverlap(): void
    {
        $this->assertFourOfFiveAreProvenTheSame($this->split('SP-11'));
    }

    /** What a second shipment of the order line billed hides nothing: with its 5 counted, 15 would hold everything. */
    #[Test]
    public function anotherShipmentOfTheOrderLineDoesNotHideAnOverlap(): void
    {
        $i = $this->split('SP-15', again: '5');

        $this->assertFourOfFiveAreProvenTheSame($i);
    }

    /** Neither `different` is impossible alone; together they are: 0 + 4 + (3 + 3 + 2) − 10. */
    #[Test]
    public function twoDifferentsAcrossPartsThatCannotBothBeTrueAreRefused(): void
    {
        $i = $this->split('SP-12');
        $three = $this->creditWithoutReturn($i, [[0, '3']]);
        $two = $this->creditWithoutReturn($i, [[0, '2']]);
        $onB = $this->creditWithoutReturn($i, [[1, '5']]);
        $first = $this->returned($i, [[0, '4']]);
        $this->same($i, $first, 0, $onB, 1, '4');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '3']]);
        $this->different($i, $r, 1, $three, 0);
        $this->assertAccepted(200);

        $this->different($i, $r, 1, $two, 0);
        $this->assertAtLeast('2', self::IMPOSSIBLE);
    }

    /** Unequal parts, 7 and 3: 3 + 0 + 2 + 7 − 10. The sentence names what the order line billed. */
    #[Test]
    public function unequalPartsAreMeasuredAgainstTheWholeLine(): void
    {
        $i = $this->split('SP-13', ['7', '3']);
        $c = $this->creditWithoutReturn($i, [[0, '7']]);
        $first = $this->returned($i, [[1, '3']]);
        $this->different($i, $first, 1, $c, 0);
        $this->assertAccepted(200);
        $this->credit($i, $first, [[1, '3']]);
        $this->assertAccepted(201);
        $r = $this->returned($i, [[0, '2']]);

        $this->different($i, $r, 0, $c, 0);
        $this->assertAtLeast('2', self::IMPOSSIBLE);
        self::assertStringContainsString('Order line 1 was billed 10;', $this->detail());
    }

    /** Units taken off the bill before it was issued were never billed: 0 + 3 + 3 + 5 − 8. */
    #[Test]
    public function unitsTakenOffTheBillAreNotCountedAsBilled(): void
    {
        $i = $this->split('SP-14', issue: false);
        $this->actAsRole(DefaultRoles::OWNER);
        $this->returned($i, [[1, '2']]);
        self::assertTrue($this->json()['deducts'], 'Fixture: this return lowers the bill.');
        $i = $this->issueOn($i);
        $onA = $this->creditWithoutReturn($i, [[0, '5']]);
        $onB = $this->creditWithoutReturn($i, [[1, '3']]);
        $first = $this->returned($i, [[0, '3']]);
        $this->same($i, $first, 0, $onB, 1, '3');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '3']]);

        $this->different($i, $r, 1, $onA, 0);
        $this->assertAtLeast('3', self::IMPOSSIBLE);
        self::assertStringContainsString('Order line 1 was billed 8;', $this->detail());
    }

    /** Three unequal parts: every pair of them is compared, and the proof adds up all three (3 + 2 + 1 + 5 − 10). */
    #[Test]
    public function threePartsAreComparedAsOneOrderLine(): void
    {
        $i = $this->split('SP-3P', ['5', '3', '2']);
        $c = $this->creditWithoutReturn($i, [[0, '5']]);
        foreach ([[1, '3'], [2, '2']] as [$part, $quantity]) {
            $r = $this->returned($i, [[$part, $quantity]]);
            $this->credit($i, $r, [[$part, $quantity]]);
            $this->assertRefused(self::OWED);
            $this->different($i, $r, $part, $c, 0);
            $this->assertAccepted(200);
            $this->credit($i, $r, [[$part, $quantity]]);
            $this->assertAccepted(201);
        }
        self::assertSame('100.0000', $this->credited());

        $last = $this->returned($i, [[0, '1']]);
        $this->different($i, $last, 0, $c, 0);
        $this->assertAtLeast('1', self::IMPOSSIBLE);
        $this->same($i, $last, 0, $c, 0, '1');
        $this->assertAccepted(200);
        self::assertFalse($this->owed($last));
    }

    // ---------------------------------------------------------------------------------------------------------------
    // What is never compared.
    // ---------------------------------------------------------------------------------------------------------------

    /** Two shipments of one order line, both invoiced: a credit in the first asks nothing of a return in the second. */
    #[Test]
    public function twoShipmentsOfOneOrderLineAreNeverCompared(): void
    {
        $i = $this->split('SP-2S', again: '5');
        $second = $this->issueOn($i['again']);
        $this->actAsRole(DefaultRoles::OWNER);
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($second, [[0, '2']]);

        self::assertFalse($this->owed($r));
        $this->different($second, $r, 0, $c, 0, creditOn: $i);
        self::assertSame([422, 'unknown_reference'], [$this->httpStatus(), $this->json()['errors'][0]['code'] ?? null]);
        $this->creditWithoutReturn($i, [[1, '1']]);
        $this->credit($second, $r, [[0, '2']]);
        $this->assertAccepted(201);
        self::assertSame('50.0000', $this->credited());
    }

    /** A return on a second shipment nobody has invoiced carries no invoice, so only the shipment keeps it apart. */
    #[Test]
    public function aReturnOnAnUninvoicedShipmentOfTheOrderLineIsNotAskedFor(): void
    {
        $i = $this->split('SP-16', again: '5');
        $this->actAsUser(self::TENANT_A, $i['shipper'], DefaultRoles::codesFor(DefaultRoles::WAREHOUSE_OPERATOR));
        $this->returned($i['again'], [[0, '5']], 'recorded_in_error');
        self::assertFalse($this->json()['deducts'], 'Fixture: the shipper\'s own return is a credit\'s to settle.');
        $this->actAsRole(DefaultRoles::OWNER);

        $this->adjust($i, [[0, '2']]);
        $this->assertAccepted(201);
    }

    /** Two order lines for one item, each split: goods of one are never compared with goods of the other. */
    #[Test]
    public function twoOrderLinesOfOneItemAreNeverCompared(): void
    {
        $i = $this->split('SP-17', orderLines: 2);
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[3, '2']]);

        self::assertFalse($this->owed($r));
        $this->different($i, $r, 3, $c, 0);
        self::assertSame([422, 'not_the_same_shipped_line'], [$this->httpStatus(), $this->json()['errors'][0]['code'] ?? null]);
        $this->creditWithoutReturn($i, [[1, '1']]);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Naming returns, the text, the room, the undo.
    // ---------------------------------------------------------------------------------------------------------------

    /** One note crediting both parts names one return: one `distinct`, with its event, for each new credit line. */
    #[Test]
    public function aNamedReturnIsRecordedAsDifferentFromEveryNewLineOfItsOrderLine(): void
    {
        $i = $this->split('SP-18');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[1, '2']]);

        $this->adjust($i, [[0, '1'], [1, '1']], [$r]);
        $this->assertAccepted(201);
        $note = (string) $this->json()['id'];
        $expected = [$this->creditLine($note, $i, 0), $this->creditLine($note, $i, 1)];
        sort($expected);
        self::assertSame($expected, array_column($this->fetchAsOwnerForTenant(self::TENANT_A,
            "SELECT credit_note_line_id::text AS line FROM adjustment_decision WHERE kind = 'distinct' AND sales_return_line_id = ?::uuid ORDER BY 1", [$this->returnLine($r, $i, 1)]), 'line'));
        self::assertCount(2, $this->auditRowsOf(AuditEvent::CREDIT_NOTE_RETURN_DECIDED));

        $this->credit($i, $r, [[1, '2']]);
        $this->assertAccepted(201);
        self::assertSame('40.0000', $this->credited());
    }

    /** A return on both parts meets one credit twice; its units are counted once. */
    #[Test]
    public function aCreditMetByTwoReturnLinesIsCountedOnceInTheText(): void
    {
        $i = $this->split('SP-19');
        $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[0, '2'], [1, '2']]);

        $this->credit($i, $r, [[0, '2'], [1, '2']]);
        $this->assertRefused(self::OWED);
        self::assertStringContainsString('Order line 1 also has 2 credited without a return', $this->detail());
    }

    /** A return waiting on B keeps B's room and none of A's (G-29 stays per part). */
    #[Test]
    public function aWaitingReturnKeepsTheRoomOfItsOwnPartOnly(): void
    {
        $i = $this->split('SP-20');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[1, '5']]);

        $this->adjust($i, [[1, '1']], [$r]);
        $this->assertRefused('credit_note.adjustment_within_pending_returns');
        $this->adjust($i, [[0, '5']], [$r]);
        $this->assertAccepted(201);
        $this->credit($i, $r, [[1, '5']]);
        $this->assertAccepted(201);
        self::assertSame('100.0000', $this->credited());
    }

    #[Test]
    public function undoingAMatchNamesAReturnCreditedSinceOnAnotherPart(): void
    {
        $i = $this->split('SP-21');
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[0, '2']]);
        $this->same($i, $r, 0, $c, 0, '2');
        $this->assertAccepted(200);
        $other = $this->returned($i, [[1, '2']]);
        $this->credit($i, $other, [[1, '2']]);
        $this->assertAccepted(201);

        $same = $this->decisionOn($r, 'same');
        $this->undo($r, $same);
        $this->assertRefused('adjustment_decision.reversal_unmasks_a_credited_return');
        self::assertStringContainsString($this->returnNumber($other), $this->detail());
        $this->undo($r, $same, [$other]);
        $this->assertAccepted(200);
    }

    /** The return's own other part was credited since: it is listed too. Only the decided LINE is left out. */
    #[Test]
    public function undoingAMatchNamesTheReturnItselfWhenItsOtherPartWasCredited(): void
    {
        $i = $this->split('SP-22');
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[0, '2'], [1, '2']]);
        $this->same($i, $r, 0, $c, 0, '2');
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, '2']]);
        $this->assertAccepted(201);

        $same = $this->decisionOn($r, 'same');
        $this->undo($r, $same);
        $this->assertRefused('adjustment_decision.reversal_unmasks_a_credited_return');
        self::assertStringContainsString($this->returnNumber($r), $this->detail());
        $this->undo($r, $same, [$r]);
        $this->assertAccepted(200);
    }

    /**
     * What G-114 leaves: a match across parts used B's room, so 3 of the 5 later returned there cannot be credited on
     * that return. An owner credits them on A without being asked to name it, and finance records them as the same goods.
     */
    #[Test]
    public function unitsWithoutRoomOnTheirOwnPartAreCreditedOnAnother(): void
    {
        $i = $this->split('SP-23');
        $c = $this->creditWithoutReturn($i, [[1, '4']]);
        $first = $this->returned($i, [[0, '3']]);
        $this->same($i, $first, 0, $c, 1, '3');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '5']]);
        $this->same($i, $r, 1, $c, 1, '1');
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAccepted(201);

        $this->adjust($i, [[0, '3']]);
        $this->assertAccepted(201);
        $this->same($i, $r, 1, (string) $this->json()['id'], 0, '3');
        $this->assertAccepted(200);
        self::assertSame('80.0000', $this->credited(), 'Eight units came back.');
        self::assertFalse($this->owed($first));
        self::assertFalse($this->owed($r));
    }

    /** The same state on an invoice already paid: payment asks nothing, and must be reversed before the owner can credit. */
    #[Test]
    public function unitsWithoutRoomOnTheirOwnPartAreCreditedAfterThePaymentIsReversed(): void
    {
        $i = $this->split('SP-27');
        $c = $this->creditWithoutReturn($i, [[1, '4']]);
        $r = $this->returned($i, [[1, '3']]);
        $this->different($i, $r, 1, $c, 1);
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAccepted(201);
        $this->send('POST', '/invoices/'.$i['invoice'].'/payment', []);
        $this->assertAccepted(200);

        $this->adjust($i, [[0, '2']]);
        $this->assertRefused('invoice.is_not_paid');
        $this->send('POST', '/invoices/'.$i['invoice'].'/payment-reversal', ['reason' => 'Returned goods are still owed.']);
        $this->assertAccepted(200);
        $this->adjust($i, [[0, '2']]);
        $this->assertAccepted(201);
        $this->same($i, $r, 1, (string) $this->json()['id'], 0, '2');
        $this->assertAccepted(200);
        self::assertSame('70.0000', $this->credited());
        self::assertFalse($this->owed($r));
    }

    /**
     * **Pins a known gap, not a wish** (G-114): naming a return says its goods are different, and that answer is not
     * checked against the order line's figures. Here they prove 3 of the 5 the same (0 + 3 + 5 + 5 − 10). The credits
     * still cannot pass what each location billed.
     */
    #[Test]
    public function namingAReturnIsNotCheckedAgainstTheFigures(): void
    {
        $i = $this->split('SP-28');
        $c = $this->creditWithoutReturn($i, [[1, '3']]);
        $first = $this->returned($i, [[0, '3']]);
        $this->same($i, $first, 0, $c, 1, '3');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '5']]);

        $this->adjust($i, [[0, '5']], [$r]);
        $this->assertAccepted(201);
        self::assertSame(1, $this->countAsOwnerForTenant(self::TENANT_A, "SELECT count(*) FROM adjustment_decision WHERE kind = 'distinct'"));
        $this->credit($i, $r, [[1, '2']]);
        $this->assertAccepted(201);
        self::assertSame('100.0000', $this->credited());
    }

    /** Goods that never shipped cannot be named as different goods from another part either: they are credited first. */
    #[Test]
    public function anErrorReturnOnAnotherPartIsCreditedFirst(): void
    {
        $i = $this->split('SP-24', issue: false);
        $this->actAsUser(self::TENANT_A, $i['shipper'], DefaultRoles::codesFor(DefaultRoles::WAREHOUSE_OPERATOR));
        $error = $this->returned($i, [[1, '5']], 'recorded_in_error');
        self::assertFalse($this->json()['deducts'], 'Fixture: the shipper\'s own return is a credit\'s to settle.');
        $i = $this->issueOn($i);
        $this->actAsRole(DefaultRoles::OWNER);

        $this->adjust($i, [[0, '1']], [$error]);
        $this->assertRefused('credit_note.error_return_cannot_be_acknowledged');
        $this->credit($i, $error, [[1, '5']]);
        $this->assertAccepted(201);
        $this->adjust($i, [[0, '1']]);
        $this->assertAccepted(201);
    }

    /** Each part's credit rounds as its bill did: 1.5 × 0.3333 is 0.5000 twice, while 3 × 0.3333 is 0.9999. */
    #[Test]
    public function creditsOnBothPartsAddUpToTheBill(): void
    {
        $i = $this->split('SP-25', ['1.5', '1.5'], '0.3333');
        $this->creditWithoutReturn($i, [[0, '1.5']]);
        $this->creditWithoutReturn($i, [[1, '1.5']]);

        self::assertSame('1.0000', $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT total_amount::text AS total FROM invoice')[0]['total']);
        self::assertSame('1.0000', $this->credited());
    }

    #[Test]
    public function aCallerWithoutInvoiceViewIsToldNoNumber(): void
    {
        [$i, $r] = $this->creditedOnAReturnedOnB('SP-26');
        $this->actAs(self::TENANT_A, ['credit_note.issue']);

        $this->credit($i, $r, [[1, '2']]);
        $this->assertRefused(self::OWED);
        self::assertStringContainsString('Order line 1 also has units credited without a return.', $this->detail());
        self::assertStringNotContainsString('CN-', $this->detail());
    }

    /** Paid already: nothing more can be credited, and the goods can still be recorded as the ones credited on A. */
    #[Test]
    public function aDecisionAcrossPartsIsRecordedOnAPaidInvoice(): void
    {
        [$i, $r, $c] = $this->creditedOnAReturnedOnB('SP-PAID');
        $this->actAsRole(DefaultRoles::FINANCE);
        $this->send('POST', '/invoices/'.$i['invoice'].'/payment', ['acknowledged_return_ids' => [$r]]);
        $this->assertAccepted(200);

        $this->credit($i, $r, [[1, '2']]);
        $this->assertRefused('invoice.is_not_paid');
        self::assertTrue($this->owed($r));
        self::assertTrue($this->json()['credit_blocked_by_payment']);
        $this->same($i, $r, 1, $c, 0, '2');
        $this->assertAccepted(200);
        self::assertFalse($this->json()['credit_blocked_by_payment']);
        self::assertFalse($this->json()['adjustment_decision_owed']);
        self::assertSame('20.0000', $this->credited());
    }

    // ---------------------------------------------------------------------------------------------------------------

    /** 5 credited on A and 4 on B; 4 returned on A match B's; 5 more come back on B: 4 of them must be A's. */
    private function assertFourOfFiveAreProvenTheSame(array $i): void
    {
        $onA = $this->creditWithoutReturn($i, [[0, '5']]);
        $onB = $this->creditWithoutReturn($i, [[1, '4']]);
        $first = $this->returned($i, [[0, '4']]);
        $this->same($i, $first, 0, $onB, 1, '4');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '5']]);

        $this->different($i, $r, 1, $onA, 0);
        $this->assertAtLeast('4', self::IMPOSSIBLE);
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAtLeast('4', self::OWED);
    }

    /** @return array{0: array<string, mixed>, 1: string, 2: string} shipment, return, credit note; the actor is an owner */
    private function creditedOnAReturnedOnB(string $tag): array
    {
        $i = $this->split($tag);
        $c = $this->creditWithoutReturn($i, [[0, '2']]);

        return [$i, $this->returned($i, [[1, '2']]), $c];
    }

    /** `IssueAdjustmentCreditNote` as the current actor. @param list<array{0: int, 1: string}> $lines `[part, quantity]` */
    private function adjust(array $i, array $lines, ?array $named = null): void
    {
        $this->send('POST', '/invoices/'.$i['invoice'].'/credit-note-adjustments', ['reason' => 'damaged_goods_kept', 'lines' => array_map(
            static fn (array $l): array => ['fulfilment_line_id' => $i['lines'][$l[0]], 'quantity' => $l[1]], $lines,
        )] + (null === $named ? [] : ['acknowledged_return_ids' => $named]), ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
    }

    /** An accepted credit without a return, by an owner; returns the credit note's id. */
    private function creditWithoutReturn(array $i, array $lines): string
    {
        $this->actAsRole(DefaultRoles::OWNER);
        $this->adjust($i, $lines);
        $this->assertAccepted(201);

        return (string) $this->json()['id'];
    }

    /** A return as the current actor, each line back to the location it shipped from. @param list<array{0: int, 1: string}> $lines */
    private function returned(array $i, array $lines, string $reason = 'other'): string
    {
        $this->send('POST', '/fulfilments/'.$i['fulfilment'].'/sales-returns', ['reason' => $reason, 'lines' => array_map(
            static fn (array $l): array => ['fulfilment_line_id' => $i['lines'][$l[0]], 'quantity' => $l[1], 'storage_location_id' => $i['bins'][$l[0]]], $lines,
        )], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
        $this->assertAccepted(201);

        return (string) $this->json()['id'];
    }

    private function same(array $i, string $return, int $returnedOn, string $note, int $creditedOn, string $quantity): void
    {
        $this->decide($return, ['kind' => 'same', 'quantity' => $quantity, 'sales_return_line_id' => $this->returnLine($return, $i, $returnedOn),
            'credit_note_line_id' => $this->creditLine($note, $i, $creditedOn)]);
    }

    private function different(array $i, string $return, int $returnedOn, string $note, int $creditedOn, ?array $creditOn = null): void
    {
        $this->decide($return, ['kind' => 'distinct', 'sales_return_line_id' => $this->returnLine($return, $i, $returnedOn),
            'credit_note_line_id' => $this->creditLine($note, $creditOn ?? $i, $creditedOn)]);
    }

    private function undo(string $return, string $decision, array $named = []): void
    {
        $this->decide($return, ['kind' => 'reversal', 'reverses_decision_id' => $decision] + ([] === $named ? [] : ['acknowledged_return_ids' => $named]));
    }

    private function decide(string $return, array $body): void
    {
        $this->send('POST', '/sales-returns/'.$return.'/adjustment-decisions', $body, ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
    }

    private function assertAccepted(int $status): void
    {
        self::assertSame($status, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }

    private function assertRefused(string $rule): void
    {
        self::assertSame([409, $rule], [$this->httpStatus(), $this->json()['rule'] ?? null], (string) $this->client()->getResponse()->getContent());
    }

    private function assertAtLeast(string $units, string $rule): void
    {
        $this->assertRefused($rule);
        self::assertStringContainsString('at least '.$units.' of these', $this->detail());
    }

    private function detail(): string
    {
        return (string) $this->json()['detail'];
    }

    /** Leaves the response of `GetSalesReturn` in place. */
    private function owed(string $return): bool
    {
        $this->send('GET', '/sales-returns/'.$return);
        $this->assertAccepted(200);

        return $this->json()['adjustment_decision_owed'];
    }

    /** @return list<string> */
    private function owedQueue(): array
    {
        $this->send('GET', '/sales-returns?adjustment_decision_owed=true');
        $this->assertAccepted(200);

        return array_column($this->json()['items'], 'id');
    }

    /** Everything credited, over every invoice of the test. */
    private function credited(): string
    {
        return (string) $this->fetchAsOwnerForTenant(self::TENANT_A, 'SELECT COALESCE(sum(total_amount), 0)::text AS total FROM credit_note')[0]['total'];
    }

    private function returnLine(string $return, array $i, int $part): string
    {
        return $this->idOf('SELECT id::text AS id FROM sales_return_line WHERE sales_return_id = ?::uuid AND fulfilment_line_id = ?::uuid', [$return, $i['lines'][$part]]);
    }

    private function creditLine(string $note, array $i, int $part): string
    {
        return $this->idOf('SELECT id::text AS id FROM credit_note_line WHERE credit_note_id = ?::uuid AND fulfilment_line_id = ?::uuid', [$note, $i['lines'][$part]]);
    }

    private function decisionOn(string $return, string $kind): string
    {
        return $this->idOf('SELECT ad.id::text AS id FROM adjustment_decision ad JOIN sales_return_line rl ON rl.id = ad.sales_return_line_id WHERE rl.sales_return_id = ?::uuid AND ad.kind = ?', [$return, $kind]);
    }

    private function returnNumber(string $return): string
    {
        return $this->idOf('SELECT sales_return_number AS id FROM sales_return WHERE id = ?::uuid', [$return]);
    }

    /** @param list<string> $parameters */
    private function idOf(string $sql, array $parameters): string
    {
        $rows = $this->fetchAsOwnerForTenant(self::TENANT_A, $sql, $parameters);
        self::assertCount(1, $rows, 'Fixture: expected one row.');

        return (string) $rows[0]['id'];
    }
}
