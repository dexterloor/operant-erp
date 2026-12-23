<?php

declare(strict_types=1);

namespace App\Modules\Sales\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Link;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use App\Modules\Sales\ApiResource\State\CreditNoteProvider;
use App\Modules\Sales\ApiResource\State\IssueAdjustmentCreditNoteProcessor;
use App\Modules\Sales\ApiResource\State\IssueCreditNoteProcessor;
use App\Modules\Sales\Application\CreditNoteLineView;
use App\Modules\Sales\Application\CreditNoteView;
use App\Modules\Sales\Application\CreditNoteWriter;
use App\Modules\Sales\Application\InvoiceNumberRef;
use App\Modules\Sales\Application\SalesActorRef;
use App\Modules\Sales\Application\SalesCustomerRef;
use App\Modules\Sales\Application\SalesReturnNumberRef;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use App\Platform\Http\Instant;
use App\Platform\Security\PermissionGate;
use App\SharedKernel\Reference\UnitsOfMeasure;
use Symfony\Component\Serializer\Attribute\SerializedName;

/**
 * **A credit note — the only reduction of an issued invoice (OI-2).** Sales step 7 C1 (2026-10-01).
 *
 * The shape is §4.4.3's CreditNote row (`Issue / CreditNote`, no `Create*` row, so the row is the whole shape beyond
 * `id`): `credit_note_number`, `reason`, `invoice = {id, invoice_number}`, `sales_return = {id, sales_return_number}|null`
 * (PC-15, `SEC` S-4), `currency_code`, `total_amount` (numeric(19,4), a string), `issued_at`, `issued_by = {id,
 * display_name}` (PC-11 (4a), `SEC` S-8), `lines`, and `customer = {id, code, name}`, the invoice's, never null (BK-68;
 * PC-9's thirteenth exception). Read under `invoice.view` (Q-B: same money, same audience);
 * `IssueCreditNote`'s 201 carries the same shape under `credit_note.issue` (PC-17).
 *
 * `GetCreditNote` is declared FIRST: API Platform's `Location` names a resource's first item operation, and that is the
 * URI `IssueCreditNote`'s 201 must carry (API-21 branch 4; V2-R-4). `CreatedRowLocation`'s template is not declared: on
 * `/invoices/{id}/credit-notes` the request's own `{id}` is the INVOICE's.
 */
