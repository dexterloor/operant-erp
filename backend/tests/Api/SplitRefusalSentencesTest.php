<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\TestWith;
use Symfony\Component\Uid\Uuid;

/**
 * **What a refusal says when an order line shipped from more than one location** (BK-74). The figures it quotes are one
 * shipped line's, so it must say so, and it names another location only when a request there has room. Every sentence is
 * compared whole. A **part** is one shipped line, numbered from 0; A, B and C are parts 0, 1 and 2.
 *
 * An order line that shipped from one location keeps the sentence it always had ({@see self::oneLocationKeepsItsSentences()}), except the two about decisions, which
 * now say one thing in every case.
 */
final class SplitRefusalSentencesTest extends PurchaseOrderTestCase
{
    use InvoiceFixtures;
    use CreditFixtures;
    use CreditNoteFixtures;
    use SplitCreditActions;
    use SplitShipmentFixtures;

    private const BILLED = 'credit_note.quantity_within_billed';

    private const PENDING = 'credit_note.adjustment_within_pending_returns';

    private const RETURNED = 'credit_note.quantity_within_returned';

    private const SHIPPED = 'sales_return.quantity_within_shipped';

    private const CREDIT_ANOTHER = ' Another location this order line shipped from still has room. If the units you mean left from there, credit its shipped line instead.';

    private const OWNER_CAN_CREDIT = ' If none of the returned goods were credited before, an owner can credit more without a return, on a shipped line from another location.';

    private const RETURN_HAS_MORE = ' This return still has units to credit on that order line from another location.';

    // ---------------------------------------------------------------------------------------------------------------
    // Credit without a return, more than the part was billed.
    // ---------------------------------------------------------------------------------------------------------------

    #[Test]
    public function aCreditPastItsPartPointsToAnotherLocationOnlyWhileOneHasRoom(): void
    {
        $i = $this->split('RS-1');
        $this->creditWithoutReturn($i, [[0, '4']]);
        $sentence = 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 4 of it has already been credited, so 3 more cannot be credited against it.';

        $this->adjust($i, [[0, '3']]);
        $this->assertSays(self::BILLED, $sentence.self::CREDIT_ANOTHER);
        $this->creditWithoutReturn($i, [[1, '5']]);
        $this->adjust($i, [[0, '3']]);
        $this->assertSays(self::BILLED, $sentence);
    }

