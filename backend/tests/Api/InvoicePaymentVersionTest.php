<?php

declare(strict_types=1);

namespace App\Tests\Api;

use App\Modules\UserManagement\Domain\DefaultRoles;
use App\SharedKernel\ValueObject\AuditEvent;
use App\Tests\Support\ContractDocument;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;

/**
 * **BK-69: a payment or a reversal that is sent again cannot undo what a colleague did in between.**
 *
 * `PayInvoice` and `ReverseInvoicePayment` name only the invoice. After a payment and its reversal the status is legal again,
 * so the status guard lets a repeat through; `expected_version` does not.
 *
 * That the number moves on every change is {@see InvoiceVersionTest}'s; the change that commits while a reversal waits for the
 * invoice's lock is {@see PurchaseOrderRowLockTest}'s.
 */
final class InvoicePaymentVersionTest extends PurchaseOrderTestCase
{
    use CreditFixtures;
    use InvoiceFixtures;

    /** Spelled here on their own, so a reworded constant is not compared with itself. */
    private const NOT_RECORDED = 'This invoice has changed since you last checked it, so this request didn\'t record a payment. Check the invoice before you record one.';
    private const NOT_REVERSED = 'This invoice has changed since you last checked it, so this request didn\'t reverse a payment. Check the invoice before you reverse one.';

    /**
     * T-1: Ana pays, Ben reverses and his answer is lost, somebody records a payment again, Ben sends his request again.
     *
     * In the second case that is Ana, with the date she used at first: the invoice then shows Ben exactly the payment he
     * read, so neither its date nor its recorder could have told the two apart.
     */
    #[Test]
    #[DataProvider('laterPayments')]
    public function aRepeatedReversalDoesNotUndoALaterPayment(bool $sameAgain): void
    {
        [$invoice, $ana, $date] = $this->paidByAna('REPEAT-REV');
        $ben = $this->actAsRole(DefaultRoles::FINANCE);
        $read = $this->read($invoice);
        $this->reverse($invoice, $read['version']);
        $this->assertDone();

        if ($sameAgain) {
            $this->actAsUser(self::TENANT_A, $ana);
            $this->pay($invoice, null, $date);
        } else {
            $this->actAsRole(DefaultRoles::FINANCE);
            $this->pay($invoice, null);
        }
        $this->assertDone();
        $later = $this->read($invoice);
        if ($sameAgain) {
            self::assertSame([$read['paid_at'], $read['paid_by']], [$later['paid_at'], $later['paid_by']],
                'The premise: the later payment looks like the one that was read.');
        }

        $this->actAsUser(self::TENANT_A, $ben);
        $this->reverse($invoice, $read['version']);

        $this->assertRefusedAsChanged(self::NOT_REVERSED);
        self::assertSame($later, $this->read($invoice), 'The refused repeat changed the invoice.');
        self::assertSame(1, $this->trailRows($invoice, AuditEvent::INVOICE_PAYMENT_REVERSED));
    }

    /** @return iterable<string, array{bool}> */
    public static function laterPayments(): iterable
    {
        yield 'a colleague\'s payment, dated now' => [false];
        yield 'the first person\'s, with the same date again' => [true];
    }

    /** T-2: Ana pays and her answer is lost, Ben reverses the payment, Ana sends her request again. */
    #[Test]
    public function aRepeatedPaymentDoesNotRecordAReversedPaymentAgain(): void
    {
        $invoice = $this->issuedInvoice('REPEAT-PAY')['invoice'];
        $ana = $this->actAsRole(DefaultRoles::FINANCE);
        $version = $this->read($invoice)['version'];
        $this->pay($invoice, $version);
        $this->assertDone();
        $this->actAsRole(DefaultRoles::FINANCE);
        $this->reverse($invoice, null);
        $this->assertDone();

        $this->actAsUser(self::TENANT_A, $ana);
        $this->pay($invoice, $version);

        $this->assertRefusedAsChanged(self::NOT_RECORDED);
        $now = $this->read($invoice);
        self::assertSame(['issued', null], [$now['status'], $now['paid_by']]);
        self::assertSame(1, $this->trailRows($invoice, AuditEvent::INVOICE_PAID));
    }

