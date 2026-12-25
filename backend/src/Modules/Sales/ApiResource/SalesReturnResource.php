<?php

declare(strict_types=1);

namespace App\Modules\Sales\ApiResource;

use ApiPlatform\Metadata\ApiProperty;
use ApiPlatform\Metadata\ApiResource;
use ApiPlatform\Metadata\Get;
use ApiPlatform\Metadata\Link;
use ApiPlatform\Metadata\Post;
use ApiPlatform\OpenApi\Model\Operation as OpenApiOperation;
use ApiPlatform\OpenApi\Model\Response as OpenApiResponse;
use App\Modules\Sales\ApiResource\State\CreateAdjustmentDecisionProcessor;
use App\Modules\Sales\ApiResource\State\CreateSalesReturnProcessor;
use App\Modules\Sales\ApiResource\State\SalesReturnProvider;
use App\Modules\Sales\Application\CreditNoteWriter;
use App\Modules\Sales\Application\FulfilmentRef;
use App\Modules\Sales\Application\InvoiceNumberRef;
use App\Modules\Sales\Application\SalesActorRef;
use App\Modules\Sales\Application\SalesCustomerRef;
use App\Modules\Sales\Application\SalesReturnLineView;
use App\Modules\Sales\Application\SalesReturnView;
use App\Modules\Sales\Application\SalesReturnWriter;
use App\Platform\Http\Idempotency\IdempotencyKeyGuard;
use App\Platform\Http\Instant;
use App\Platform\Security\PermissionGate;
use App\SharedKernel\Reference\UnitsOfMeasure;
use Symfony\Component\Serializer\Attribute\Context;
use Symfony\Component\Serializer\Attribute\SerializedName;
use Symfony\Component\Serializer\Normalizer\AbstractObjectNormalizer;

/**
 * **Goods a customer sent back against one shipment — sales step 7, commit R2 (2026-10-01).** `FulfilmentResource`'s
 * shape, one document over. Owner rulings 2026-09-30 (`docs/session13/output9-sales-8-ruling.md`) and `SEC`'s.
 *
 * The read shape is API-23a's derivation: `returned_at`, `reason` and the line fields from `CreateSalesReturn`'s
 * accepted cell, and §4.4.3's additions — `sales_return_number`, `fulfilment {id, fulfilment_number}`, `invoice` (the
 * live invoice when recorded, PC-15) and `credit_target` (the invoice a credit must be issued against, null unless
 * the return is creditable — L5-1 decided (b)), `deducts` (Q-L (a′)), `recorded_by {id, display_name}` (PC-11 (4a),
 * SoD-5's evidence), `created_at`; lines carry the shipped line (Q-H, with the bin it left from), the item,
 * `quantity`, the bin it came back into and `quantity_credited` (PC-9's third exception: quantities only). **No money.**
 * `customer = {id, code, name}` is the shipment's order's, for every reader and never null (BK-68; PC-9's thirteenth exception).
 * `credit_blocked_by_payment` is served ONLY to an `invoice.view` holder and is ABSENT otherwise (`RED-4` M4-1).
 *
 * `GetSalesReturn` is declared FIRST: API Platform's `Location` names a resource's first item operation (API-21
 * branch 4), and the 201 must name a route that answers (V2-R-4).
 */
