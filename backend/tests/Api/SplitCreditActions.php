<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use Symfony\Component\Uid\Uuid;

/**
 * What the tests of a split order line do to a shipment through the API: return it, credit it without a return, and record or
 * undo a decision. Lines are named by their part, as `SplitShipmentFixtures::split()` numbers them. Needs that trait and
 * `CreditNoteFixtures`.
 *
 * @phpstan-require-extends PurchaseOrderTestCase
 */
trait SplitCreditActions
{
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
