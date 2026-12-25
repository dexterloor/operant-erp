<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use App\Tests\Support\SqlRecorder;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\Attributes\TestWith;

/**
 * **What a return line still has to be compared with** (BK-70): `lines[].undecided_adjustments[]`, one entry per credit
 * without a return that nobody has compared with the goods that came back; and `shipped_from` there and on
 * `adjustment_decisions[]`, which tells apart two rows of one credit note. Served to an `invoice.view` holder only.
 *
 * A **part** is one shipped line. In the names below A and B are parts 0 and 1 of one order line, 5 units each at 10.00,
 * shipped from locations `A-01` and `B-01`. Everything after the seeded order goes through the API.
 */
final class UndecidedAdjustmentsTest extends PurchaseOrderTestCase
{
    use InvoiceFixtures;
    use CreditFixtures;
    use CreditNoteFixtures;
    use SplitCreditActions;
    use SplitShipmentFixtures;

    private const IMPOSSIBLE = 'adjustment_decision.distinct_is_impossible';

    // ---------------------------------------------------------------------------------------------------------------
    // Which rows are served, and when.
    // ---------------------------------------------------------------------------------------------------------------

    /** The whole entry, by literal, from the read, the list and the decision's own answer; then the flag agrees at every step. */
    #[Test]
    public function aRowIsServedExactlyWhileADecisionIsOwed(): void
    {
        $i = $this->split('UA-1');
        $c = $this->creditWithoutReturn($i, [[0, '3']]);
        $number = (string) $this->json()['credit_note_number'];
        $r = $this->returned($i, [[0, '2']]);
        $entry = [
            'id' => $this->creditLine($c, $i, 0),
            'credit_note' => ['id' => $c, 'credit_note_number' => $number],
            'reason' => 'damaged_goods_kept',
            'shipped_from' => ['id' => $i['bins'][0], 'code' => 'A-01'],
            'quantity_at_most' => '2.000000',
            'quantity_at_least' => '0.000000',
        ];

        self::assertSame([$entry], $this->rows($r, $i, 0));
        self::assertTrue($this->json()['adjustment_decision_owed']);
        $this->send('GET', '/sales-returns');
        self::assertSame([$entry], $this->json()['items'][0]['lines'][0]['undecided_adjustments']);

        $this->same($i, $r, 0, $c, 0, '1');
        $this->assertAccepted(200);
        self::assertSame([['quantity_at_most' => '1.000000'] + $entry], array_map(static fn (array $row): array => ['quantity_at_most' => $row['quantity_at_most']] + $row,
            $this->json()['lines'][0]['undecided_adjustments']), 'Part of the units is decided; the rest is still owed.');
        self::assertTrue($this->json()['adjustment_decision_owed']);

        $this->same($i, $r, 0, $c, 0, '1');
        $this->assertAccepted(200);
        self::assertSame([], $this->rows($r, $i, 0));
        self::assertFalse($this->json()['adjustment_decision_owed']);

        $other = $this->returned($i, [[0, '1']]);
        self::assertSame(['1.000000'], array_column($this->rows($other, $i, 0), 'quantity_at_most'));
        $this->different($i, $other, 0, $c, 0);
        $this->assertAccepted(200);
        self::assertSame([], $this->json()['lines'][0]['undecided_adjustments']);
        self::assertFalse($this->json()['adjustment_decision_owed']);
        $this->undo($other, $this->decisionOn($other, 'distinct'));
        $this->assertAccepted(200);
        self::assertCount(1, $this->json()['lines'][0]['undecided_adjustments'], 'An undone decision is owed again.');
        self::assertTrue($this->json()['adjustment_decision_owed']);
    }

