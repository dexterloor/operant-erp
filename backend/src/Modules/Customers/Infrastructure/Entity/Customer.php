<?php

declare(strict_types=1);

namespace App\Modules\Customers\Infrastructure\Entity;

use App\SharedKernel\Reference\Country;
use App\SharedKernel\Reference\Currency;
use Doctrine\DBAL\Types\Types;
use Doctrine\ORM\Mapping as ORM;
use Symfony\Bridge\Doctrine\Types\UuidType;
use Symfony\Component\Uid\Uuid;

/**
 * Modules\Customers. The tenant-scoped parent of the sales side.
 *
 * Soft-deleted, for the same reason `supplier` is: sales orders, invoices and
 * contacts name a customer and must keep naming it after the account is closed.
 * That forces the two kinds of uniqueness apart:
 *
 *   customer_tenant_id_id_key   TOTAL. ADR-002 §5's composite foreign key
 *                               target. A composite FK cannot reference a
 *                               partial index, and a child legitimately
 *                               references a soft-deleted parent.
 *   customer_tenant_code_live   PARTIAL (ADR-007 §1). Without the predicate,
 *                               closing an account and re-opening it with the
 *                               same code collides with a row the caller
 *                               cannot see.
 *
 * `customer_tenant_name_live` is a plain index, not a unique one: two customers
 * may share a name, and the index exists only so the module's landing screen
 * sorts alphabetically without a sort node.
 *
 * Every constraint and index the migration creates is repeated here on purpose.
 * Anything the mapping does not know about, SchemaTool proposes to drop, which
 * would bury the one divergence that matters under a pile of noise.
 */
#[ORM\Entity]
#[ORM\Table(name: 'customer')]
#[ORM\UniqueConstraint(name: 'customer_tenant_id_id_key', columns: ['tenant_id', 'id'])]
#[ORM\UniqueConstraint(name: 'customer_tenant_code_live', columns: ['tenant_id', 'code'], options: ['where' => '(deleted_at IS NULL)'])]
#[ORM\Index(name: 'customer_tenant_name_live', columns: ['tenant_id', 'name'], options: ['where' => '(deleted_at IS NULL)'])]
// C5 C4a (Version20261014000200): the /customers Archived view's index, IA §5.7 D-a, with `id` for the keyset tie.
#[ORM\Index(name: 'customer_tenant_archived_idx', columns: ['tenant_id', 'deleted_at', 'id'], options: ['where' => '(deleted_at IS NOT NULL)'])]
// BK-47 (Version20261125000100): the shared-name check's index, over live AND archived rows (not partial).
#[ORM\Index(name: 'customer_tenant_name_normalised', columns: ['tenant_id', 'name_normalised'])]
class Customer
{
    #[ORM\Id]
    #[ORM\Column(type: UuidType::NAME)]
    private Uuid $id;

    /**
     * An ordinary mapped field (A1.6). Never an #[ORM\Id], never a join column,
     * never shared with an association.
     */
    #[ORM\Column(name: 'tenant_id', type: UuidType::NAME)]
    private Uuid $tenantId;

    #[ORM\Column(type: Types::TEXT)]
    private string $code;

    #[ORM\Column(type: Types::TEXT)]
    private string $name;

    /**
     * **BK-47 (Version20261125000100): a stored generated column, computed by the database** as
     * `lower(btrim(name, <SharedNameSwitch::NAME_TRIM_CHARACTERS>))`. Mapped read-only only so the mapping matches the
     * catalogue (unmapped, SchemaTool proposes to drop the column and its index); nothing reads it through the ORM —
     * `CustomerWriter::NAME_SHARED` compares it in SQL, which is why the check can use `customer_tenant_name_normalised`
     * under row security where an expression index on `lower(btrim(name))` cannot be used.
     *
     * `customer.name_normalised` (BK-47): derived from `name` by the database (lower-cased, outer white space trimmed);
     * same class as `name`, personal data whenever `name` is, and follows any change or erasure of `name` automatically;
     * readable wherever `name` is (`erp_app`, `erp_ai` SELECT, inherited); written by nothing. SEC TO CONFIRM.
     */
    #[ORM\Column(name: 'name_normalised', type: Types::TEXT, nullable: true, insertable: false, updatable: false, generated: 'ALWAYS')]
    private ?string $nameNormalised = null;

    #[ORM\Column(type: Types::TEXT, nullable: true)]
    private ?string $email = null;

    #[ORM\Column(type: Types::TEXT, nullable: true)]
    private ?string $phone = null;

    /** S-12: money is numeric(19,4) and a string in PHP. Never a float. */
    #[ORM\Column(name: 'credit_limit', type: Types::DECIMAL, precision: 19, scale: 4, options: ['default' => '0'])]
    private string $creditLimit = '0';

    // Reference data (ADR-002 §6): no tenant_id, no RLS, and never the tenant
    // side of a composite key, so a plain single-column association is right.
    #[ORM\ManyToOne(targetEntity: Currency::class)]
    #[ORM\JoinColumn(name: 'currency_code', referencedColumnName: 'code', nullable: false)]
    private Currency $currency;

    // `customer.country_code` (customers slice 1 C0, Version20261009000100): NOT NULL with no default, so a
    // customer cannot exist without the country §4.2 has always accepted. Reference data, as `currency` above.
    #[ORM\ManyToOne(targetEntity: Country::class)]
    #[ORM\JoinColumn(name: 'country_code', referencedColumnName: 'code', nullable: false)]
    private Country $country;

    #[ORM\Column(name: 'payment_terms_days', type: Types::INTEGER, options: ['default' => 30])]
    private int $paymentTermsDays = 30;

    #[ORM\Column(name: 'is_active', type: Types::BOOLEAN, options: ['default' => true])]
    private bool $isActive = true;

    #[ORM\Column(name: 'created_at', type: Types::DATETIMETZ_IMMUTABLE, options: ['default' => 'now()'])]
    private \DateTimeImmutable $createdAt;

    #[ORM\Column(name: 'updated_at', type: Types::DATETIMETZ_IMMUTABLE, options: ['default' => 'now()'])]
    private \DateTimeImmutable $updatedAt;

    #[ORM\Column(name: 'deleted_at', type: Types::DATETIMETZ_IMMUTABLE, nullable: true)]
    private ?\DateTimeImmutable $deletedAt = null;

    public function __construct(Uuid $id, Uuid $tenantId, string $code, string $name, Country $country, Currency $currency)
    {
        $this->id = $id;
        $this->tenantId = $tenantId;
        $this->code = $code;
        $this->name = $name;
        $this->country = $country;
        $this->currency = $currency;
        $this->createdAt = new \DateTimeImmutable();
        $this->updatedAt = $this->createdAt;
    }

    public function getId(): Uuid
    {
        return $this->id;
    }

    public function getTenantId(): Uuid
    {
        return $this->tenantId;
    }

    public function getCode(): string
    {
        return $this->code;
    }

    public function getName(): string
    {
        return $this->name;
    }

    public function getCountry(): Country
    {
        return $this->country;
    }

    public function getCurrency(): Currency
    {
        return $this->currency;
    }

    public function getCreditLimit(): string
    {
        return $this->creditLimit;
    }

    public function getPaymentTermsDays(): int
    {
        return $this->paymentTermsDays;
    }

    public function isDeleted(): bool
    {
        return null !== $this->deletedAt;
    }

    public function delete(): void
    {
        $this->deletedAt = new \DateTimeImmutable();
        $this->updatedAt = $this->deletedAt;
    }
}
