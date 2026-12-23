<?php

declare(strict_types=1);

namespace App\Modules\Sales\Application;

use App\Platform\Http\Problem\ApiProblem;
use Doctrine\ORM\EntityManagerInterface;

/**
 * The invoice version a request says it read (BK-69): `PayInvoice` and `ReverseInvoicePayment`.
 *
 * Each names only the invoice, so a repeat after a lost answer could undo what a colleague did in between: the status is legal
 * again, and nothing else tells the two payments apart.
 */
final readonly class ExpectedInvoiceVersion
{
    public const RULE = 'invoice.changed_since_read';

    /** "This request didn't", never "the payment hasn't": the person's first press may have landed (`UX` TO CONFIRM both). */
    public const PAYMENT_NOT_RECORDED = 'This invoice has changed since you last checked it, so this request didn\'t record a payment. Check the invoice before you record one.';
    public const PAYMENT_NOT_REVERSED = 'This invoice has changed since you last checked it, so this request didn\'t reverse a payment. Check the invoice before you reverse one.';

    private function __construct(private ?int $version)
    {
    }

    /**
     * @param array<string, mixed> $submitted `get_object_vars()` of the input, which leaves out a field that was not sent.
     *                                        `null` is refused, not read as "no check".
     */
    public static function fromSubmitted(array $submitted): self
    {
        if (!\array_key_exists('expectedVersion', $submitted)) {
            return new self(null);
        }

        $version = $submitted['expectedVersion'];
        if (!\is_int($version) || $version < 1) {
            throw ApiProblem::validationFailed([[
                'pointer' => '/expected_version',
                'code' => 'not_an_integer',
                'message' => 'The version must be a whole number of at least 1.',
            ]]);
        }

        return new self($version);
    }

    /** Call it after `InvoiceRowLock` and the status guard. Reads the stored number, not the entity's. */
    public function assertStillCurrent(EntityManagerInterface $em, string $invoiceId, string $refusal): void
    {
        if (null === $this->version) {
            return;
        }

        if ($this->version !== (int) $em->getConnection()->fetchOne('SELECT version FROM invoice WHERE id = ?::uuid', [$invoiceId])) {
            throw ApiProblem::businessRuleViolated(self::RULE, $refusal);
        }
    }
}