    /** Units taken off the bill before it was issued owe no decision, so nothing is asked about them. */
    #[Test]
    public function aReturnTakenOffTheBillHasNoRows(): void
    {
        $i = $this->split('UA-2', issue: false);
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[0, '1']]);
        self::assertTrue($this->json()['deducts'], 'Fixture: this return lowers the bill.');
        $i = $this->issueOn($i);
        $this->creditWithoutReturn($i, [[0, '2']]);

        [$rows, $asked] = $this->asked(fn (): array => $this->rows($r, $i, 0));
        self::assertSame([], $rows);
        self::assertSame(0, $asked);
        self::assertFalse($this->json()['adjustment_decision_owed']);
    }

    /** The return names the invoice that was voided; its rows are the credits on the one that replaced it. */
    #[Test]
    public function theRowsAreThoseOfTheLiveInvoice(): void
    {
        $i = $this->split('UA-3');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[0, '2']]);
        $this->send('POST', '/invoices/'.$i['invoice'].'/void', ['reason' => 'Wrong customer.']);
        $this->assertAccepted(200);
        $i = $this->issueOn($i);
        $this->actAsRole(DefaultRoles::OWNER);
        $this->adjust($i, [[0, '1']], [$r]);
        $this->assertAccepted(201);
        $c = (string) $this->json()['id'];
        self::assertSame([], $this->rows($r, $i, 0), 'Naming the return recorded it as different goods.');

        $this->undo($r, $this->decisionOn($r, 'distinct'));
        $this->assertAccepted(200);
        self::assertSame([$this->creditLine($c, $i, 0)], array_column($this->rows($r, $i, 0), 'id'));
    }

    #[Test]
    public function aPaidInvoiceStillServesItsRows(): void
    {
        $i = $this->split('UA-4');
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[1, '2']]);
        $this->actAsRole(DefaultRoles::FINANCE);
        $this->send('POST', '/invoices/'.$i['invoice'].'/payment', ['acknowledged_return_ids' => [$r]]);
        $this->assertAccepted(200);

        self::assertSame([$this->creditLine($c, $i, 0)], array_column($this->rows($r, $i, 1), 'id'));
    }

    #[Test]
    public function twoCreditNotesAreTwoRowsInNumberOrder(): void
    {
        $i = $this->split('UA-5');
        $first = $this->creditWithoutReturn($i, [[1, '1']]);
        $second = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[0, '2']]);

        $rows = $this->rows($r, $i, 0);
        self::assertSame([$first, $second], array_column(array_column($rows, 'credit_note'), 'id'));
        self::assertSame(['1.000000', '2.000000'], array_column($rows, 'quantity_at_most'));
    }

    /** One pair of a line decided `distinct`, one open: only the open one is listed. */
    #[Test]
    public function onlyTheOpenPairOfALineIsListed(): void
    {
        $i = $this->split('UA-6');
        $decided = $this->creditWithoutReturn($i, [[0, '1']]);
        $open = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[0, '2']]);
        $this->different($i, $r, 0, $decided, 0);
        $this->assertAccepted(200);

        self::assertSame([$this->creditLine($open, $i, 0)], array_column($this->rows($r, $i, 0), 'id'));
    }

    /** Units a credit note took from the return leave the figure; when none is left the row goes, even with the decision undone. */
    #[Test]
    #[TestWith(['1', ['1.000000']])]
    #[TestWith(['2', []])]
    public function aRowCountsOnlyWhatTheReturnHasLeft(string $credited, array $atMost): void
    {
        $i = $this->split('UA-7'.$credited);
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[1, '2']]);
        $this->different($i, $r, 1, $c, 0);
        $this->assertAccepted(200);
        $this->credit($i, $r, [[1, $credited]]);
        $this->assertAccepted(201);
        $this->undo($r, $this->decisionOn($r, 'distinct'));
        $this->assertAccepted(200);

        self::assertSame($atMost, array_column($this->rows($r, $i, 1), 'quantity_at_most'));
        self::assertSame([] !== $atMost, $this->json()['adjustment_decision_owed']);
    }

    // ---------------------------------------------------------------------------------------------------------------
    // One order line, two locations.
    // ---------------------------------------------------------------------------------------------------------------

    /** One credit note on A and B, goods back on B: two rows, told apart by `id` and by where the credited units left from. */
    #[Test]
    public function oneCreditNoteOnBothPartsIsTwoRows(): void
    {
        $i = $this->split('UA-8');
        $c = $this->creditWithoutReturn($i, [[0, '1'], [1, '1']]);
        $r = $this->returned($i, [[1, '2']]);
        $a = $this->creditLine($c, $i, 0);
        $b = $this->creditLine($c, $i, 1);
        $expected = [$a => ['id' => $i['bins'][0], 'code' => 'A-01'], $b => ['id' => $i['bins'][1], 'code' => 'B-01']];
        ksort($expected);

        self::assertSame($expected, array_column($this->rows($r, $i, 1), 'shipped_from', 'id'));
        $this->decide($r, ['kind' => 'same', 'quantity' => '1', 'sales_return_line_id' => $this->returnLine($r, $i, 1), 'credit_note_line_id' => $a]);
        $this->assertAccepted(200);
        self::assertSame([$b], array_column($this->rows($r, $i, 1), 'id'));
    }

    #[Test]
    public function oneCreditIsARowUnderBothLinesOfAReturn(): void
    {
        $i = $this->split('UA-9');
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[0, '1'], [1, '2']]);

        $credit = $this->creditLine($c, $i, 0);
        self::assertSame([[$credit, '1.000000', 'A-01']], array_map(self::brief(...), $this->rows($r, $i, 0)));
        self::assertSame([[$credit, '2.000000', 'A-01']], array_map(self::brief(...), $this->rows($r, $i, 1)));
    }

    /** One page, returns against different invoices: each has its own rows, for one statement however many owe. */
    #[Test]
    public function aPageAsksOnceAndGivesEachReturnItsOwnRows(): void
    {
        $expected = [];
        $statements = [];
        foreach (['X', 'Y', 'Z'] as $n => $tag) {
            $i = $this->split('UA-10'.$tag);
            $c = $this->creditWithoutReturn($i, [[0, (string) ($n + 1)]]);
            $r = $this->returned($i, [[1, '4']]);
            $expected[$r] = [[$this->creditLine($c, $i, 0), ($n + 1).'.000000', 'A-01']];
            $this->actAsRole(DefaultRoles::FINANCE);
            [, $asked, $statements[]] = $this->asked(function (): void {
                $this->send('GET', '/sales-returns');
                $this->assertAccepted(200);
            });
            self::assertSame(1, $asked);
            self::assertEquals($expected, array_column(array_map(static fn (array $item): array => [
                'id' => $item['id'], 'rows' => array_map(self::brief(...), $item['lines'][0]['undecided_adjustments']),
            ], $this->json()['items']), 'rows', 'id'));
        }
        self::assertSame($statements[0], $statements[2], 'Three owing returns cost more statements than one.');
    }

    // ---------------------------------------------------------------------------------------------------------------
    // The two figures.
    // ---------------------------------------------------------------------------------------------------------------

    /** `quantity_at_most` is taken as `same`; a millionth more is refused, whichever side is the smaller. */
    #[Test]
    #[TestWith(['2', '3', '2.000000', '2.000001', 'adjustment_decision.within_returned'])]
    #[TestWith(['3', '2', '2.000000', '2.000001', 'adjustment_decision.within_adjusted'])]
    public function theMostIsWhatCanBeRecordedAsTheSame(string $returned, string $credited, string $most, string $more, string $rule): void
    {
        $i = $this->split('UA-11'.$returned);
        $c = $this->creditWithoutReturn($i, [[0, $credited]]);
        $r = $this->returned($i, [[1, $returned]]);

        self::assertSame([$most], array_column($this->rows($r, $i, 1), 'quantity_at_most'));
        $this->same($i, $r, 1, $c, 0, $more);
        $this->assertRefused($rule);
        $this->same($i, $r, 1, $c, 0, $most);
        $this->assertAccepted(200);
    }

    /** 5 credited on A and 4 on B, 4 back on A matched with B's, 5 back on B: 0 + 4 + 5 + 5 − 10, the refusal's own figure. */
    #[Test]
    public function theLeastIsWhatTheRefusalOfDifferentGoodsSays(): void
    {
        $i = $this->split('UA-12');
        $onA = $this->creditWithoutReturn($i, [[0, '5']]);
        $onB = $this->creditWithoutReturn($i, [[1, '4']]);
        $first = $this->returned($i, [[0, '4']]);
        $this->same($i, $first, 0, $onB, 1, '4');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '5']]);

        self::assertSame(['4.000000'], array_column($this->rows($r, $i, 1), 'quantity_at_least'));
        $this->different($i, $r, 1, $onA, 0);
        $this->assertRefused(self::IMPOSSIBLE);
        self::assertStringContainsString('at least 4 of these', $this->detail());
    }

    /**
     * The least is about one pair (G-114): with the other pair already `distinct`, the one row left says zero, and
     * `distinct` is still refused for 0 + 4 + (3 + 3 + 2) − 10.
     */
    #[Test]
    public function differentGoodsCanBeRefusedThoughTheLeastIsZero(): void
    {
        $i = $this->split('UA-13');
        $three = $this->creditWithoutReturn($i, [[0, '3']]);
        $two = $this->creditWithoutReturn($i, [[0, '2']]);
        $onB = $this->creditWithoutReturn($i, [[1, '4']]);
        $first = $this->returned($i, [[0, '4']]);
        $this->same($i, $first, 0, $onB, 1, '4');
        $this->assertAccepted(200);
        $r = $this->returned($i, [[1, '3']]);
        $this->different($i, $r, 1, $three, 0);
        $this->assertAccepted(200);

        self::assertSame([[$this->creditLine($two, $i, 0), '0.000000']], array_map(
            static fn (array $row): array => [$row['id'], $row['quantity_at_least']], $this->rows($r, $i, 1)));
        $this->different($i, $r, 1, $two, 0);
        $this->assertRefused(self::IMPOSSIBLE);
        self::assertStringContainsString('at least 2 of these', $this->detail());
    }

    // ---------------------------------------------------------------------------------------------------------------
    // Who may see it.
    // ---------------------------------------------------------------------------------------------------------------

    /** Without `invoice.view` the member is absent, not empty, from all four answers, and nothing is asked. */
    #[Test]
    public function aCallerWithoutInvoiceViewIsServedNoList(): void
    {
        $i = $this->split('UA-14');
        $c = $this->creditWithoutReturn($i, [[0, '3']]);
        $r = $this->returned($i, [[1, '2']]);
        self::assertCount(1, $this->rows($r, $i, 1), 'Fixture: a decision is owed.');
        $body = ['kind' => 'same', 'quantity' => '1', 'sales_return_line_id' => $this->returnLine($r, $i, 1), 'credit_note_line_id' => $this->creditLine($c, $i, 0)];

        $this->actAs(self::TENANT_A, ['credit_note.issue']);
        [, $asked] = $this->asked(fn () => $this->decide($r, $body));
        $this->assertAccepted(200);
        $this->assertNoList($this->json()['lines'], $asked);

        $this->actAsRole(DefaultRoles::WAREHOUSE_OPERATOR);
        [, $asked] = $this->asked(fn () => $this->send('GET', '/sales-returns/'.$r));
        $this->assertNoList($this->json()['lines'], $asked);
        [, $asked] = $this->asked(fn () => $this->send('GET', '/sales-returns'));
        $this->assertNoList($this->json()['items'][0]['lines'], $asked);
        [, $asked] = $this->asked(fn () => $this->returned($i, [[1, '1']]));
        $this->assertNoList($this->json()['lines'], $asked);

        // The same return, for finance, who can't open a shipment.
        $this->actAsRole(DefaultRoles::FINANCE);
        [$rows, $asked] = $this->asked(fn (): array => $this->rows($r, $i, 1));
        self::assertSame(['A-01'], array_column(array_column($rows, 'shipped_from'), 'code'));
        self::assertSame(1, $asked);
        self::assertSame(['A-01'], array_column(array_column($this->lineOn($i, 1)['adjustment_decisions'], 'shipped_from'), 'code'));
        $this->send('GET', '/fulfilments/'.$i['fulfilment']);
        self::assertSame(403, $this->httpStatus());
    }

    // ---------------------------------------------------------------------------------------------------------------
    // `shipped_from` on a recorded decision.
    // ---------------------------------------------------------------------------------------------------------------

    /** One note on A and B that names the return writes two rows alike but for their id and the location. */
    #[Test]
    public function twoDecisionsOfOneCreditNoteSayWhichLocationEachIsAbout(): void
    {
        $i = $this->split('UA-15');
        $this->actAsRole(DefaultRoles::OWNER);
        $r = $this->returned($i, [[1, '2']]);
        $this->adjust($i, [[0, '1'], [1, '1']], [$r]);
        $this->assertAccepted(201);

        $this->rows($r, $i, 1);
        $decisions = $this->lineOn($i, 1)['adjustment_decisions'];
        self::assertSame(['distinct', 'distinct'], array_column($decisions, 'kind'));
        self::assertEqualsCanonicalizing([['id' => $i['bins'][0], 'code' => 'A-01'], ['id' => $i['bins'][1], 'code' => 'B-01']], array_column($decisions, 'shipped_from'));
    }

    /** Two `same` rows of one quantity: undoing the one marked A makes A's credit owed again and leaves B's decided. */
    #[Test]
    public function theDecisionMarkedWithALocationIsTheOneUndone(): void
    {
        $i = $this->split('UA-16');
        $c = $this->creditWithoutReturn($i, [[0, '1'], [1, '1']]);
        $r = $this->returned($i, [[1, '2']]);
        $this->same($i, $r, 1, $c, 0, '1');
        $this->assertAccepted(200);
        $this->same($i, $r, 1, $c, 1, '1');
        $this->assertAccepted(200);
        $onA = array_values(array_filter($this->lineOn($i, 1)['adjustment_decisions'], static fn (array $d): bool => 'A-01' === $d['shipped_from']['code']));
        self::assertCount(1, $onA);

        $this->undo($r, $onA[0]['id']);
        $this->assertAccepted(200);
        $line = $this->lineOn($i, 1);
        self::assertSame([$this->creditLine($c, $i, 0)], array_column($line['undecided_adjustments'], 'id'));
        $reversal = array_values(array_filter($line['adjustment_decisions'], static fn (array $d): bool => 'reversal' === $d['kind']));
        self::assertSame([[$onA[0]['id'], 'A-01']], array_map(static fn (array $d): array => [$d['reverses_decision_id'], $d['shipped_from']['code']], $reversal));
    }

    /** A location archived since is still named, and hides neither the row nor the decision. */
    #[Test]
    public function anArchivedLocationIsStillNamed(): void
    {
        $i = $this->split('UA-17');
        $c = $this->creditWithoutReturn($i, [[0, '2']]);
        $r = $this->returned($i, [[1, '2']]);
        $this->same($i, $r, 1, $c, 0, '1');
        $this->assertAccepted(200);
        $this->executeAsOwnerForTenant(self::TENANT_A, 'UPDATE storage_location SET deleted_at = now() WHERE id = ?::uuid', [$i['bins'][0]]);
        self::assertSame(1, $this->countAsOwnerForTenant(self::TENANT_A, 'SELECT count(*) FROM storage_location WHERE deleted_at IS NOT NULL'));

        self::assertSame(['A-01'], array_column(array_column($this->rows($r, $i, 1), 'shipped_from'), 'code'));
        self::assertSame(['A-01'], array_column(array_column($this->lineOn($i, 1)['adjustment_decisions'], 'shipped_from'), 'code'));
    }

    // ---------------------------------------------------------------------------------------------------------------

    /** `undecided_adjustments` of the return's line on part `$part`. Leaves the response of `GetSalesReturn` in place. */
    private function rows(string $return, array $i, int $part): array
    {
        $this->send('GET', '/sales-returns/'.$return);
        $this->assertAccepted(200);

        return $this->lineOn($i, $part)['undecided_adjustments'];
    }

    /** The line of the return just answered that came back from part `$part`. */
    private function lineOn(array $i, int $part): array
    {
        $lines = array_values(array_filter($this->json()['lines'], static fn (array $line): bool => $line['fulfilment_line']['id'] === $i['lines'][$part]));
        self::assertCount(1, $lines, 'Fixture: one line of the return on this part.');

        return $lines[0];
    }

    /** @return array{0: string, 1: string, 2: string} */
    private static function brief(array $row): array
    {
        return [$row['id'], $row['quantity_at_most'], $row['shipped_from']['code']];
    }

    private function assertNoList(array $lines, int $asked): void
    {
        self::assertNotSame([], $lines);
        foreach ($lines as $line) {
            self::assertArrayNotHasKey('undecided_adjustments', $line);
            self::assertArrayNotHasKey('adjustment_decisions', $line);
        }
        self::assertSame(0, $asked, 'The pairs were read for a caller who may not see them.');
    }

    /**
     * Runs `$request` and counts the statements that read the served pairs, and all statements.
     *
     * @return array{0: mixed, 1: int, 2: int}
     */
    private function asked(callable $request): array
    {
        $recorder = self::getContainer()->get('test.sql_recorder.app');
        \assert($recorder instanceof SqlRecorder);
        $recorder->start();
        $result = $request();
        $recorder->stop();
        $statements = $recorder->statements();
        self::assertNotSame([], $statements, 'Probe: nothing was recorded.');

        return [$result, \count(array_filter($statements, static fn (string $sql): bool => str_contains($sql, 'AS proven_overlap') && str_contains($sql, 'AS shipped_from_code'))), \count($statements)];
    }
}