    /** B is full and C is not: "another location" is true of C, and the sentence doesn't say which. */
    #[Test]
    public function theLocationWithRoomMayBeTheThird(): void
    {
        $i = $this->split('RS-2', ['5', '5', '2']);
        $this->creditWithoutReturn($i, [[0, '4'], [1, '5']]);

        $this->adjust($i, [[0, '3']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 4 of it has already been credited, so 3 more cannot be credited against it.'.self::CREDIT_ANOTHER);
    }

    /** What this request itself credits on B is taken off B's room first. */
    #[Test]
    #[TestWith(['5', ''])]
    #[TestWith(['4', self::CREDIT_ANOTHER])]
    public function theRoomElsewhereIsWhatThisRequestLeaves(string $onB, string $hint): void
    {
        $i = $this->split('RS-3'.$onB);
        $this->actAsRole(DefaultRoles::OWNER);

        $this->adjust($i, [[1, $onB], [0, '6']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 2 of this request credits only one of them. That part was billed 5 and 0 of it has already been credited, so 6 more cannot be credited against it.'.$hint);
    }

    /** Nothing can be credited on a line billed at no charge, whichever location. */
    #[Test]
    public function aFreeOrderLineIsPointedNowhere(): void
    {
        $i = $this->split('RS-4', price: '0.0000');
        $this->actAsRole(DefaultRoles::OWNER);

        $this->adjust($i, [[0, '6']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 0 of it has already been credited, so 6 more cannot be credited against it.');
        $r = $this->returned($i, [[0, '2'], [1, '2']]);
        $this->credit($i, $r, [[1, '3']]);
        $this->assertSays(self::RETURNED, 'This return brought back goods of order line 1 that shipped from more than one location, and line 1 of this request credits only one of them. There, 2 came back and 0 has already been credited, so 3 more cannot be credited against it.');
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Credit for a return, more than the part was billed.
    // ---------------------------------------------------------------------------------------------------------------

    /**
     * Credited on B without a return, returned on B, then credited for the return. "At most" is the smaller of what the bill
     * and the return leave: with 2 credited and 2 returned the bill leaves 3 and the return 2.
     */
    #[Test]
    #[TestWith(['4', '3', '3', ' At most 1 can be credited there.'])]
    #[TestWith(['2', '2', '4', ' At most 2 can be credited there.'])]
    #[TestWith(['5', '2', '2', ' Nothing more can be credited there.'])]
    public function aCreditForAReturnPastItsPartSaysWhatIsLeftThere(string $credited, string $back, string $asked, string $left): void
    {
        $i = $this->split('RS-5'.$credited);
        $this->creditWithoutReturn($i, [[1, $credited]]);
        $r = $this->returned($i, [[1, $back]]);

        $this->credit($i, $r, [[1, $asked]]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and '.$credited.' of it has already been credited, so '.$asked.' more cannot be credited against it.'.$left.self::OWNER_CAN_CREDIT);
    }

    /** One of B's 2 returned units is recorded as already credited, so the return leaves 1 where the bill leaves 2. */
    #[Test]
    public function atMostLeavesOutTheUnitsRecordedAsAlreadyCredited(): void
    {
        $i = $this->split('RS-22');
        $c = $this->creditWithoutReturn($i, [[1, '3']]);
        $r = $this->returned($i, [[1, '2']]);
        $this->same($i, $r, 1, $c, 1, '1');
        $this->assertAccepted(200);

        $this->credit($i, $r, [[1, '3']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 3 of it has already been credited, so 3 more cannot be credited against it. At most 1 can be credited there.'.self::OWNER_CAN_CREDIT);
    }

    /** One of B's 2 returned units is credited for the return, so the return leaves 1 where the bill leaves 2. */
    #[Test]
    public function atMostLeavesOutTheUnitsAlreadyCreditedForTheReturn(): void
    {
        $i = $this->split('RS-23');
        $c = $this->creditWithoutReturn($i, [[1, '2']]);
        $r = $this->returned($i, [[1, '2']]);
        $this->different($i, $r, 1, $c, 1);
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAccepted(201);

        $this->credit($i, $r, [[1, '3']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 3 of it has already been credited, so 3 more cannot be credited against it. At most 1 can be credited there.'.self::OWNER_CAN_CREDIT);
    }

    #[Test]
    public function aCreditForAReturnIsPointedNowhereWhenNoLocationHasRoom(): void
    {
        $i = $this->split('RS-6');
        $this->creditWithoutReturn($i, [[0, '5'], [1, '5']]);
        $r = $this->returned($i, [[1, '2']]);

        $this->credit($i, $r, [[1, '2']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 5 of it has already been credited, so 2 more cannot be credited against it. Nothing more can be credited there.');
    }

    /** A's 3 waiting units are the ones this request credits: they are taken off A's room once, and 2 are left. */
    #[Test]
    public function theUnitsOfTheReturnAreTakenOffTheRoomElsewhereOnce(): void
    {
        $i = $this->split('RS-7');
        $this->creditWithoutReturn($i, [[1, '4']]);
        $r = $this->returned($i, [[0, '3'], [1, '3']]);

        $this->credit($i, $r, [[0, '3'], [1, '3']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 2 of this request credits only one of them. That part was billed 5 and 4 of it has already been credited, so 3 more cannot be credited against it. At most 1 can be credited there.'.self::OWNER_CAN_CREDIT);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Credit without a return, into the room a waiting return needs.
    // ---------------------------------------------------------------------------------------------------------------

    #[Test]
    public function aCreditIntoAWaitingReturnsRoomSaysWhatIsLeftOnItsPart(): void
    {
        $i = $this->split('RS-8');
        $c = $this->creditWithoutReturn($i, [[1, '1']]);
        $r = $this->returned($i, [[1, '2']]);
        $this->different($i, $r, 1, $c, 1);
        $this->assertAccepted(200);
        $says = fn (int $line, string $return): string => 'Order line 1 shipped from more than one location, and line '.$line.' of this request credits only one of them. That part was billed 5; 1 has been credited and 2 came back on '.$return.', still waiting. If the units you mean are the returned ones, credit the return instead. Otherwise adjust at most 2 there, naming the return.';

        $this->adjust($i, [[1, '3']]);
        $this->assertSays(self::PENDING, $says(1, $this->returnNumber($r)).self::CREDIT_ANOTHER);
        $this->adjust($i, [[0, '5'], [1, '3']]);
        $this->assertSays(self::PENDING, $says(2, $this->returnNumber($r)));

        $this->actAs(self::TENANT_A, ['credit_note.adjust']);
        $this->adjust($i, [[1, '3']]);
        $this->assertSays(self::PENDING, $says(1, 'a return').self::CREDIT_ANOTHER);
    }

    #[Test]
    public function aCreditWhereAWaitingReturnTakesEverythingSaysSoOfItsPart(): void
    {
        $i = $this->split('RS-9');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[1, '5']]);
        $says = fn (int $line): string => 'Order line 1 shipped from more than one location, and line '.$line.' of this request credits only one of them. Nothing on that part can be adjusted while '.$this->returnNumber($r).' waits; if these are the returned units, credit the return.';

        $this->adjust($i, [[1, '1']]);
        $this->assertSays(self::PENDING, $says(1).self::CREDIT_ANOTHER);
        $this->adjust($i, [[0, '5'], [1, '1']]);
        $this->assertSays(self::PENDING, $says(2));
    }

    /** A has nothing credited, and a return waits for all of it: that is no room. */
    #[Test]
    public function aLocationWhoseUnitsAllWaitOnAReturnHasNoRoom(): void
    {
        $i = $this->split('RS-10');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[0, '5'], [1, '5']]);

        $this->adjust($i, [[1, '1']]);
        $this->assertSays(self::PENDING, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. Nothing on that part can be adjusted while '.$this->returnNumber($r).' waits; if these are the returned units, credit the return.');
        $this->adjust($i, [[1, '6']]);
        $this->assertSays(self::BILLED, 'Order line 1 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 0 of it has already been credited, so 6 more cannot be credited against it.');
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Credit for a return, more than came back on the part.
    // ---------------------------------------------------------------------------------------------------------------

    #[Test]
    public function aCreditPastOneOfTheReturnsPartsPointsToItsOtherOnlyWhileUnitsAreLeftThere(): void
    {
        $i = $this->split('RS-11');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[0, '2'], [1, '2']]);
        $this->credit($i, $r, [[1, '1']]);
        $this->assertAccepted(201);
        $says = static fn (int $line): string => 'This return brought back goods of order line 1 that shipped from more than one location, and line '.$line.' of this request credits only one of them. There, 2 came back and 1 has already been credited, so 2 more cannot be credited against it.';

        $this->credit($i, $r, [[1, '2']]);
        $this->assertSays(self::RETURNED, $says(1).self::RETURN_HAS_MORE);
        $this->credit($i, $r, [[0, '2'], [1, '2']]);
        $this->assertSays(self::RETURNED, $says(2));
    }

    /** Units recorded as already credited are named with the credit note they were credited on. */
    #[Test]
    public function aCreditPastOneOfTheReturnsPartsNamesTheCreditItsUnitsWereMatchedTo(): void
    {
        $i = $this->split('RS-24');
        $c = $this->creditWithoutReturn($i, [[1, '1']]);
        $r = $this->returned($i, [[0, '2'], [1, '2']]);
        $this->same($i, $r, 1, $c, 1, '1');
        $this->assertAccepted(200);

        $this->credit($i, $r, [[1, '2']]);
        $this->assertSays(self::RETURNED, 'This return brought back goods of order line 1 that shipped from more than one location, and line 1 of this request credits only one of them. There, 2 came back and 0 has already been credited and 1 were recorded as already credited without a return ('.$this->noteNumber($c).'), so 2 more cannot be credited against it.'.self::RETURN_HAS_MORE);
    }

    /** A's 2 returned units are open, but A's bill is used up: sending the caller there would only be refused again. */
    #[Test]
    public function theReturnsOtherPartIsNotNamedWhenItsBillIsUsedUp(): void
    {
        $i = $this->split('RS-12');
        $this->creditWithoutReturn($i, [[0, '5']]);
        $r = $this->returned($i, [[0, '2'], [1, '2']]);

        $this->credit($i, $r, [[1, '3']]);
        $this->assertSays(self::RETURNED, 'This return brought back goods of order line 1 that shipped from more than one location, and line 1 of this request credits only one of them. There, 2 came back and 0 has already been credited, so 3 more cannot be credited against it.');
    }

    /** The return took back one part only, so "this return took back 2 of order line 1" is true as it always was. */
    #[Test]
    public function aReturnOfOnePartKeepsItsSentence(): void
    {
        $i = $this->split('RS-13');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[1, '2']]);

        $this->credit($i, $r, [[1, '3']]);
        $this->assertSays(self::RETURNED, 'This return took back 2 of order line 1 and 0 of it has already been credited, so 3 more cannot be credited against it.');
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Returning more than the part shipped.
    // ---------------------------------------------------------------------------------------------------------------

    #[Test]
    public function aReturnPastItsPartPointsToAnotherLocationOnlyWhileGoodsAreOutThere(): void
    {
        $i = $this->split('RS-14');
        $this->actAsRole(DefaultRoles::OWNER);
        $this->returned($i, [[0, '4']]);
        $says = static fn (int $line): string => 'Order line 1 shipped from more than one location on this shipment, and line '.$line.' of this request returns only one of them. That part shipped 5 and 4 has already come back, so 2 more cannot be returned against it.';

        $this->tryToReturn($i, [[0, '2']]);
        $this->assertSays(self::SHIPPED, $says(1).' Goods from another location are still out. If these left from there, return them against its shipped line instead.');
        $this->tryToReturn($i, [[1, '5'], [0, '2']]);
        $this->assertSays(self::SHIPPED, $says(2));
    }

    // ---------------------------------------------------------------------------------------------------------------
    // The returns a credit must name.
    // ---------------------------------------------------------------------------------------------------------------

    #[Test]
    public function aWaitingReturnOfSeveralOrderLinesSaysWhatCameBackOfEach(): void
    {
        $i = $this->split('RS-15', orderLines: 3);
        $this->actAsRole(DefaultRoles::OWNER);
        $two = $this->returned($i, [[0, '2'], [2, '3']]);
        $this->adjust($i, [[1, '1'], [3, '1']]);
        $this->assertSays('credit_note.has_no_pending_return', $this->returnNumber($two).' brought back 2 of order line 1 and 3 of order line 2, not yet credited'.$this->nameIt($two));

        $this->credit($i, $two, [[0, '2'], [2, '3']]);
        $this->assertAccepted(201);
        $three = $this->returned($i, [[1, '2'], [3, '3'], [4, '1']]);
        $this->adjust($i, [[0, '1'], [2, '1'], [5, '1']]);
        $this->assertSays('credit_note.has_no_pending_return', $this->returnNumber($three).' brought back 2 of order line 1, 3 of order line 2 and 1 of order line 3, not yet credited'.$this->nameIt($three));
    }

    /** Both parts of one order line are one figure: the order line's. */
    #[Test]
    public function aWaitingReturnOfBothPartsOfOneOrderLineIsOneFigure(): void
    {
        $i = $this->split('RS-16');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[0, '2'], [1, '2']]);

        $this->adjust($i, [[0, '1']]);
        $this->assertSays('credit_note.has_no_pending_return', $this->returnNumber($r).' brought back 4 of order line 1, not yet credited'.$this->nameIt($r));
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Decisions.
    // ---------------------------------------------------------------------------------------------------------------

    /** The note credited 5 of the order line; the line chosen credited 2. */
    #[Test]
    public function aMatchPastTheChosenCreditLineSaysTheFigureIsThatLines(): void
    {
        $i = $this->split('RS-17');
        $c = $this->creditWithoutReturn($i, [[0, '3'], [1, '2']]);
        $r = $this->returned($i, [[1, '3']]);

        $this->same($i, $r, 1, $c, 1, '3');
        $this->assertSays('adjustment_decision.within_adjusted', 'The line you chose on '.$this->noteNumber($c).' has 2 units that are not yet matched to a return, so 3 cannot be recorded as those units.');
    }

    /**
     * The other returns were credited BEFORE the match was recorded, so "since this was recorded" would be false.
     *
     * @param list<string> $others the quantity of each return credited on B
     */
    #[Test]
    #[TestWith([['2'], 'was', 'it'])]
    #[TestWith([['2', '1'], 'were', 'each'])]
    public function undoingAMatchNamesReturnsCreditedBeforeItWasRecorded(array $others, string $verb, string $named): void
    {
        $i = $this->split('RS-18'.$verb);
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $numbers = [];
        foreach ($others as $quantity) {
            $other = $this->returned($i, [[1, $quantity]]);
            $this->different($i, $other, 1, $c, 0);
            $this->assertAccepted(200);
            $this->credit($i, $other, [[1, $quantity]]);
            $this->assertAccepted(201);
            $numbers[] = $this->returnNumber($other);
        }
        $r = $this->returned($i, [[0, '2']]);
        $this->same($i, $r, 0, $c, 0, '2');
        $this->assertAccepted(200);
        $same = $this->decisionOn($r, 'same');
        $says = fn (string $shown, string $verb): string => 'On order line 1, '.$shown.' '.$verb.' also credited for units that weren\'t matched to '.$this->noteNumber($c).'. Undoing this could pay for the same goods twice. '
            .'If '.$shown.' brought back different goods, name '.$named.' in acknowledged_return_ids to confirm. If you cannot, the total credited is not over; it may be short by up to 2 units, and the product cannot repair that without paying twice.';

        $this->undo($r, $same);
        $this->assertSays('adjustment_decision.reversal_unmasks_a_credited_return', $says(implode(', ', $numbers), $verb));

        // Without `sales_return.view` every return is "a return", which is one thing to read.
        $this->actAs(self::TENANT_A, ['credit_note.issue', 'tenant_settings.edit']);
        $this->undo($r, $same);
        $this->assertSays('adjustment_decision.reversal_unmasks_a_credited_return', $says('a return', 'was'));
    }

    // ---------------------------------------------------------------------------------------------------------------
    // One location.
    // ---------------------------------------------------------------------------------------------------------------

    #[Test]
    public function oneLocationKeepsItsSentences(): void
    {
        $i = $this->split('RS-19', ['5']);
        $c = $this->creditWithoutReturn($i, [[0, '1']]);
        $this->adjust($i, [[0, '5']]);
        $this->assertSays(self::BILLED, 'Order line 1 was billed 5 on this invoice and 1 has already been credited, so 5 more cannot be credited against it.');

        $r = $this->returned($i, [[0, '2']]);
        $this->credit($i, $r, [[0, '5']]);
        $this->assertSays(self::BILLED, 'Order line 1 was billed 5 on this invoice and 1 has already been credited, so 5 more cannot be credited against it.');
        $this->credit($i, $r, [[0, '3']]);
        $this->assertSays(self::RETURNED, 'This return took back 2 of order line 1 and 0 of it has already been credited, so 3 more cannot be credited against it.');
        $this->same($i, $r, 0, $c, 0, '2');
        $this->assertSays('adjustment_decision.within_adjusted', 'The line you chose on '.$this->noteNumber($c).' has 1 units that are not yet matched to a return, so 2 cannot be recorded as those units.');
        $this->tryToReturn($i, [[0, '4']]);
        $this->assertSays(self::SHIPPED, 'Order line 1 shipped 5 on this shipment and 2 has already come back, so 4 more cannot be returned against it.');
    }

    /** Another order line of the shipment is not another location, whatever room it has. */
    #[Test]
    public function anotherOrderLineIsNotAnotherLocation(): void
    {
        $i = $this->split('RS-20', ['5'], orderLines: 2);
        $this->actAsRole(DefaultRoles::OWNER);
        $this->tryToReturn($i, [[1, '6']]);
        $this->assertSays(self::SHIPPED, 'Order line 2 shipped 5 on this shipment and 0 has already come back, so 6 more cannot be returned against it.');
        $this->adjust($i, [[1, '6']]);
        $this->assertSays(self::BILLED, 'Order line 2 was billed 5 on this invoice and 0 has already been credited, so 6 more cannot be credited against it.');
        $r = $this->returned($i, [[0, '2'], [1, '2']]);
        $this->credit($i, $r, [[1, '3']]);
        $this->assertSays(self::RETURNED, 'This return took back 2 of order line 2 and 0 of it has already been credited, so 3 more cannot be credited against it.');
    }

    /** The other order line has nothing credited; this one's other location is full. */
    #[Test]
    public function roomOnAnotherOrderLineIsNotRoomOnAnotherLocation(): void
    {
        $i = $this->split('RS-21', orderLines: 2);
        $this->creditWithoutReturn($i, [[2, '5'], [3, '5']]);
        $this->adjust($i, [[3, '1']]);
        $this->assertSays(self::BILLED, 'Order line 2 shipped from more than one location, and line 1 of this request credits only one of them. That part was billed 5 and 5 of it has already been credited, so 1 more cannot be credited against it.');
    }

    /** The whole sentence, and never a location's code: an invoice is served without locations. */
    private function assertSays(string $rule, string $sentence): void
    {
        $this->assertRefused($rule);
        self::assertSame($sentence, $this->detail());
        self::assertDoesNotMatchRegularExpression('/\b[A-C]-01\b/', (string) $this->client()->getResponse()->getContent());
    }

    /** `returned()` without its assertion. @param list<array{0: int, 1: string}> $lines */
    private function tryToReturn(array $i, array $lines): void
    {
        $this->send('POST', '/fulfilments/'.$i['fulfilment'].'/sales-returns', ['reason' => 'other', 'lines' => array_map(
            static fn (array $l): array => ['fulfilment_line_id' => $i['lines'][$l[0]], 'quantity' => $l[1], 'storage_location_id' => $i['bins'][$l[0]]], $lines,
        )], ['Idempotency-Key' => Uuid::v4()->toRfc4122()]);
    }

    private function nameIt(string $return): string
    {
        return '. If those are the units you mean, credit the return instead. If you are crediting other units, name the return to confirm they are different: '.$return.' ('.$this->returnNumber($return).').';
    }

    private function noteNumber(string $note): string
    {
        return $this->idOf('SELECT credit_note_number AS id FROM credit_note WHERE id = ?::uuid', [$note]);
    }
}