#[ApiResource(
    shortName: 'CreditNote',
    operations: [
        new Get(
            uriTemplate: '/credit-notes/{id}',
            name: 'GetCreditNote',
            openapi: new OpenApiOperation(operationId: 'GetCreditNote'),
            provider: CreditNoteProvider::class,
            extraProperties: [
                PermissionGate::OPERATION_PERMISSION => 'invoice.view',
                // F-1 / `roles-s3-red-3.md` H-1: the code's resource half is `invoice`, but `{id}` addresses a credit note.
                PermissionGate::OPERATION_DENIAL_SUBJECT => ['credit_note', 'id'],
            ],
        ),
        // N-8: the credit note hangs off the invoice it reduces (§4.2; the last segment is the collection it creates).
        new Post(
            uriTemplate: '/invoices/{id}/credit-notes',
            uriVariables: [
                'id' => new Link(fromClass: InvoiceResource::class, identifiers: ['id'], parameterName: 'id'),
            ],
            name: 'IssueCreditNote',
            status: 201,
            openapi: new OpenApiOperation(operationId: 'IssueCreditNote'),
            input: IssueCreditNoteInput::class,
            denormalizationContext: [
                'allow_extra_attributes' => false,
                'api_assign_object_to_populate' => false,
            ],
            // The invoice is locked and re-read inside the issuing transaction, never by a provider before it opens.
            read: false,
            processor: IssueCreditNoteProcessor::class,
            // §4.2's cell is `unique:credit_note_idem_unique` (C0): the header's hash IS the indexed value. Owner ruling
            // Q-F: `credit_note.issue` is held by `finance` and `owner` — never `admin` (A2.1b, PC-14) or `sales_rep`.
            extraProperties: [
                IdempotencyKeyGuard::OPERATION_FLAG => true,
                PermissionGate::OPERATION_PERMISSION => 'credit_note.issue',
                // F-1: a denial here names the invoice its path's {id} addresses, not a credit note.
                PermissionGate::OPERATION_DENIAL_SUBJECT => ['invoice', 'id'],
            ],
        ),
        // Sales step 7 C1b (owner ruling Q-A = B′; ADR-008 A2.1c): a credit for goods kept damaged or not received, no return, on
        // its OWN code so E-1 covers it mechanically. §4.2 names its resource `AdjustmentCreditNote` (`Issue / CreditNote`
        // is taken), and its row IS a credit note: the `CreditNote` shape, `Location` → `GetCreditNote` (no `Get` of its own).
        new Post(
            uriTemplate: '/invoices/{id}/credit-note-adjustments',
            uriVariables: [
                'id' => new Link(fromClass: InvoiceResource::class, identifiers: ['id'], parameterName: 'id'),
            ],
            name: 'IssueAdjustmentCreditNote',
            status: 201,
            openapi: new OpenApiOperation(operationId: 'IssueAdjustmentCreditNote'),
            input: IssueAdjustmentCreditNoteInput::class,
            denormalizationContext: [
                'allow_extra_attributes' => false,
                'api_assign_object_to_populate' => false,
            ],
            read: false,
            processor: IssueAdjustmentCreditNoteProcessor::class,
            // Shares `unique:credit_note_idem_unique` with `IssueCreditNote`; each digest binds its own operation name.
            // `credit_note.adjust`: owner-held among the default roles, on SoD-3's controlled half (A2.1c).
            extraProperties: [
                IdempotencyKeyGuard::OPERATION_FLAG => true,
                PermissionGate::OPERATION_PERMISSION => 'credit_note.adjust',
                PermissionGate::OPERATION_DENIAL_SUBJECT => ['invoice', 'id'],
            ],
        ),
    ],
)]
final class CreditNoteResource
{
    /**
     * The served schema of one `CreditNoteLineView` (BK-13 C2). Without it the list's items fall back to `string|null`, because the
     * element type lives only in a docblock. A field is optional only when it is nullable and skipped when null.
     */
    private const LINE_SCHEMA = ['type' => 'object', 'required' => ['id', 'fulfilment_line', 'inventory_item', 'quantity', 'amount', 'unit_of_measure_code'], 'properties' => [
        'id' => ['type' => 'string', 'format' => 'uuid'],
        'fulfilment_line' => ['type' => 'object', 'required' => ['id', 'sales_order_line', 'inventory_item', 'quantity'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'sales_order_line' => ['type' => 'object', 'required' => ['id', 'line_number'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'line_number' => ['type' => 'integer'],
            ]],
            'inventory_item' => ['type' => 'object', 'required' => ['id', 'sku', 'name'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'sku' => ['type' => 'string'],
                'name' => ['type' => 'string'],
            ]],
            'quantity' => ['type' => 'string'],
        ]],
        'inventory_item' => ['type' => 'object', 'required' => ['id', 'sku', 'name'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'sku' => ['type' => 'string'],
            'name' => ['type' => 'string'],
        ]],
        'quantity' => ['type' => 'string'],
        // BK-57: the item's unit (PC-9's ninth exception); beside the item reference, never inside it.
        'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
        'amount' => ['type' => 'string'],
        'return_decisions' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'sales_return', 'kind', 'quantity', 'reverses_decision_id', 'recorded_by', 'recorded_at'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'sales_return' => ['type' => 'object', 'required' => ['id', 'sales_return_number'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'sales_return_number' => ['type' => 'string'],
            ]],
            'kind' => ['type' => 'string'],
            'quantity' => ['type' => ['string', 'null']],
            'reverses_decision_id' => ['type' => ['string', 'null'], 'format' => 'uuid'],
            'recorded_by' => ['type' => 'object', 'required' => ['id', 'display_name'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'display_name' => ['type' => 'string'],
            ]],
            'recorded_at' => Instant::SCHEMA,
        ]]],
    ]];

    /**
     * @param list<CreditNoteLineView> $lines
     */
    public function __construct(
        #[ApiProperty(schema: ['type' => 'string', 'format' => 'uuid'])]
        public string $id,
        #[SerializedName('credit_note_number')]
        public string $creditNoteNumber,
        /** Served as the enum {@see CreditNoteWriter::REASONS} (BK-59). */
        #[ApiProperty(schema: ['type' => 'string', 'enum' => CreditNoteWriter::REASONS])]
        public string $reason,
        #[ApiProperty(schema: SalesReferenceSchema::INVOICE)]
        public InvoiceNumberRef $invoice,
        /** The return credited; null for an adjustment (C1b). A PC-15 reference. */
        #[ApiProperty(schema: SalesReferenceSchema::SALES_RETURN_OR_NULL)]
        #[SerializedName('sales_return')]
        public ?SalesReturnNumberRef $salesReturn,
        #[SerializedName('currency_code')]
        public string $currencyCode,
        #[SerializedName('total_amount')]
        public string $totalAmount,
        #[Instant]
        #[SerializedName('issued_at')]
        public string $issuedAt,
        /** PC-11 (4a): who issued it — SoD-5's evidence, not enforcement. */
        #[ApiProperty(schema: SalesReferenceSchema::ACTOR)]
        #[SerializedName('issued_by')]
        public SalesActorRef $issuedBy,
        #[ApiProperty(schema: ['type' => 'array', 'items' => self::LINE_SCHEMA])]
        public array $lines,
        /** The invoice's customer, by its current name and code, archived ones included (BK-68). */
        #[ApiProperty(schema: SalesReferenceSchema::CUSTOMER)]
        public SalesCustomerRef $customer,
    ) {
    }

    public static function fromView(CreditNoteView $view): self
    {
        return new self($view->id, $view->creditNoteNumber, $view->reason, $view->invoice, $view->salesReturn,
            $view->currencyCode, $view->totalAmount, $view->issuedAt, $view->issuedBy, $view->lines,
            $view->customer);
    }
}