    /** T-3: with nobody in between, a repeat still hears that it already happened. */
    #[Test]
    #[DataProvider('plainRepeats')]
    public function aPlainRepeatIsAnsweredByTheStatusGuard(bool $reversal, string $sentence): void
    {
        $invoice = $reversal ? $this->paidByAna('PLAIN')[0] : $this->issuedInvoice('PLAIN')['invoice'];
        $this->actAsRole(DefaultRoles::FINANCE);
        $version = $this->read($invoice)['version'];

        $this->act($reversal, $invoice, $version);
        $this->assertDone();
        $this->act($reversal, $invoice, $version);

        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('invoice.status_transition_is_legal', $this->json()['rule']);
        self::assertSame($sentence, $this->json()['detail']);
    }

    /** @return iterable<string, array{bool, string}> */
    public static function plainRepeats(): iterable
    {
        yield 'payment' => [false, 'This invoice has already been marked paid.'];
        yield 'reversal' => [true, 'This invoice isn\'t marked paid, so there is no payment to reverse.'];
    }

    /**
     * T-4: a request that names no version is not checked (`RESIDUAL_GAPS.md` G-112). This turns red when the field becomes
     * required, and is then deleted.
     */
    #[Test]
    #[DataProvider('bothActs')]
    public function withoutAVersionARepeatStillGoesThrough(bool $reversal): void
    {
        $invoice = $reversal ? $this->paidByAna('UNCHECKED')[0] : $this->issuedInvoice('UNCHECKED')['invoice'];
        foreach ([$reversal, !$reversal, $reversal] as $act) {
            $this->actAsRole(DefaultRoles::FINANCE);
            $this->act($act, $invoice, null);
            $this->assertDone();
        }

        self::assertSame($reversal ? 'issued' : 'paid', $this->json()['status']);
    }

    /** @return iterable<string, array{bool}> */
    public static function bothActs(): iterable
    {
        yield 'payment' => [false];
        yield 'reversal' => [true];
    }

    /** T-5: a credit note writes nothing on the invoice, and paying what is left of it is legal. */
    #[Test]
    public function aCreditNoteInBetweenDoesNotStopThePayment(): void
    {
        $invoice = $this->issuedInvoice('CREDITED')['invoice'];
        $this->actAsRole(DefaultRoles::FINANCE);
        $read = $this->read($invoice);
        $this->seedCreditNote($invoice, '4.0000');
        $credited = $this->read($invoice);
        self::assertSame(['4.0000', $read['version']], [$credited['amount_credited'], $credited['version']]);

        $this->pay($invoice, $read['version']);

        $this->assertDone();
        self::assertSame('paid', $this->json()['status']);
    }