#[ApiResource(
    shortName: 'SalesReturn',
    operations: [
        new Get(
            uriTemplate: '/sales-returns/{id}',
            name: 'GetSalesReturn',
            openapi: new OpenApiOperation(operationId: 'GetSalesReturn'),
            provider: SalesReturnProvider::class,
            extraProperties: [PermissionGate::OPERATION_PERMISSION => 'sales_return.view'],
        ),
        // N-8: the return hangs off the shipment it returns (design §4: the last segment is the collection it creates).
        new Post(
            uriTemplate: '/fulfilments/{id}/sales-returns',
            uriVariables: [
                'id' => new Link(fromClass: FulfilmentResource::class, identifiers: ['id'], parameterName: 'id'),
            ],
            name: 'CreateSalesReturn',
            status: 201,
            openapi: new OpenApiOperation(operationId: 'CreateSalesReturn'),
            input: CreateSalesReturnInput::class,
            denormalizationContext: [
                'allow_extra_attributes' => false,
                'api_assign_object_to_populate' => false,
            ],
            processor: CreateSalesReturnProcessor::class,
            // §4.2's cell is `unique:sales_return_idem_unique` (R1): the header's hash IS the indexed value. Owner ruling
            // Q-F: `sales_return.create` is held by `warehouse_operator` (and `admin` by PC-14's inverse clause, and `owner`).
            extraProperties: [
                IdempotencyKeyGuard::OPERATION_FLAG => true,
                PermissionGate::OPERATION_PERMISSION => 'sales_return.create',
                // F-1: a denial here names the fulfilment its path's {id} addresses, not a sales return.
                PermissionGate::OPERATION_DENIAL_SUBJECT => ['fulfilment', 'id'],
            ],
        ),
        // G-29 / G-30 part 3 (design §3): record which returned units an adjustment already credited (`same`), that they
        // are different goods (`distinct`, owner marker), or undo one decision (`reversal`, owner marker, D2 (b)).
        // API-21 branch 5: **200**, the return as it now reads, no `Location` — no operation addresses a decision row, so
        // §4.4.1's rule puts it in branch 5 literally (a deliberate child fact served on both parents, not
        // API-O-35-shaped). `unique:adjustment_decision_idem_unique`; `credit_note.issue` (E-1); the owner marker is the
        // handler's check, under the invoice lock.
        new Post(
            uriTemplate: '/sales-returns/{id}/adjustment-decisions',
            name: 'CreateAdjustmentDecision',
            status: 200,
            // Its own success description: the request records decisions and never writes the return, so the "as saved"
            // template is not true of it.
            openapi: new OpenApiOperation(
                operationId: 'CreateAdjustmentDecision',
                summary: 'Record an adjustment decision',
                description: 'Records, or reverses, a decision about one line of one sales return.',
                responses: [
                    '200' => new OpenApiResponse(description: 'The sales return as it reads after the decision this request recorded. Each line lists its decisions in `adjustment_decisions`.'),
                ],
            ),
            input: CreateAdjustmentDecisionInput::class,
            denormalizationContext: [
                'allow_extra_attributes' => false,
                'api_assign_object_to_populate' => false,
            ],
            // The return and its invoice are locked and re-read inside the deciding transaction, never by a provider.
            read: false,
            processor: CreateAdjustmentDecisionProcessor::class,
            extraProperties: [
                IdempotencyKeyGuard::OPERATION_FLAG => true,
                PermissionGate::OPERATION_PERMISSION => 'credit_note.issue',
                // `{id}` addresses a sales return, not a credit note.
                PermissionGate::OPERATION_DENIAL_SUBJECT => ['sales_return', 'id'],
            ],
        ),
    ],
)]
final class SalesReturnResource
{
    /**
     * The served schema of one `SalesReturnLineView` (BK-13 C2). Without it the list's items fall back to `string|null`, because the
     * element type lives only in a docblock. A field is optional only when it is nullable and skipped when null.
     */
    private const LINE_SCHEMA = ['type' => 'object', 'required' => ['id', 'fulfilment_line', 'inventory_item', 'quantity', 'storage_location', 'quantity_credited', 'unit_of_measure_code'], 'properties' => [
        'id' => ['type' => 'string', 'format' => 'uuid'],
        'fulfilment_line' => ['type' => 'object', 'required' => ['id', 'sales_order_line', 'inventory_item', 'storage_location'], 'properties' => [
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
            'storage_location' => ['type' => 'object', 'required' => ['id', 'code'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'code' => ['type' => 'string'],
            ]],
        ]],
        'inventory_item' => ['type' => 'object', 'required' => ['id', 'sku', 'name'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'sku' => ['type' => 'string'],
            'name' => ['type' => 'string'],
        ]],
        'quantity' => ['type' => 'string'],
        // BK-57: the item's unit (PC-9's ninth exception); beside the item reference, never inside it.
        'unit_of_measure_code' => ['type' => 'string', 'enum' => UnitsOfMeasure::CODES],
        'storage_location' => ['type' => 'object', 'required' => ['id', 'code'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'code' => ['type' => 'string'],
        ]],
        'quantity_credited' => ['type' => 'string'],
        'quantity_covered_by_adjustment' => ['type' => 'string'],
        'adjustment_decisions' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'credit_note', 'shipped_from', 'kind', 'quantity', 'reverses_decision_id', 'recorded_by', 'recorded_at'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'credit_note' => ['type' => 'object', 'required' => ['id', 'credit_note_number'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'credit_note_number' => ['type' => 'string'],
            ]],
            'shipped_from' => ['type' => 'object', 'required' => ['id', 'code'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'code' => ['type' => 'string'],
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
        // BK-58: an `invoice.view` holder's alone, absent otherwise — so optional, never null (BK-18 R18-c).
        'quantity_creditable' => ['type' => 'string'],
        // BK-70: an `invoice.view` holder's alone, absent otherwise, so optional and never null.
        'undecided_adjustments' => ['type' => 'array', 'items' => ['type' => 'object', 'required' => ['id', 'credit_note', 'reason', 'shipped_from', 'quantity_at_most', 'quantity_at_least'], 'properties' => [
            'id' => ['type' => 'string', 'format' => 'uuid'],
            'credit_note' => ['type' => 'object', 'required' => ['id', 'credit_note_number'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'credit_note_number' => ['type' => 'string'],
            ]],
            'reason' => ['type' => 'string', 'enum' => CreditNoteWriter::ADJUST_REASONS],
            'shipped_from' => ['type' => 'object', 'required' => ['id', 'code'], 'properties' => [
                'id' => ['type' => 'string', 'format' => 'uuid'],
                'code' => ['type' => 'string'],
            ]],
            'quantity_at_most' => ['type' => 'string'],
            'quantity_at_least' => ['type' => 'string'],
        ]]],
    ]];

    /**
     * @param list<SalesReturnLineView> $lines
     */
    public function __construct(
        #[ApiProperty(schema: ['type' => 'string', 'format' => 'uuid'])]
        public string $id,
        #[SerializedName('sales_return_number')]
        public string $salesReturnNumber,
        /** Served as the enum {@see SalesReturnWriter::REASONS}, the list `CreateSalesReturn` accepts (BK-59). */
        #[ApiProperty(schema: ['type' => 'string', 'enum' => SalesReturnWriter::REASONS])]
        public string $reason,
        #[Instant]
        #[SerializedName('returned_at')]
        public string $returnedAt,
        #[ApiProperty(schema: SalesReferenceSchema::FULFILMENT)]
        public FulfilmentRef $fulfilment,
        /** The fulfilment's live invoice when the return was recorded (design F-2), or null. A PC-15 reference. */
        #[ApiProperty(schema: SalesReferenceSchema::INVOICE_OR_NULL)]
        public ?InvoiceNumberRef $invoice,
        /** The invoice a credit for this return must be issued against; null unless creditable (L5-1 (b)). */
        #[ApiProperty(schema: SalesReferenceSchema::INVOICE_OR_NULL)]
        #[SerializedName('credit_target')]
        public ?InvoiceNumberRef $creditTarget,
        /** Owner ruling Q-L (a′): whether this return lowers the next invoice, decided when it was recorded. */
        public bool $deducts,
        /** PC-11 (4a): who recorded the return — SoD-5's evidence, not enforcement. */
        #[ApiProperty(schema: SalesReferenceSchema::ACTOR)]
        #[SerializedName('recorded_by')]
        public SalesActorRef $recordedBy,
        #[Instant]
        #[SerializedName('created_at')]
        public string $createdAt,
        #[ApiProperty(schema: ['type' => 'array', 'items' => self::LINE_SCHEMA])]
        public array $lines,
        /** The shipment's order's customer, by its current name and code; says nothing about an invoice (BK-68). */
        #[ApiProperty(schema: SalesReferenceSchema::CUSTOMER)]
        public SalesCustomerRef $customer,
        /**
         * `true` when the return would be creditable but its invoice is paid (Q-E, G-23's queue). **Absent** — not null —
         * for a caller without `invoice.view`: it names payment as the cause, which is invoice status (`RED-4` M4-1,
         * PC-9's third exception's violation clause). The per-property skip is what makes "absent" true.
         * Not `required`, and never `null`: absent instead (BK-18 R18-c).
         */
        #[SerializedName('credit_blocked_by_payment')]
        #[Context([AbstractObjectNormalizer::SKIP_NULL_VALUES => true])]
        #[ApiProperty(schema: ['type' => 'boolean'])]
        public ?bool $creditBlockedByPayment = null,
        /**
         * G-29 / G-30 part 3 (design §5): `true` when some line of this return falls on an order line that already
         * carries a credit without a return and nothing has decided whether its units are those (`undecidedPair`).
         * **Absent for a caller without `invoice.view`** — the credit-without-a-return fact is PC-9's to withhold.
         * Not `required`, and never `null`: absent instead (BK-18 R18-c).
         */
        #[SerializedName('adjustment_decision_owed')]
        #[Context([AbstractObjectNormalizer::SKIP_NULL_VALUES => true])]
        #[ApiProperty(schema: ['type' => 'boolean'])]
        public ?bool $adjustmentDecisionOwed = null,
    ) {
    }

    public static function fromView(SalesReturnView $view): self
    {
        return new self($view->id, $view->salesReturnNumber, $view->reason, $view->returnedAt, $view->fulfilment,
            $view->invoice, $view->creditTarget, $view->deducts, $view->recordedBy, $view->createdAt, $view->lines,
            $view->customer, $view->creditBlockedByPayment, $view->adjustmentDecisionOwed);
    }
}