    /** T-6. `null` is refused too: a client that lost the number must not skip the check unnoticed. */
    #[Test]
    #[DataProvider('notVersions')]
    public function aVersionThatIsNotAWholeNumberOfAtLeastOneIsRefused(bool $reversal, mixed $version): void
    {
        $invoice = $reversal ? $this->paidByAna('SHAPE')[0] : $this->issuedInvoice('SHAPE')['invoice'];
        $this->actAsRole(DefaultRoles::FINANCE);
        $before = $this->read($invoice);

        $this->send('POST', '/invoices/'.$invoice.($reversal ? '/payment-reversal' : '/payment'),
            ['expected_version' => $version, ...($reversal ? ['reason' => 'Recorded in error.'] : [])]);

        self::assertSame(422, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame([['/expected_version', 'not_an_integer']],
            array_map(static fn (array $e): array => [$e['pointer'], $e['code']], $this->json()['errors']));
        self::assertSame($before, $this->read($invoice));
    }

    /** @return iterable<string, array{bool, mixed}> */
    public static function notVersions(): iterable
    {
        foreach (['payment' => false, 'reversal' => true] as $act => $reversal) {
            foreach (['null' => null, 'a string' => '2', 'a fraction' => 2.5, 'zero' => 0, 'negative' => -1] as $name => $version) {
                yield "$act, $name" => [$reversal, $version];
            }
        }
    }

    /** T-7: what a reversal is refused for next is about a payment the person has not seen, so the change is said first. */
    #[Test]
    #[DataProvider('laterRefusals')]
    public function anOldVersionIsRefusedBeforeTheReasonAndTheRecorderRule(bool $asTheRecorder, string $reason): void
    {
        [$invoice, $ana] = $this->paidByAna('ORDER');
        $version = $this->read($invoice)['version'];
        $ben = $this->actAsRole(DefaultRoles::FINANCE);
        $this->reverse($invoice, null);
        $this->assertDone();
        $this->actAsUser(self::TENANT_A, $ana);
        $this->pay($invoice, null);
        $this->assertDone();

        $this->actAsUser(self::TENANT_A, $asTheRecorder ? $ana : $ben);
        $this->reverse($invoice, $version, $reason);

        $this->assertRefusedAsChanged(self::NOT_REVERSED);
    }

    /** @return iterable<string, array{bool, string}> */
    public static function laterRefusals(): iterable
    {
        yield 'no reason' => [false, '  '];
        yield 'the recorder' => [true, 'Recorded in error.'];
    }

    /** T-8: every answer that is an invoice carries the number it was left with, a first reversal's two moves included. */
    #[Test]
    public function everyInvoiceAnswerServesTheVersion(): void
    {
        $invoice = $this->paidByAna('SERVED')[0];
        $this->actAsRole(DefaultRoles::FINANCE);
        $this->reverse($invoice, null);
        $this->assertDone();
        $answered = $this->json()['version'];

        self::assertSame($answered, $this->read($invoice)['version']);
        $this->send('GET', '/invoices');
        self::assertSame([$answered], array_column($this->json()['items'], 'version'));

        if (!ContractDocument::isAvailable()) {
            self::markTestSkipped('docs/API.md is gitignored and absent from this checkout, so §4.2\'s cells are not there to compare with.');
        }
        self::assertSame(['paid_at', 'acknowledged_return_ids', 'expected_version'], ContractDocument::acceptedFields('PayInvoice'));
        self::assertSame(['reason', 'expected_version'], ContractDocument::acceptedFields('ReverseInvoicePayment'));
    }

    /**
     * An invoice issued ten days ago and paid by Ana with a date two days ago. The actor is left as Ana.
     *
     * @return array{string, string, string} the invoice, Ana, the date she sent
     */
    private function paidByAna(string $tag): array
    {
        $invoice = $this->issuedInvoice($tag)['invoice'];
        $this->executeAsOwnerForTenant(self::TENANT_A,
            "UPDATE invoice SET issued_at = issued_at - interval '10 days', due_at = due_at - interval '10 days' WHERE id = ?::uuid", [$invoice]);
        $date = (new \DateTimeImmutable('-2 days', new \DateTimeZone('UTC')))->format('Y-m-d\TH:i:s.000P');
        $ana = $this->actAsRole(DefaultRoles::FINANCE);
        $this->pay($invoice, null, $date);
        $this->assertDone();

        return [$invoice, $ana, $date];
    }

    private function act(bool $reversal, string $invoice, ?int $version): void
    {
        $reversal ? $this->reverse($invoice, $version) : $this->pay($invoice, $version);
    }

    private function pay(string $invoice, ?int $version, ?string $date = null): void
    {
        $this->send('POST', '/invoices/'.$invoice.'/payment', array_filter(
            ['expected_version' => $version, 'paid_at' => $date], static fn (mixed $v): bool => null !== $v));
    }

    private function reverse(string $invoice, ?int $version, string $reason = 'Recorded in error.'): void
    {
        $this->send('POST', '/invoices/'.$invoice.'/payment-reversal',
            ['reason' => $reason, ...(null === $version ? [] : ['expected_version' => $version])]);
    }

    private function assertDone(): void
    {
        self::assertSame(200, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
    }

    private function assertRefusedAsChanged(string $sentence): void
    {
        self::assertSame(409, $this->httpStatus(), (string) $this->client()->getResponse()->getContent());
        self::assertSame('urn:erp:problem:business-rule-violated', $this->json()['type']);
        self::assertSame('invoice.changed_since_read', $this->json()['rule']);
        self::assertSame($sentence, $this->json()['detail']);
    }

    /** @return array<string, mixed> */
    private function read(string $invoice): array
    {
        $this->send('GET', '/invoices/'.$invoice);
        $this->assertDone();
        self::assertIsInt($this->json()['version']);

        return $this->json();
    }

    private function trailRows(string $invoice, string $event): int
    {
        return $this->countAsOwnerForTenant(self::TENANT_A,
            'SELECT count(*) FROM audit_log WHERE event_type = ? AND subject_id = ?::uuid', [$event, $invoice]);
    }
}
